import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { autoLayoutNodes, recomputeEdgeHandles } from './layout.js';
import { generatePlanMarkdown, parseMarkdownToGraph } from './markdown.js';
import { resolveIndexDbPath, withIndexDb } from './indexDb.js';
import {
  CodebaseScanResult,
  ProjectDriftReport,
  checkProjectDrift,
  scanCodebase as runCodebaseScan,
} from './repoGrounder.js';
import {
  AcceptanceCriterion,
  ActivityEvent,
  AutopilotState,
  EdgeData,
  GRID_SIZE,
  HandlePosition,
  NODE_HEIGHT,
  NODE_WIDTH,
  NodeData,
  NodeDriftInfo,
  NodeGroup,
  NodeStatus,
  PlanProposal,
  ProjectRecord,
  ProjectSummary,
  RuntimeLocalDocument,
  SpecCategory,
  StoreDocument,
  TaskClaim,
  TeamMember,
  UiCommand,
  VerificationRecord,
  countStatuses,
  getSpecCategory,
  isClaimActive,
  isSafeHttpUrl,
} from './types.js';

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

const emptyRuntimeDoc = (): RuntimeLocalDocument => ({
  version: 1,
  updatedAt: Date.now(),
  claims: {},
  autopilotStates: {},
  drifts: {},
});

const ensureRepoGitignore = (storePath: string): void => {
  const gitignorePath = getRepoGitignorePath(storePath);
  const existing = fs.existsSync(gitignorePath) ? fs.readFileSync(gitignorePath, 'utf8') : '';
  const lines = existing
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  const existingSet = new Set(lines);
  let changed = !fs.existsSync(gitignorePath);
  for (const entry of REPO_GITIGNORE_ENTRIES) {
    if (!existingSet.has(entry)) {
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
        // ignore cleanup errors
      }
    }
    throw error;
  }
};

export interface MissionWaveSummary {
  wave: number;
  total: number;
  done: number;
  inProgress: number;
  blocked: number;
  todo: number;
  nodeIds: string[];
  nodes: Array<{
    id: string;
    title: string;
    status: NodeStatus;
    claim?: TaskClaim;
    groupId?: string;
    verificationStatus?: VerificationRecord['status'];
  }>;
}

export const computeProjectWaves = (
  nodes: NodeData[],
  edges: EdgeData[]
): { waves: MissionWaveSummary[]; currentWave: number } => {
  if (nodes.length === 0) {
    return { waves: [], currentWave: 0 };
  }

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
    outgoing.get(edge.sourceId)!.push(edge.targetId);
    incomingCount.set(edge.targetId, (incomingCount.get(edge.targetId) ?? 0) + 1);
  }

  const queue: string[] = [];
  for (const [id, count] of incomingCount.entries()) {
    if (count === 0) queue.push(id);
  }

  const visited = new Set<string>();
  let head = 0;
  while (head < queue.length) {
    const id = queue[head]!;
    head += 1;
    visited.add(id);
    const currentDepth = depth.get(id) ?? 0;
    for (const next of outgoing.get(id) ?? []) {
      if (currentDepth + 1 > (depth.get(next) ?? 0)) {
        depth.set(next, currentDepth + 1);
      }
      const nextCount = (incomingCount.get(next) ?? 1) - 1;
      incomingCount.set(next, nextCount);
      if (nextCount === 0) {
        queue.push(next);
      }
    }
  }

  if (visited.size < nodes.length) {
    const maxAssigned = Math.max(0, ...Array.from(visited).map((id) => depth.get(id) ?? 0));
    const fallbackWave = visited.size > 0 ? maxAssigned + 1 : 0;
    for (const node of nodes) {
      if (!visited.has(node.id)) {
        depth.set(node.id, fallbackWave);
      }
    }
  }

  const buckets = new Map<number, NodeData[]>();
  for (const node of nodes) {
    const waveIdx = depth.get(node.id) ?? 0;
    const list = buckets.get(waveIdx) ?? [];
    list.push(node);
    buckets.set(waveIdx, list);
  }

  const sortedWaveKeys = Array.from(buckets.keys()).sort((a, b) => a - b);
  const waves: MissionWaveSummary[] = sortedWaveKeys.map((waveKey, idx) => {
    const bucket = (buckets.get(waveKey) ?? []).slice().sort((a, b) => a.title.localeCompare(b.title));
    const counts = countStatuses(bucket);
    return {
      wave: idx + 1,
      total: bucket.length,
      done: counts.done,
      inProgress: counts.inProgress,
      blocked: counts.blocked,
      todo: counts.todo,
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

const LOCK_MAX_RETRIES = 80;
const LOCK_RETRY_MS = 20;
const LOCK_STALE_MS = 10_000;
const sleepArray = new Int32Array(new SharedArrayBuffer(4));

const sleepSync = (ms: number): void => {
  Atomics.wait(sleepArray, 0, 0, ms);
};

export const resolveStorePath = (workspacePath?: string): string => {
  if (workspacePath && workspacePath.trim().length > 0) {
    return path.join(path.resolve(workspacePath.trim()), '.cognicraft', 'plan.json');
  }
  if (process.env.COGNICRAFT_STORE_PATH && process.env.COGNICRAFT_STORE_PATH.trim().length > 0) {
    return path.resolve(process.env.COGNICRAFT_STORE_PATH.trim());
  }
  return path.join(os.homedir(), '.cognicraft', 'store.json');
};

const emptyStore = (): StoreDocument => ({
  version: 1,
  updatedAt: Date.now(),
  projects: [],
});

const sanitizeTags = (tags?: string[]): string[] => {
  if (!Array.isArray(tags)) return [];
  const seen = new Set<string>();
  const result: string[] = [];
  for (const raw of tags) {
    const t = typeof raw === 'string' ? raw.trim() : '';
    if (!t || seen.has(t.toLowerCase())) continue;
    seen.add(t.toLowerCase());
    result.push(t);
  }
  return result;
};

const sanitizeStringList = (items?: string[]): string[] => {
  if (!Array.isArray(items)) return [];
  const seen = new Set<string>();
  const result: string[] = [];
  for (const raw of items) {
    const val = typeof raw === 'string' ? raw.trim() : '';
    if (!val || seen.has(val)) continue;
    seen.add(val);
    result.push(val);
  }
  return result;
};

const assertSafeUrlOrUndefined = (value: string | undefined | null, label: string): string | undefined => {
  if (value === undefined || value === null) return undefined;
  const trimmed = value.trim();
  if (!trimmed) return undefined;
  if (!isSafeHttpUrl(trimmed)) {
    throw new Error(`Invalid ${label}: must be an http:// or https:// URL`);
  }
  return trimmed;
};

export type AcceptanceCriterionInput = string | { id?: string; text: string; done?: boolean };

const normalizeCriteria = (items?: AcceptanceCriterionInput[]): AcceptanceCriterion[] => {
  if (!Array.isArray(items)) return [];
  const result: AcceptanceCriterion[] = [];
  for (const item of items) {
    if (typeof item === 'string') {
      const text = item.trim();
      if (!text) continue;
      result.push({ id: crypto.randomUUID(), text, done: false });
    } else if (item && typeof item.text === 'string' && item.text.trim()) {
      result.push({
        id: item.id?.trim() || crypto.randomUUID(),
        text: item.text.trim(),
        done: Boolean(item.done),
      });
    }
  }
  return result;
};

const sanitizeClaim = (claim?: Partial<TaskClaim> | null): TaskClaim | undefined => {
  if (!claim || !claim.agentId || !claim.agentId.trim()) return undefined;
  const prUrl = assertSafeUrlOrUndefined(claim.prUrl, 'claim.prUrl');
  return {
    agentId: claim.agentId.trim(),
    claimedAt: typeof claim.claimedAt === 'number' ? claim.claimedAt : Date.now(),
    expiresAt: typeof claim.expiresAt === 'number' ? claim.expiresAt : undefined,
    threadId: claim.threadId?.trim() || undefined,
    branch: claim.branch?.trim() || undefined,
    prUrl,
  };
};

const sanitizeVerification = (
  record?: Partial<VerificationRecord> | null
): VerificationRecord | undefined => {
  if (!record || !record.status) return undefined;
  const status =
    record.status === 'passed' || record.status === 'failed' ? record.status : 'unverified';
  return {
    status,
    summary: record.summary?.trim() || undefined,
    command: record.command?.trim() || undefined,
    verifiedBy: record.verifiedBy?.trim() || undefined,
    verifiedAt: typeof record.verifiedAt === 'number' ? record.verifiedAt : Date.now(),
    filesTouched: sanitizeStringList(record.filesTouched),
  };
};

const normalizeTeamMembers = (teamMembers?: TeamMember[]): TeamMember[] => {
  if (!Array.isArray(teamMembers)) return [];
  const seen = new Map<string, TeamMember>();
  for (const m of teamMembers) {
    const username = m?.username?.trim();
    if (!username) continue;
    seen.set(username, {
      username,
      role: m.role === 'viewer' ? 'viewer' : 'editor',
    });
  }
  return Array.from(seen.values());
};

const summarizeProject = (project: ProjectRecord, workspacePath?: string): ProjectSummary => ({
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
  statusCounts: countStatuses(project.nodes),
});

const nextNodePosition = (nodes: NodeData[]): { x: number; y: number } => {
  if (nodes.length === 0) {
    return { x: GRID_SIZE * 2, y: GRID_SIZE * 2 };
  }
  const latest = nodes.reduce(
    (best, current) =>
      current.y > best.y || (current.y === best.y && current.x > best.x) ? current : best,
    nodes[0]
  );
  const rawX = latest.x + (latest.width || NODE_WIDTH) + GRID_SIZE * 2;
  if (rawX > 1000) {
    return {
      x: GRID_SIZE * 2,
      y: Math.round((latest.y + (latest.height || NODE_HEIGHT) + GRID_SIZE * 3) / GRID_SIZE) * GRID_SIZE,
    };
  }
  return {
    x: Math.round(rawX / GRID_SIZE) * GRID_SIZE,
    y: Math.round(latest.y / GRID_SIZE) * GRID_SIZE,
  };
};

export interface CreateNodeInput {
  id?: string;
  title: string;
  description?: string;
  status?: NodeStatus;
  x?: number;
  y?: number;
  width?: number;
  height?: number;
  tags?: string[];
  iconId?: string;
  githubIssueUrl?: string;
  claim?: Partial<TaskClaim>;
  acceptanceCriteria?: AcceptanceCriterionInput[];
  verification?: Partial<VerificationRecord>;
  linkedFiles?: string[];
  groupId?: string | null;
}

export interface UpdateNodeInput {
  title?: string;
  description?: string;
  status?: NodeStatus;
  x?: number;
  y?: number;
  width?: number;
  height?: number;
  tags?: string[];
  iconId?: string;
  githubIssueUrl?: string | null;
  claim?: Partial<TaskClaim> | null;
  acceptanceCriteria?: AcceptanceCriterionInput[];
  verification?: Partial<VerificationRecord> | null;
  linkedFiles?: string[];
  groupId?: string | null;
}

export interface SubtaskInput {
  title: string;
  description?: string;
  status?: NodeStatus;
  tags?: string[];
  iconId?: string;
  githubIssueUrl?: string;
  acceptanceCriteria?: AcceptanceCriterionInput[];
  ref?: string;
}

export type BulkOperation =
  | ({ type: 'CREATE_NODE'; ref?: string } & CreateNodeInput)
  | ({ type: 'UPDATE_NODE'; nodeId?: string; targetRef?: string } & UpdateNodeInput)
  | { type: 'DELETE_NODE'; nodeId?: string; targetRef?: string }
  | {
      type: 'CREATE_EDGE';
      sourceNodeId?: string;
      targetNodeId?: string;
      sourceRef?: string;
      targetRef?: string;
      sourceHandle?: HandlePosition;
      targetHandle?: HandlePosition;
    }
  | { type: 'DELETE_EDGE'; edgeId?: string; sourceNodeId?: string; targetNodeId?: string }
  | {
      type: 'CREATE_SUBTASKS';
      parentNodeId?: string;
      parentNodeTitle?: string;
      parentRef?: string;
      subtasks: SubtaskInput[];
    };

export class CogniCraftStore {
  public readonly storePath: string;
  public readonly indexDbPath: string;
  public readonly isRepoLocal: boolean;
  public readonly workspacePath?: string;

  constructor(storePath?: string, indexDbPath?: string) {
    this.storePath = storePath ? path.resolve(storePath) : resolveStorePath();
    this.indexDbPath = resolveIndexDbPath(indexDbPath);
    this.isRepoLocal = isRepoLocalStorePath(this.storePath);
    this.workspacePath = getWorkspaceRootFromStorePath(this.storePath);
  }

  private recordActivity(input: {
    projectId: string;
    type: string;
    actor: string;
    message: string;
    nodeId?: string;
    metadata?: Record<string, any>;
  }): ActivityEvent {
    return withIndexDb((db) => db.logActivity(input), this.indexDbPath);
  }

  private syncWorkspaceRegistration(doc: StoreDocument): void {
    if (!this.isRepoLocal || !this.workspacePath) return;
    const primaryName = doc.projects[0]?.name || path.basename(this.workspacePath);
    withIndexDb(
      (db) =>
        db.registerWorkspace({
          workspacePath: this.workspacePath!,
          storePath: this.storePath,
          name: primaryName,
          lastOpenedAt: Date.now(),
        }),
      this.indexDbPath
    );
  }

  private readRuntimeLocal(): RuntimeLocalDocument {
    const runtimePath = getRuntimeLocalPath(this.storePath);
    if (!fs.existsSync(runtimePath)) {
      return emptyRuntimeDoc();
    }
    try {
      const raw = fs.readFileSync(runtimePath, 'utf8');
      if (!raw.trim()) return emptyRuntimeDoc();
      const parsed = JSON.parse(raw) as Partial<RuntimeLocalDocument>;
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
      return emptyRuntimeDoc();
    }
  }

  private withStoreLock<T>(fn: () => T): T {
    const dir = path.dirname(this.storePath);
    fs.mkdirSync(dir, { recursive: true });
    const lockPath = `${this.storePath}.lock`;
    let acquired = false;

    for (let attempt = 0; attempt < LOCK_MAX_RETRIES; attempt += 1) {
      try {
        const fd = fs.openSync(lockPath, 'wx');
        fs.closeSync(fd);
        acquired = true;
        break;
      } catch (err: any) {
        if (err?.code !== 'EEXIST') {
          throw err;
        }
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
      throw new Error(`Timed out waiting for store lock: ${lockPath}`);
    }

    try {
      return fn();
    } finally {
      try {
        fs.unlinkSync(lockPath);
      } catch {
        // ignore if already removed
      }
    }
  }

  private read(): StoreDocument {
    if (!fs.existsSync(this.storePath)) {
      return emptyStore();
    }
    const raw = fs.readFileSync(this.storePath, 'utf8');
    if (!raw.trim()) {
      return emptyStore();
    }
    const parsed = JSON.parse(raw) as Partial<StoreDocument>;
    if (!parsed || !Array.isArray(parsed.projects)) {
      return emptyStore();
    }
    const runtime = this.isRepoLocal ? this.readRuntimeLocal() : null;
    return {
      version: 1,
      updatedAt: typeof parsed.updatedAt === 'number' ? parsed.updatedAt : Date.now(),
      projects: parsed.projects.map((p) => {
        const projectClaims = runtime?.claims?.[p.id];
        const projectDrifts = runtime?.drifts?.[p.id];
        const runtimeAutopilot = runtime?.autopilotStates?.[p.id];
        const nodes = (Array.isArray(p.nodes) ? p.nodes : []).map((node) => {
          if (runtime) {
            const localClaim = projectClaims?.[node.id];
            const localDrift = projectDrifts?.[node.id];
            if (localClaim || localDrift) {
              return {
                ...node,
                ...(localClaim ? { claim: localClaim } : {}),
                ...(localDrift ? { drift: localDrift } : {}),
              };
            }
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
          workspacePath: this.workspacePath || p.workspacePath,
        };
      }),
    };
  }

  private write(doc: StoreDocument): void {
    const now = Date.now();
    doc.updatedAt = now;

    if (this.isRepoLocal) {
      ensureRepoGitignore(this.storePath);
      const runtimeDoc: RuntimeLocalDocument = {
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
          const projectClaims: Record<string, TaskClaim> = {};
          const projectDrifts: Record<string, NodeDriftInfo> = {};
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
              return cleanNode as NodeData;
            });

          if (Object.keys(projectClaims).length > 0) {
            runtimeDoc.claims[project.id] = projectClaims;
          }
          if (Object.keys(projectDrifts).length > 0) {
            runtimeDoc.drifts![project.id] = projectDrifts;
          }
          runtimeDoc.autopilotStates[project.id] =
            project.autopilotState === 'paused' ? 'paused' : 'running';

          const { autopilotState: _ignoredAutopilot, workspacePath: _ignoredWp, ...cleanProject } = project;
          return {
            ...cleanProject,
            nodes: cleanNodes,
            edges: project.edges.slice().sort(compareById),
            groups: (project.groups || []).slice().sort(compareById),
            proposals: (project.proposals || []).slice().sort(compareById),
          };
        });

      const planDoc: StoreDocument = {
        version: 1,
        updatedAt: now,
        projects: cleanProjects,
      };
      atomicWriteText(this.storePath, stableStringify(planDoc));
      atomicWriteText(getRuntimeLocalPath(this.storePath), stableStringify(runtimeDoc));
      this.syncWorkspaceRegistration(doc);
      return;
    }

    const sortedDoc: StoreDocument = {
      version: 1,
      updatedAt: now,
      projects: doc.projects.slice().sort(compareById).map((project) => ({
        ...project,
        nodes: project.nodes.slice().sort(compareById),
        edges: project.edges.slice().sort(compareById),
        groups: (project.groups || []).slice().sort(compareById),
        proposals: (project.proposals || []).slice().sort(compareById),
      })),
    };
    atomicWriteText(this.storePath, stableStringify(sortedDoc));
  }

  private findProjectOrThrow(doc: StoreDocument, projectId: string): ProjectRecord {
    const project = doc.projects.find((p) => p.id === projectId);
    if (!project) {
      throw new Error(`Project not found: ${projectId}`);
    }
    return project;
  }

  public listProjects(): { storePath: string; updatedAt: number; projects: ProjectSummary[] } {
    const doc = this.read();
    return {
      storePath: this.storePath,
      updatedAt: doc.updatedAt,
      projects: doc.projects.map((p) => summarizeProject(p, this.workspacePath)),
    };
  }

  public getProject(projectId: string): ProjectSummary {
    const doc = this.read();
    return summarizeProject(this.findProjectOrThrow(doc, projectId), this.workspacePath);
  }

  public createProject(input: {
    id?: string;
    name: string;
    githubRepoUrl?: string;
    teamMembers?: TeamMember[];
    ownerUsername?: string;
  }): ProjectSummary {
    return this.withStoreLock(() => {
      const name = input.name?.trim();
      if (!name) throw new Error('Project name is required');
      const githubRepoUrl = assertSafeUrlOrUndefined(input.githubRepoUrl, 'githubRepoUrl');
      const teamMembers = normalizeTeamMembers(input.teamMembers);
      const now = Date.now();

      const doc = this.read();
      const project: ProjectRecord = {
        id: input.id?.trim() || crypto.randomUUID(),
        name,
        ownerUsername: input.ownerUsername?.trim() || 't3-agent',
        createdAt: now,
        updatedAt: now,
        githubRepoUrl,
        teamMembers,
        teamMemberUsernames: teamMembers.map((m) => m.username),
        nodes: [],
        edges: [],
        proposals: [],
        groups: [],
        autopilotState: 'running',
        workspacePath: this.workspacePath,
      };
      doc.projects.push(project);
      this.write(doc);
      this.recordActivity({
        projectId: project.id,
        type: 'project_created',
        actor: project.ownerUsername,
        message: `Created project "${project.name}"`,
      });
      return summarizeProject(project, this.workspacePath);
    });
  }

  public updateProject(
    projectId: string,
    updates: {
      name?: string;
      githubRepoUrl?: string | null;
      teamMembers?: TeamMember[];
    }
  ): ProjectSummary {
    return this.withStoreLock(() => {
      const doc = this.read();
      const project = this.findProjectOrThrow(doc, projectId);
      if (updates.name !== undefined) {
        const name = updates.name.trim();
        if (!name) throw new Error('Project name cannot be empty');
        project.name = name;
      }
      if (updates.githubRepoUrl !== undefined) {
        project.githubRepoUrl =
          updates.githubRepoUrl === null
            ? undefined
            : assertSafeUrlOrUndefined(updates.githubRepoUrl, 'githubRepoUrl');
      }
      if (updates.teamMembers !== undefined) {
        const normalized = normalizeTeamMembers(updates.teamMembers);
        project.teamMembers = normalized;
        project.teamMemberUsernames = normalized.map((m) => m.username);
      }
      project.updatedAt = Date.now();
      this.write(doc);
      this.recordActivity({
        projectId: project.id,
        type: 'project_updated',
        actor: 'agent',
        message: `Updated project "${project.name}"`,
      });
      return summarizeProject(project, this.workspacePath);
    });
  }

  public deleteProject(projectId: string): { deleted: boolean; projectId: string } {
    return this.withStoreLock(() => {
      const doc = this.read();
      const idx = doc.projects.findIndex((p) => p.id === projectId);
      if (idx === -1) {
        throw new Error(`Project not found: ${projectId}`);
      }
      const [removed] = doc.projects.splice(idx, 1);
      this.write(doc);
      this.recordActivity({
        projectId,
        type: 'project_deleted',
        actor: 'agent',
        message: `Deleted project "${removed?.name || projectId}"`,
      });
      return { deleted: true, projectId };
    });
  }

  public getCanvas(projectId: string): {
    storePath: string;
    project: ProjectSummary;
    nodes: NodeData[];
    edges: EdgeData[];
    groups: NodeGroup[];
    proposals: PlanProposal[];
    autopilotState: AutopilotState;
    stats: { nodeCount: number; edgeCount: number; groupCount: number; statusCounts: ReturnType<typeof countStatuses> };
  } {
    const doc = this.read();
    const project = this.findProjectOrThrow(doc, projectId);
    const groups = project.groups || [];
    const autopilotState: AutopilotState = project.autopilotState === 'paused' ? 'paused' : 'running';
    return {
      storePath: this.storePath,
      project: summarizeProject(project, this.workspacePath),
      nodes: project.nodes,
      edges: project.edges,
      groups,
      proposals: project.proposals || [],
      autopilotState,
      stats: {
        nodeCount: project.nodes.length,
        edgeCount: project.edges.length,
        groupCount: groups.length,
        statusCounts: countStatuses(project.nodes),
      },
    };
  }

  public getNode(
    projectId: string,
    query: { nodeId?: string; title?: string }
  ): {
    node: NodeData;
    specCategory: SpecCategory | null;
    upstreamNodes: NodeData[];
    downstreamNodes: NodeData[];
    connectedEdges: EdgeData[];
  } {
    if (!query.nodeId && !query.title) {
      throw new Error('Provide either nodeId or title');
    }
    const doc = this.read();
    const project = this.findProjectOrThrow(doc, projectId);
    const node = query.nodeId
      ? project.nodes.find((n) => n.id === query.nodeId)
      : project.nodes.find((n) => n.title.toLowerCase() === query.title!.trim().toLowerCase());
    if (!node) {
      throw new Error(`Node not found in project ${projectId}`);
    }

    const connectedEdges = project.edges.filter(
      (e) => e.sourceId === node.id || e.targetId === node.id
    );
    const upstreamIds = new Set(connectedEdges.filter((e) => e.targetId === node.id).map((e) => e.sourceId));
    const downstreamIds = new Set(connectedEdges.filter((e) => e.sourceId === node.id).map((e) => e.targetId));

    return {
      node,
      specCategory: getSpecCategory(node.title),
      upstreamNodes: project.nodes.filter((n) => upstreamIds.has(n.id)),
      downstreamNodes: project.nodes.filter((n) => downstreamIds.has(n.id)),
      connectedEdges,
    };
  }

  public searchNodes(
    projectId: string,
    filters: { query?: string; status?: NodeStatus; tag?: string; specCategory?: SpecCategory }
  ): { total: number; nodes: Array<NodeData & { specCategory: SpecCategory | null }> } {
    const doc = this.read();
    const project = this.findProjectOrThrow(doc, projectId);
    const q = filters.query?.trim().toLowerCase();
    const tagFilter = filters.tag?.trim().toLowerCase();

    const matched = project.nodes
      .filter((node) => {
        if (filters.status && node.status !== filters.status) return false;
        if (filters.specCategory && getSpecCategory(node.title) !== filters.specCategory) return false;
        if (tagFilter && !(node.tags || []).some((t) => t.toLowerCase() === tagFilter)) return false;
        if (q) {
          const hay = [
            node.title,
            node.description,
            ...(node.tags || []),
            node.claim?.agentId || '',
            node.claim?.branch || '',
          ]
            .join(' ')
            .toLowerCase();
          if (!hay.includes(q)) return false;
        }
        return true;
      })
      .map((node) => ({ ...node, specCategory: getSpecCategory(node.title) }));

    return { total: matched.length, nodes: matched };
  }

  private computeReadyTasks(project: ProjectRecord, now = Date.now()) {
    const nodeById = new Map(project.nodes.map((n) => [n.id, n]));
    const ready: NodeData[] = [];
    const claimed: NodeData[] = [];
    const expiredClaims: NodeData[] = [];

    for (const node of project.nodes) {
      const hasClaim = Boolean(node.claim);
      const activeClaim = isClaimActive(node.claim, now);

      if (hasClaim && activeClaim) {
        claimed.push(node);
        continue;
      }
      if (hasClaim && !activeClaim && node.status !== NodeStatus.Done) {
        expiredClaims.push(node);
      }

      if (node.status === NodeStatus.ToDo) {
        const incoming = project.edges.filter((e) => e.targetId === node.id);
        const depsDone = incoming.every((edge) => {
          const upstream = nodeById.get(edge.sourceId);
          return !upstream || upstream.status === NodeStatus.Done;
        });
        if (depsDone) ready.push(node);
      }
    }

    return {
      ready,
      claimed,
      expiredClaims,
      inProgress: project.nodes.filter((n) => n.status === NodeStatus.InProgress),
      blocked: project.nodes.filter((n) => n.status === NodeStatus.Blocked),
      doneCount: project.nodes.filter((n) => n.status === NodeStatus.Done).length,
      totalCount: project.nodes.length,
    };
  }

  public getReadyTasks(projectId: string) {
    const doc = this.read();
    const project = this.findProjectOrThrow(doc, projectId);
    return this.computeReadyTasks(project);
  }

  private applyCreateNode(project: ProjectRecord, input: CreateNodeInput): NodeData {
    const title = input.title?.trim();
    if (!title) throw new Error('Node title is required');
    const githubIssueUrl = assertSafeUrlOrUndefined(input.githubIssueUrl, 'githubIssueUrl');
    const pos =
      input.x !== undefined && input.y !== undefined
        ? { x: Math.round(input.x), y: Math.round(input.y) }
        : nextNodePosition(project.nodes);
    const node: NodeData = {
      id: input.id?.trim() || crypto.randomUUID(),
      title,
      description: input.description ?? '',
      status: input.status ?? NodeStatus.ToDo,
      x: pos.x,
      y: pos.y,
      width: input.width !== undefined ? Math.max(120, Math.round(input.width)) : NODE_WIDTH,
      height: input.height !== undefined ? Math.max(80, Math.round(input.height)) : NODE_HEIGHT,
      tags: sanitizeTags(input.tags),
      iconId: input.iconId?.trim() || 'github',
      githubIssueUrl,
      claim: sanitizeClaim(input.claim),
      acceptanceCriteria:
        input.acceptanceCriteria && input.acceptanceCriteria.length > 0
          ? normalizeCriteria(input.acceptanceCriteria)
          : undefined,
      verification: sanitizeVerification(input.verification),
      linkedFiles:
        input.linkedFiles && input.linkedFiles.length > 0
          ? sanitizeStringList(input.linkedFiles)
          : undefined,
      groupId: input.groupId?.trim() || undefined,
    };
    project.nodes.push(node);
    if (node.groupId && Array.isArray(project.groups)) {
      const group = project.groups.find((g) => g.id === node.groupId);
      if (group && !group.nodeIds.includes(node.id)) {
        group.nodeIds.push(node.id);
      }
    }
    return node;
  }

  private applyUpdateNode(project: ProjectRecord, nodeId: string, updates: UpdateNodeInput): NodeData {
    const node = project.nodes.find((n) => n.id === nodeId);
    if (!node) throw new Error(`Node not found: ${nodeId}`);
    if (updates.title !== undefined) {
      const title = updates.title.trim();
      if (!title) throw new Error('Node title cannot be empty');
      node.title = title;
    }
    if (updates.description !== undefined) node.description = updates.description;
    if (updates.status !== undefined) node.status = updates.status;
    if (updates.x !== undefined) node.x = Math.round(updates.x);
    if (updates.y !== undefined) node.y = Math.round(updates.y);
    if (updates.width !== undefined) node.width = Math.max(120, Math.round(updates.width));
    if (updates.height !== undefined) node.height = Math.max(80, Math.round(updates.height));
    if (updates.tags !== undefined) node.tags = sanitizeTags(updates.tags);
    if (updates.iconId !== undefined) node.iconId = updates.iconId.trim() || 'github';
    if (updates.githubIssueUrl !== undefined) {
      node.githubIssueUrl =
        updates.githubIssueUrl === null
          ? undefined
          : assertSafeUrlOrUndefined(updates.githubIssueUrl, 'githubIssueUrl');
    }
    if (updates.claim !== undefined) {
      node.claim = updates.claim === null ? undefined : sanitizeClaim(updates.claim);
    }
    if (updates.acceptanceCriteria !== undefined) {
      node.acceptanceCriteria = normalizeCriteria(updates.acceptanceCriteria);
    }
    if (updates.verification !== undefined) {
      node.verification =
        updates.verification === null ? undefined : sanitizeVerification(updates.verification);
    }
    if (updates.linkedFiles !== undefined) {
      const files = sanitizeStringList(updates.linkedFiles);
      node.linkedFiles = files.length > 0 ? files : undefined;
    }
    if (updates.groupId !== undefined) {
      const nextGroupId = updates.groupId === null ? undefined : updates.groupId.trim() || undefined;
      if (node.groupId !== nextGroupId) {
        if (node.groupId && Array.isArray(project.groups)) {
          const prevGroup = project.groups.find((g) => g.id === node.groupId);
          if (prevGroup) {
            prevGroup.nodeIds = prevGroup.nodeIds.filter((id) => id !== node.id);
          }
        }
        node.groupId = nextGroupId;
        if (nextGroupId && Array.isArray(project.groups)) {
          const nextGroup = project.groups.find((g) => g.id === nextGroupId);
          if (nextGroup && !nextGroup.nodeIds.includes(node.id)) {
            nextGroup.nodeIds.push(node.id);
          }
        }
      }
    }
    return node;
  }

  private applyDeleteNode(project: ProjectRecord, nodeId: string): { deletedNodeId: string; removedEdges: number } {
    const idx = project.nodes.findIndex((n) => n.id === nodeId);
    if (idx === -1) throw new Error(`Node not found: ${nodeId}`);
    project.nodes.splice(idx, 1);
    if (Array.isArray(project.groups)) {
      for (const group of project.groups) {
        group.nodeIds = group.nodeIds.filter((id) => id !== nodeId);
      }
    }
    const beforeEdges = project.edges.length;
    project.edges = project.edges.filter((e) => e.sourceId !== nodeId && e.targetId !== nodeId);
    return { deletedNodeId: nodeId, removedEdges: beforeEdges - project.edges.length };
  }

  private applyCreateEdge(
    project: ProjectRecord,
    input: {
      sourceNodeId: string;
      targetNodeId: string;
      sourceHandle?: HandlePosition;
      targetHandle?: HandlePosition;
    }
  ): EdgeData {
    if (input.sourceNodeId === input.targetNodeId) {
      throw new Error('Cannot create a self-loop edge');
    }
    const source = project.nodes.find((n) => n.id === input.sourceNodeId);
    const target = project.nodes.find((n) => n.id === input.targetNodeId);
    if (!source || !target) {
      throw new Error('Both sourceNodeId and targetNodeId must exist in the project');
    }
    const existing = project.edges.find(
      (e) => e.sourceId === input.sourceNodeId && e.targetId === input.targetNodeId
    );
    if (existing) {
      return existing;
    }
    const dx = target.x + (target.width || NODE_WIDTH) / 2 - (source.x + (source.width || NODE_WIDTH) / 2);
    const dy = target.y + (target.height || NODE_HEIGHT) / 2 - (source.y + (source.height || NODE_HEIGHT) / 2);
    const defaultSource: HandlePosition =
      Math.abs(dx) > Math.abs(dy) ? (dx >= 0 ? 'right' : 'left') : dy >= 0 ? 'bottom' : 'top';
    const defaultTarget: HandlePosition =
      Math.abs(dx) > Math.abs(dy) ? (dx >= 0 ? 'left' : 'right') : dy >= 0 ? 'top' : 'bottom';

    const edge: EdgeData = {
      id: crypto.randomUUID(),
      sourceId: input.sourceNodeId,
      targetId: input.targetNodeId,
      sourceHandle: input.sourceHandle || defaultSource,
      targetHandle: input.targetHandle || defaultTarget,
    };
    project.edges.push(edge);
    return edge;
  }

  private applyDeleteEdge(
    project: ProjectRecord,
    query: { edgeId?: string; sourceNodeId?: string; targetNodeId?: string }
  ): { deletedCount: number } {
    if (!query.edgeId && !(query.sourceNodeId && query.targetNodeId)) {
      throw new Error('Provide edgeId, or both sourceNodeId and targetNodeId');
    }
    const before = project.edges.length;
    project.edges = project.edges.filter((edge) => {
      if (query.edgeId) return edge.id !== query.edgeId;
      return !(edge.sourceId === query.sourceNodeId && edge.targetId === query.targetNodeId);
    });
    return { deletedCount: before - project.edges.length };
  }

  private applyCreateSubtasks(
    project: ProjectRecord,
    input: { parentNodeId?: string; parentNodeTitle?: string; subtasks: SubtaskInput[] },
    refMap?: Map<string, string>
  ): { parentNodeId: string; nodes: NodeData[]; edges: EdgeData[] } {
    const parent = input.parentNodeId
      ? project.nodes.find((n) => n.id === input.parentNodeId)
      : input.parentNodeTitle
      ? project.nodes.find((n) => n.title.toLowerCase() === input.parentNodeTitle!.trim().toLowerCase())
      : undefined;
    if (!parent) {
      throw new Error('Parent node not found');
    }
    if (!Array.isArray(input.subtasks) || input.subtasks.length === 0) {
      throw new Error('At least one subtask is required');
    }

    const existingChildren = project.edges
      .filter((e) => e.sourceId === parent.id)
      .map((e) => project.nodes.find((n) => n.id === e.targetId))
      .filter((n): n is NodeData => Boolean(n));

    const startX = Math.round((parent.x + (parent.width || NODE_WIDTH) + GRID_SIZE * 2.5) / GRID_SIZE) * GRID_SIZE;
    let nextY =
      existingChildren.length > 0
        ? Math.max(...existingChildren.map((n) => n.y + (n.height || NODE_HEIGHT))) + GRID_SIZE * 2
        : parent.y;

    const createdNodes: NodeData[] = [];
    const createdEdges: EdgeData[] = [];

    for (const sub of input.subtasks) {
      const node = this.applyCreateNode(project, {
        title: sub.title,
        description: sub.description ?? `Subtask of: ${parent.title}`,
        status: sub.status ?? NodeStatus.ToDo,
        x: startX,
        y: Math.round(nextY / GRID_SIZE) * GRID_SIZE,
        tags: sub.tags,
        iconId: sub.iconId || 'feature',
        githubIssueUrl: sub.githubIssueUrl,
        acceptanceCriteria: sub.acceptanceCriteria,
      });
      if (sub.ref && refMap) {
        refMap.set(sub.ref, node.id);
      }
      const edge = this.applyCreateEdge(project, {
        sourceNodeId: parent.id,
        targetNodeId: node.id,
        sourceHandle: 'right',
        targetHandle: 'left',
      });
      createdNodes.push(node);
      createdEdges.push(edge);
      nextY += NODE_HEIGHT + GRID_SIZE * 2;
    }

    return { parentNodeId: parent.id, nodes: createdNodes, edges: createdEdges };
  }

  private applyBulkOperations(
    project: ProjectRecord,
    operations: BulkOperation[],
    shouldAutoLayout?: boolean
  ): { appliedCount: number; refMap: Record<string, string>; nodeCount: number; edgeCount: number } {
    const refMap = new Map<string, string>();
    const resolveRef = (id?: string, ref?: string): string | undefined => {
      if (id) return id;
      if (ref) {
        const mapped = refMap.get(ref);
        if (!mapped) throw new Error(`Unknown ref alias in bulk_apply: "${ref}"`);
        return mapped;
      }
      return undefined;
    };

    for (const op of operations) {
      if (op.type === 'CREATE_NODE') {
        const node = this.applyCreateNode(project, op);
        if (op.ref) refMap.set(op.ref, node.id);
      } else if (op.type === 'UPDATE_NODE') {
        const targetId = resolveRef(op.nodeId, op.targetRef);
        if (!targetId) throw new Error('UPDATE_NODE requires nodeId or targetRef');
        this.applyUpdateNode(project, targetId, op);
      } else if (op.type === 'DELETE_NODE') {
        const targetId = resolveRef(op.nodeId, op.targetRef);
        if (!targetId) throw new Error('DELETE_NODE requires nodeId or targetRef');
        this.applyDeleteNode(project, targetId);
      } else if (op.type === 'CREATE_EDGE') {
        const sourceId = resolveRef(op.sourceNodeId, op.sourceRef);
        const targetId = resolveRef(op.targetNodeId, op.targetRef);
        if (!sourceId || !targetId) {
          throw new Error('CREATE_EDGE requires sourceNodeId/sourceRef and targetNodeId/targetRef');
        }
        this.applyCreateEdge(project, {
          sourceNodeId: sourceId,
          targetNodeId: targetId,
          sourceHandle: op.sourceHandle,
          targetHandle: op.targetHandle,
        });
      } else if (op.type === 'DELETE_EDGE') {
        this.applyDeleteEdge(project, op);
      } else if (op.type === 'CREATE_SUBTASKS') {
        const parentId = resolveRef(op.parentNodeId, op.parentRef);
        this.applyCreateSubtasks(
          project,
          {
            parentNodeId: parentId,
            parentNodeTitle: op.parentNodeTitle,
            subtasks: op.subtasks,
          },
          refMap
        );
      }
    }

    if (shouldAutoLayout) {
      project.nodes = autoLayoutNodes(project.nodes, project.edges);
      project.edges = recomputeEdgeHandles(project.nodes, project.edges);
    }

    return {
      appliedCount: operations.length,
      refMap: Object.fromEntries(refMap.entries()),
      nodeCount: project.nodes.length,
      edgeCount: project.edges.length,
    };
  }

  public createNode(projectId: string, input: CreateNodeInput): NodeData {
    return this.withStoreLock(() => {
      const doc = this.read();
      const project = this.findProjectOrThrow(doc, projectId);
      const node = this.applyCreateNode(project, input);
      project.updatedAt = Date.now();
      this.write(doc);
      return node;
    });
  }

  public updateNode(projectId: string, nodeId: string, updates: UpdateNodeInput): NodeData {
    return this.withStoreLock(() => {
      const doc = this.read();
      const project = this.findProjectOrThrow(doc, projectId);
      const node = this.applyUpdateNode(project, nodeId, updates);
      project.updatedAt = Date.now();
      this.write(doc);
      return node;
    });
  }

  public deleteNode(projectId: string, nodeId: string): { deletedNodeId: string; removedEdges: number } {
    return this.withStoreLock(() => {
      const doc = this.read();
      const project = this.findProjectOrThrow(doc, projectId);
      const result = this.applyDeleteNode(project, nodeId);
      project.updatedAt = Date.now();
      this.write(doc);
      return result;
    });
  }

  public createSubtasks(
    projectId: string,
    input: { parentNodeId?: string; parentNodeTitle?: string; subtasks: SubtaskInput[] }
  ): { parentNodeId: string; nodes: NodeData[]; edges: EdgeData[] } {
    return this.withStoreLock(() => {
      const doc = this.read();
      const project = this.findProjectOrThrow(doc, projectId);
      const result = this.applyCreateSubtasks(project, input);
      project.updatedAt = Date.now();
      this.write(doc);
      return result;
    });
  }

  public createEdge(
    projectId: string,
    input: {
      sourceNodeId: string;
      targetNodeId: string;
      sourceHandle?: HandlePosition;
      targetHandle?: HandlePosition;
    }
  ): EdgeData {
    return this.withStoreLock(() => {
      const doc = this.read();
      const project = this.findProjectOrThrow(doc, projectId);
      const edge = this.applyCreateEdge(project, input);
      project.updatedAt = Date.now();
      this.write(doc);
      return edge;
    });
  }

  public deleteEdge(
    projectId: string,
    query: { edgeId?: string; sourceNodeId?: string; targetNodeId?: string }
  ): { deletedCount: number } {
    return this.withStoreLock(() => {
      const doc = this.read();
      const project = this.findProjectOrThrow(doc, projectId);
      const result = this.applyDeleteEdge(project, query);
      project.updatedAt = Date.now();
      this.write(doc);
      return result;
    });
  }

  public bulkApply(
    projectId: string,
    input: { operations: BulkOperation[]; autoLayout?: boolean }
  ): { appliedCount: number; refMap: Record<string, string>; nodeCount: number; edgeCount: number } {
    return this.withStoreLock(() => {
      const doc = this.read();
      const project = this.findProjectOrThrow(doc, projectId);
      const result = this.applyBulkOperations(project, input.operations, input.autoLayout);
      project.updatedAt = Date.now();
      this.write(doc);
      this.recordActivity({
        projectId,
        type: 'bulk_applied',
        actor: 'agent',
        message: `Applied ${result.appliedCount} bulk operation(s)`,
        metadata: { appliedCount: result.appliedCount, nodeCount: result.nodeCount, edgeCount: result.edgeCount },
      });
      return result;
    });
  }

  public autoLayout(projectId: string): { nodeCount: number; nodes: NodeData[] } {
    return this.withStoreLock(() => {
      const doc = this.read();
      const project = this.findProjectOrThrow(doc, projectId);
      project.nodes = autoLayoutNodes(project.nodes, project.edges);
      project.edges = recomputeEdgeHandles(project.nodes, project.edges);
      project.updatedAt = Date.now();
      this.write(doc);
      this.recordActivity({
        projectId,
        type: 'layout_applied',
        actor: 'agent',
        message: `Auto-laid out ${project.nodes.length} node(s)`,
      });
      return { nodeCount: project.nodes.length, nodes: project.nodes };
    });
  }

  // --- Agentic Control Plane: Claims, Verification, Completion & Proposals ---

  public claimTask(
    projectId: string,
    input: {
      nodeId?: string;
      agentId: string;
      leaseMinutes?: number;
      threadId?: string;
      branch?: string;
      prUrl?: string;
      force?: boolean;
    }
  ):
    | { claimed: true; node: NodeData; upstreamNodes: NodeData[]; downstreamNodes: NodeData[] }
    | {
        claimed: false;
        reason: 'no_ready_tasks' | 'already_done' | 'already_claimed' | 'autopilot_paused';
        existingClaim?: TaskClaim;
        nodeId?: string;
      } {
    const agentId = input.agentId?.trim();
    if (!agentId) throw new Error('agentId is required');
    const prUrl = assertSafeUrlOrUndefined(input.prUrl, 'prUrl');
    const leaseMinutes = input.leaseMinutes !== undefined ? Math.max(1, input.leaseMinutes) : 30;

    return this.withStoreLock(() => {
      const doc = this.read();
      const project = this.findProjectOrThrow(doc, projectId);
      const now = Date.now();

      if (project.autopilotState === 'paused' && !input.force) {
        return { claimed: false, reason: 'autopilot_paused', nodeId: input.nodeId };
      }

      let target: NodeData | undefined;
      if (input.nodeId) {
        target = project.nodes.find((n) => n.id === input.nodeId);
        if (!target) throw new Error(`Node not found: ${input.nodeId}`);
      } else {
        target = this.computeReadyTasks(project, now).ready[0];
        if (!target) {
          return { claimed: false, reason: 'no_ready_tasks' };
        }
      }

      if (target.status === NodeStatus.Done) {
        return { claimed: false, reason: 'already_done', nodeId: target.id };
      }

      if (
        isClaimActive(target.claim, now) &&
        target.claim!.agentId !== agentId &&
        !input.force
      ) {
        return {
          claimed: false,
          reason: 'already_claimed',
          nodeId: target.id,
          existingClaim: target.claim,
        };
      }

      target.status = NodeStatus.InProgress;
      target.claim = {
        agentId,
        claimedAt: now,
        expiresAt: now + leaseMinutes * 60_000,
        threadId: input.threadId?.trim() || undefined,
        branch: input.branch?.trim() || undefined,
        prUrl,
      };
      project.updatedAt = now;
      this.write(doc);
      this.recordActivity({
        projectId,
        type: 'task_claimed',
        actor: agentId,
        nodeId: target.id,
        message: `Claimed "${target.title}"`,
        metadata: { branch: target.claim.branch, threadId: target.claim.threadId },
      });

      const upstreamIds = new Set(project.edges.filter((e) => e.targetId === target!.id).map((e) => e.sourceId));
      const downstreamIds = new Set(project.edges.filter((e) => e.sourceId === target!.id).map((e) => e.targetId));

      return {
        claimed: true,
        node: target,
        upstreamNodes: project.nodes.filter((n) => upstreamIds.has(n.id)),
        downstreamNodes: project.nodes.filter((n) => downstreamIds.has(n.id)),
      };
    });
  }

  public releaseTask(
    projectId: string,
    input: {
      nodeId: string;
      agentId?: string;
      nextStatus?: NodeStatus;
      reason?: string;
      force?: boolean;
    }
  ): { released: boolean; node: NodeData } {
    return this.withStoreLock(() => {
      const doc = this.read();
      const project = this.findProjectOrThrow(doc, projectId);
      const node = project.nodes.find((n) => n.id === input.nodeId);
      if (!node) throw new Error(`Node not found: ${input.nodeId}`);

      const now = Date.now();
      if (
        input.agentId &&
        isClaimActive(node.claim, now) &&
        node.claim!.agentId !== input.agentId &&
        !input.force
      ) {
        throw new Error(
          `Node is actively claimed by "${node.claim!.agentId}". Pass force=true to override.`
        );
      }

      node.claim = undefined;
      const nextStatus = input.nextStatus ?? NodeStatus.ToDo;
      node.status = nextStatus;
      if (nextStatus === NodeStatus.Blocked && input.reason?.trim()) {
        const blockerLine = `Blocker: ${input.reason.trim()}`;
        node.description = node.description
          ? `${node.description}\n${blockerLine}`
          : blockerLine;
      }

      project.updatedAt = now;
      this.write(doc);
      this.recordActivity({
        projectId,
        type: 'task_released',
        actor: input.agentId?.trim() || 'agent',
        nodeId: node.id,
        message: `Released "${node.title}" → ${nextStatus}${input.reason?.trim() ? ` (${input.reason.trim()})` : ''}`,
      });
      return { released: true, node };
    });
  }

  public verifyNode(
    projectId: string,
    input: {
      nodeId: string;
      status: 'passed' | 'failed';
      summary: string;
      command?: string;
      verifiedBy?: string;
      filesTouched?: string[];
      criteriaUpdates?: Array<{ id?: string; index?: number; done: boolean }>;
      markAllCriteriaDone?: boolean;
      prUrl?: string;
    }
  ): NodeData {
    const safePrUrl = assertSafeUrlOrUndefined(input.prUrl, 'prUrl');
    return this.withStoreLock(() => {
      const doc = this.read();
      const project = this.findProjectOrThrow(doc, projectId);
      const node = project.nodes.find((n) => n.id === input.nodeId);
      if (!node) throw new Error(`Node not found: ${input.nodeId}`);

      const now = Date.now();
      node.verification = {
        status: input.status,
        summary: input.summary.trim(),
        command: input.command?.trim() || undefined,
        verifiedBy: input.verifiedBy?.trim() || undefined,
        verifiedAt: now,
        filesTouched: sanitizeStringList(input.filesTouched),
      };

      if (Array.isArray(node.acceptanceCriteria)) {
        if (input.markAllCriteriaDone) {
          node.acceptanceCriteria = node.acceptanceCriteria.map((c) => ({ ...c, done: true }));
        } else if (Array.isArray(input.criteriaUpdates)) {
          node.acceptanceCriteria = node.acceptanceCriteria.map((criterion, idx) => {
            const match = input.criteriaUpdates!.find(
              (u) => (u.id && u.id === criterion.id) || (u.index !== undefined && u.index === idx)
            );
            return match ? { ...criterion, done: Boolean(match.done) } : criterion;
          });
        }
      }

      if (safePrUrl) {
        if (node.claim) {
          node.claim.prUrl = safePrUrl;
        } else if (!node.githubIssueUrl) {
          node.githubIssueUrl = safePrUrl;
        }
      }

      project.updatedAt = now;
      this.write(doc);
      this.recordActivity({
        projectId,
        type: 'task_verified',
        actor: input.verifiedBy?.trim() || 'agent',
        nodeId: node.id,
        message: `Verification ${input.status.toUpperCase()} for "${node.title}": ${input.summary.trim()}`,
        metadata: { status: input.status, command: input.command?.trim() || undefined },
      });
      return node;
    });
  }

  public completeTask(
    projectId: string,
    input: {
      nodeId: string;
      agentId?: string;
      summary?: string;
      command?: string;
      verifiedBy?: string;
      filesTouched?: string[];
      prUrl?: string;
      markAllCriteriaDone?: boolean;
      requireVerification?: boolean;
      force?: boolean;
    }
  ): { completedNode: NodeData; newlyUnlockedTasks: NodeData[] } {
    const safePrUrl = assertSafeUrlOrUndefined(input.prUrl, 'prUrl');
    return this.withStoreLock(() => {
      const doc = this.read();
      const project = this.findProjectOrThrow(doc, projectId);
      const node = project.nodes.find((n) => n.id === input.nodeId);
      if (!node) throw new Error(`Node not found: ${input.nodeId}`);

      const now = Date.now();
      if (
        input.agentId &&
        isClaimActive(node.claim, now) &&
        node.claim!.agentId !== input.agentId &&
        !input.force
      ) {
        throw new Error(
          `Node is actively claimed by "${node.claim!.agentId}". Pass force=true to override.`
        );
      }

      if (input.summary || input.command || input.filesTouched) {
        node.verification = {
          status: 'passed',
          summary: input.summary?.trim() || node.verification?.summary,
          command: input.command?.trim() || node.verification?.command,
          verifiedBy: input.verifiedBy?.trim() || input.agentId || node.verification?.verifiedBy,
          verifiedAt: now,
          filesTouched: sanitizeStringList(input.filesTouched ?? node.verification?.filesTouched),
        };
      }

      if (input.markAllCriteriaDone && Array.isArray(node.acceptanceCriteria)) {
        node.acceptanceCriteria = node.acceptanceCriteria.map((c) => ({ ...c, done: true }));
      }

      if (input.requireVerification) {
        if (node.verification?.status !== 'passed') {
          throw new Error('Cannot complete task: verification status is not "passed".');
        }
        const remaining = (node.acceptanceCriteria || []).filter((c) => !c.done);
        if (remaining.length > 0) {
          throw new Error(
            `Cannot complete task: ${remaining.length} acceptance criterion item(s) still unchecked.`
          );
        }
      }

      if (safePrUrl && !node.githubIssueUrl) {
        node.githubIssueUrl = safePrUrl;
      }

      node.claim = undefined;
      node.status = NodeStatus.Done;

      const downstreamIds = new Set(
        project.edges.filter((e) => e.sourceId === node.id).map((e) => e.targetId)
      );
      const newlyUnlockedTasks = this.computeReadyTasks(project, now).ready.filter((candidate) =>
        downstreamIds.has(candidate.id)
      );

      project.updatedAt = now;
      this.write(doc);
      this.recordActivity({
        projectId,
        type: 'task_completed',
        actor: input.agentId?.trim() || input.verifiedBy?.trim() || 'agent',
        nodeId: node.id,
        message: `Completed "${node.title}"${newlyUnlockedTasks.length > 0 ? ` · unlocked ${newlyUnlockedTasks.length} task(s)` : ''}`,
        metadata: { newlyUnlockedIds: newlyUnlockedTasks.map((t) => t.id) },
      });
      return { completedNode: node, newlyUnlockedTasks };
    });
  }

  public proposePlan(
    projectId: string,
    input: {
      title: string;
      summary?: string;
      proposedBy: string;
      operations: BulkOperation[];
      autoLayout?: boolean;
    }
  ): {
    proposal: PlanProposal;
    operationSummary: {
      total: number;
      creates: number;
      updates: number;
      deletes: number;
      edges: number;
      subtasks: number;
    };
  } {
    const title = input.title?.trim();
    if (!title) throw new Error('Proposal title is required');
    const proposedBy = input.proposedBy?.trim() || 't3-agent';
    if (!Array.isArray(input.operations) || input.operations.length === 0) {
      throw new Error('At least one operation is required');
    }

    return this.withStoreLock(() => {
      const doc = this.read();
      const project = this.findProjectOrThrow(doc, projectId);
      const proposal: PlanProposal = {
        id: crypto.randomUUID(),
        projectId,
        title,
        summary: input.summary?.trim() || undefined,
        proposedBy,
        createdAt: Date.now(),
        status: 'pending',
        autoLayout: input.autoLayout ?? true,
        operations: input.operations as Array<Record<string, any>>,
      };
      project.proposals = [...(project.proposals || []), proposal];
      project.updatedAt = Date.now();
      this.write(doc);
      this.recordActivity({
        projectId,
        type: 'proposal_created',
        actor: proposedBy,
        message: `Proposed plan "${title}" (${input.operations.length} op(s))`,
        metadata: { proposalId: proposal.id },
      });

      const summary = {
        total: input.operations.length,
        creates: input.operations.filter((o) => o.type === 'CREATE_NODE').length,
        updates: input.operations.filter((o) => o.type === 'UPDATE_NODE').length,
        deletes: input.operations.filter((o) => o.type === 'DELETE_NODE' || o.type === 'DELETE_EDGE').length,
        edges: input.operations.filter((o) => o.type === 'CREATE_EDGE').length,
        subtasks: input.operations.reduce(
          (acc, o) => acc + (o.type === 'CREATE_SUBTASKS' ? o.subtasks.length : 0),
          0
        ),
      };

      return { proposal, operationSummary: summary };
    });
  }

  public listProposals(
    projectId: string,
    filters: { status?: 'pending' | 'approved' | 'rejected' } = {}
  ): { total: number; proposals: PlanProposal[] } {
    const doc = this.read();
    const project = this.findProjectOrThrow(doc, projectId);
    const all = project.proposals || [];
    const matched = filters.status ? all.filter((p) => p.status === filters.status) : all;
    return { total: matched.length, proposals: matched };
  }

  public reviewProposal(
    projectId: string,
    input: {
      proposalId: string;
      decision: 'approve' | 'reject';
      reviewNote?: string;
    }
  ): {
    proposal: PlanProposal;
    appliedCount?: number;
    refMap?: Record<string, string>;
    nodeCount?: number;
    edgeCount?: number;
  } {
    return this.withStoreLock(() => {
      const doc = this.read();
      const project = this.findProjectOrThrow(doc, projectId);
      const proposal = (project.proposals || []).find((p) => p.id === input.proposalId);
      if (!proposal) throw new Error(`Proposal not found: ${input.proposalId}`);
      if (proposal.status !== 'pending') {
        throw new Error(`Proposal ${proposal.id} has already been ${proposal.status}`);
      }

      const now = Date.now();
      if (input.decision === 'reject') {
        proposal.status = 'rejected';
        proposal.reviewedAt = now;
        proposal.reviewNote = input.reviewNote?.trim() || undefined;
        project.updatedAt = now;
        this.write(doc);
        this.recordActivity({
          projectId,
          type: 'proposal_rejected',
          actor: 'reviewer',
          message: `Rejected proposal "${proposal.title}"`,
          metadata: { proposalId: proposal.id },
        });
        return { proposal };
      }

      const result = this.applyBulkOperations(
        project,
        proposal.operations as BulkOperation[],
        proposal.autoLayout ?? true
      );
      proposal.status = 'approved';
      proposal.reviewedAt = now;
      proposal.reviewNote = input.reviewNote?.trim() || undefined;
      project.updatedAt = now;
      this.write(doc);
      this.recordActivity({
        projectId,
        type: 'proposal_approved',
        actor: 'reviewer',
        message: `Approved proposal "${proposal.title}" (${result.appliedCount} op(s))`,
        metadata: { proposalId: proposal.id },
      });
      return { proposal, ...result };
    });
  }

  // --- V2 Mission Control, Telemetry, Commands & Groups ---

  public setAutopilotState(
    projectId: string,
    state: AutopilotState,
    actor = 'ui',
    reason?: string
  ): { projectId: string; autopilotState: AutopilotState; updatedAt: number } {
    return this.withStoreLock(() => {
      const doc = this.read();
      const project = this.findProjectOrThrow(doc, projectId);
      const nextState: AutopilotState = state === 'paused' ? 'paused' : 'running';
      project.autopilotState = nextState;
      project.updatedAt = Date.now();
      this.write(doc);
      this.recordActivity({
        projectId,
        type: 'autopilot_changed',
        actor,
        message: `Autopilot set to ${nextState}${reason?.trim() ? `: ${reason.trim()}` : ''}`,
        metadata: { autopilotState: nextState },
      });
      return { projectId, autopilotState: nextState, updatedAt: project.updatedAt };
    });
  }

  public getMissionState(
    projectId: string,
    options: { activityLimit?: number; commandStatus?: 'pending' | 'acked' | 'all' } = {}
  ): {
    project: ProjectSummary;
    autopilotState: AutopilotState;
    waves: MissionWaveSummary[];
    currentWave: number;
    readySummary: ReturnType<CogniCraftStore['computeReadyTasks']>;
    activeClaims: Array<{ nodeId: string; title: string; claim: TaskClaim }>;
    pendingProposals: PlanProposal[];
    groups: NodeGroup[];
    recentActivity: ActivityEvent[];
    commands: UiCommand[];
  } {
    const doc = this.read();
    const project = this.findProjectOrThrow(doc, projectId);
    const now = Date.now();
    const readySummary = this.computeReadyTasks(project, now);
    const { waves, currentWave } = computeProjectWaves(project.nodes, project.edges);
    const activeClaims = project.nodes
      .filter((n) => isClaimActive(n.claim, now))
      .map((n) => ({ nodeId: n.id, title: n.title, claim: n.claim! }));
    const pendingProposals = (project.proposals || []).filter((p) => p.status === 'pending');

    const { recentActivity, commands } = withIndexDb(
      (db) => ({
        recentActivity: db.listActivity(projectId, { limit: options.activityLimit ?? 40 }),
        commands: db.pollCommands(projectId, { status: options.commandStatus ?? 'pending', limit: 50 }),
      }),
      this.indexDbPath
    );

    return {
      project: summarizeProject(project, this.workspacePath),
      autopilotState: project.autopilotState === 'paused' ? 'paused' : 'running',
      waves,
      currentWave,
      readySummary,
      activeClaims,
      pendingProposals,
      groups: project.groups || [],
      recentActivity,
      commands,
    };
  }

  public logActivity(
    projectId: string,
    input: {
      type?: string;
      actor: string;
      message: string;
      nodeId?: string;
      metadata?: Record<string, any>;
    }
  ): ActivityEvent {
    const doc = this.read();
    this.findProjectOrThrow(doc, projectId);
    if (!input.message?.trim()) throw new Error('Activity message is required');
    return this.recordActivity({
      projectId,
      type: input.type?.trim() || 'custom',
      actor: input.actor?.trim() || 'agent',
      message: input.message.trim(),
      nodeId: input.nodeId?.trim() || undefined,
      metadata: input.metadata,
    });
  }

  public pollCommands(
    projectId: string,
    options: { status?: 'pending' | 'acked' | 'all'; limit?: number } = {}
  ): { total: number; commands: UiCommand[] } {
    const doc = this.read();
    this.findProjectOrThrow(doc, projectId);
    const commands = withIndexDb((db) => db.pollCommands(projectId, options), this.indexDbPath);
    return { total: commands.length, commands };
  }

  public ackCommand(
    projectId: string,
    input: { commandId: string; ackedBy?: string; note?: string }
  ): UiCommand {
    const doc = this.read();
    this.findProjectOrThrow(doc, projectId);
    const updated = withIndexDb(
      (db) =>
        db.ackCommand(input.commandId, {
          projectId,
          ackedBy: input.ackedBy,
          note: input.note,
        }),
      this.indexDbPath
    );
    if (!updated) {
      throw new Error(`Command not found: ${input.commandId}`);
    }
    this.recordActivity({
      projectId,
      type: 'command_acked',
      actor: input.ackedBy?.trim() || 'agent',
      nodeId: updated.nodeId,
      message: `Acknowledged command "${updated.type}"${input.note?.trim() ? `: ${input.note.trim()}` : ''}`,
      metadata: { commandId: updated.id },
    });
    return updated;
  }

  public createGroup(
    projectId: string,
    input: {
      title: string;
      nodeIds?: string[];
      color?: string;
      collapsed?: boolean;
    }
  ): NodeGroup {
    const title = input.title?.trim();
    if (!title) throw new Error('Group title is required');
    return this.withStoreLock(() => {
      const doc = this.read();
      const project = this.findProjectOrThrow(doc, projectId);
      const validIds = new Set(project.nodes.map((n) => n.id));
      const memberIds = sanitizeStringList(input.nodeIds).filter((id) => validIds.has(id));
      const group: NodeGroup = {
        id: crypto.randomUUID(),
        title,
        nodeIds: memberIds,
        collapsed: Boolean(input.collapsed),
        color: input.color?.trim() || undefined,
      };
      project.groups = [...(project.groups || []), group];
      for (const node of project.nodes) {
        if (memberIds.includes(node.id)) {
          if (node.groupId && node.groupId !== group.id) {
            const old = project.groups.find((g) => g.id === node.groupId);
            if (old) old.nodeIds = old.nodeIds.filter((id) => id !== node.id);
          }
          node.groupId = group.id;
        }
      }
      project.updatedAt = Date.now();
      this.write(doc);
      this.recordActivity({
        projectId,
        type: 'group_changed',
        actor: 'agent',
        message: `Created group "${group.title}" (${group.nodeIds.length} node(s))`,
        metadata: { groupId: group.id },
      });
      return group;
    });
  }

  public updateGroup(
    projectId: string,
    groupId: string,
    updates: {
      title?: string;
      nodeIds?: string[];
      color?: string | null;
      collapsed?: boolean;
      x?: number;
      y?: number;
      width?: number;
      height?: number;
    }
  ): NodeGroup {
    return this.withStoreLock(() => {
      const doc = this.read();
      const project = this.findProjectOrThrow(doc, projectId);
      const group = (project.groups || []).find((g) => g.id === groupId);
      if (!group) throw new Error(`Group not found: ${groupId}`);

      if (updates.title !== undefined) {
        const title = updates.title.trim();
        if (!title) throw new Error('Group title cannot be empty');
        group.title = title;
      }
      if (updates.color !== undefined) {
        group.color = updates.color === null ? undefined : updates.color.trim() || undefined;
      }
      if (updates.collapsed !== undefined) group.collapsed = Boolean(updates.collapsed);
      if (updates.x !== undefined) group.x = Math.round(updates.x);
      if (updates.y !== undefined) group.y = Math.round(updates.y);
      if (updates.width !== undefined) group.width = Math.max(160, Math.round(updates.width));
      if (updates.height !== undefined) group.height = Math.max(100, Math.round(updates.height));

      if (updates.nodeIds !== undefined) {
        const validIds = new Set(project.nodes.map((n) => n.id));
        const nextIds = sanitizeStringList(updates.nodeIds).filter((id) => validIds.has(id));
        const nextSet = new Set(nextIds);
        for (const node of project.nodes) {
          if (node.groupId === group.id && !nextSet.has(node.id)) {
            node.groupId = undefined;
          } else if (nextSet.has(node.id)) {
            if (node.groupId && node.groupId !== group.id) {
              const old = (project.groups || []).find((g) => g.id === node.groupId);
              if (old) old.nodeIds = old.nodeIds.filter((id) => id !== node.id);
            }
            node.groupId = group.id;
          }
        }
        group.nodeIds = nextIds;
      }

      project.updatedAt = Date.now();
      this.write(doc);
      this.recordActivity({
        projectId,
        type: 'group_changed',
        actor: 'agent',
        message: `Updated group "${group.title}"`,
        metadata: { groupId: group.id },
      });
      return group;
    });
  }

  public deleteGroup(projectId: string, groupId: string): { deleted: boolean; groupId: string } {
    return this.withStoreLock(() => {
      const doc = this.read();
      const project = this.findProjectOrThrow(doc, projectId);
      const groups = project.groups || [];
      const idx = groups.findIndex((g) => g.id === groupId);
      if (idx === -1) throw new Error(`Group not found: ${groupId}`);
      const [removed] = groups.splice(idx, 1);
      project.groups = groups;
      for (const node of project.nodes) {
        if (node.groupId === groupId) {
          node.groupId = undefined;
        }
      }
      project.updatedAt = Date.now();
      this.write(doc);
      this.recordActivity({
        projectId,
        type: 'group_changed',
        actor: 'agent',
        message: `Deleted group "${removed?.title || groupId}"`,
        metadata: { groupId },
      });
      return { deleted: true, groupId };
    });
  }

  // --- V2 M2: Smart Repo Grounder & Passive Drift Engine ---

  public scanCodebase(input: {
    repoPath?: string;
    projectId?: string;
    autoPropose?: boolean;
    proposedBy?: string;
    maxFiles?: number;
    maxDepth?: number;
    respectGitignore?: boolean;
    focusPaths?: string[];
    excludeDirs?: string[];
    maxSuggestedNodes?: number;
  } = {}): CodebaseScanResult & { proposal?: PlanProposal } {
    const targetRepo = path.resolve(input.repoPath?.trim() || this.workspacePath || process.cwd());
    const scan = runCodebaseScan(targetRepo, {
      maxFiles: input.maxFiles,
      maxDepth: input.maxDepth,
      respectGitignore: input.respectGitignore,
      focusPaths: input.focusPaths,
      excludeDirs: input.excludeDirs,
      maxSuggestedNodes: input.maxSuggestedNodes,
    });

    if (input.projectId) {
      const doc = this.read();
      this.findProjectOrThrow(doc, input.projectId);
      this.recordActivity({
        projectId: input.projectId,
        type: 'codebase_scanned',
        actor: input.proposedBy?.trim() || 'agent',
        message: `Scanned ${scan.scannedFileCount}/${scan.totalDiscoveredFiles} file(s) via ${scan.scanMethod} in ${path.basename(scan.repoRoot)} (${scan.stack.join(', ') || 'unknown stack'}${scan.workspacePackages.length ? `, ${scan.workspacePackages.length} workspace pkg(s)` : ''})`,
        metadata: {
          repoRoot: scan.repoRoot,
          scanMethod: scan.scanMethod,
          modules: scan.modules.length,
          workspacePackages: scan.workspacePackages.length,
          routes: scan.routes.length,
          truncated: scan.truncated,
        },
      });

      if (input.autoPropose && scan.suggestedNodes.length > 0) {
        const operations: BulkOperation[] = scan.suggestedNodes.map((n) => ({
          type: 'CREATE_NODE',
          ref: n.ref,
          title: n.title,
          description: n.description,
          tags: n.tags,
          iconId: n.iconId,
          linkedFiles: n.linkedFiles,
          status: NodeStatus.ToDo,
        }));

        const validRefs = new Set(scan.suggestedNodes.map((n) => n.ref));
        const edgeKeys = new Set<string>();
        if (scan.suggestedEdges.length > 0) {
          for (const edge of scan.suggestedEdges) {
            if (!validRefs.has(edge.sourceRef) || !validRefs.has(edge.targetRef)) continue;
            const key = `${edge.sourceRef}->${edge.targetRef}`;
            if (edgeKeys.has(key)) continue;
            edgeKeys.add(key);
            operations.push({
              type: 'CREATE_EDGE',
              sourceRef: edge.sourceRef,
              targetRef: edge.targetRef,
            });
          }
        } else if (validRefs.has('stack')) {
          for (const candidate of scan.suggestedNodes) {
            if (candidate.ref !== 'stack') {
              operations.push({
                type: 'CREATE_EDGE',
                sourceRef: 'stack',
                targetRef: candidate.ref,
              });
            }
          }
        }

        const pkgNote =
          scan.workspacePackages.length >= 2
            ? `, ${scan.workspacePackages.length} workspace crates/packages`
            : '';
        const proposed = this.proposePlan(input.projectId, {
          title: `Codebase Grounding: ${path.basename(scan.repoRoot)}`,
          summary: `Auto-generated from ${scan.scannedFileCount} ${scan.scanMethod} files${pkgNote} (${scan.stack.join(', ') || 'generic repo'}).`,
          proposedBy: input.proposedBy?.trim() || 'repo-grounder',
          operations,
          autoLayout: true,
        });
        return { ...scan, proposal: proposed.proposal };
      }
    }

    return scan;
  }

  public checkDrift(
    projectId: string,
    input: { nodeId?: string; repoPath?: string } = {}
  ): ProjectDriftReport {
    return this.withStoreLock(() => {
      const doc = this.read();
      const project = this.findProjectOrThrow(doc, projectId);
      const targetRepo = path.resolve(
        input.repoPath?.trim() || this.workspacePath || project.workspacePath || process.cwd()
      );
      const report = checkProjectDrift(project.nodes, targetRepo, { nodeId: input.nodeId });
      const driftMap = new Map(report.results.map((r) => [r.nodeId, r.drift]));
      let changed = false;
      for (const node of project.nodes) {
        const nextDrift = driftMap.get(node.id);
        if (nextDrift) {
          node.drift = nextDrift;
          changed = true;
        }
      }
      if (changed) {
        project.updatedAt = report.checkedAt;
        this.write(doc);
      }
      this.recordActivity({
        projectId,
        type: 'drift_checked',
        actor: 'repo-grounder',
        nodeId: input.nodeId,
        message: `Checked drift on ${report.summary.totalChecked} node(s): ${report.summary.clean} clean, ${report.summary.drifted} drifted, ${report.summary.missing} missing`,
        metadata: report.summary,
      });
      return report;
    });
  }

  public exportMarkdownSpec(projectId: string): { projectId: string; projectName: string; markdown: string } {
    const doc = this.read();
    const project = this.findProjectOrThrow(doc, projectId);
    return {
      projectId: project.id,
      projectName: project.name,
      markdown: generatePlanMarkdown(project, project.nodes, project.edges),
    };
  }

  public importMarkdownSpec(input: {
    markdown: string;
    projectId?: string;
    projectName?: string;
    replaceExisting?: boolean;
  }): { project: ProjectSummary; importedNodes: number; importedEdges: number } {
    return this.withStoreLock(() => {
      const parsed = parseMarkdownToGraph(input.markdown);
      const doc = this.read();
      const now = Date.now();
      let project: ProjectRecord;

      if (input.projectId) {
        project = this.findProjectOrThrow(doc, input.projectId);
        if (input.replaceExisting) {
          project.nodes = parsed.nodes;
          project.edges = parsed.edges;
        } else {
          const maxY =
            project.nodes.length > 0
              ? Math.max(...project.nodes.map((n) => n.y + (n.height || NODE_HEIGHT))) + GRID_SIZE * 4
              : 0;
          const shiftedNodes = parsed.nodes.map((n) => ({ ...n, y: n.y + maxY }));
          project.nodes.push(...shiftedNodes);
          project.edges.push(...parsed.edges);
        }
        project.updatedAt = now;
      } else {
        project = {
          id: crypto.randomUUID(),
          name: input.projectName?.trim() || parsed.inferredName || 'Imported Plan',
          ownerUsername: 't3-agent',
          createdAt: now,
          updatedAt: now,
          teamMembers: [],
          teamMemberUsernames: [],
          nodes: parsed.nodes,
          edges: parsed.edges,
          proposals: [],
          groups: [],
          autopilotState: 'running',
          workspacePath: this.workspacePath,
        };
        doc.projects.push(project);
      }

      this.write(doc);
      return {
        project: summarizeProject(project, this.workspacePath),
        importedNodes: parsed.nodes.length,
        importedEdges: parsed.edges.length,
      };
    });
  }
}
