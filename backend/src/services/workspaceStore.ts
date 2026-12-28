import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { config } from '../config/env.js';

export interface WorkspaceNode {
  id: string;
  x: number;
  y: number;
  title: string;
  description: string;
  status: string;
  width?: number;
  height?: number;
  tags?: string[];
  iconId?: string;
  githubIssueUrl?: string;
}

export interface WorkspaceEdge {
  id: string;
  sourceId: string;
  targetId: string;
  sourceHandle?: 'top' | 'bottom' | 'left' | 'right';
  targetHandle?: 'top' | 'bottom' | 'left' | 'right';
}

export interface WorkspaceTeamMember {
  username: string;
  role: 'editor' | 'viewer';
}

export interface WorkspaceProjectRecord {
  id: string;
  name: string;
  ownerUsername: string;
  createdAt: number;
  updatedAt: number;
  githubRepoUrl?: string;
  teamMemberUsernames?: string[];
  teamMembers?: WorkspaceTeamMember[];
  nodes: WorkspaceNode[];
  edges: WorkspaceEdge[];
}

export interface WorkspaceStoreDocument {
  version: 1;
  updatedAt: number;
  projects: WorkspaceProjectRecord[];
}

export interface WorkspaceChangeEvent {
  updatedAt: number;
  projectIds: string[];
  originClientId?: string;
}

export interface WorkspaceProjectSummary {
  id: string;
  name: string;
  ownerUsername: string;
  createdAt: number;
  updatedAt: number;
  githubRepoUrl?: string;
  teamMemberUsernames?: string[];
  teamMembers?: WorkspaceTeamMember[];
  nodeCount: number;
  edgeCount: number;
}

export const isLocalWorkspaceEnabled = (): boolean => {
  if (process.env.COGNICRAFT_LOCAL_WORKSPACE !== undefined) {
    return process.env.COGNICRAFT_LOCAL_WORKSPACE === 'true';
  }
  return config.COGNICRAFT_LOCAL_WORKSPACE;
};

export const getStorePath = (): string => {
  const override = process.env.COGNICRAFT_STORE_PATH || config.COGNICRAFT_STORE_PATH;
  if (override && override.trim().length > 0) {
    return path.resolve(override.trim());
  }
  return path.join(os.homedir(), '.cognicraft', 'store.json');
};

const emptyDocument = (): WorkspaceStoreDocument => ({
  version: 1,
  updatedAt: Date.now(),
  projects: [],
});

const sha256 = (content: string): string =>
  crypto.createHash('sha256').update(content, 'utf8').digest('hex');

const summarize = (project: WorkspaceProjectRecord): WorkspaceProjectSummary => ({
  id: project.id,
  name: project.name,
  ownerUsername: project.ownerUsername,
  createdAt: project.createdAt,
  updatedAt: project.updatedAt,
  githubRepoUrl: project.githubRepoUrl,
  teamMemberUsernames: project.teamMemberUsernames,
  teamMembers: project.teamMembers,
  nodeCount: project.nodes.length,
  edgeCount: project.edges.length,
});

const isSafeHttpUrl = (value?: string | null): boolean => {
  if (!value || typeof value !== 'string') return false;
  const trimmed = value.trim();
  if (!trimmed) return false;
  try {
    const parsed = new URL(trimmed);
    return parsed.protocol === 'http:' || parsed.protocol === 'https:';
  } catch {
    return false;
  }
};

const normalizeTeamMembers = (teamMembers?: WorkspaceTeamMember[]): WorkspaceTeamMember[] => {
  if (!Array.isArray(teamMembers)) return [];
  const deduped = new Map<string, WorkspaceTeamMember>();
  for (const m of teamMembers) {
    const username = typeof m?.username === 'string' ? m.username.trim() : '';
    if (!username) continue;
    deduped.set(username, {
      username,
      role: m.role === 'viewer' ? 'viewer' : 'editor',
    });
  }
  return Array.from(deduped.values());
};

let lastContentHash = '';

const readRaw = (): { raw: string; doc: WorkspaceStoreDocument } => {
  const storePath = getStorePath();
  if (!fs.existsSync(storePath)) {
    return { raw: '', doc: emptyDocument() };
  }
  const raw = fs.readFileSync(storePath, 'utf8');
  if (!raw.trim()) {
    return { raw: '', doc: emptyDocument() };
  }
  try {
    const parsed = JSON.parse(raw) as Partial<WorkspaceStoreDocument>;
    if (!parsed || !Array.isArray(parsed.projects)) {
      return { raw, doc: emptyDocument() };
    }
    return {
      raw,
      doc: {
        version: 1,
        updatedAt: typeof parsed.updatedAt === 'number' ? parsed.updatedAt : Date.now(),
        projects: parsed.projects.map((p) => ({
          ...p,
          nodes: Array.isArray(p.nodes) ? p.nodes : [],
          edges: Array.isArray(p.edges) ? p.edges : [],
        })),
      },
    };
  } catch {
    return { raw, doc: emptyDocument() };
  }
};

const writeDoc = (doc: WorkspaceStoreDocument): WorkspaceStoreDocument => {
  const storePath = getStorePath();
  const dir = path.dirname(storePath);
  fs.mkdirSync(dir, { recursive: true });
  doc.updatedAt = Date.now();
  const serialized = JSON.stringify(doc, null, 2);
  lastContentHash = sha256(serialized);
  const tmpPath = `${storePath}.${process.pid}.${crypto.randomUUID()}.tmp`;
  try {
    fs.writeFileSync(tmpPath, serialized, 'utf8');
    fs.renameSync(tmpPath, storePath);
  } catch (error) {
    if (fs.existsSync(tmpPath)) {
      try {
        fs.unlinkSync(tmpPath);
      } catch {
        // ignore cleanup failure
      }
    }
    throw error;
  }
  return doc;
};

export const workspaceStore = {
  getStorePath,

  readStore(): WorkspaceStoreDocument {
    return readRaw().doc;
  },

  listProjects(): { storePath: string; updatedAt: number; projects: WorkspaceProjectSummary[] } {
    const { doc } = readRaw();
    return {
      storePath: getStorePath(),
      updatedAt: doc.updatedAt,
      projects: doc.projects.map(summarize),
    };
  },

  getProject(projectId: string): WorkspaceProjectRecord | null {
    const { doc } = readRaw();
    return doc.projects.find((p) => p.id === projectId) || null;
  },

  createProject(input: {
    id?: string;
    name: string;
    ownerUsername?: string;
    githubRepoUrl?: string;
    teamMembers?: WorkspaceTeamMember[];
    teamMemberUsernames?: string[];
    nodes?: WorkspaceNode[];
    edges?: WorkspaceEdge[];
  }): { project: WorkspaceProjectSummary; updatedAt: number } {
    const name = input.name?.trim();
    if (!name) throw new Error('Project name is required');
    const repoUrl = input.githubRepoUrl?.trim();
    if (repoUrl && !isSafeHttpUrl(repoUrl)) {
      throw new Error('githubRepoUrl must be an http:// or https:// URL');
    }

    const { doc } = readRaw();
    const id = input.id?.trim() || crypto.randomUUID();
    const existing = doc.projects.find((p) => p.id === id);
    if (existing) {
      return { project: summarize(existing), updatedAt: doc.updatedAt };
    }

    const rawMembers =
      Array.isArray(input.teamMembers) && input.teamMembers.length > 0
        ? input.teamMembers
        : Array.isArray(input.teamMemberUsernames)
        ? input.teamMemberUsernames.map((username) => ({ username, role: 'editor' as const }))
        : [];
    const teamMembers = normalizeTeamMembers(rawMembers);
    const now = Date.now();

    const record: WorkspaceProjectRecord = {
      id,
      name,
      ownerUsername: input.ownerUsername?.trim() || 'local',
      createdAt: now,
      updatedAt: now,
      githubRepoUrl: repoUrl || undefined,
      teamMembers,
      teamMemberUsernames: teamMembers.map((m) => m.username),
      nodes: Array.isArray(input.nodes) ? input.nodes : [],
      edges: Array.isArray(input.edges) ? input.edges : [],
    };
    doc.projects.push(record);
    writeDoc(doc);
    return { project: summarize(record), updatedAt: doc.updatedAt };
  },

  updateProject(
    projectId: string,
    updates: {
      name?: string;
      githubRepoUrl?: string | null;
      teamMembers?: WorkspaceTeamMember[];
      teamMemberUsernames?: string[];
    }
  ): { project: WorkspaceProjectSummary; updatedAt: number } | null {
    const { doc } = readRaw();
    const project = doc.projects.find((p) => p.id === projectId);
    if (!project) return null;

    if (updates.name !== undefined) {
      const name = updates.name.trim();
      if (!name) throw new Error('Project name cannot be empty');
      project.name = name;
    }
    if (updates.githubRepoUrl !== undefined) {
      if (updates.githubRepoUrl === null || !updates.githubRepoUrl.trim()) {
        project.githubRepoUrl = undefined;
      } else {
        const trimmed = updates.githubRepoUrl.trim();
        if (!isSafeHttpUrl(trimmed)) {
          throw new Error('githubRepoUrl must be an http:// or https:// URL');
        }
        project.githubRepoUrl = trimmed;
      }
    }
    if (updates.teamMembers !== undefined || updates.teamMemberUsernames !== undefined) {
      const source =
        updates.teamMembers !== undefined
          ? updates.teamMembers
          : (updates.teamMemberUsernames || []).map((username) => ({
              username,
              role: 'editor' as const,
            }));
      const normalized = normalizeTeamMembers(source);
      project.teamMembers = normalized;
      project.teamMemberUsernames = normalized.map((m) => m.username);
    }

    project.updatedAt = Date.now();
    writeDoc(doc);
    return { project: summarize(project), updatedAt: doc.updatedAt };
  },

  deleteProject(projectId: string): { deleted: boolean; updatedAt: number } {
    const { doc } = readRaw();
    const idx = doc.projects.findIndex((p) => p.id === projectId);
    if (idx === -1) return { deleted: false, updatedAt: doc.updatedAt };
    doc.projects.splice(idx, 1);
    writeDoc(doc);
    return { deleted: true, updatedAt: doc.updatedAt };
  },

  saveCanvas(
    projectId: string,
    nodes: WorkspaceNode[],
    edges: WorkspaceEdge[]
  ): { project: WorkspaceProjectSummary; updatedAt: number } | null {
    const { doc } = readRaw();
    const project = doc.projects.find((p) => p.id === projectId);
    if (!project) return null;

    project.nodes = Array.isArray(nodes) ? nodes : [];
    project.edges = Array.isArray(edges) ? edges : [];
    project.updatedAt = Date.now();
    writeDoc(doc);
    return { project: summarize(project), updatedAt: doc.updatedAt };
  },

  startWatching(onChange: (event: WorkspaceChangeEvent) => void): () => void {
    const storePath = getStorePath();
    const dir = path.dirname(storePath);
    const targetFile = path.basename(storePath);
    fs.mkdirSync(dir, { recursive: true });

    const initialRaw = fs.existsSync(storePath) ? fs.readFileSync(storePath, 'utf8') : '';
    if (initialRaw) {
      lastContentHash = sha256(initialRaw);
    }

    let timer: NodeJS.Timeout | null = null;
    const watcher = fs.watch(dir, (_eventType, filename) => {
      if (filename && filename.toString() !== targetFile) return;
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => {
        timer = null;
        try {
          if (!fs.existsSync(storePath)) return;
          const { raw, doc } = readRaw();
          if (!raw.trim()) return;
          const hash = sha256(raw);
          if (hash === lastContentHash) return;
          lastContentHash = hash;
          onChange({
            updatedAt: doc.updatedAt,
            projectIds: doc.projects.map((p) => p.id),
          });
        } catch {
          // ignore transient read errors during atomic writes
        }
      }, 150);
    });

    return () => {
      if (timer) clearTimeout(timer);
      watcher.close();
    };
  },
};
