
export enum NodeStatus {
  ToDo = 'To Do',
  InProgress = 'In Progress',
  Done = 'Done',
  Blocked = 'Blocked',
}

export interface TaskClaim {
  agentId: string;
  claimedAt: number;
  expiresAt?: number;
  threadId?: string;
  branch?: string;
  prUrl?: string;
}

export interface AcceptanceCriterion {
  id: string;
  text: string;
  done: boolean;
}

export interface VerificationRecord {
  status: 'unverified' | 'passed' | 'failed';
  summary?: string;
  command?: string;
  verifiedBy?: string;
  verifiedAt?: number;
  filesTouched?: string[];
}

export interface PlanProposal {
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

export type AutopilotState = 'running' | 'paused';

export interface NodeGroup {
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

export interface NodeDriftInfo {
  status: 'clean' | 'drifted' | 'missing' | 'unknown';
  checkedAt: number;
  branch?: string;
  changedFiles?: string[];
  missingFiles?: string[];
  summary?: string;
}

export interface ActivityEvent {
  id: string;
  projectId: string;
  type: string;
  actor: string;
  message: string;
  nodeId?: string;
  metadata?: Record<string, any>;
  createdAt: number;
}

export type UiCommandType =
  | 'pause_autopilot'
  | 'resume_autopilot'
  | 'retry_node'
  | 'dispatch_node'
  | 'release_claim'
  | 'custom';

export interface UiCommand {
  id: string;
  projectId: string;
  type: UiCommandType | string;
  nodeId?: string;
  payload?: Record<string, any>;
  issuedBy: string;
  status: 'pending' | 'acked';
  createdAt: number;
  ackedAt?: number;
  ackedBy?: string;
  note?: string;
}

export interface WorkspaceRegistration {
  id: string;
  workspacePath: string;
  storePath: string;
  name: string;
  lastOpenedAt: number;
}

export interface NodeData {
  id: string;
  x: number;
  y: number;
  title: string;
  description:string;
  status: NodeStatus;
  width?: number;
  height?: number;
  tags?: string[];
  iconId?: string;
  githubIssueUrl?: string; // Added for linking to GitHub Issues
  claim?: TaskClaim;
  acceptanceCriteria?: AcceptanceCriterion[];
  verification?: VerificationRecord;
  linkedFiles?: string[];
  groupId?: string;
  drift?: NodeDriftInfo;
}

export interface EdgeData {
  id:string;
  sourceId: string;
  targetId: string;
  sourceHandle?: 'top' | 'bottom' | 'left' | 'right';
  targetHandle?: 'top' | 'bottom' | 'left' | 'right';
}

export interface Point {
  x: number;
  y: number;
}

// Chat related types
export interface ChatMessage {
  id: string;
  sender: 'user' | 'ai';
  text: string;
  timestamp: number;
  isProcessing?: boolean; // For AI messages, true while streaming
  isError?: boolean; // If AI response was an error
}

export interface AiCreateNodeAction {
  action: 'CREATE_NODE';
  title: string;
  description: string;
  tags?: string[];
  iconId?: string;
  githubIssueUrl?: string; // Optional: AI could suggest an issue URL
}

export interface AiCreateSubtasksAction {
  action: 'CREATE_SUBTASKS';
  parentNodeTitle: string; // AI will refer to parent node by title
  subtasks: Array<{ title: string; description: string; tags?: string[], iconId?: string; githubIssueUrl?: string; }>; // Optional for subtasks
}

export type AiAction = AiCreateNodeAction | AiCreateSubtasksAction;

// User interface for simulated authentication
export interface User {
  username: string;
  avatarUrl: string;
}

// Project interface for multi-project support
export interface Project {
  id: string;
  name: string;
  ownerUsername: string; // Username of the simulated logged-in user who created it
  createdAt: number;
  githubRepoUrl?: string; // Optional: URL to an associated GitHub repository
  teamMemberUsernames?: string[]; // Optional: List of GitHub usernames for simulated team members
  teamMembers?: Array<{ username: string; role: 'editor' | 'viewer' }>;
  groups?: NodeGroup[];
  autopilotState?: AutopilotState;
  workspacePath?: string;
}
