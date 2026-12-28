import { authService } from './authService.js';
import { projectService } from './projectService.js';
import { projectRepository } from './projectRepository.js';
import { APP_CONFIG } from './config.js';
import { generateUuid, isUuid } from './id.js';
import type { NodeData, EdgeData } from '../types.js';

export interface MigrationStatus {
  needsMigration: boolean;
  hasLocalData: boolean;
  isAuthenticated: boolean;
  migrationComplete: boolean;
}

export interface MigrationResult {
  success: boolean;
  migratedProjects: number;
  migratedProjectIds: string[];
  errors: string[];
  details: string;
}

interface LocalProjectEntry {
  id: string;
  name: string;
  githubRepoUrl?: string;
  nodes: NodeData[];
  edges: EdgeData[];
}

const normalizeCanvasForBackend = (nodes: NodeData[], edges: EdgeData[]): { nodes: NodeData[]; edges: EdgeData[] } => {
  const idMap = new Map<string, string>();
  const remappedNodes = nodes.map((node) => {
    const newId = isUuid(node.id) ? node.id : generateUuid();
    idMap.set(node.id, newId);
    return { ...node, id: newId };
  });

  const remappedEdges = edges
    .map((edge) => {
      const sourceId = idMap.get(edge.sourceId);
      const targetId = idMap.get(edge.targetId);
      if (!sourceId || !targetId) return null;
      return {
        ...edge,
        id: isUuid(edge.id) ? edge.id : generateUuid(),
        sourceId,
        targetId,
      };
    })
    .filter((edge): edge is EdgeData => edge !== null);

  return { nodes: remappedNodes, edges: remappedEdges };
};

class MigrationService {
  private lastMigratedIds: string[] = [];

  // Check if migration is needed
  public checkMigrationStatus(): MigrationStatus {
    return {
      needsMigration: this.needsMigration(),
      hasLocalData: authService.hasLocalStorageData(),
      isAuthenticated: authService.isAuthenticated(),
      migrationComplete: authService.isMigrationComplete(),
    };
  }

  // Determine if migration is needed
  private needsMigration(): boolean {
    return (
      authService.hasLocalStorageData() &&
      authService.isAuthenticated() &&
      !authService.isMigrationComplete()
    );
  }

  // Perform the migration
  public async performMigration(): Promise<MigrationResult> {
    const status = this.checkMigrationStatus();

    if (!status.isAuthenticated) {
      return {
        success: false,
        migratedProjects: 0,
        migratedProjectIds: [],
        errors: ['User must be authenticated to perform migration'],
        details: 'Please log in with GitHub first',
      };
    }

    if (!status.hasLocalData) {
      return {
        success: true,
        migratedProjects: 0,
        migratedProjectIds: [],
        errors: [],
        details: 'No local data to migrate',
      };
    }

    if (status.migrationComplete) {
      return {
        success: true,
        migratedProjects: 0,
        migratedProjectIds: [],
        errors: [],
        details: 'Migration already completed',
      };
    }

    try {
      const localProjects = this.extractLocalStorageProjects();
      const errors: string[] = [];
      const migratedIds: string[] = [];
      let migratedCount = 0;

      for (const project of localProjects) {
        try {
          const newProject = await projectService.createProject({
            name: project.name,
            github_repo_url: project.githubRepoUrl?.trim() || undefined,
          });

          if (project.nodes.length > 0 || project.edges.length > 0) {
            const normalized = normalizeCanvasForBackend(project.nodes, project.edges);
            await projectService.saveCanvasState(newProject.id, {
              nodes: normalized.nodes,
              edges: normalized.edges,
              selected_node_ids: [],
              selected_edge_id: undefined,
            });
          }

          migratedIds.push(project.id);
          migratedCount++;
        } catch (error) {
          const errorMsg = `Failed to migrate project "${project.name}": ${error}`;
          console.error(`❌ ${errorMsg}`);
          errors.push(errorMsg);
        }
      }

      this.lastMigratedIds = migratedIds;

      if (migratedCount > 0 || localProjects.length === 0) {
        authService.setMigrationComplete();
      }

      return {
        success: errors.length === 0,
        migratedProjects: migratedCount,
        migratedProjectIds: migratedIds,
        errors,
        details: `Migrated ${migratedCount} of ${localProjects.length} projects`,
      };
    } catch (error) {
      console.error('❌ Migration failed:', error);
      return {
        success: false,
        migratedProjects: 0,
        migratedProjectIds: [],
        errors: [`Migration failed: ${error}`],
        details: 'An unexpected error occurred during migration',
      };
    }
  }

  // Extract projects from both current (plannerProjects) and legacy (cognicraft_projects) keys
  private extractLocalStorageProjects(): LocalProjectEntry[] {
    const entries: LocalProjectEntry[] = [];

    const plannerProjects = projectRepository.loadProjects();
    for (const project of plannerProjects) {
      const snapshot = projectRepository.loadProjectSnapshot(project.id);
      entries.push({
        id: project.id,
        name: project.name,
        githubRepoUrl: project.githubRepoUrl,
        nodes: snapshot.nodes,
        edges: snapshot.edges,
      });
    }

    const legacyRaw = localStorage.getItem('cognicraft_projects');
    if (legacyRaw) {
      try {
        const legacyProjects = JSON.parse(legacyRaw);
        if (Array.isArray(legacyProjects)) {
          for (const project of legacyProjects) {
            if (!project || !project.name) continue;
            entries.push({
              id: project.id || generateUuid(),
              name: project.name,
              githubRepoUrl: project.githubRepo || project.githubRepoUrl,
              nodes: Array.isArray(project.nodes) ? project.nodes : [],
              edges: Array.isArray(project.edges) ? project.edges : [],
            });
          }
        }
      } catch (error) {
        console.error('Error parsing legacy cognicraft_projects:', error);
      }
    }

    return entries;
  }

  // Clean up migrated localStorage project keys without touching active auth/user keys
  public cleanupLocalStorage(projectIds: string[] = this.lastMigratedIds): void {
    try {
      projectIds.forEach((id) => {
        projectRepository.deleteProjectData(id);
      });

      const keysToRemove = [
        'plannerProjects',
        'plannerCurrentProjectId',
        'cognicraft_projects',
        'cognicraft_currentProject',
        'cognicraft_nodes',
        'cognicraft_edges',
        'cognicraft_chat',
        'cognicraft_history',
      ];

      keysToRemove.forEach((key) => {
        localStorage.removeItem(key);
      });
      this.lastMigratedIds = [];
    } catch (error) {
      console.error('Error cleaning up localStorage:', error);
    }
  }

  // Force reset migration status (for testing)
  public resetMigrationStatus(): void {
    localStorage.removeItem(APP_CONFIG.MIGRATION_KEY);
  }

  // Get migration guidance message
  public getMigrationGuidance(status: MigrationStatus): string {
    if (!status.hasLocalData && status.isAuthenticated) {
      return "You're all set! No local data to migrate.";
    }

    if (!status.isAuthenticated && status.hasLocalData) {
      return 'Please log in with GitHub to migrate your local projects to the cloud.';
    }

    if (status.needsMigration) {
      return 'We found local projects that can be migrated to your account. Would you like to migrate them now?';
    }

    if (status.migrationComplete) {
      return 'Migration completed! Your projects are now stored in the cloud.';
    }

    return 'Ready to start using CogniCraft!';
  }
}

// Export singleton instance
export const migrationService = new MigrationService();
