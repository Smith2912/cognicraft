import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { config } from '../config/env.js';
import { withIndexDb } from './indexDb.js';
import {
  DEFAULT_NODE_HEIGHT,
  DEFAULT_NODE_WIDTH,
  GRID_SIZE,
  HandlePosition,
  autoLayoutNodes,
  recomputeEdgeHandles,
} from './workspaceLayout.js';

export type WorkspaceAutopilotState = 'running' | 'paused';

export interface WorkspaceNodeGroup {
  id: string;
  title: string;
  nodeIds: string[];
  collapsed?: boolean;
  color?: string;
  x?: number;
  y?: number;
  width?: number;
  height?: number;
}

export interface WorkspaceNodeDriftInfo {
  status: 'clean' | 'drifted' | 'missing' | 'unknown';
  checkedAt: number;
  branch?: string;
  changedFiles?: string[];
  missingFiles?: string[];
  summary?: string;
}

export interface WorkspaceRuntimeLocalDocument {
  version: 1;
  updatedAt: number;
  claims: Record<string, Record<string, WorkspaceTaskClaim>>;
  autopilotStates: Record<string, WorkspaceAutopilotState>;
  drifts?: Record<string, Record<string, WorkspaceNodeDriftInfo>>;
}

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
  linkedFiles?: string[];
  groupId?: string;
  drift?: WorkspaceNodeDriftInfo;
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
  groups?: WorkspaceNodeGroup[];
  autopilotState?: WorkspaceAutopilotState;
  workspacePath?: string;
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
  groupCount: number;
  pendingProposalCount: number;
  autopilotState: WorkspaceAutopilotState;
  workspacePath?: string;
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

let activeStorePathOverride: string | null = null;
let lastContentHash = '';
let activeWatchCallback: ((event: WorkspaceChangeEvent) => void) | null = null;
let activeWatchCleanup: (() => void) | null = null;

const REPO_GITIGNORE_ENTRIES = ['runtime.local.json', '*.lock', '*.tmp', 'cache/'];

const isRepoLocalStorePath = (storePath: string): boolean =>
  path.basename(storePath) === 'plan.json' && path.basename(path.dirname(storePath)) === '.cognicraft';

const getRuntimeLocalPath = (storePath: string): string =>
  path.join(path.dirname(storePath), 'runtime.local.json');

const getRepoGitignorePath = (storePath: string): string =>
  path.join(path.dirname(storePath), '.gitignore');

const getWorkspaceRootFromStorePath = (storePath: string): string | undefined =>
  isRepoLocalStorePath(storePath) ? path.dirname(path.dirname(storePath)) : undefined;

const sortObjectKeys = (value: unknown): unknown => {
  if (Array.isArray(value)) {
    return value.map(sortObjectKeys);
  }
  if (value && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const key of Object.keys(value as Record<string, unknown>).sort()) {
      const val = (value as Record<string, unknown>)[key];
      if (val !== undefined) {
        out[key] = sortObjectKeys(val);
      }
    }
    return out;
  }
  return value;
};

const stableStringify = (value: unknown): string => `${JSON.stringify(sortObjectKeys(value), null, 2)}\n`;

const compareById = (a: { id: string }, b: { id: string }): number => a.id.localeCompare(b.id);

const ensureRepoGitignore = (storePath: string): void => {
  const gitignorePath = getRepoGitignorePath(storePath);
  const existing = fs.existsSync(gitignorePath) ? fs.readFileSync(gitignorePath, 'utf8') : '';
  const lines = existing
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  const seen = new Set(lines);
  let changed = !fs.existsSync(gitignorePath);
  for (const entry of REPO_GITIGNORE_ENTRIES) {
    if (!seen.has(entry)) {
      lines.push(entry);
      changed = true;
    }
  }
  if (changed) {
    fs.writeFileSync(gitignorePath, `${lines.join('\n')}\n`, 'utf8');
  }
};

const atomicWriteText = (filePath: string, content: string): void => {
  const dir = path.dirname(filePath);
  fs.mkdirSync(dir, { recursive: true });
  const tmpPath = `${filePath}.${process.pid}.${crypto.randomUUID()}.tmp`;
  try {
    fs.writeFileSync(tmpPath, content, 'utf8');
    fs.renameSync(tmpPath, filePath);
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
};

const readRuntimeLocal = (storePath: string): WorkspaceRuntimeLocalDocument => {
  const runtimePath = getRuntimeLocalPath(storePath);
  if (!fs.existsSync(runtimePath)) {
    return { version: 1, updatedAt: Date.now(), claims: {}, autopilotStates: {}, drifts: {} };
  }
  try {
    const raw = fs.readFileSync(runtimePath, 'utf8');
    if (!raw.trim()) {
      return { version: 1, updatedAt: Date.now(), claims: {}, autopilotStates: {}, drifts: {} };
    }
    const parsed = JSON.parse(raw) as Partial<WorkspaceRuntimeLocalDocument>;
    return {
      version: 1,
      updatedAt: typeof parsed.updatedAt === 'number' ? parsed.updatedAt : Date.now(),
      claims: parsed.claims && typeof parsed.claims === 'object' ? parsed.claims : {},
      autopilotStates:
        parsed.autopilotStates && typeof parsed.autopilotStates === 'object'
          ? parsed.autopilotStates
          : {},
      drifts: parsed.drifts && typeof parsed.drifts === 'object' ? parsed.drifts : {},
    };
  } catch {
    return { version: 1, updatedAt: Date.now(), claims: {}, autopilotStates: {}, drifts: {} };
  }
};

export const getStorePath = (): string => {
  if (activeStorePathOverride) {
    return activeStorePathOverride;
  }
  const override = process.env.COGNICRAFT_STORE_PATH || config.COGNICRAFT_STORE_PATH;
  if (override && override.trim().length > 0) {
    return path.resolve(override.trim());
  }
  return path.join(os.homedir(), '.cognicraft', 'store.json');
};

export const resetActiveStorePathOverride = (): void => {
  activeStorePathOverride = null;
  lastContentHash = '';
};

const emptyDocument = (): WorkspaceStoreDocument => ({
  version: 1,
  updatedAt: Date.now(),
  projects: [],
});

const sha256 = (content: string): string =>
  crypto.createHash('sha256').update(content, 'utf8').digest('hex');

const summarize = (project: WorkspaceProjectRecord, workspacePath?: string): WorkspaceProjectSummary => ({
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
  groupCount: (project.groups || []).length,
  pendingProposalCount: (project.proposals || []).filter((p) => p.status === 'pending').length,
  autopilotState: project.autopilotState === 'paused' ? 'paused' : 'running',
  workspacePath: workspacePath || project.workspacePath,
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

const readRaw = (): { raw: string; combinedHash: string; doc: WorkspaceStoreDocument } => {
  const storePath = getStorePath();
  const repoLocal = isRepoLocalStorePath(storePath);
  const workspacePath = getWorkspaceRootFromStorePath(storePath);
  const runtimeRaw =
    repoLocal && fs.existsSync(getRuntimeLocalPath(storePath))
      ? fs.readFileSync(getRuntimeLocalPath(storePath), 'utf8')
      : '';
  if (!fs.existsSync(storePath)) {
    return { raw: '', combinedHash: sha256(runtimeRaw), doc: emptyDocument() };
  }
  const raw = fs.readFileSync(storePath, 'utf8');
  const combinedHash = sha256(`${raw}\0${runtimeRaw}`);
  if (!raw.trim()) {
    return { raw: '', combinedHash, doc: emptyDocument() };
  }
  try {
    const parsed = JSON.parse(raw) as Partial<WorkspaceStoreDocument>;
    if (!parsed || !Array.isArray(parsed.projects)) {
      return { raw, combinedHash, doc: emptyDocument() };
    }
    const runtime = repoLocal ? readRuntimeLocal(storePath) : null;
    return {
      raw,
      combinedHash,
      doc: {
        version: 1,
        updatedAt: typeof parsed.updatedAt === 'number' ? parsed.updatedAt : Date.now(),
        projects: parsed.projects.map((p) => {
          const projectClaims = runtime?.claims?.[p.id];
          const projectDrifts = runtime?.drifts?.[p.id];
          const runtimeAutopilot = runtime?.autopilotStates?.[p.id];
          const nodes = (Array.isArray(p.nodes) ? p.nodes : []).map((node) => {
            const localClaim = projectClaims?.[node.id];
            const localDrift = projectDrifts?.[node.id];
            if (localClaim || localDrift) {
              return {
                ...node,
                ...(localClaim ? { claim: localClaim } : {}),
                ...(localDrift ? { drift: localDrift } : {}),
              };
            }
            return node;
          });
          return {
            ...p,
            nodes,
            edges: Array.isArray(p.edges) ? p.edges : [],
            proposals: Array.isArray(p.proposals) ? p.proposals : [],
            groups: Array.isArray(p.groups) ? p.groups : [],
            autopilotState:
              runtimeAutopilot === 'paused' || runtimeAutopilot === 'running'
                ? runtimeAutopilot
                : p.autopilotState === 'paused'
                ? 'paused'
                : 'running',
            workspacePath: workspacePath || p.workspacePath,
          };
        }),
      },
    };
  } catch {
    return { raw, combinedHash, doc: emptyDocument() };
  }
};

const writeDoc = (doc: WorkspaceStoreDocument): WorkspaceStoreDocument => {
  const storePath = getStorePath();
  const repoLocal = isRepoLocalStorePath(storePath);
  const workspacePath = getWorkspaceRootFromStorePath(storePath);
  const now = Date.now();
  doc.updatedAt = now;

  if (repoLocal) {
    ensureRepoGitignore(storePath);
    const runtimeDoc: WorkspaceRuntimeLocalDocument = {
      version: 1,
      updatedAt: now,
      claims: {},
      autopilotStates: {},
      drifts: {},
    };

    const cleanProjects = doc.projects
      .slice()
      .sort(compareById)
      .map((project) => {
        const projectClaims: Record<string, WorkspaceTaskClaim> = {};
        const projectDrifts: Record<string, WorkspaceNodeDriftInfo> = {};
        const cleanNodes = project.nodes
          .slice()
          .sort(compareById)
          .map((node) => {
            if (node.claim) {
              projectClaims[node.id] = node.claim;
            }
            if (node.drift) {
              projectDrifts[node.id] = node.drift;
            }
            const { claim: _ignoredClaim, drift: _ignoredDrift, ...cleanNode } = node;
            return cleanNode as WorkspaceNode;
          });
        if (Object.keys(projectClaims).length > 0) {
          runtimeDoc.claims[project.id] = projectClaims;
        }
        if (Object.keys(projectDrifts).length > 0) {
          if (!runtimeDoc.drifts) runtimeDoc.drifts = {};
          runtimeDoc.drifts[project.id] = projectDrifts;
        }
        runtimeDoc.autopilotStates[project.id] =
          project.autopilotState === 'paused' ? 'paused' : 'running';

        const { autopilotState: _ignoredAp, workspacePath: _ignoredWp, ...cleanProject } = project;
        return {
          ...cleanProject,
          nodes: cleanNodes,
          edges: project.edges.slice().sort(compareById),
          groups: (project.groups || []).slice().sort(compareById),
          proposals: (project.proposals || []).slice().sort(compareById),
        };
      });

    const planSerialized = stableStringify({ version: 1, updatedAt: now, projects: cleanProjects });
    const runtimeSerialized = stableStringify(runtimeDoc);
    lastContentHash = sha256(`${planSerialized}\0${runtimeSerialized}`);
    atomicWriteText(storePath, planSerialized);
    atomicWriteText(getRuntimeLocalPath(storePath), runtimeSerialized);

    if (workspacePath) {
      withIndexDb((db) => {
        db.registerWorkspace({
          workspacePath,
          storePath,
          name: doc.projects[0]?.name || path.basename(workspacePath),
          lastOpenedAt: now,
        });
      });
    }
    return doc;
  }

  const serialized = stableStringify({
    version: 1,
    updatedAt: now,
    projects: doc.projects.slice().sort(compareById).map((project) => ({
      ...project,
      nodes: project.nodes.slice().sort(compareById),
      edges: project.edges.slice().sort(compareById),
      groups: (project.groups || []).slice().sort(compareById),
      proposals: (project.proposals || []).slice().sort(compareById),
    })),
  });
  lastContentHash = sha256(`${serialized}\0`);
  atomicWriteText(storePath, serialized);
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
        linkedFiles: Array.isArray(op.linkedFiles)
          ? op.linkedFiles.filter((f: unknown) => typeof f === 'string' && f.trim())
          : undefined,
        groupId: typeof op.groupId === 'string' && op.groupId.trim() ? op.groupId.trim() : undefined,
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
      if (Array.isArray(op.linkedFiles)) {
        node.linkedFiles = op.linkedFiles.filter((f: unknown) => typeof f === 'string' && f.trim());
      }
      if (op.groupId !== undefined) {
        node.groupId =
          op.groupId === null ? undefined : typeof op.groupId === 'string' && op.groupId.trim() ? op.groupId.trim() : undefined;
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

const isClaimActive = (claim?: WorkspaceTaskClaim, now = Date.now()): boolean =>
  Boolean(claim && (!claim.expiresAt || claim.expiresAt > now));

const computeWaves = (nodes: WorkspaceNode[], edges: WorkspaceEdge[]) => {
  if (nodes.length === 0) return { waves: [], currentWave: 0 };
  const nodeIds = new Set(nodes.map((n) => n.id));
  const incomingCount = new Map<string, number>();
  const outgoing = new Map<string, string[]>();
  const depth = new Map<string, number>();

  for (const node of nodes) {
    incomingCount.set(node.id, 0);
    outgoing.set(node.id, []);
    depth.set(node.id, 0);
  }
  for (const edge of edges) {
    if (!nodeIds.has(edge.sourceId) || !nodeIds.has(edge.targetId) || edge.sourceId === edge.targetId) {
      continue;
    }
    const out = outgoing.get(edge.sourceId);
    if (out) out.push(edge.targetId);
    incomingCount.set(edge.targetId, (incomingCount.get(edge.targetId) ?? 0) + 1);
  }
  const queue: string[] = [];
  for (const [id, count] of incomingCount.entries()) {
    if (count === 0) queue.push(id);
  }
  const visited = new Set<string>();
  let head = 0;
  while (head < queue.length) {
    const id = queue[head];
    head += 1;
    if (!id) continue;
    visited.add(id);
    const currentDepth = depth.get(id) ?? 0;
    for (const next of outgoing.get(id) ?? []) {
      if (currentDepth + 1 > (depth.get(next) ?? 0)) {
        depth.set(next, currentDepth + 1);
      }
      const nextCount = (incomingCount.get(next) ?? 1) - 1;
      incomingCount.set(next, nextCount);
      if (nextCount === 0) queue.push(next);
    }
  }
  if (visited.size < nodes.length) {
    const maxAssigned = Math.max(0, ...Array.from(visited).map((id) => depth.get(id) ?? 0));
    const fallbackWave = visited.size > 0 ? maxAssigned + 1 : 0;
    for (const node of nodes) {
      if (!visited.has(node.id)) depth.set(node.id, fallbackWave);
    }
  }
  const buckets = new Map<number, WorkspaceNode[]>();
  for (const node of nodes) {
    const idx = depth.get(node.id) ?? 0;
    const list = buckets.get(idx) ?? [];
    list.push(node);
    buckets.set(idx, list);
  }
  const waves = Array.from(buckets.keys())
    .sort((a, b) => a - b)
    .map((key, idx) => {
      const bucket = (buckets.get(key) ?? []).slice().sort((a, b) => a.title.localeCompare(b.title));
      let todo = 0;
      let inProgress = 0;
      let done = 0;
      let blocked = 0;
      for (const n of bucket) {
        if (n.status === 'In Progress') inProgress += 1;
        else if (n.status === 'Done') done += 1;
        else if (n.status === 'Blocked') blocked += 1;
        else todo += 1;
      }
      return {
        wave: idx + 1,
        total: bucket.length,
        done,
        inProgress,
        blocked,
        todo,
        nodeIds: bucket.map((n) => n.id),
        nodes: bucket.map((n) => ({
          id: n.id,
          title: n.title,
          status: n.status,
          claim: n.claim,
          groupId: n.groupId,
          verificationStatus: n.verification?.status,
        })),
      };
    });
  const activeWave = waves.find((w) => w.done < w.total);
  const currentWave = activeWave ? activeWave.wave : waves[waves.length - 1]?.wave ?? 0;
  return { waves, currentWave };
};

export const workspaceStore = {
  getStorePath,
  resetActiveStorePathOverride,

  setActiveStorePath(nextStorePath: string): { storePath: string; updatedAt: number; projectCount: number } {
    const resolved = path.resolve(nextStorePath.trim());
    activeStorePathOverride = resolved;
    lastContentHash = '';
    if (activeWatchCleanup) {
      activeWatchCleanup();
      activeWatchCleanup = null;
    }
    if (activeWatchCallback) {
      activeWatchCleanup = workspaceStore.startWatching(activeWatchCallback);
    }
    const { doc } = readRaw();
    const workspaceRoot = getWorkspaceRootFromStorePath(resolved);
    if (workspaceRoot && doc.projects.length > 0) {
      withIndexDb((db) => {
        db.registerWorkspace({
          workspacePath: workspaceRoot,
          storePath: resolved,
          name: doc.projects[0]?.name || path.basename(workspaceRoot),
          lastOpenedAt: Date.now(),
        });
      });
    }
    return {
      storePath: resolved,
      updatedAt: doc.updatedAt,
      projectCount: doc.projects.length,
    };
  },

  readStore(): WorkspaceStoreDocument {
    return readRaw().doc;
  },

  listProjects(): { storePath: string; updatedAt: number; projects: WorkspaceProjectSummary[] } {
    const { doc } = readRaw();
    const storePath = getStorePath();
    const workspacePath = getWorkspaceRootFromStorePath(storePath);
    return {
      storePath,
      updatedAt: doc.updatedAt,
      projects: doc.projects.map((p) => summarize(p, workspacePath)),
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
        groups: [],
        autopilotState: 'running',
        workspacePath: getWorkspaceRootFromStorePath(getStorePath()),
      };
      doc.projects.push(record);
      writeDoc(doc);
      return { project: summarize(record, record.workspacePath), updatedAt: doc.updatedAt };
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
    edges: WorkspaceEdge[],
    groups?: WorkspaceNodeGroup[]
  ): { project: WorkspaceProjectSummary; updatedAt: number } | null {
    return withStoreLock(() => {
      const { doc } = readRaw();
      const project = doc.projects.find((p) => p.id === projectId);
      if (!project) return null;

      project.nodes = Array.isArray(nodes) ? nodes : [];
      project.edges = Array.isArray(edges) ? edges : [];
      if (Array.isArray(groups)) {
        project.groups = groups;
      }
      project.updatedAt = Date.now();
      writeDoc(doc);
      return { project: summarize(project, getWorkspaceRootFromStorePath(getStorePath())), updatedAt: doc.updatedAt };
    });
  },

  applyDriftResults(
    projectId: string,
    results: Array<{ nodeId: string; drift: WorkspaceNodeDriftInfo }>
  ): { nodes: WorkspaceNode[]; updatedAt: number } | null {
    return withStoreLock(() => {
      const { doc } = readRaw();
      const project = doc.projects.find((p) => p.id === projectId);
      if (!project) return null;
      const driftMap = new Map(results.map((r) => [r.nodeId, r.drift]));
      let changed = false;
      for (const node of project.nodes) {
        const nextDrift = driftMap.get(node.id);
        if (nextDrift) {
          node.drift = nextDrift;
          changed = true;
        }
      }
      if (changed) {
        project.updatedAt = Date.now();
        writeDoc(doc);
      }
      return { nodes: project.nodes, updatedAt: doc.updatedAt };
    });
  },

  applyVerificationResult(
    projectId: string,
    nodeId: string,
    verification: WorkspaceVerificationRecord
  ): { node: WorkspaceNode; updatedAt: number } | null {
    return withStoreLock(() => {
      const { doc } = readRaw();
      const project = doc.projects.find((p) => p.id === projectId);
      if (!project) return null;
      const node = project.nodes.find((n) => n.id === nodeId);
      if (!node) return null;
      node.verification = verification;
      project.updatedAt = Date.now();
      writeDoc(doc);
      return { node, updatedAt: doc.updatedAt };
    });
  },

  setAutopilotState(
    projectId: string,
    state: WorkspaceAutopilotState,
    actor = 'ui',
    reason?: string
  ): { projectId: string; autopilotState: WorkspaceAutopilotState; updatedAt: number } | null {
    return withStoreLock(() => {
      const { doc } = readRaw();
      const project = doc.projects.find((p) => p.id === projectId);
      if (!project) return null;
      const nextState: WorkspaceAutopilotState = state === 'paused' ? 'paused' : 'running';
      project.autopilotState = nextState;
      project.updatedAt = Date.now();
      writeDoc(doc);
      withIndexDb((db) => {
        db.logActivity({
          projectId,
          type: 'autopilot_changed',
          actor,
          message: `Autopilot set to ${nextState}${reason?.trim() ? `: ${reason.trim()}` : ''}`,
          metadata: { autopilotState: nextState },
        });
      });
      return { projectId, autopilotState: nextState, updatedAt: project.updatedAt };
    });
  },

  getMissionState(
    projectId: string,
    options: { activityLimit?: number; commandStatus?: 'pending' | 'acked' | 'all' } = {}
  ) {
    const project = this.getProject(projectId);
    if (!project) return null;
    const now = Date.now();
    const { waves, currentWave } = computeWaves(project.nodes, project.edges);
    const nodeById = new Map(project.nodes.map((n) => [n.id, n]));
    const ready: WorkspaceNode[] = [];
    const expiredClaims: WorkspaceNode[] = [];

    for (const node of project.nodes) {
      const hasClaim = Boolean(node.claim);
      const active = isClaimActive(node.claim, now);
      if (hasClaim && active) continue;
      if (hasClaim && !active && node.status !== 'Done') expiredClaims.push(node);
      if (node.status === 'To Do') {
        const incoming = project.edges.filter((e) => e.targetId === node.id);
        const depsDone = incoming.every((e) => {
          const up = nodeById.get(e.sourceId);
          return !up || up.status === 'Done';
        });
        if (depsDone) ready.push(node);
      }
    }

    const activeClaims = project.nodes
      .filter((n) => isClaimActive(n.claim, now))
      .map((n) => ({ nodeId: n.id, title: n.title, claim: n.claim! }));
    const pendingProposals = (project.proposals || []).filter((p) => p.status === 'pending');
    const { recentActivity, commands } = withIndexDb((db) => ({
      recentActivity: db.listActivity(projectId, { limit: options.activityLimit ?? 40 }),
      commands: db.pollCommands(projectId, { status: options.commandStatus ?? 'pending', limit: 50 }),
    }));

    return {
      project: summarize(project, getWorkspaceRootFromStorePath(getStorePath())),
      autopilotState: project.autopilotState === 'paused' ? 'paused' : 'running',
      waves,
      currentWave,
      readySummary: {
        ready,
        claimed: project.nodes.filter((n) => isClaimActive(n.claim, now)),
        expiredClaims,
        inProgress: project.nodes.filter((n) => n.status === 'In Progress'),
        blocked: project.nodes.filter((n) => n.status === 'Blocked'),
        doneCount: project.nodes.filter((n) => n.status === 'Done').length,
        totalCount: project.nodes.length,
      },
      activeClaims,
      pendingProposals,
      groups: project.groups || [],
      recentActivity,
      commands,
    };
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
    activeWatchCallback = onChange;
    const storePath = getStorePath();
    const dir = path.dirname(storePath);
    const targetFile = path.basename(storePath);
    const runtimeFile = isRepoLocalStorePath(storePath) ? path.basename(getRuntimeLocalPath(storePath)) : null;
    fs.mkdirSync(dir, { recursive: true });

    lastContentHash = readRaw().combinedHash;

    let timer: NodeJS.Timeout | null = null;
    const watcher = fs.watch(dir, (_eventType, filename) => {
      const name = filename ? filename.toString() : '';
      if (name && name !== targetFile && name !== runtimeFile) return;
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => {
        timer = null;
        try {
          if (!fs.existsSync(storePath)) return;
          const { raw, combinedHash, doc } = readRaw();
          if (!raw.trim()) return;
          if (combinedHash === lastContentHash) return;
          lastContentHash = combinedHash;
          onChange({
            updatedAt: doc.updatedAt,
            projectIds: doc.projects.map((p) => p.id),
          });
        } catch {
          // ignore transient read errors during atomic writes
        }
      }, 150);
    });

    const cleanup = () => {
      if (timer) clearTimeout(timer);
      watcher.close();
      if (activeWatchCleanup === cleanup) {
        activeWatchCleanup = null;
      }
    };
    activeWatchCleanup = cleanup;
    return cleanup;
  },
};
