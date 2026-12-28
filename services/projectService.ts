import { apiClient, ApiResponse } from './apiClient.js';
import { API_CONFIG, buildUrl } from './config.js';
import { NodeData, EdgeData, NodeStatus } from '../types.js';
import { NODE_WIDTH, NODE_HEIGHT, GRID_SIZE } from '../constants.js';

export interface Project {
  id: string;
  name: string;
  github_repo_url?: string | null;
  team_member_usernames?: string[];
  team_members?: Array<{ username: string; role: 'editor' | 'viewer' }>;
  owner_user_id: string;
  created_at: string;
  updated_at: string;
}

export interface ProjectWithCanvas extends Project {
  nodes: NodeData[];
  edges: EdgeData[];
  chat_messages: ChatMessage[];
  history_state: {
    current_index: number;
    total_snapshots: number;
  };
}

export interface ChatMessage {
  id: string;
  project_id: string;
  sender_type: 'user' | 'ai';
  user_id?: string;
  text_content: string;
  timestamp: string;
  is_error: boolean;
  ai_action_parsed?: any;
  created_at: string;
}

export interface CreateProjectRequest {
  name: string;
  github_repo_url?: string;
  team_member_usernames?: string[];
  team_members?: Array<{ username: string; role: 'editor' | 'viewer' }>;
}

export interface UpdateProjectRequest {
  name?: string;
  github_repo_url?: string | null;
  team_member_usernames?: string[];
  team_members?: Array<{ username: string; role: 'editor' | 'viewer' }>;
}

export interface CanvasState {
  nodes: NodeData[];
  edges: EdgeData[];
  selected_node_ids: string[];
  selected_edge_id?: string;
}

export interface BackendNodeDto {
  id: string;
  title: string;
  description?: string;
  status?: NodeStatus | string;
  x_position: number;
  y_position: number;
  width?: number;
  height?: number;
  tags?: string[];
  icon_id?: string;
  github_issue_url?: string | null;
}

export interface BackendEdgeDto {
  id: string;
  source_node_id: string;
  target_node_id: string;
  source_handle?: 'top' | 'bottom' | 'left' | 'right';
  target_handle?: 'top' | 'bottom' | 'left' | 'right';
}

export const toBackendNode = (node: NodeData): BackendNodeDto => ({
  id: node.id,
  title: node.title,
  description: node.description ?? '',
  status: node.status || NodeStatus.ToDo,
  x_position: Math.round(node.x),
  y_position: Math.round(node.y),
  width: Math.round(node.width ?? NODE_WIDTH),
  height: Math.round(node.height ?? NODE_HEIGHT),
  tags: Array.isArray(node.tags) ? node.tags : [],
  icon_id: node.iconId || 'github',
  github_issue_url: node.githubIssueUrl?.trim() || null,
});

export const fromBackendNode = (node: any): NodeData => ({
  id: node.id,
  x: node.x_position ?? node.x ?? GRID_SIZE * 2,
  y: node.y_position ?? node.y ?? GRID_SIZE * 2,
  title: node.title || 'New Task',
  description: node.description || '',
  status: (node.status as NodeStatus) || NodeStatus.ToDo,
  width: node.width || NODE_WIDTH,
  height: node.height || NODE_HEIGHT,
  tags: Array.isArray(node.tags) ? node.tags : [],
  iconId: node.icon_id || node.iconId || 'github',
  githubIssueUrl: node.github_issue_url || node.githubIssueUrl || undefined,
});

export const toBackendEdge = (edge: EdgeData): BackendEdgeDto => ({
  id: edge.id,
  source_node_id: edge.sourceId,
  target_node_id: edge.targetId,
  source_handle: edge.sourceHandle,
  target_handle: edge.targetHandle,
});

export const fromBackendEdge = (edge: any): EdgeData => ({
  id: edge.id,
  sourceId: edge.source_node_id || edge.sourceId,
  targetId: edge.target_node_id || edge.targetId,
  sourceHandle: edge.source_handle || edge.sourceHandle,
  targetHandle: edge.target_handle || edge.targetHandle,
});

const toBackendNodePartial = (updates: Partial<NodeData>): Partial<BackendNodeDto> => {
  const payload: Partial<BackendNodeDto> = {};
  if (updates.id !== undefined) payload.id = updates.id;
  if (updates.title !== undefined) payload.title = updates.title;
  if (updates.description !== undefined) payload.description = updates.description;
  if (updates.status !== undefined) payload.status = updates.status;
  if (updates.x !== undefined) payload.x_position = Math.round(updates.x);
  if (updates.y !== undefined) payload.y_position = Math.round(updates.y);
  if (updates.width !== undefined) payload.width = Math.round(updates.width);
  if (updates.height !== undefined) payload.height = Math.round(updates.height);
  if (updates.tags !== undefined) payload.tags = updates.tags;
  if (updates.iconId !== undefined) payload.icon_id = updates.iconId;
  if (updates.githubIssueUrl !== undefined) payload.github_issue_url = updates.githubIssueUrl?.trim() || null;
  return payload;
};

class ProjectService {
  // Get all projects for current user
  public async getProjects(): Promise<Project[]> {
    const response: ApiResponse<{ projects: Project[] }> = await apiClient.get(
      API_CONFIG.ENDPOINTS.PROJECTS
    );
    return response.data.projects;
  }

  // Get specific project with canvas data
  public async getProject(projectId: string): Promise<{ project: Project; canvas: { nodes: NodeData[]; edges: EdgeData[] } }> {
    const response: ApiResponse<{ project: Project; canvas: { nodes: any[]; edges: any[] } }> = await apiClient.get(
      buildUrl(API_CONFIG.ENDPOINTS.PROJECT_DETAIL, { id: projectId })
    );
    return {
      project: response.data.project,
      canvas: {
        nodes: (response.data.canvas?.nodes || []).map(fromBackendNode),
        edges: (response.data.canvas?.edges || []).map(fromBackendEdge),
      },
    };
  }

  // Create new project
  public async createProject(projectData: CreateProjectRequest): Promise<Project> {
    const payload: Record<string, any> = { name: projectData.name };
    const trimmedUrl = projectData.github_repo_url?.trim();
    if (trimmedUrl) {
      payload.github_repo_url = trimmedUrl;
    }
    if (projectData.team_member_usernames !== undefined) {
      payload.team_member_usernames = projectData.team_member_usernames;
    }
    if (projectData.team_members !== undefined) {
      payload.team_members = projectData.team_members;
    }

    const response: ApiResponse<{ project: Project }> = await apiClient.post(
      API_CONFIG.ENDPOINTS.PROJECTS,
      payload
    );
    return response.data.project;
  }

  // Update project
  public async updateProject(projectId: string, updates: UpdateProjectRequest): Promise<Project> {
    const payload: Record<string, any> = {};
    if (updates.name !== undefined) payload.name = updates.name;
    if (updates.github_repo_url !== undefined) {
      payload.github_repo_url = typeof updates.github_repo_url === 'string'
        ? updates.github_repo_url.trim()
        : '';
    }
    if (updates.team_member_usernames !== undefined) {
      payload.team_member_usernames = updates.team_member_usernames;
    }
    if (updates.team_members !== undefined) {
      payload.team_members = updates.team_members;
    }

    const response: ApiResponse<{ project: Project }> = await apiClient.put(
      buildUrl(API_CONFIG.ENDPOINTS.PROJECT_DETAIL, { id: projectId }),
      payload
    );
    return response.data.project;
  }

  // Delete project
  public async deleteProject(projectId: string): Promise<void> {
    await apiClient.delete(
      buildUrl(API_CONFIG.ENDPOINTS.PROJECT_DETAIL, { id: projectId })
    );
  }

  // Save canvas state (nodes + edges + selection)
  public async saveCanvasState(projectId: string, canvasState: CanvasState): Promise<{ nodes_count: number; edges_count: number }> {
    const response: ApiResponse<{ message: string; nodes_count: number; edges_count: number }> =
      await apiClient.put(
        buildUrl(API_CONFIG.ENDPOINTS.PROJECT_CANVAS, { id: projectId }),
        {
          nodes: canvasState.nodes.map(toBackendNode),
          edges: canvasState.edges.map(toBackendEdge),
          selected_node_ids: canvasState.selected_node_ids,
          selected_edge_id: canvasState.selected_edge_id,
        }
      );
    return {
      nodes_count: response.data.nodes_count,
      edges_count: response.data.edges_count,
    };
  }

  // Get canvas state only (without full project data)
  public async getCanvasState(projectId: string): Promise<{ nodes: NodeData[]; edges: EdgeData[] }> {
    const response: ApiResponse<{ nodes: any[]; edges: any[] }> = await apiClient.get(
      buildUrl(API_CONFIG.ENDPOINTS.PROJECT_CANVAS, { id: projectId })
    );
    return {
      nodes: (response.data.nodes || []).map(fromBackendNode),
      edges: (response.data.edges || []).map(fromBackendEdge),
    };
  }

  // Create single node
  public async createNode(projectId: string, nodeData: NodeData): Promise<NodeData> {
    const response: ApiResponse<{ node: BackendNodeDto }> = await apiClient.post(
      buildUrl(API_CONFIG.ENDPOINTS.PROJECT_NODES, { id: projectId }),
      toBackendNode(nodeData)
    );
    return fromBackendNode(response.data.node);
  }

  // Update single node
  public async updateNode(projectId: string, nodeId: string, nodeData: Partial<NodeData>): Promise<NodeData> {
    const response: ApiResponse<{ node: BackendNodeDto }> = await apiClient.put(
      buildUrl(API_CONFIG.ENDPOINTS.PROJECT_NODE_DETAIL, { id: projectId, nodeId }),
      toBackendNodePartial(nodeData)
    );
    return fromBackendNode(response.data.node);
  }

  // Delete single node (and related edges)
  public async deleteNode(projectId: string, nodeId: string): Promise<void> {
    await apiClient.delete(
      buildUrl(API_CONFIG.ENDPOINTS.PROJECT_NODE_DETAIL, { id: projectId, nodeId })
    );
  }
}

// Export singleton instance
export const projectService = new ProjectService();
