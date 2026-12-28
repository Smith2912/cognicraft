export const NODE_WIDTH = 264;
export const NODE_HEIGHT = 128;
export const GRID_SIZE = 20;

export enum NodeStatus {
  ToDo = 'To Do',
  InProgress = 'In Progress',
  Done = 'Done',
  Blocked = 'Blocked',
}

export type HandlePosition = 'top' | 'bottom' | 'left' | 'right';
export type SpecCategory = 'STACK' | 'SCHEMA' | 'API' | 'AUTH' | 'NOTES';

export interface NodeData {
  id: string;
  x: number;
  y: number;
  title: string;
  description: string;
  status: NodeStatus;
  width?: number;
  height?: number;
  tags?: string[];
  iconId?: string;
  githubIssueUrl?: string;
}

export interface EdgeData {
  id: string;
  sourceId: string;
  targetId: string;
  sourceHandle?: HandlePosition;
  targetHandle?: HandlePosition;
}

export interface TeamMember {
  username: string;
  role: 'editor' | 'viewer';
}

export interface ProjectRecord {
  id: string;
  name: string;
  ownerUsername: string;
  createdAt: number;
  updatedAt: number;
  githubRepoUrl?: string;
  teamMemberUsernames?: string[];
  teamMembers?: TeamMember[];
  nodes: NodeData[];
  edges: EdgeData[];
}

export interface StoreDocument {
  version: 1;
  updatedAt: number;
  projects: ProjectRecord[];
}

export interface StatusCounts {
  todo: number;
  inProgress: number;
  done: number;
  blocked: number;
}

export interface ProjectSummary {
  id: string;
  name: string;
  ownerUsername: string;
  createdAt: number;
  updatedAt: number;
  githubRepoUrl?: string;
  teamMemberUsernames?: string[];
  teamMembers?: TeamMember[];
  nodeCount: number;
  edgeCount: number;
  statusCounts: StatusCounts;
}

export const getSpecCategory = (title: string): SpecCategory | null => {
  const lower = title.toLowerCase();
  if (lower.includes('technology stack') || lower.includes('tech stack')) return 'STACK';
  if (lower.startsWith('data model:') || lower.startsWith('schema:')) return 'SCHEMA';
  if (lower.startsWith('api:')) return 'API';
  if (
    lower.includes('authentication') ||
    lower.includes('authorization') ||
    lower.includes('auth strategy')
  ) {
    return 'AUTH';
  }
  if (lower.includes('considerations') || lower.includes('future work')) return 'NOTES';
  return null;
};

export const isSafeHttpUrl = (value?: string | null): boolean => {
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

export const countStatuses = (nodes: NodeData[]): StatusCounts => {
  const counts: StatusCounts = { todo: 0, inProgress: 0, done: 0, blocked: 0 };
  for (const node of nodes) {
    switch (node.status) {
      case NodeStatus.InProgress:
        counts.inProgress += 1;
        break;
      case NodeStatus.Done:
        counts.done += 1;
        break;
      case NodeStatus.Blocked:
        counts.blocked += 1;
        break;
      default:
        counts.todo += 1;
        break;
    }
  }
  return counts;
};
