import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { autoLayoutNodes, recomputeEdgeHandles } from './layout.js';
import { generatePlanMarkdown, parseMarkdownToGraph } from './markdown.js';
import {
  AcceptanceCriterion,
  EdgeData,
  GRID_SIZE,
  HandlePosition,
  NODE_HEIGHT,
  NODE_WIDTH,
  NodeData,
  NodeStatus,
  PlanProposal,
  ProjectRecord,
  ProjectSummary,
  SpecCategory,
  StoreDocument,
  TaskClaim,
  TeamMember,
  VerificationRecord,
  countStatuses,
  getSpecCategory,
  isClaimActive,
  isSafeHttpUrl,
} from './types.js';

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

const summarizeProject = (project: ProjectRecord): ProjectSummary => ({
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

  constructor(storePath?: string) {
    this.storePath = storePath ? path.resolve(storePath) : resolveStorePath();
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
    return {
      version: 1,
      updatedAt: typeof parsed.updatedAt === 'number' ? parsed.updatedAt : Date.now(),
      projects: parsed.projects.map((p) => ({
        ...p,
        nodes: Array.isArray(p.nodes) ? p.nodes : [],
        edges: Array.isArray(p.edges) ? p.edges : [],
        proposals: Array.isArray(p.proposals) ? p.proposals : [],
      })),
    };
  }

  private write(doc: StoreDocument): void {
    const dir = path.dirname(this.storePath);
    fs.mkdirSync(dir, { recursive: true });
    doc.updatedAt = Date.now();
    const tmpPath = `${this.storePath}.${process.pid}.${crypto.randomUUID()}.tmp`;
    const serialized = JSON.stringify(doc, null, 2);
    try {
      fs.writeFileSync(tmpPath, serialized, 'utf8');
      fs.renameSync(tmpPath, this.storePath);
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
      projects: doc.projects.map(summarizeProject),
    };
  }

  public getProject(projectId: string): ProjectSummary {
    const doc = this.read();
    return summarizeProject(this.findProjectOrThrow(doc, projectId));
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
      };
      doc.projects.push(project);
      this.write(doc);
      return summarizeProject(project);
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
      return summarizeProject(project);
    });
  }

  public deleteProject(projectId: string): { deleted: boolean; projectId: string } {
    return this.withStoreLock(() => {
      const doc = this.read();
      const idx = doc.projects.findIndex((p) => p.id === projectId);
      if (idx === -1) {
        throw new Error(`Project not found: ${projectId}`);
      }
      doc.projects.splice(idx, 1);
      this.write(doc);
      return { deleted: true, projectId };
    });
  }

  public getCanvas(projectId: string): {
    storePath: string;
    project: ProjectSummary;
    nodes: NodeData[];
    edges: EdgeData[];
    proposals: PlanProposal[];
    stats: { nodeCount: number; edgeCount: number; statusCounts: ReturnType<typeof countStatuses> };
  } {
    const doc = this.read();
    const project = this.findProjectOrThrow(doc, projectId);
    return {
      storePath: this.storePath,
      project: summarizeProject(project),
      nodes: project.nodes,
      edges: project.edges,
      proposals: project.proposals || [],
      stats: {
        nodeCount: project.nodes.length,
        edgeCount: project.edges.length,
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
    };
    project.nodes.push(node);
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
    return node;
  }

  private applyDeleteNode(project: ProjectRecord, nodeId: string): { deletedNodeId: string; removedEdges: number } {
    const idx = project.nodes.findIndex((n) => n.id === nodeId);
    if (idx === -1) throw new Error(`Node not found: ${nodeId}`);
    project.nodes.splice(idx, 1);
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
    | { claimed: false; reason: 'no_ready_tasks' | 'already_done' | 'already_claimed'; existingClaim?: TaskClaim; nodeId?: string } {
    const agentId = input.agentId?.trim();
    if (!agentId) throw new Error('agentId is required');
    const prUrl = assertSafeUrlOrUndefined(input.prUrl, 'prUrl');
    const leaseMinutes = input.leaseMinutes !== undefined ? Math.max(1, input.leaseMinutes) : 30;

    return this.withStoreLock(() => {
      const doc = this.read();
      const project = this.findProjectOrThrow(doc, projectId);
      const now = Date.now();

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
      return { proposal, ...result };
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
        };
        doc.projects.push(project);
      }

      this.write(doc);
      return {
        project: summarizeProject(project),
        importedNodes: parsed.nodes.length,
        importedEdges: parsed.edges.length,
      };
    });
  }
}
