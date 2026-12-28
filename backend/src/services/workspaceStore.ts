import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { config } from '../config/env.js';
import {
  DEFAULT_NODE_HEIGHT,
  DEFAULT_NODE_WIDTH,
  GRID_SIZE,
  HandlePosition,
  autoLayoutNodes,
  recomputeEdgeHandles,
} from './workspaceLayout.js';

export interface WorkspaceTaskClaim {
  agentId: string;
  claimedAt: number;
  expiresAt?: number;
  threadId?: string;
  branch?: string;
  prUrl?: string;
}

export interface WorkspaceAcceptanceCriterion {
  id: string;
  text: string;
  done: boolean;
}

export interface WorkspaceVerificationRecord {
  status: 'unverified' | 'passed' | 'failed';
  summary?: string;
  command?: string;
  verifiedBy?: string;
  verifiedAt?: number;
  filesTouched?: string[];
}

export interface WorkspacePlanProposal {
  id: string;
  projectId: string;
  title: string;
  summary?: string;
  proposedBy: string;
  createdAt: number;
  status: 'pending' | 'approved' | 'rejected';
  reviewedAt?: number;
  reviewNote?: string;
  autoLayout?: boolean;
  operations: Array<Record<string, any>>;
}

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
  claim?: WorkspaceTaskClaim;
  acceptanceCriteria?: WorkspaceAcceptanceCriterion[];
  verification?: WorkspaceVerificationRecord;
}

export interface WorkspaceEdge {
  id: string;
  sourceId: string;
  targetId: string;
  sourceHandle?: HandlePosition;
  targetHandle?: HandlePosition;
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
  proposals?: WorkspacePlanProposal[];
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
  pendingProposalCount: number;
}

const LOCK_MAX_RETRIES = 80;
const LOCK_RETRY_MS = 20;
const LOCK_STALE_MS = 10_000;
const sleepArray = new Int32Array(new SharedArrayBuffer(4));

const sleepSync = (ms: number): void => {
  Atomics.wait(sleepArray, 0, 0, ms);
};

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
  pendingProposalCount: (project.proposals || []).filter((p) => p.status === 'pending').length,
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

const normalizeCriteria = (items?: unknown): WorkspaceAcceptanceCriterion[] | undefined => {
  if (!Array.isArray(items)) return undefined;
  const out: WorkspaceAcceptanceCriterion[] = [];
  for (const item of items) {
    if (typeof item === 'string' && item.trim()) {
      out.push({ id: crypto.randomUUID(), text: item.trim(), done: false });
    } else if (item && typeof (item as any).text === 'string' && (item as any).text.trim()) {
      out.push({
        id: typeof (item as any).id === 'string' && (item as any).id.trim()
          ? (item as any).id.trim()
          : crypto.randomUUID(),
        text: (item as any).text.trim(),
        done: Boolean((item as any).done),
      });
    }
  }
  return out;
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

const withStoreLock = <T>(fn: () => T): T => {
  const storePath = getStorePath();
  const dir = path.dirname(storePath);
  fs.mkdirSync(dir, { recursive: true });
  const lockPath = `${storePath}.lock`;
  let acquired = false;

  for (let attempt = 0; attempt < LOCK_MAX_RETRIES; attempt += 1) {
    try {
      const fd = fs.openSync(lockPath, 'wx');
      fs.closeSync(fd);
      acquired = true;
      break;
    } catch (err: any) {
      if (err?.code !== 'EEXIST') throw err;
      try {
        const stat = fs.statSync(lockPath);
        if (Date.now() - stat.mtimeMs > LOCK_STALE_MS) {
          fs.unlinkSync(lockPath);
          continue;
        }
      } catch {
        continue;
      }
      sleepSync(LOCK_RETRY_MS);
    }
  }

  if (!acquired) {
    throw new Error(`Timed out waiting for workspace store lock: ${lockPath}`);
  }

  try {
    return fn();
  } finally {
    try {
      fs.unlinkSync(lockPath);
    } catch {
      // ignore cleanup failure
    }
  }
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
          proposals: Array.isArray(p.proposals) ? p.proposals : [],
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

const applyProposalOperations = (
  project: WorkspaceProjectRecord,
  operations: Array<Record<string, any>>,
  shouldAutoLayout: boolean
): void => {
  const refMap = new Map<string, string>();
  const resolveRef = (id?: string, ref?: string): string | undefined => {
    if (id) return id;
    if (ref) {
      const mapped = refMap.get(ref);
      if (!mapped) throw new Error(`Unknown ref alias in proposal: "${ref}"`);
      return mapped;
    }
    return undefined;
  };

  for (const op of operations) {
    if (op.type === 'CREATE_NODE') {
      const title = typeof op.title === 'string' && op.title.trim() ? op.title.trim() : 'Untitled';
      const node: WorkspaceNode = {
        id: typeof op.id === 'string' && op.id.trim() ? op.id.trim() : crypto.randomUUID(),
        title,
        description: typeof op.description === 'string' ? op.description : '',
        status: typeof op.status === 'string' ? op.status : 'To Do',
        x: typeof op.x === 'number' ? Math.round(op.x) : GRID_SIZE * 2,
        y: typeof op.y === 'number' ? Math.round(op.y) : GRID_SIZE * 2,
        width: typeof op.width === 'number' ? Math.max(120, Math.round(op.width)) : DEFAULT_NODE_WIDTH,
        height: typeof op.height === 'number' ? Math.max(80, Math.round(op.height)) : DEFAULT_NODE_HEIGHT,
        tags: Array.isArray(op.tags) ? op.tags.filter((t: unknown) => typeof t === 'string') : [],
        iconId: typeof op.iconId === 'string' && op.iconId.trim() ? op.iconId.trim() : 'github',
        githubIssueUrl:
          typeof op.githubIssueUrl === 'string' && isSafeHttpUrl(op.githubIssueUrl)
            ? op.githubIssueUrl.trim()
            : undefined,
        claim: op.claim,
        acceptanceCriteria: normalizeCriteria(op.acceptanceCriteria),
        verification: op.verification,
      };
      project.nodes.push(node);
      if (typeof op.ref === 'string' && op.ref.trim()) {
        refMap.set(op.ref.trim(), node.id);
      }
    } else if (op.type === 'UPDATE_NODE') {
      const targetId = resolveRef(op.nodeId, op.targetRef);
      const node = project.nodes.find((n) => n.id === targetId);
      if (!node) throw new Error(`Node not found for proposal update: ${targetId}`);
      if (typeof op.title === 'string' && op.title.trim()) node.title = op.title.trim();
      if (typeof op.description === 'string') node.description = op.description;
      if (typeof op.status === 'string') node.status = op.status;
      if (typeof op.x === 'number') node.x = Math.round(op.x);
      if (typeof op.y === 'number') node.y = Math.round(op.y);
      if (typeof op.width === 'number') node.width = Math.max(120, Math.round(op.width));
      if (typeof op.height === 'number') node.height = Math.max(80, Math.round(op.height));
      if (Array.isArray(op.tags)) node.tags = op.tags.filter((t: unknown) => typeof t === 'string');
      if (typeof op.iconId === 'string' && op.iconId.trim()) node.iconId = op.iconId.trim();
      if (op.githubIssueUrl !== undefined) {
        node.githubIssueUrl =
          op.githubIssueUrl === null
            ? undefined
            : typeof op.githubIssueUrl === 'string' && isSafeHttpUrl(op.githubIssueUrl)
            ? op.githubIssueUrl.trim()
            : node.githubIssueUrl;
      }
      if (op.claim !== undefined) node.claim = op.claim === null ? undefined : op.claim;
      if (op.acceptanceCriteria !== undefined) {
        node.acceptanceCriteria = normalizeCriteria(op.acceptanceCriteria);
      }
      if (op.verification !== undefined) {
        node.verification = op.verification === null ? undefined : op.verification;
      }
    } else if (op.type === 'DELETE_NODE') {
      const targetId = resolveRef(op.nodeId, op.targetRef);
      project.nodes = project.nodes.filter((n) => n.id !== targetId);
      project.edges = project.edges.filter((e) => e.sourceId !== targetId && e.targetId !== targetId);
    } else if (op.type === 'CREATE_EDGE') {
      const sourceId = resolveRef(op.sourceNodeId, op.sourceRef);
      const targetId = resolveRef(op.targetNodeId, op.targetRef);
      if (!sourceId || !targetId || sourceId === targetId) continue;
      if (
        !project.nodes.some((n) => n.id === sourceId) ||
        !project.nodes.some((n) => n.id === targetId)
      ) {
        throw new Error('CREATE_EDGE references unknown node in proposal');
      }
      if (!project.edges.some((e) => e.sourceId === sourceId && e.targetId === targetId)) {
        project.edges.push({
          id: crypto.randomUUID(),
          sourceId,
          targetId,
          sourceHandle: op.sourceHandle,
          targetHandle: op.targetHandle,
        });
      }
    } else if (op.type === 'DELETE_EDGE') {
      project.edges = project.edges.filter((e) => {
        if (op.edgeId) return e.id !== op.edgeId;
        return !(e.sourceId === op.sourceNodeId && e.targetId === op.targetNodeId);
      });
    } else if (op.type === 'CREATE_SUBTASKS') {
      const parentId = resolveRef(op.parentNodeId, op.parentRef);
      const parent = parentId
        ? project.nodes.find((n) => n.id === parentId)
        : op.parentNodeTitle
        ? project.nodes.find(
            (n) => n.title.toLowerCase() === String(op.parentNodeTitle).trim().toLowerCase()
          )
        : undefined;
      if (!parent) throw new Error('Parent node not found for CREATE_SUBTASKS in proposal');
      const subtasks = Array.isArray(op.subtasks) ? op.subtasks : [];
      for (const sub of subtasks) {
        const node: WorkspaceNode = {
          id: crypto.randomUUID(),
          title: typeof sub?.title === 'string' && sub.title.trim() ? sub.title.trim() : 'Subtask',
          description: typeof sub?.description === 'string' ? sub.description : `Subtask of: ${parent.title}`,
          status: typeof sub?.status === 'string' ? sub.status : 'To Do',
          x: parent.x + (parent.width || DEFAULT_NODE_WIDTH) + 60,
          y: parent.y,
          width: DEFAULT_NODE_WIDTH,
          height: DEFAULT_NODE_HEIGHT,
          tags: Array.isArray(sub?.tags) ? sub.tags.filter((t: unknown) => typeof t === 'string') : [],
          iconId: typeof sub?.iconId === 'string' && sub.iconId.trim() ? sub.iconId.trim() : 'feature',
          acceptanceCriteria: normalizeCriteria(sub?.acceptanceCriteria),
        };
        project.nodes.push(node);
        if (typeof sub?.ref === 'string' && sub.ref.trim()) {
          refMap.set(sub.ref.trim(), node.id);
        }
        project.edges.push({
          id: crypto.randomUUID(),
          sourceId: parent.id,
          targetId: node.id,
        });
      }
    }
  }

  if (shouldAutoLayout) {
    project.nodes = autoLayoutNodes(project.nodes, project.edges);
    project.edges = recomputeEdgeHandles(project.nodes, project.edges);
  }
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
    return withStoreLock(() => {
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
        proposals: [],
      };
      doc.projects.push(record);
      writeDoc(doc);
      return { project: summarize(record), updatedAt: doc.updatedAt };
    });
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
    return withStoreLock(() => {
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
    });
  },

  deleteProject(projectId: string): { deleted: boolean; updatedAt: number } {
    return withStoreLock(() => {
      const { doc } = readRaw();
      const idx = doc.projects.findIndex((p) => p.id === projectId);
      if (idx === -1) return { deleted: false, updatedAt: doc.updatedAt };
      doc.projects.splice(idx, 1);
      writeDoc(doc);
      return { deleted: true, updatedAt: doc.updatedAt };
    });
  },

  saveCanvas(
    projectId: string,
    nodes: WorkspaceNode[],
    edges: WorkspaceEdge[]
  ): { project: WorkspaceProjectSummary; updatedAt: number } | null {
    return withStoreLock(() => {
      const { doc } = readRaw();
      const project = doc.projects.find((p) => p.id === projectId);
      if (!project) return null;

      project.nodes = Array.isArray(nodes) ? nodes : [];
      project.edges = Array.isArray(edges) ? edges : [];
      project.updatedAt = Date.now();
      writeDoc(doc);
      return { project: summarize(project), updatedAt: doc.updatedAt };
    });
  },

  listProposals(projectId: string): WorkspacePlanProposal[] | null {
    const project = this.getProject(projectId);
    if (!project) return null;
    return project.proposals || [];
  },

  reviewProposal(
    projectId: string,
    proposalId: string,
    input: { decision: 'approve' | 'reject'; reviewNote?: string }
  ): {
    proposal: WorkspacePlanProposal;
    nodes: WorkspaceNode[];
    edges: WorkspaceEdge[];
    proposals: WorkspacePlanProposal[];
    updatedAt: number;
  } | null {
    return withStoreLock(() => {
      const { doc } = readRaw();
      const project = doc.projects.find((p) => p.id === projectId);
      if (!project) return null;

      const proposals = project.proposals || [];
      const proposal = proposals.find((p) => p.id === proposalId);
      if (!proposal) return null;
      if (proposal.status !== 'pending') {
        throw new Error(`Proposal has already been ${proposal.status}`);
      }

      const now = Date.now();
      if (input.decision === 'approve') {
        applyProposalOperations(project, proposal.operations || [], proposal.autoLayout ?? true);
        proposal.status = 'approved';
      } else {
        proposal.status = 'rejected';
      }
      proposal.reviewedAt = now;
      proposal.reviewNote = input.reviewNote?.trim() || undefined;
      project.updatedAt = now;
      writeDoc(doc);

      return {
        proposal,
        nodes: project.nodes,
        edges: project.edges,
        proposals: project.proposals || [],
        updatedAt: doc.updatedAt,
      };
    });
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
