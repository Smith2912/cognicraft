import { apiClient, ApiResponse } from './apiClient.js';
import { API_CONFIG } from './config.js';
import { generateUuid } from './id.js';
import { EdgeData, NodeData, PlanProposal, Project } from '../types.js';

export interface WorkspaceStatus {
  enabled: boolean;
  storePath: string;
  projectCount: number;
  updatedAt: number;
}

export interface WorkspaceProjectSummary extends Project {
  updatedAt: number;
  nodeCount: number;
  edgeCount: number;
}

export interface WorkspaceUpdateEvent {
  type: 'workspace_updated';
  updatedAt: number;
  projectIds: string[];
  originClientId?: string;
}

class WorkspaceSyncService {
  public readonly clientId = generateUuid();

  async checkStatus(): Promise<WorkspaceStatus | null> {
    try {
      const response: ApiResponse<WorkspaceStatus> = await apiClient.get('/api/v1/workspace/status', {
        _silent: true,
      });
      if (response.data?.enabled) {
        return response.data;
      }
      return null;
    } catch {
      return null;
    }
  }

  async listProjects(): Promise<WorkspaceProjectSummary[]> {
    const response: ApiResponse<{ projects: WorkspaceProjectSummary[] }> = await apiClient.get(
      '/api/v1/workspace/projects',
      { _silent: true }
    );
    return Array.isArray(response.data?.projects) ? response.data.projects : [];
  }

  async createProject(input: {
    id?: string;
    name: string;
    ownerUsername?: string;
    githubRepoUrl?: string;
    teamMembers?: Array<{ username: string; role: 'editor' | 'viewer' }>;
    teamMemberUsernames?: string[];
    nodes?: NodeData[];
    edges?: EdgeData[];
  }): Promise<WorkspaceProjectSummary> {
    const response: ApiResponse<{ project: WorkspaceProjectSummary }> = await apiClient.post(
      '/api/v1/workspace/projects',
      { ...input, originClientId: this.clientId },
      { _silent: true }
    );
    return response.data.project;
  }

  async updateProject(
    projectId: string,
    updates: Partial<Pick<Project, 'name' | 'githubRepoUrl' | 'teamMemberUsernames' | 'teamMembers'>>
  ): Promise<WorkspaceProjectSummary> {
    const response: ApiResponse<{ project: WorkspaceProjectSummary }> = await apiClient.put(
      `/api/v1/workspace/projects/${encodeURIComponent(projectId)}`,
      { ...updates, originClientId: this.clientId },
      { _silent: true }
    );
    return response.data.project;
  }

  async deleteProject(projectId: string): Promise<void> {
    await apiClient.delete(
      `/api/v1/workspace/projects/${encodeURIComponent(projectId)}?originClientId=${encodeURIComponent(this.clientId)}`,
      { _silent: true }
    );
  }

  async getCanvas(
    projectId: string
  ): Promise<{
    project: WorkspaceProjectSummary;
    nodes: NodeData[];
    edges: EdgeData[];
    proposals: PlanProposal[];
    updatedAt: number;
  }> {
    const response: ApiResponse<{
      project: WorkspaceProjectSummary;
      nodes: NodeData[];
      edges: EdgeData[];
      proposals?: PlanProposal[];
      updatedAt: number;
    }> = await apiClient.get(`/api/v1/workspace/projects/${encodeURIComponent(projectId)}/canvas`, {
      _silent: true,
    });
    return {
      ...response.data,
      proposals: Array.isArray(response.data?.proposals) ? response.data.proposals : [],
    };
  }

  async reviewProposal(
    projectId: string,
    proposalId: string,
    decision: 'approve' | 'reject',
    reviewNote?: string
  ): Promise<{
    proposal: PlanProposal;
    nodes: NodeData[];
    edges: EdgeData[];
    proposals: PlanProposal[];
    updatedAt: number;
  }> {
    const response: ApiResponse<{
      proposal: PlanProposal;
      nodes: NodeData[];
      edges: EdgeData[];
      proposals: PlanProposal[];
      updatedAt: number;
    }> = await apiClient.post(
      `/api/v1/workspace/projects/${encodeURIComponent(projectId)}/proposals/${encodeURIComponent(proposalId)}/review`,
      { decision, reviewNote, originClientId: this.clientId },
      { _silent: true }
    );
    return response.data;
  }

  async saveCanvas(projectId: string, nodes: NodeData[], edges: EdgeData[]): Promise<void> {
    await apiClient.put(
      `/api/v1/workspace/projects/${encodeURIComponent(projectId)}/canvas`,
      { nodes, edges, originClientId: this.clientId },
      { _silent: true }
    );
  }

  connectWebSocket(onUpdate: (event: WorkspaceUpdateEvent) => void): () => void {
    let closedByCaller = false;
    let socket: WebSocket | null = null;
    let retryTimer: number | null = null;
    let retries = 0;
    const maxRetries = 5;

    const connect = () => {
      if (closedByCaller) return;
      try {
        const baseOrigin = API_CONFIG.BASE_URL || window.location.origin;
        const url = new URL('/api/v1/workspace/ws', baseOrigin);
        url.protocol = url.protocol === 'https:' ? 'wss:' : 'ws:';

        socket = new WebSocket(url.toString());
        socket.addEventListener('open', () => {
          retries = 0;
        });
        socket.addEventListener('message', (event) => {
          try {
            const data = JSON.parse(event.data);
            if (data?.type === 'workspace_updated') {
              if (data.originClientId && data.originClientId === this.clientId) {
                return;
              }
              onUpdate(data as WorkspaceUpdateEvent);
            }
          } catch {
            // ignore malformed messages
          }
        });
        socket.addEventListener('close', () => {
          if (closedByCaller || retries >= maxRetries) return;
          retries += 1;
          retryTimer = window.setTimeout(connect, 3000);
        });
      } catch {
        // ignore connection setup failures in offline mode
      }
    };

    connect();

    return () => {
      closedByCaller = true;
      if (retryTimer !== null) {
        window.clearTimeout(retryTimer);
      }
      if (socket) {
        socket.close();
      }
    };
  }
}

export const workspaceSyncService = new WorkspaceSyncService();
