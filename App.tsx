import React, { useState, useCallback, useEffect, useRef, useReducer, useMemo } from 'react';
import { NodeData, EdgeData, NodeGroup, NodeStatus, Point, ChatMessage, AiAction, AutopilotState, PlanProposal, UiCommandType, WorkspaceRegistration, User as LegacyUser, Project as LegacyProject } from './types';
import { NODE_WIDTH, NODE_HEIGHT, GRID_SIZE } from './constants';
import { appReducer, createInitialAppState, HistoryState, StateUpdater } from './appReducer';
import { getAiProvider } from './services/aiProvider';
import { buildChatPrompt } from './services/aiPrompts';
import { generatePlanMarkdown } from './services/markdownService';
import { autoLayoutNodes, recomputeEdgeHandles } from './services/layoutService';
import { parseAiActionsFromResponse } from './services/aiActions';
import { buildT3WavePrompt, computeClientWaves } from './services/missionUtils';
import type { GitTelemetry, MissionStateResponse } from './services/workspaceSyncService';

// Backend service imports
import { 
  authService, 
  projectService,
  projectRepository,
  openclawService,
  workspaceSyncService,
  apiClient,
  generateUuid,
  type Project as BackendProject,
  type User as BackendUser
} from './services/index.js';

import type { AuthState } from './components/AuthWrapper';

import NodePlannerCanvas, { NodePlannerCanvasHandle } from './components/NodePlannerCanvas';
import NodeEditorSidebar from './components/NodeEditorSidebar';
import ChatPanel from './components/ChatPanel';
import MissionControlPanel from './components/MissionControlPanel';
import WavesBoardView from './components/WavesBoardView';
import TimelineView from './components/TimelineView';
import CommandPalette from './components/CommandPalette';
import Header from './components/Header';
import LeftControlsToolbar from './components/LeftControlsToolbar';
import SettingsPanel from './components/SettingsPanel';
import ProposalReviewBanner from './components/ProposalReviewBanner';
import ContextMenu from './components/ContextMenu';
import MainLayout from './components/layout/MainLayout';
import Toast, { ToastMessage, ToastType } from './components/Toast';

const generateId = (_prefix?: string): string => generateUuid();

// Convert BackendUser to LegacyUser format for compatibility
const convertBackendUserToLegacy = (backendUser: BackendUser): LegacyUser => ({
  username: backendUser.username,
  avatarUrl: backendUser.avatar_url || `https://github.com/${backendUser.username}.png`
});

interface AppProps {
  authState?: AuthState;
}

interface ContextMenuState {
  clientX: number;
  clientY: number;
  kind: 'canvas' | 'edge';
  svgX?: number;
  svgY?: number;
  edgeId?: string;
}

const App: React.FC<AppProps> = ({ authState }) => {
  // Backend integration state (synced from AuthWrapper when provided)
  const [isAuthenticated, setIsAuthenticated] = useState<boolean>(authState?.isAuthenticated ?? false);
  const [currentUser, setCurrentUser] = useState<LegacyUser | null>(() => {
    if (authState?.user) return convertBackendUserToLegacy(authState.user);
    return projectRepository.loadUser();
  });
  const [backendProjects, setBackendProjects] = useState<BackendProject[]>([]);
  const [isLoading, setIsLoading] = useState<boolean>(authState ? authState.isLoading : true);
  const [isOnline, setIsOnline] = useState<boolean>(navigator.onLine);
  
  // Legacy state (for backward compatibility during transition)
  const [projects, setProjects] = useState<LegacyProject[]>([]);
  const [currentProjectId, setCurrentProjectId] = useState<string | null>(null);
  const [projectsInitialized, setProjectsInitialized] = useState<boolean>(false);
  const [loadedProjectId, setLoadedProjectId] = useState<string | null>(null);
  const [isWorkspaceSyncActive, setIsWorkspaceSyncActive] = useState<boolean>(false);
  const [workspaceProposals, setWorkspaceProposals] = useState<PlanProposal[]>([]);
  const [workspaceGroups, setWorkspaceGroups] = useState<NodeGroup[]>([]);
  const [isReviewingProposal, setIsReviewingProposal] = useState<boolean>(false);
  const [missionState, setMissionState] = useState<MissionStateResponse | null>(null);
  const [gitTelemetry, setGitTelemetry] = useState<GitTelemetry | null>(null);
  const [isMissionBusy, setIsMissionBusy] = useState<boolean>(false);
  const [activeView, setActiveView] = useState<'canvas' | 'waves' | 'timeline'>('canvas');
  const [focusPathMode, setFocusPathMode] = useState<boolean>(false);
  const [showMinimap, setShowMinimap] = useState<boolean>(true);
  const [isCommandPaletteOpen, setIsCommandPaletteOpen] = useState<boolean>(false);
  const [registeredWorkspaces, setRegisteredWorkspaces] = useState<WorkspaceRegistration[]>([]);
  const [activeStorePath, setActiveStorePath] = useState<string>('');
  const isWorkspaceSyncActiveRef = useRef<boolean>(false);
  const skipNextInspectorSwitchRef = useRef<boolean>(false);
  const workspaceGroupsRef = useRef<NodeGroup[]>([]);
  const lastSyncedWorkspaceHashRef = useRef<Map<string, string>>(new Map());
  const workspaceSaveTimerRef = useRef<number | null>(null);

  useEffect(() => {
    workspaceGroupsRef.current = workspaceGroups;
  }, [workspaceGroups]);

  useEffect(() => {
    isWorkspaceSyncActiveRef.current = isWorkspaceSyncActive;
  }, [isWorkspaceSyncActive]);
  
  const [appState, dispatch] = useReducer(appReducer, undefined, createInitialAppState);
  const { nodes, edges, selectedNodeIds, selectedEdgeId, history, historyIndex } = appState;
  const [connectingInfo, setConnectingInfo] = useState<{ sourceId: string; sourceHandle: 'top' | 'bottom' | 'left' | 'right'; mousePosition: Point } | null>(null);

  const [chatMessages, setChatMessages] = useState<ChatMessage[]>([]);
  const [isAiTyping, setIsAiTyping] = useState<boolean>(false);
  const [currentAiMessageId, setCurrentAiMessageId] = useState<string | null>(null);

  const [showGrid, setShowGrid] = useState<boolean>(true);
  const [zoomPercent, setZoomPercent] = useState<number>(100);
  const [rightPanelTab, setRightPanelTab] = useState<'mission' | 'inspector' | 'assistant'>('mission');
  const [isRightPanelOpen, setIsRightPanelOpen] = useState<boolean>(true);
  const canvasRef = useRef<NodePlannerCanvasHandle>(null);
  const streamAbortControllerRef = useRef<AbortController | null>(null);
  const aiProvider = useRef(getAiProvider()).current;
  const [isSettingsPanelOpen, setIsSettingsPanelOpen] = useState(false);
  const [contextMenuState, setContextMenuState] = useState<ContextMenuState | null>(null);
  const [toasts, setToasts] = useState<ToastMessage[]>([]);
  const [nodeSearchQuery, setNodeSearchQuery] = useState('');
  const [copiedNodes, setCopiedNodes] = useState<NodeData[] | null>(null);
  const [copiedEdges, setCopiedEdges] = useState<EdgeData[] | null>(null);
  const [pasteCount, setPasteCount] = useState(0);

  const dismissToast = useCallback((id: string) => {
    setToasts(prev => prev.filter(toast => toast.id !== id));
  }, []);

  const pushToast = useCallback((type: ToastType, title: string, description?: string, ttl = 4500) => {
    const id = generateId('toast');
    setToasts(prev => [...prev, { id, type, title, description }]);
    window.setTimeout(() => dismissToast(id), ttl);
  }, [dismissToast]);

  // State for tracking processed AI messages to prevent duplicate action processing
  const [processedAiMessageIds, setProcessedAiMessageIds] = useState<Set<string>>(new Set());
  const [recentlyCreatedNodes, setRecentlyCreatedNodes] = useState<Map<string, number>>(new Map());
  const [recentOpenclawActions, setRecentOpenclawActions] = useState<Array<{ action: string; payload?: any; timestamp: number }>>([]);
  const openclawPollRef = useRef<number | null>(null);
  const openclawSocketRef = useRef<WebSocket | null>(null);

  const [apiHealthy, setApiHealthy] = useState<boolean>(true);
  const [isCheckingHealth, setIsCheckingHealth] = useState<boolean>(false);
  const isCheckingHealthRef = useRef(false);
  const [requireAiApproval, setRequireAiApproval] = useState<boolean>(() => {
    const stored = localStorage.getItem('cognicraft_require_ai_approval');
    return stored === null ? true : stored === 'true';
  });
  const [pendingAiActions, setPendingAiActions] = useState<Array<{ id: string; projectId: string; actions: AiAction[] }>>([]);

  const backendProjectsRef = useRef<BackendProject[]>([]);
  useEffect(() => {
    backendProjectsRef.current = backendProjects;
  }, [backendProjects]);

  const nodesRef = useRef<NodeData[]>(nodes);
  useEffect(() => {
    nodesRef.current = nodes;
  }, [nodes]);

  const edgesRef = useRef<EdgeData[]>(edges);
  useEffect(() => {
    edgesRef.current = edges;
  }, [edges]);

  const seenOpenClawActionIdsRef = useRef<Set<string>>(new Set());

  const checkApiHealth = useCallback(async () => {
    if (isCheckingHealthRef.current) return;
    isCheckingHealthRef.current = true;
    setIsCheckingHealth(true);
    try {
      const ok = await apiClient.health();
      setApiHealthy(ok);
      if (!ok) {
        pushToast('warning', 'Backend unavailable', 'Unable to reach the API. Some features may not work.');
      }
    } finally {
      isCheckingHealthRef.current = false;
      setIsCheckingHealth(false);
    }
  }, [pushToast]);

  const refreshMissionTelemetry = useCallback(async (projectId: string) => {
    if (!projectId || !isWorkspaceSyncActiveRef.current) return;
    try {
      const [mission, git, wsList] = await Promise.all([
        workspaceSyncService.getMissionState(projectId, { activityLimit: 40, commandStatus: 'pending' }),
        workspaceSyncService.getGitTelemetry(projectId),
        workspaceSyncService.listWorkspaces().catch(() => null),
      ]);
      setMissionState(mission);
      setGitTelemetry(git);
      if (wsList?.workspaces) {
        setRegisteredWorkspaces(wsList.workspaces);
        if (wsList.activeStorePath) {
          setActiveStorePath(wsList.activeStorePath);
        }
      }
    } catch {
      // ignore transient offline telemetry failures
    }
  }, []);

  // Reset processed messages when switching projects
  useEffect(() => {
    setProcessedAiMessageIds(new Set());
    setRecentlyCreatedNodes(new Map());
  }, [currentProjectId]);

  // Clean up old node creation timestamps every 30 seconds
  useEffect(() => {
    const interval = setInterval(() => {
      const now = Date.now();
      setRecentlyCreatedNodes(prev => {
        const updated = new Map(prev);
        for (const [title, timestamp] of updated.entries()) {
          if (now - timestamp > 30000) { // Remove entries older than 30 seconds
            updated.delete(title);
          }
        }
        return updated;
      });
    }, 30000);

    return () => clearInterval(interval);
  }, []);

  // Sync authentication state from AuthWrapper (single source of truth) or initialize standalone
  useEffect(() => {
    let isMounted = true;

    const handleOnline = () => setIsOnline(true);
    const handleOffline = () => setIsOnline(false);

    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);

    if (authState) {
      setIsAuthenticated(authState.isAuthenticated);
      if (authState.user) {
        setCurrentUser(convertBackendUserToLegacy(authState.user));
      } else if (!authState.isAuthenticated) {
        setCurrentUser(projectRepository.loadUser());
      }
      setIsLoading(authState.isLoading);
    } else {
      const initializeStandaloneAuth = async () => {
        try {
          const isUserAuthenticated = authService.isAuthenticated();
          if (isMounted) {
            setIsAuthenticated(isUserAuthenticated);
            if (isUserAuthenticated) {
              const userData = await authService.getCurrentUser();
              if (userData && isMounted) {
                setCurrentUser(convertBackendUserToLegacy(userData));
              }
            }
            setIsLoading(false);
          }
        } catch (error) {
          console.error('[App] Authentication check failed:', error);
          if (isMounted) {
            setIsAuthenticated(false);
            setIsLoading(false);
          }
        }
      };
      initializeStandaloneAuth();
    }

    return () => {
      isMounted = false;
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
    };
  }, [authState, authState?.isAuthenticated, authState?.user?.id, authState?.isLoading]);

  useEffect(() => {
    if (authState?.authError) {
      pushToast('error', 'Authentication failed', authState.authError);
    }
  }, [authState?.authError, pushToast]);

  useEffect(() => {
    apiClient.setErrorHandler((error) => {
      if (error.status === 0) {
        pushToast('error', 'Network error', error.message);
        return;
      }
      if (error.status === 401) {
        pushToast('warning', 'Session expired', 'Please log in again.');
        authState?.clearSession();
        setIsAuthenticated(false);
        setCurrentUser(projectRepository.loadUser());
        setBackendProjects([]);
        return;
      }
      if (error.status >= 500) {
        pushToast('error', 'Server error', error.message);
      }
    });

    return () => apiClient.setErrorHandler(undefined);
  }, [pushToast, authState]);

  useEffect(() => {
    localStorage.setItem('cognicraft_require_ai_approval', requireAiApproval ? 'true' : 'false');
  }, [requireAiApproval]);

  useEffect(() => {
    if (!isOnline) {
      setApiHealthy(false);
      return;
    }
    checkApiHealth();
  }, [isOnline, checkApiHealth]);

  // Load project data with backend integration
  const loadProjectData = useCallback(async (projectId: string) => {
    console.log(`[App] Loading data for project: ${projectId}`);
    
    try {
      if (isAuthenticated && isOnline) {
        const backendProject = backendProjectsRef.current.find(p => p.id === projectId);
        if (backendProject) {
          try {
            const remote = await projectService.getProject(projectId);
            if (remote?.canvas) {
              const remoteNodes = remote.canvas.nodes || [];
              const remoteEdges = remote.canvas.edges || [];

              if (remoteNodes.length || remoteEdges.length) {
                dispatch({
                  type: 'INIT_PROJECT_STATE',
                  payload: {
                    nodes: remoteNodes,
                    edges: remoteEdges,
                    selectedNodeIds: [],
                    selectedEdgeId: null,
                    history: [{ nodes: remoteNodes, edges: remoteEdges, selectedNodeIds: [], selectedEdgeId: null }],
                    historyIndex: 0,
                  },
                });
                setChatMessages([{
                  id: generateId('ai-greet'), sender: 'ai',
                  text: "Hello! I'm your AI planning assistant. How can I help you structure your project today?",
                  timestamp: Date.now()
                }]);
                setConnectingInfo(null);
                setLoadedProjectId(projectId);
                if (canvasRef.current) canvasRef.current.fitView(remoteNodes);
                return;
              }
            }
          } catch (error) {
            console.warn('[App] Failed to load project data from backend, falling back to localStorage:', error);
          }
        }
      }
      
      // Load from local workspace JSON store when MCP sync backend is active (no Postgres required)
      if (!isAuthenticated && isOnline && isWorkspaceSyncActiveRef.current) {
        try {
          const remoteCanvas = await workspaceSyncService.getCanvas(projectId);
          const remoteNodes: NodeData[] = (remoteCanvas.nodes || []).map((node: NodeData) => ({
            ...node,
            width: node.width || NODE_WIDTH,
            height: node.height || NODE_HEIGHT,
            tags: Array.isArray(node.tags) ? node.tags : [],
            iconId: node.iconId || 'github',
            githubIssueUrl: node.githubIssueUrl || undefined,
          }));
          const remoteEdges: EdgeData[] = remoteCanvas.edges || [];
          const remoteGroups: NodeGroup[] = Array.isArray(remoteCanvas.groups) ? remoteCanvas.groups : [];
          setWorkspaceGroups(remoteGroups);
          setWorkspaceProposals(Array.isArray(remoteCanvas.proposals) ? remoteCanvas.proposals : []);
          const localSnapshot = projectRepository.loadProjectSnapshot(projectId);
          const initialChat: ChatMessage[] =
            localSnapshot.chatMessages && localSnapshot.chatMessages.length > 0
              ? localSnapshot.chatMessages
              : [{
                  id: generateId('ai-greet'),
                  sender: 'ai',
                  text: "Hello! I'm your AI planning assistant. How can I help you structure your project today?",
                  timestamp: Date.now(),
                }];

          lastSyncedWorkspaceHashRef.current.set(
            projectId,
            JSON.stringify({ nodes: remoteNodes, edges: remoteEdges, groups: remoteGroups })
          );
          dispatch({
            type: 'INIT_PROJECT_STATE',
            payload: {
              nodes: remoteNodes,
              edges: remoteEdges,
              selectedNodeIds: [],
              selectedEdgeId: null,
              history: [{ nodes: remoteNodes, edges: remoteEdges, selectedNodeIds: [], selectedEdgeId: null }],
              historyIndex: 0,
            },
          });
          setChatMessages(initialChat.map(m => ({ ...m, isProcessing: false })));
          setConnectingInfo(null);
          setLoadedProjectId(projectId);
          void refreshMissionTelemetry(projectId);
          if (canvasRef.current) canvasRef.current.fitView(remoteNodes);
          return;
        } catch (error) {
          console.warn('[App] Failed to load project from local workspace store, falling back to localStorage:', error);
        }
      }

      // Load from ProjectRepository (localStorage)
      let snapshot = projectRepository.loadProjectSnapshot(projectId);

      if (snapshot.hasCorruptData) {
        pushToast('warning', 'Corrupted local data detected', 'Some saved data could not be loaded.');
        const shouldReset = window.confirm(
          'CogniCraft detected corrupted local data for this project. Reset local data and start fresh?'
        );
        if (shouldReset) {
          projectRepository.deleteProjectData(projectId);
          snapshot = projectRepository.loadProjectSnapshot(projectId);
          pushToast('info', 'Local data reset', 'Corrupted local project data was cleared.');
        }
      }

      const initialNodes: NodeData[] = (snapshot.nodes || []).map((node: NodeData) => ({
          ...node,
          width: node.width || NODE_WIDTH,
          height: node.height || NODE_HEIGHT,
          tags: Array.isArray(node.tags) ? node.tags : [],
          iconId: node.iconId || 'github',
          githubIssueUrl: node.githubIssueUrl || undefined,
      }));
      const initialEdges: EdgeData[] = snapshot.edges || [];
      const initialSelectedNodes: string[] = snapshot.selectedNodeIds || [];
      const initialSelectedEdge: string | null = snapshot.selectedEdgeId ?? null;
      const initialChat: ChatMessage[] = snapshot.chatMessages && snapshot.chatMessages.length > 0 ? snapshot.chatMessages : [{
          id: generateId('ai-greet'), sender: 'ai',
          text: "Hello! I'm your AI planning assistant. How can I help you structure your project today?",
          timestamp: Date.now()
      }];

      const loadedHistory: HistoryState[] = snapshot.history || [];
      let initialHistory: HistoryState[];
      let initialHistoryIndex: number;

      if (loadedHistory.length > 0) {
          initialHistory = loadedHistory;
          initialHistoryIndex = Number.isFinite(snapshot.historyIndex) ? snapshot.historyIndex : initialHistory.length - 1;
          if (initialHistoryIndex < 0 || initialHistoryIndex >= initialHistory.length) {
               initialHistoryIndex = initialHistory.length - 1;
          }
      } else {
          initialHistory = [{ nodes: initialNodes, edges: initialEdges, selectedNodeIds: initialSelectedNodes, selectedEdgeId: initialSelectedEdge }];
          initialHistoryIndex = 0;
      }
      
      dispatch({
        type: 'INIT_PROJECT_STATE',
        payload: {
          nodes: initialNodes,
          edges: initialEdges,
          selectedNodeIds: initialSelectedNodes,
          selectedEdgeId: initialSelectedEdge,
          history: initialHistory,
          historyIndex: initialHistoryIndex,
        },
      });
      setChatMessages(initialChat.map(m => ({...m, isProcessing: false})));
      setConnectingInfo(null);
      setLoadedProjectId(projectId);
      if (canvasRef.current) canvasRef.current.fitView(initialNodes);

    } catch (error) {
      console.error('[App] Failed to load project data:', error);
      // Initialize with empty state on error
      const initialHistory = [{ nodes: [], edges: [], selectedNodeIds: [], selectedEdgeId: null }];
      dispatch({
        type: 'INIT_PROJECT_STATE',
        payload: {
          nodes: [],
          edges: [],
          selectedNodeIds: [],
          selectedEdgeId: null,
          history: initialHistory,
          historyIndex: 0,
        },
      });
      setChatMessages([{
        id: generateId('ai-greet'), sender: 'ai',
        text: "Hello! I'm your AI planning assistant. How can I help you structure your project today?",
        timestamp: Date.now()
      }]);
      setConnectingInfo(null);
      setLoadedProjectId(projectId);
    }
  }, [isAuthenticated, isOnline, pushToast]);

  // Initialize projects once auth status settles (without re-running on CRUD updates to backendProjects)
  const loadProjectDataRef = useRef(loadProjectData);
  useEffect(() => {
    loadProjectDataRef.current = loadProjectData;
  }, [loadProjectData]);

  useEffect(() => {
    if (isLoading) return;
    let isMounted = true;

    const initializeProjects = async () => {
      const savedProjects = projectRepository.loadProjects();
      const savedCurrentProjectId = projectRepository.loadCurrentProjectId();

      let loadedProjects: LegacyProject[] = savedProjects.map((p: LegacyProject) => ({
        ...p,
        githubRepoUrl: p.githubRepoUrl || '',
        teamMemberUsernames: Array.isArray(p.teamMemberUsernames) ? p.teamMemberUsernames : []
      }));

      let fetchedBackendProjects: BackendProject[] = [];
      if (isAuthenticated && navigator.onLine) {
        try {
          fetchedBackendProjects = await projectService.getProjects();
          if (!isMounted) return;
          setBackendProjects(fetchedBackendProjects);
          backendProjectsRef.current = fetchedBackendProjects;
        } catch (error) {
          console.error('[App] Failed to load backend projects:', error);
        }
      } else if (!isAuthenticated) {
        setBackendProjects([]);
        backendProjectsRef.current = [];
      }

      if (isAuthenticated && fetchedBackendProjects.length > 0) {
        const backendAsLegacy: LegacyProject[] = fetchedBackendProjects.map(p => {
          const teamMembers = Array.isArray(p.team_members)
            ? p.team_members
            : (Array.isArray(p.team_member_usernames)
              ? p.team_member_usernames.map(username => ({ username, role: 'editor' as const }))
              : []);

          return {
            id: p.id,
            name: p.name,
            ownerUsername: authState?.user?.username || currentUser?.username || 'local',
            createdAt: p.created_at ? Date.parse(p.created_at) : Date.now(),
            githubRepoUrl: p.github_repo_url || '',
            teamMemberUsernames: teamMembers.map(member => member.username),
            teamMembers,
          };
        });

        const merged = new Map<string, LegacyProject>();
        loadedProjects.forEach(p => merged.set(p.id, p));
        backendAsLegacy.forEach(p => merged.set(p.id, p));
        loadedProjects = Array.from(merged.values());
      }

      let workspaceEnabled = false;
      if (!isAuthenticated && navigator.onLine) {
        const wsStatus = await workspaceSyncService.checkStatus();
        if (wsStatus?.enabled && isMounted) {
          workspaceEnabled = true;
          try {
            let wsProjects = await workspaceSyncService.listProjects();
            if (wsProjects.length === 0 && loadedProjects.length > 0) {
              for (const localProject of loadedProjects) {
                const snap = projectRepository.loadProjectSnapshot(localProject.id);
                await workspaceSyncService.createProject({
                  id: localProject.id,
                  name: localProject.name,
                  ownerUsername: localProject.ownerUsername,
                  githubRepoUrl: localProject.githubRepoUrl || undefined,
                  teamMembers: localProject.teamMembers,
                  teamMemberUsernames: localProject.teamMemberUsernames,
                  nodes: snap.nodes || [],
                  edges: snap.edges || [],
                });
              }
              wsProjects = await workspaceSyncService.listProjects();
            }
            if (wsProjects.length > 0) {
              loadedProjects = wsProjects.map((p) => ({
                id: p.id,
                name: p.name,
                ownerUsername: p.ownerUsername || 'local',
                createdAt: p.createdAt,
                githubRepoUrl: p.githubRepoUrl || '',
                teamMemberUsernames: p.teamMemberUsernames || [],
                teamMembers: p.teamMembers || [],
              }));
            }
          } catch (error) {
            console.warn('[App] Failed to initialize local workspace sync:', error);
            workspaceEnabled = false;
          }
        }
      }

      if (!isMounted) return;
      isWorkspaceSyncActiveRef.current = workspaceEnabled;
      setIsWorkspaceSyncActive(workspaceEnabled);

      let activeProjectId = savedCurrentProjectId;
      if (loadedProjects.length > 0) {
        setProjects(loadedProjects);
        if (!activeProjectId || !loadedProjects.find(p => p.id === activeProjectId)) {
          activeProjectId = loadedProjects[0].id;
        }
      } else {
        const newProject: LegacyProject = {
          id: generateId('project'),
          name: 'Default Project',
          ownerUsername: authState?.user?.username || currentUser?.username || 'local',
          createdAt: Date.now(),
          githubRepoUrl: '',
          teamMemberUsernames: [],
        };
        if (workspaceEnabled) {
          try {
            await workspaceSyncService.createProject({
              id: newProject.id,
              name: newProject.name,
              ownerUsername: newProject.ownerUsername,
            });
          } catch {
            // keep local project fallback
          }
        }
        setProjects([newProject]);
        activeProjectId = newProject.id;
      }

      setProjectsInitialized(true);
      setCurrentProjectId(activeProjectId);
      if (activeProjectId) {
        loadProjectDataRef.current(activeProjectId);
      }
    };

    initializeProjects();

    return () => {
      isMounted = false;
    };
  }, [isLoading, isAuthenticated, authState?.user?.id]);

  // Auto-save project data with backend integration (only after current project has hydrated)
  useEffect(() => {
    if (!currentProjectId || loadedProjectId !== currentProjectId) return;

    projectRepository.saveProjectSnapshotDebounced(currentProjectId, {
      nodes,
      edges,
      chatMessages,
      selectedNodeIds,
      selectedEdgeId,
      history,
      historyIndex,
    });

    projectRepository.scheduleBackendCanvasSave(
      currentProjectId,
      { nodes, edges, selectedNodeIds, selectedEdgeId },
      {
        isAuthenticated,
        isOnline,
        hasBackendProject: !!backendProjects.find(p => p.id === currentProjectId),
      }
    );

    if (!isAuthenticated && isOnline && isWorkspaceSyncActive) {
      const hash = JSON.stringify({ nodes, edges, groups: workspaceGroups });
      if (lastSyncedWorkspaceHashRef.current.get(currentProjectId) !== hash) {
        if (workspaceSaveTimerRef.current !== null) {
          window.clearTimeout(workspaceSaveTimerRef.current);
        }
        workspaceSaveTimerRef.current = window.setTimeout(() => {
          workspaceSaveTimerRef.current = null;
          workspaceSyncService
            .saveCanvas(currentProjectId, nodes, edges, workspaceGroups)
            .then(() => {
              lastSyncedWorkspaceHashRef.current.set(currentProjectId, hash);
            })
            .catch(() => {
              // ignore transient sync failures
            });
        }, 600);
      }
    }
  }, [
    nodes,
    edges,
    workspaceGroups,
    chatMessages,
    selectedNodeIds,
    selectedEdgeId,
    history,
    historyIndex,
    currentProjectId,
    loadedProjectId,
    isAuthenticated,
    isOnline,
    isWorkspaceSyncActive,
    backendProjects,
  ]);

  // Subscribe to live external updates from cognicraft-mcp / local workspace JSON store
  useEffect(() => {
    if (!isWorkspaceSyncActive || isAuthenticated) return;

    const disconnect = workspaceSyncService.connectWebSocket(async (event) => {
      try {
        const wsProjects = await workspaceSyncService.listProjects();
        setProjects(
          wsProjects.map((p) => ({
            id: p.id,
            name: p.name,
            ownerUsername: p.ownerUsername || 'local',
            createdAt: p.createdAt,
            githubRepoUrl: p.githubRepoUrl || '',
            teamMemberUsernames: p.teamMemberUsernames || [],
            teamMembers: p.teamMembers || [],
          }))
        );

        const activeId = currentProjectId;
        if (!activeId) return;
        const stillExists = wsProjects.some((p) => p.id === activeId);
        if (!stillExists) {
          if (wsProjects.length > 0) {
            setCurrentProjectId(wsProjects[0].id);
            loadProjectDataRef.current(wsProjects[0].id);
          }
          return;
        }
        if (event.projectIds?.length > 0 && !event.projectIds.includes(activeId)) {
          return;
        }

        const remoteCanvas = await workspaceSyncService.getCanvas(activeId);
        const remoteNodes: NodeData[] = (remoteCanvas.nodes || []).map((node: NodeData) => ({
          ...node,
          width: node.width || NODE_WIDTH,
          height: node.height || NODE_HEIGHT,
          tags: Array.isArray(node.tags) ? node.tags : [],
          iconId: node.iconId || 'github',
          githubIssueUrl: node.githubIssueUrl || undefined,
        }));
        const remoteEdges: EdgeData[] = remoteCanvas.edges || [];
        const remoteGroups: NodeGroup[] = Array.isArray(remoteCanvas.groups) ? remoteCanvas.groups : [];
        setWorkspaceProposals(Array.isArray(remoteCanvas.proposals) ? remoteCanvas.proposals : []);
        void refreshMissionTelemetry(activeId);
        const remoteHash = JSON.stringify({ nodes: remoteNodes, edges: remoteEdges, groups: remoteGroups });
        if (lastSyncedWorkspaceHashRef.current.get(activeId) === remoteHash) {
          return;
        }
        lastSyncedWorkspaceHashRef.current.set(activeId, remoteHash);
        setWorkspaceGroups(remoteGroups);
        dispatch({
          type: 'INIT_PROJECT_STATE',
          payload: {
            nodes: remoteNodes,
            edges: remoteEdges,
            selectedNodeIds: [],
            selectedEdgeId: null,
            history: [{ nodes: remoteNodes, edges: remoteEdges, selectedNodeIds: [], selectedEdgeId: null }],
            historyIndex: 0,
          },
        });
        pushToast('info', 'Canvas synced', 'Updated by connected MCP / workspace client.');
      } catch (error) {
        console.warn('[App] Failed to apply live workspace update:', error);
      }
    });

    return () => {
      disconnect();
      if (workspaceSaveTimerRef.current !== null) {
        window.clearTimeout(workspaceSaveTimerRef.current);
        workspaceSaveTimerRef.current = null;
      }
    };
  }, [isWorkspaceSyncActive, isAuthenticated, currentProjectId, pushToast]);

  useEffect(() => {
    if (!projectsInitialized) return;
    projectRepository.saveProjects(projects);
  }, [projects, projectsInitialized]);
  useEffect(() => { if (currentProjectId) projectRepository.saveCurrentProjectId(currentProjectId); }, [currentProjectId]);
  useEffect(() => { currentUser && projectRepository.saveUser(currentUser); }, [currentUser]);

  useEffect(() => {
    const flushSnapshot = () => {
      if (!currentProjectId || loadedProjectId !== currentProjectId) return;
      projectRepository.saveProjectSnapshot(currentProjectId, {
        nodes,
        edges,
        chatMessages,
        selectedNodeIds,
        selectedEdgeId,
        history,
        historyIndex,
      });
      projectRepository.flushProjectSaves(currentProjectId, {
        isAuthenticated,
        isOnline,
        hasBackendProject: !!backendProjects.find(p => p.id === currentProjectId),
      });
    };

    const handleBeforeUnload = () => {
      flushSnapshot();
    };

    const handleVisibilityChange = () => {
      if (document.visibilityState === 'hidden') {
        flushSnapshot();
      }
    };

    window.addEventListener('beforeunload', handleBeforeUnload);
    document.addEventListener('visibilitychange', handleVisibilityChange);

    return () => {
      window.removeEventListener('beforeunload', handleBeforeUnload);
      document.removeEventListener('visibilitychange', handleVisibilityChange);
    };
  }, [
    currentProjectId,
    loadedProjectId,
    nodes,
    edges,
    chatMessages,
    selectedNodeIds,
    selectedEdgeId,
    history,
    historyIndex,
    isAuthenticated,
    isOnline,
    backendProjects,
  ]);

  const setNodesInternal = useCallback((updater: StateUpdater<NodeData[]>) => {
    if (!currentProjectId) return;
    dispatch({ type: 'SET_NODES', updater });
  }, [currentProjectId]);

  const setEdgesInternal = useCallback((updater: StateUpdater<EdgeData[]>) => {
    if (!currentProjectId) return;
    dispatch({ type: 'SET_EDGES', updater });
  }, [currentProjectId]);

  const setSelectedNodeIdsInternal = useCallback((updater: StateUpdater<string[]>) => {
    if (!currentProjectId) return;
    dispatch({ type: 'SET_SELECTED_NODE_IDS', updater });
  }, [currentProjectId]);

  const setSelectedEdgeIdInternal = useCallback((updater: StateUpdater<string | null>) => {
    if (!currentProjectId) return;
    dispatch({ type: 'SET_SELECTED_EDGE_ID', updater });
  }, [currentProjectId]);

  const commitHistory = useCallback(() => {
    dispatch({ type: 'COMMIT_HISTORY' });
  }, []);

  const copySelectedNodes = useCallback(() => {
    if (!selectedNodeIds.length) return;
    const selectedNodes = nodes.filter(node => selectedNodeIds.includes(node.id));
    const selectedEdges = edges.filter(edge =>
      selectedNodeIds.includes(edge.sourceId) && selectedNodeIds.includes(edge.targetId)
    );
    if (!selectedNodes.length) return;
    setCopiedNodes(selectedNodes);
    setCopiedEdges(selectedEdges);
    setPasteCount(0);
  }, [edges, nodes, selectedNodeIds]);

  const pasteCopiedNodes = useCallback(() => {
    if (!copiedNodes || copiedNodes.length === 0) return;
    const offset = GRID_SIZE * 2 + pasteCount * GRID_SIZE;
    const idMap = new Map<string, string>();

    const newNodes: NodeData[] = copiedNodes.map(node => {
      const newId = generateId('node');
      idMap.set(node.id, newId);
      return {
        ...node,
        id: newId,
        x: node.x + offset,
        y: node.y + offset
      };
    });

    const newEdges: EdgeData[] = (copiedEdges || [])
      .map(edge => {
        const sourceId = idMap.get(edge.sourceId);
        const targetId = idMap.get(edge.targetId);
        if (!sourceId || !targetId) return null;
        return {
          ...edge,
          id: generateId('edge'),
          sourceId,
          targetId
        };
      })
      .filter(Boolean) as EdgeData[];

    setNodesInternal(prev => [...prev, ...newNodes]);
    if (newEdges.length) {
      setEdgesInternal(prev => [...prev, ...newEdges]);
    }
    setSelectedNodeIdsInternal(newNodes.map(node => node.id));
    setSelectedEdgeIdInternal(null);
    setPasteCount(count => count + 1);
    commitHistory();
  }, [copiedEdges, copiedNodes, commitHistory, pasteCount, setEdgesInternal, setNodesInternal, setSelectedEdgeIdInternal, setSelectedNodeIdsInternal]);

  const applyOpenClawAction = useCallback((action: { action: string; payload?: any }) => {
    const payload = action.payload || {};

    if (action.action === 'CREATE_NODE') {
      const newNode: NodeData = {
        id: payload.id || generateId('node'),
        x: payload.x ?? GRID_SIZE * 2,
        y: payload.y ?? GRID_SIZE * 2,
        title: payload.title || 'New Task',
        description: payload.description || 'Describe your task here...',
        status: payload.status || NodeStatus.ToDo,
        width: payload.width || NODE_WIDTH,
        height: payload.height || NODE_HEIGHT,
        tags: Array.isArray(payload.tags) ? payload.tags : [],
        iconId: payload.iconId || 'github',
        githubIssueUrl: payload.githubIssueUrl || undefined,
      };
      setNodesInternal(prev => [...prev, newNode]);
      commitHistory();
      return;
    }

    if (action.action === 'UPDATE_NODE') {
      const nodeId = payload.nodeId || payload.id;
      if (!nodeId) return;
      setNodesInternal(prev => prev.map(node => node.id === nodeId ? {
        ...node,
        title: payload.title ?? node.title,
        description: payload.description ?? node.description,
        status: payload.status ?? node.status,
        x: payload.x ?? node.x,
        y: payload.y ?? node.y,
        width: payload.width ?? node.width,
        height: payload.height ?? node.height,
        tags: Array.isArray(payload.tags) ? payload.tags : node.tags,
        iconId: payload.iconId ?? node.iconId,
        githubIssueUrl: payload.githubIssueUrl ?? node.githubIssueUrl,
      } : node));
      commitHistory();
      return;
    }

    if (action.action === 'CREATE_EDGE') {
      const newEdge: EdgeData = {
        id: payload.id || generateId('edge'),
        sourceId: payload.sourceNodeId,
        targetId: payload.targetNodeId,
        sourceHandle: payload.sourceHandle,
        targetHandle: payload.targetHandle,
      };
      if (!newEdge.sourceId || !newEdge.targetId) return;
      setEdgesInternal(prev => [...prev, newEdge]);
      commitHistory();
      return;
    }

    if (action.action === 'CREATE_SUBTASKS') {
      const parentNodeId = payload.parentNodeId;
      const parentNodeTitle = payload.parentNodeTitle;
      const subtasks = Array.isArray(payload.subtasks) ? payload.subtasks : [];
      if (subtasks.length === 0) return;

      const currentNodes = nodesRef.current;
      const parentNode = parentNodeId
        ? currentNodes.find(n => n.id === parentNodeId)
        : currentNodes.find(n => n.title === parentNodeTitle);
      if (!parentNode) return;

      const createdNodes: NodeData[] = [];
      const createdEdges: EdgeData[] = [];
      const baseX = parentNode.x;
      const baseY = parentNode.y + (parentNode.height || NODE_HEIGHT) + GRID_SIZE * 2;

      subtasks.forEach((task: any, index: number) => {
        const nodeId = task.id || generateId('node');
        const newNode: NodeData = {
          id: nodeId,
          x: task.x ?? baseX,
          y: task.y ?? baseY + index * (NODE_HEIGHT + GRID_SIZE * 2),
          title: task.title || `Subtask ${index + 1}`,
          description: task.description || '',
          status: task.status || NodeStatus.ToDo,
          width: task.width || NODE_WIDTH,
          height: task.height || NODE_HEIGHT,
          tags: Array.isArray(task.tags) ? task.tags : [],
          iconId: task.iconId || 'github',
          githubIssueUrl: task.githubIssueUrl || undefined,
        };
        createdNodes.push(newNode);
        createdEdges.push({
          id: generateId('edge'),
          sourceId: parentNode.id,
          targetId: nodeId,
          sourceHandle: task.sourceHandle,
          targetHandle: task.targetHandle,
        });
      });

      setNodesInternal(prev => [...prev, ...createdNodes]);
      setEdgesInternal(prev => [...prev, ...createdEdges]);
      commitHistory();
    }
  }, [commitHistory, setEdgesInternal, setNodesInternal]);

  const applyOpenClawActionRef = useRef(applyOpenClawAction);
  useEffect(() => {
    applyOpenClawActionRef.current = applyOpenClawAction;
  }, [applyOpenClawAction]);

  const previousProjectIdRef = useRef<string | null>(null);
  useEffect(() => {
    if (previousProjectIdRef.current && previousProjectIdRef.current !== currentProjectId) {
      projectRepository.flushProjectSaves(previousProjectIdRef.current, {
        isAuthenticated,
        isOnline,
        hasBackendProject: !!backendProjects.find(p => p.id === previousProjectIdRef.current),
      });
    }
    previousProjectIdRef.current = currentProjectId;
  }, [currentProjectId, isAuthenticated, isOnline, backendProjects]);

  useEffect(() => {
    if (!currentProjectId || !openclawService.isConfigured()) return;

    let cancelled = false;
    let pollingEnabled = false;

    const addRecent = (action: { action: string; payload?: any }) => {
      setRecentOpenclawActions(prev => [{ ...action, timestamp: Date.now() }, ...prev].slice(0, 25));
    };

    const onAction = (action: { actionId?: string; action: string; payload?: any }) => {
      if (cancelled) return;
      if (action.actionId) {
        if (seenOpenClawActionIdsRef.current.has(action.actionId)) return;
        seenOpenClawActionIdsRef.current.add(action.actionId);
        if (seenOpenClawActionIdsRef.current.size > 500) {
          const oldest = seenOpenClawActionIdsRef.current.values().next().value;
          if (oldest) seenOpenClawActionIdsRef.current.delete(oldest);
        }
      }
      applyOpenClawActionRef.current(action);
      addRecent(action);
    };

    const startPolling = () => {
      if (cancelled || pollingEnabled) return;
      pollingEnabled = true;
      const interval = window.setInterval(async () => {
        if (cancelled) return;
        try {
          const actions = await openclawService.pollActions(currentProjectId);
          actions.forEach(a => onAction(a));
        } catch (error) {
          console.warn('[OpenClaw] Poll failed:', error);
        }
      }, 2000);
      openclawPollRef.current = interval;
    };

    try {
      const socket = openclawService.connectWebSocket(currentProjectId, onAction);
      openclawSocketRef.current = socket;

      socket.addEventListener('close', () => {
        startPolling();
      });
    } catch {
      startPolling();
    }

    return () => {
      cancelled = true;
      if (openclawPollRef.current) {
        window.clearInterval(openclawPollRef.current);
        openclawPollRef.current = null;
      }
      if (openclawSocketRef.current) {
        openclawSocketRef.current.close();
        openclawSocketRef.current = null;
      }
    };
  }, [currentProjectId]);

  // History management is handled in appReducer.

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (!currentProjectId) return;
      const target = event.target as HTMLElement | null;
      if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable)) {
        return;
      }
      const key = event.key.toLowerCase();
      const hasModifier = event.metaKey || event.ctrlKey;

      if (hasModifier && key === 'c') {
        event.preventDefault();
        copySelectedNodes();
        return;
      }

      if (hasModifier && key === 'v') {
        event.preventDefault();
        pasteCopiedNodes();
        return;
      }

      if (hasModifier && key === 'z') {
        event.preventDefault();
        if (event.shiftKey) {
          dispatch({ type: 'REDO' });
        } else {
          dispatch({ type: 'UNDO' });
        }
        return;
      }

      if (hasModifier && key === 'y') {
        event.preventDefault();
        dispatch({ type: 'REDO' });
        return;
      }

      if (selectedEdgeId && (event.key === 'Delete' || event.key === 'Backspace')) {
        event.preventDefault();
        setEdgesInternal(prevEdges => prevEdges.filter(edge => edge.id !== selectedEdgeId));
        setSelectedEdgeIdInternal(null);
        commitHistory();
        return;
      }

      if (selectedNodeIds.length > 0 && (event.key === 'Delete' || event.key === 'Backspace')) {
        event.preventDefault();
        const selectedSet = new Set(selectedNodeIds);
        setNodesInternal(prevNodes => prevNodes.filter(node => !selectedSet.has(node.id)));
        setEdgesInternal(prevEdges => prevEdges.filter(edge =>
          !selectedSet.has(edge.sourceId) && !selectedSet.has(edge.targetId)
        ));
        setSelectedNodeIdsInternal([]);
        commitHistory();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [selectedEdgeId, selectedNodeIds, currentProjectId, commitHistory, copySelectedNodes, pasteCopiedNodes, setEdgesInternal, setNodesInternal, setSelectedEdgeIdInternal, setSelectedNodeIdsInternal]);


  const calculateNewNodePosition = useCallback((parentNode?: NodeData, existingSubtasks?: NodeData[], specificPoint?: Point) => {
    if (specificPoint) {
      return {
        x: Math.round(specificPoint.x / GRID_SIZE) * GRID_SIZE,
        y: Math.round(specificPoint.y / GRID_SIZE) * GRID_SIZE,
      };
    }
    
    let newX = GRID_SIZE * 2;
    let newY = GRID_SIZE * 2;

    if (parentNode) {
        newX = parentNode.x;
        let potentialY = parentNode.y + (parentNode.height || NODE_HEIGHT) + GRID_SIZE * 2;

        if (existingSubtasks && existingSubtasks.length > 0) {
            const directSubtaskIds = new Set(edges.filter(e => e.sourceId === parentNode.id).map(e => e.targetId));
            const relevantSubtasks = existingSubtasks.filter(st => directSubtaskIds.has(st.id));

            if (relevantSubtasks.length > 0) {
                potentialY = Math.max(...relevantSubtasks.map(sn => sn.y + (sn.height || NODE_HEIGHT))) + GRID_SIZE * 1.5;
                
                const subtasksAtSameLevel = relevantSubtasks.filter(sn => Math.abs(sn.y - potentialY) < GRID_SIZE / 2);
                if (subtasksAtSameLevel.length > 0) {
                    newX = Math.max(...subtasksAtSameLevel.map(sn => sn.x + (sn.width || NODE_WIDTH))) + GRID_SIZE * 1.5;
                }
            }
        }
        newY = potentialY;
    } else if (nodes.length > 0) {
        const XOffset = GRID_SIZE * 1.5;
        let lastNode = nodes.reduce((latest, current) => (current.y > latest.y || (current.y === latest.y && current.x > latest.x)) ? current : latest, nodes[0] || {x:0,y:0,width:0,height:0, title:"", description:"", status: NodeStatus.ToDo, id:"", iconId: "github"});
        
        newX = lastNode.x + (lastNode.width || NODE_WIDTH) + XOffset;
        newY = lastNode.y;
    }
    return {
        x: Math.round(newX / GRID_SIZE) * GRID_SIZE,
        y: Math.round(newY / GRID_SIZE) * GRID_SIZE
    };
  }, [nodes, edges, GRID_SIZE, NODE_WIDTH, NODE_HEIGHT]);

  const createNodeAtPosition = useCallback((position: Point) => {
    if (!currentProjectId) return;
    const { x, y } = calculateNewNodePosition(undefined, undefined, position);
    const newNode: NodeData = {
      id: generateId('node'),
      x, y,
      title: 'New Task',
      description: 'Describe your task here...',
      status: NodeStatus.ToDo,
      width: NODE_WIDTH,
      height: NODE_HEIGHT,
      tags: [],
      iconId: 'github',
      githubIssueUrl: undefined,
    };
    setNodesInternal(prev => [...prev, newNode]);
    setSelectedNodeIdsInternal([newNode.id]);
    setSelectedEdgeIdInternal(null);
    commitHistory();
  }, [calculateNewNodePosition, currentProjectId, commitHistory]);

  const manuallyAddNode = useCallback(() => {
    if (!currentProjectId) return;
    const { x, y } = calculateNewNodePosition();
    const newNode: NodeData = {
      id: generateId('node'),
      x, y,
      title: 'New Node',
      description: 'Enter description...',
      status: NodeStatus.ToDo,
      width: NODE_WIDTH,
      height: NODE_HEIGHT,
      tags: [],
      iconId: 'github'
    };
    setNodesInternal(prev => [...prev, newNode]);
    setSelectedNodeIdsInternal([newNode.id]);
    setSelectedEdgeIdInternal(null);
    commitHistory();
  }, [calculateNewNodePosition, currentProjectId, commitHistory]);

  const handleClearCanvas = useCallback(() => {
    if (!currentProjectId) return;
    if (window.confirm('Are you sure you want to clear the entire canvas? This action cannot be undone.')) {
      setNodesInternal([]);
      setEdgesInternal([]);
      setSelectedNodeIdsInternal([]);
      setSelectedEdgeIdInternal(null);
      commitHistory();
    }
  }, [currentProjectId, commitHistory]);

  const handleUpdateNode = useCallback((updatedNode: NodeData) => {
    if (!currentProjectId) return;
    setNodesInternal(prev => 
      prev.map(node => node.id === updatedNode.id ? updatedNode : node)
    );
    commitHistory();
  }, [currentProjectId, commitHistory]);

  const handleDeleteNode = useCallback((nodeId: string) => {
    if (!currentProjectId) return;
    if (window.confirm('Are you sure you want to delete this node?')) {
      setNodesInternal(prev => prev.filter(node => node.id !== nodeId));
      setEdgesInternal(prev => prev.filter(edge => 
        edge.sourceId !== nodeId && edge.targetId !== nodeId
      ));
      setSelectedNodeIdsInternal(prev => prev.filter(id => id !== nodeId));
      commitHistory();
    }
  }, [currentProjectId, commitHistory]);
  
  const handleAddSubtaskNode = useCallback((
    parentNodeId: string, 
    subtaskTitle: string, 
    projectId: string, 
    subtaskDescription?: string, 
    subtaskTags: string[] = [], 
    subtaskIconId: string = 'github', 
    subtaskGithubIssueUrl?: string
  ): NodeData | null => {
    console.log("[handleAddSubtaskNode] Called with parentId:", parentNodeId, "Title:", subtaskTitle);
    if (!projectId) {
      console.error("[handleAddSubtaskNode] Aborting: Null or invalid projectId provided:", projectId);
      return null;
    }

    // Find the parent node to position subtask nearby
    const parentNode = nodes.find(node => node.id === parentNodeId);
    if (!parentNode) {
      console.error("[handleAddSubtaskNode] Parent node not found:", parentNodeId);
      return null;
    }

    // Position subtask to the right of parent node
    const subtaskX = parentNode.x + NODE_WIDTH + 50;
    const subtaskY = parentNode.y;

    const newSubtaskNode: NodeData = {
      id: generateId('subtask'),
      x: subtaskX,
      y: subtaskY,
      title: subtaskTitle,
      description: subtaskDescription || `Subtask of: ${parentNode.title}`,
      status: NodeStatus.ToDo,
      width: NODE_WIDTH,
      height: NODE_HEIGHT,
      tags: subtaskTags,
      iconId: subtaskIconId || 'github',
      githubIssueUrl: subtaskGithubIssueUrl || undefined,
    };

    console.log("[handleAddSubtaskNode] Creating subtask node:", newSubtaskNode.id, "for project:", projectId);
    setNodesInternal(prev => [...prev, newSubtaskNode]);
    
    // Create an edge from parent to subtask
    const newEdge: EdgeData = {
      id: generateId('edge'),
      sourceId: parentNodeId,
      targetId: newSubtaskNode.id,
      sourceHandle: 'right',
      targetHandle: 'left',
    };
    
    setEdgesInternal(prev => [...prev, newEdge]);
    setSelectedNodeIdsInternal([newSubtaskNode.id]);
    setSelectedEdgeIdInternal(null);
    
    return newSubtaskNode;
  }, [nodes]);

  const handleAddSubtaskNodes = useCallback((
    parentNodeId: string,
    subtaskTitles: string[],
    subtaskDescription?: string
  ): NodeData[] => {
    if (!currentProjectId || subtaskTitles.length === 0) return [];

    const parentNode = nodesRef.current.find(node => node.id === parentNodeId);
    if (!parentNode) return [];

    const existingChildren = edgesRef.current
      .filter(edge => edge.sourceId === parentNodeId)
      .map(edge => nodesRef.current.find(n => n.id === edge.targetId))
      .filter((n): n is NodeData => Boolean(n));

    const startX = parentNode.x + (parentNode.width || NODE_WIDTH) + GRID_SIZE * 2.5;
    let nextY = existingChildren.length > 0
      ? Math.max(...existingChildren.map(n => n.y + (n.height || NODE_HEIGHT))) + GRID_SIZE * 1.5
      : parentNode.y;

    const newNodes: NodeData[] = [];
    const newEdges: EdgeData[] = [];

    for (const rawTitle of subtaskTitles) {
      const title = rawTitle.trim();
      if (!title) continue;
      const newSubtask: NodeData = {
        id: generateId('subtask'),
        x: Math.round(startX / GRID_SIZE) * GRID_SIZE,
        y: Math.round(nextY / GRID_SIZE) * GRID_SIZE,
        title,
        description: subtaskDescription || `Subtask of: ${parentNode.title}`,
        status: NodeStatus.ToDo,
        width: NODE_WIDTH,
        height: NODE_HEIGHT,
        tags: [],
        iconId: 'github',
      };
      newNodes.push(newSubtask);
      newEdges.push({
        id: generateId('edge'),
        sourceId: parentNodeId,
        targetId: newSubtask.id,
        sourceHandle: 'right',
        targetHandle: 'left',
      });
      nextY += NODE_HEIGHT + GRID_SIZE * 1.5;
    }

    if (newNodes.length > 0) {
      setNodesInternal(prev => [...prev, ...newNodes]);
      setEdgesInternal(prev => [...prev, ...newEdges]);
      setSelectedNodeIdsInternal([newNodes[newNodes.length - 1].id]);
      setSelectedEdgeIdInternal(null);
      commitHistory();
    }

    return newNodes;
  }, [currentProjectId, setNodesInternal, setEdgesInternal, setSelectedNodeIdsInternal, setSelectedEdgeIdInternal, commitHistory]);

  const applyAiActions = useCallback((actions: AiAction[], projectIdForAction: string | null, messageId: string) => {
    if (!projectIdForAction) {
      console.warn('[applyAiActions] No project ID provided');
      return false;
    }

    if (processedAiMessageIds.has(messageId)) {
      console.log('[applyAiActions] Message already processed, skipping:', messageId);
      return false;
    }

    const workingNodes: NodeData[] = [...nodesRef.current];
    const workingEdges: EdgeData[] = [...edgesRef.current];
    const newNodes: NodeData[] = [];
    const newEdges: EdgeData[] = [];
    const now = Date.now();
    const newlyCreatedTitles = new Map<string, number>();

    const nextRootPosition = (): Point => {
      if (workingNodes.length === 0) {
        return { x: GRID_SIZE * 2, y: GRID_SIZE * 2 };
      }
      const xOffset = GRID_SIZE * 1.5;
      const lastNode = workingNodes.reduce((latest, current) =>
        (current.y > latest.y || (current.y === latest.y && current.x > latest.x)) ? current : latest,
        workingNodes[0]
      );
      return {
        x: Math.round((lastNode.x + (lastNode.width || NODE_WIDTH) + xOffset) / GRID_SIZE) * GRID_SIZE,
        y: Math.round(lastNode.y / GRID_SIZE) * GRID_SIZE,
      };
    };

    for (const actionData of actions) {
      if (actionData.action === 'CREATE_NODE') {
        const title = (actionData.title || 'Untitled Node').trim();
        const lowerTitle = title.toLowerCase();
        const recentTimestamp = recentlyCreatedNodes.get(lowerTitle) ?? newlyCreatedTitles.get(lowerTitle);
        if (recentTimestamp && (now - recentTimestamp) < 30000) {
          continue;
        }
        if (workingNodes.some(node => node.title.toLowerCase() === lowerTitle)) {
          continue;
        }

        const pos = nextRootPosition();
        const newNode: NodeData = {
          id: generateId('node'),
          x: pos.x,
          y: pos.y,
          title,
          description: actionData.description || '',
          status: NodeStatus.ToDo,
          width: NODE_WIDTH,
          height: NODE_HEIGHT,
          tags: actionData.tags || [],
          iconId: actionData.iconId || 'github',
          githubIssueUrl: actionData.githubIssueUrl || undefined,
        };
        workingNodes.push(newNode);
        newNodes.push(newNode);
        newlyCreatedTitles.set(lowerTitle, now);
      } else if (actionData.action === 'CREATE_SUBTASKS') {
        const parentNode = workingNodes.find(node =>
          node.title.toLowerCase() === actionData.parentNodeTitle?.toLowerCase()
        );

        if (parentNode && actionData.subtasks) {
          const existingChildren = workingEdges
            .filter(edge => edge.sourceId === parentNode.id)
            .map(edge => workingNodes.find(n => n.id === edge.targetId))
            .filter((n): n is NodeData => Boolean(n));

          const startX = parentNode.x + (parentNode.width || NODE_WIDTH) + GRID_SIZE * 2.5;
          let nextY = existingChildren.length > 0
            ? Math.max(...existingChildren.map(n => n.y + (n.height || NODE_HEIGHT))) + GRID_SIZE * 1.5
            : parentNode.y;

          for (const subtask of actionData.subtasks) {
            const newSubtask: NodeData = {
              id: generateId('subtask'),
              x: Math.round(startX / GRID_SIZE) * GRID_SIZE,
              y: Math.round(nextY / GRID_SIZE) * GRID_SIZE,
              title: subtask.title || 'Untitled Subtask',
              description: subtask.description || '',
              status: NodeStatus.ToDo,
              width: NODE_WIDTH,
              height: NODE_HEIGHT,
              tags: subtask.tags || [],
              iconId: subtask.iconId || 'github',
              githubIssueUrl: subtask.githubIssueUrl || undefined,
            };
            const newEdge: EdgeData = {
              id: generateId('edge'),
              sourceId: parentNode.id,
              targetId: newSubtask.id,
              sourceHandle: 'right',
              targetHandle: 'left',
            };
            workingNodes.push(newSubtask);
            workingEdges.push(newEdge);
            newNodes.push(newSubtask);
            newEdges.push(newEdge);
            nextY += NODE_HEIGHT + GRID_SIZE * 1.5;
          }
        } else {
          console.warn('[applyAiActions] Parent node not found for subtasks:', actionData.parentNodeTitle);
        }
      }
    }

    const actionsProcessed = newNodes.length > 0 || newEdges.length > 0;
    if (actionsProcessed) {
      if (newNodes.length > 0) {
        setNodesInternal(prev => [...prev, ...newNodes]);
        setSelectedNodeIdsInternal([newNodes[newNodes.length - 1].id]);
        setSelectedEdgeIdInternal(null);
      }
      if (newEdges.length > 0) {
        setEdgesInternal(prev => [...prev, ...newEdges]);
      }
      if (newlyCreatedTitles.size > 0) {
        setRecentlyCreatedNodes(prev => {
          const next = new Map(prev);
          newlyCreatedTitles.forEach((ts, title) => next.set(title, ts));
          return next;
        });
      }
      commitHistory();
    }

    setProcessedAiMessageIds(prev => new Set([...prev, messageId]));
    return actionsProcessed;
  }, [recentlyCreatedNodes, processedAiMessageIds, commitHistory, setNodesInternal, setEdgesInternal, setSelectedNodeIdsInternal, setSelectedEdgeIdInternal]);

  const processAiResponseForAction = useCallback((aiFullText: string, projectIdForAction: string | null, messageId: string) => {
    if (!projectIdForAction) {
      console.warn('[processAiResponseForAction] No project ID provided');
      return false;
    }

    if (processedAiMessageIds.has(messageId)) {
      console.log('[processAiResponseForAction] Message already processed, skipping:', messageId);
      return false;
    }

    try {
      const actions = parseAiActionsFromResponse(aiFullText);

      if (requireAiApproval && actions.length > 0) {
        setPendingAiActions(prev => {
          if (prev.some(item => item.id === messageId)) return prev;
          return [...prev, { id: messageId, projectId: projectIdForAction, actions }];
        });
        pushToast('info', 'AI actions pending approval', 'Review and apply in Settings.');
        return false;
      }

      return applyAiActions(actions, projectIdForAction, messageId);
    } catch (error) {
      console.error('[processAiResponseForAction] Error processing AI response:', error);
      return false;
    }
  }, [applyAiActions, processedAiMessageIds, requireAiApproval, pushToast]);

  const handleSendChatMessage = useCallback(async (message: string) => {
    if (!currentProjectId || !message.trim()) return;
    
    const userMessage: ChatMessage = {
      id: generateId('user-msg'),
      sender: 'user',
      text: message.trim(),
      timestamp: Date.now()
    };

    setChatMessages(prev => [...prev, userMessage]);
    setIsAiTyping(true);

    // Create an initial AI message that will be updated as chunks arrive
    const aiMessageId = generateId('ai-msg');
    setCurrentAiMessageId(aiMessageId);
    
    const initialAiMessage: ChatMessage = {
      id: aiMessageId,
      sender: 'ai',
      text: '',
      timestamp: Date.now(),
      isProcessing: true
    };
    
    setChatMessages(prev => [...prev, initialAiMessage]);

    streamAbortControllerRef.current?.abort();
    const streamAbortController = new AbortController();
    streamAbortControllerRef.current = streamAbortController;

    try {
      let fullResponseText = '';
      
      const chatPrompt = buildChatPrompt(message);
      const outgoingMessage = aiProvider.id === 'local' ? message : chatPrompt;

      // For now, use the existing AI provider with proper callbacks
      await aiProvider.sendMessageToChatStream(
        outgoingMessage,
        // onChunk callback - updates the AI message with streaming content
        (chunkText: string, isFinalChunk: boolean) => {
          if (!isFinalChunk && chunkText) {
            fullResponseText += chunkText;
          }
          
          setChatMessages(prev => 
            prev.map(msg => 
              msg.id === aiMessageId 
                ? { 
                    ...msg, 
                    text: fullResponseText,
                    isProcessing: !isFinalChunk 
                  }
                : msg
            )
          );
          
          // When streaming is complete, process actions
          if (isFinalChunk) {
            streamAbortControllerRef.current = null;
            console.log('[Chat] AI streaming complete, processing actions...', {
              fullResponseText,
              currentProjectId,
              aiMessageId
            });
            
            // Use setTimeout to ensure the message state is fully updated
            setTimeout(() => {
              processAiResponseForAction(fullResponseText, currentProjectId, aiMessageId);
            }, 200);
          }
        },
        // onError callback
        (errorMessage: string) => {
          streamAbortControllerRef.current = null;
          console.error('[Chat] Error during streaming:', errorMessage);
          setChatMessages(prev => 
            prev.map(msg => 
              msg.id === aiMessageId 
                ? { 
                    ...msg, 
                    text: errorMessage,
                    isProcessing: false 
                  }
                : msg
            )
          );
        },
        { signal: streamAbortController.signal }
      );
    } catch (error) {
      streamAbortControllerRef.current = null;
      console.error('[Chat] Error sending message:', error);
      setChatMessages(prev => 
        prev.map(msg => 
          msg.id === aiMessageId 
            ? { 
                ...msg, 
                text: 'An error occurred while generating response.',
                isProcessing: false 
              }
            : msg
        )
      );
    }

    setIsAiTyping(false);
    setCurrentAiMessageId(null);
  }, [currentProjectId, processAiResponseForAction]);

  const applyPendingAiActions = useCallback((pendingId: string) => {
    const pending = pendingAiActions.find(item => item.id === pendingId);
    if (!pending) return;
    applyAiActions(pending.actions, pending.projectId, pending.id);
    setPendingAiActions(prev => prev.filter(item => item.id !== pendingId));
  }, [pendingAiActions, applyAiActions]);

  const dismissPendingAiActions = useCallback((pendingId: string) => {
    setPendingAiActions(prev => prev.filter(item => item.id !== pendingId));
    setProcessedAiMessageIds(prev => new Set([...prev, pendingId]));
  }, []);

  const handleResetChat = useCallback(() => {
    if (!currentProjectId) return;
    if (window.confirm('Are you sure you want to reset the chat? This will clear all conversation history.')) {
      streamAbortControllerRef.current?.abort();
      streamAbortControllerRef.current = null;
      setChatMessages([{
        id: generateId('ai-greet'),
        sender: 'ai',
        text: "Hello! I'm your AI planning assistant. How can I help you structure your project today?",
        timestamp: Date.now()
      }]);
      aiProvider.resetChatHistory();
    }
  }, [currentProjectId]);

  const primarySelectedNodeId = selectedNodeIds.length > 0 ? selectedNodeIds[selectedNodeIds.length - 1] : null;
  const selectedNodeDetails = primarySelectedNodeId ? nodes.find(n => n.id === primarySelectedNodeId) : null;
  
  const handleInteractionEnd = useCallback(() => {
    if (!currentProjectId) return;
    commitHistory();
  }, [currentProjectId, commitHistory]);

  const handleUndo = useCallback(() => {
    if (!currentProjectId) return;
    dispatch({ type: 'UNDO' });
  }, [currentProjectId]);

  const handleRedo = useCallback(() => {
    if (!currentProjectId) return;
    dispatch({ type: 'REDO' });
  }, [currentProjectId]);

  const toggleGrid = useCallback(() => {
    setShowGrid(prev => !prev);
  }, []);

  const zoomIn = useCallback(() => {
    canvasRef.current?.zoomInCanvas();
  }, []);

  const zoomOut = useCallback(() => {
    canvasRef.current?.zoomOutCanvas();
  }, []);

  const resetZoom = useCallback(() => {
    canvasRef.current?.resetZoom();
  }, []);

  const fitViewToNodes = useCallback(() => {
    canvasRef.current?.fitView(nodes);
  }, [nodes]);

  const toggleRightPanel = useCallback(() => {
    setIsRightPanelOpen(prev => !prev);
  }, []);
  
  const toggleSettingsPanel = useCallback(() => {
    setIsSettingsPanelOpen(prev => !prev);
  }, []);

  const handleLogin = useCallback((username: string) => {
    if (!username.trim()) return;
    const user: LegacyUser = {
      username: username.trim(),
      avatarUrl: `https://github.com/${username.trim()}.png`,
    };
    setCurrentUser(user);
  }, []);

  const handleLogout = useCallback(async () => {
    if (authState?.isAuthenticated) {
      await authState.handleLogout();
    } else if (isAuthenticated) {
      await authService.logout();
    }
    projectRepository.clearUser();
    setIsAuthenticated(false);
    setCurrentUser(null);
    setBackendProjects([]);
    backendProjectsRef.current = [];
  }, [authState, isAuthenticated]);

  const handleGitHubOAuthLogin = useCallback(() => {
    if (authState) {
      authState.handleLogin();
    } else {
      authService.startGitHubAuth();
    }
  }, [authState]);

  const handleCreateProject = useCallback(async (projectName: string) => {
    if (!projectName.trim()) return;
    
    try {
      let newProject: LegacyProject;
      
      if (isAuthenticated && isOnline) {
        // Create project in backend (omit empty github_repo_url)
        const backendProject = await projectService.createProject({
          name: projectName.trim(),
          team_member_usernames: []
        });
        
        // Convert to legacy format
        newProject = {
          id: backendProject.id,
          name: backendProject.name,
          ownerUsername: currentUser?.username || 'local',
          createdAt: Date.now(),
          githubRepoUrl: '',
          teamMemberUsernames: [],
        };
        
        // Update backend projects list
        setBackendProjects(prev => [...prev, backendProject]);
      } else {
        // Create locally (and mirror to MCP workspace store when active)
        newProject = {
          id: generateId('project'),
          name: projectName.trim(),
          ownerUsername: currentUser?.username || 'local',
          createdAt: Date.now(),
          githubRepoUrl: '',
          teamMemberUsernames: [],
        };
        if (isOnline && isWorkspaceSyncActive) {
          await workspaceSyncService.createProject({
            id: newProject.id,
            name: newProject.name,
            ownerUsername: newProject.ownerUsername,
          });
        }
      }
      
      setProjects(prev => [...prev, newProject]);
      setCurrentProjectId(newProject.id);
      await loadProjectData(newProject.id); 
      commitHistory();
    } catch (error) {
      console.error('[App] Failed to create project:', error);
      // Fall back to local creation
      const newProject: LegacyProject = {
        id: generateId('project'),
        name: projectName.trim(),
        ownerUsername: currentUser?.username || 'local',
        createdAt: Date.now(),
        githubRepoUrl: '',
        teamMemberUsernames: [],
      };
      setProjects(prev => [...prev, newProject]);
      setCurrentProjectId(newProject.id);
      await loadProjectData(newProject.id);
      commitHistory();
    }
  }, [currentUser, loadProjectData, isAuthenticated, isOnline, commitHistory]);

  const handleSwitchProject = useCallback((projectId: string) => {
    if (projectId === currentProjectId) return;
    setCurrentProjectId(projectId);
    loadProjectData(projectId);
  }, [currentProjectId, loadProjectData]);

  const handleDeleteProject = useCallback(async (projectId: string) => {
    if (window.confirm(`Are you sure you want to delete project "${projects.find(p=>p.id === projectId)?.name}"? This action cannot be undone.`)) {
        if (isAuthenticated && isOnline && backendProjects.find(p => p.id === projectId)) {
          try {
            await projectService.deleteProject(projectId);
            setBackendProjects(prev => prev.filter(p => p.id !== projectId));
          } catch (error) {
            console.error('[App] Failed to delete backend project:', error);
            pushToast('error', 'Delete failed', 'Unable to delete the project from the server.');
            return;
          }
        } else if (!isAuthenticated && isOnline && isWorkspaceSyncActive) {
          try {
            await workspaceSyncService.deleteProject(projectId);
          } catch (error) {
            console.warn('[App] Failed to delete project from local workspace store:', error);
          }
        }

        const remainingProjects = projects.filter(p => p.id !== projectId);
        setProjects(remainingProjects);
        
        projectRepository.deleteProjectData(projectId);

        if (currentProjectId === projectId) {
            if (remainingProjects.length > 0) {
                setCurrentProjectId(remainingProjects[0].id);
                loadProjectData(remainingProjects[0].id);
            } else {
                const defaultProjectName = "Default Project";
                const newProject: LegacyProject = { id: generateId('project'), name: defaultProjectName, ownerUsername: currentUser?.username || 'local', createdAt: Date.now(), githubRepoUrl: '', teamMemberUsernames: [] };
                setProjects([newProject]);
                setCurrentProjectId(newProject.id);
                loadProjectData(newProject.id);
                commitHistory(); 
            }
        }
    }
  }, [projects, currentProjectId, currentUser, loadProjectData, commitHistory, isAuthenticated, isOnline, backendProjects, pushToast]);

  const handleUpdateProjectDetails = useCallback(async (projectId: string, updates: Partial<Pick<LegacyProject, 'name' | 'githubRepoUrl' | 'teamMemberUsernames' | 'teamMembers'>>) => {
    setProjects(prevProjects => 
      prevProjects.map(p => 
        p.id === projectId ? { ...p, ...updates } : p
      )
    );

    if (updates.teamMembers && !updates.teamMemberUsernames) {
      const usernames = updates.teamMembers.map(member => member.username);
      setProjects(prevProjects => 
        prevProjects.map(p => 
          p.id === projectId ? { ...p, teamMemberUsernames: usernames } : p
        )
      );
    }

    if (isAuthenticated && isOnline && backendProjects.find(p => p.id === projectId)) {
      try {
        const existingProject = projects.find(p => p.id === projectId);
        const payload: Record<string, any> = {
          name: updates.name ?? existingProject?.name,
        };
        if (updates.githubRepoUrl !== undefined) {
          payload.github_repo_url = updates.githubRepoUrl.trim();
        }
        if (updates.teamMembers !== undefined) {
          payload.team_members = updates.teamMembers;
        }
        if (updates.teamMemberUsernames !== undefined) {
          payload.team_member_usernames = updates.teamMemberUsernames;
        }
        const updated = await projectService.updateProject(projectId, payload);
        setBackendProjects(prev => prev.map(p => p.id === projectId ? updated : p));
      } catch (error) {
        console.error('[App] Failed to update backend project:', error);
        pushToast('error', 'Update failed', 'Unable to update the project on the server.');
      }
    } else if (!isAuthenticated && isOnline && isWorkspaceSyncActive) {
      try {
        await workspaceSyncService.updateProject(projectId, updates);
      } catch (error) {
        console.warn('[App] Failed to update project in local workspace store:', error);
      }
    }
  }, [isAuthenticated, isOnline, isWorkspaceSyncActive, backendProjects, projects, pushToast]);

  const currentProject = projects.find(p => p.id === currentProjectId);
  const currentProjectName = currentProject?.name || "";
  const currentProjectTeamAvatars = (currentProject?.teamMembers?.length
    ? currentProject.teamMembers.map(member => member.username)
    : (currentProject?.teamMemberUsernames || []))
    .slice(0, 4) 
    .map(username => `https://github.com/${username.trim()}.png`);
  
  const handleExportMarkdown = useCallback(() => {
    if (!currentProject || nodes.length === 0) {
        pushToast('warning', 'Nothing to export', 'Create at least one node before exporting a Markdown spec.');
        return;
    }
    const markdownContent = generatePlanMarkdown(currentProject, nodes, edges);
    const blob = new Blob([markdownContent], { type: 'text/markdown;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    const safeProjectName = currentProject.name.replace(/[^a-z0-9_.-]/gi, '_') || 'plan';
    link.download = `${safeProjectName}.md`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
    pushToast('success', 'Markdown spec exported', `${safeProjectName}.md downloaded.`);
  }, [currentProject, nodes, edges, pushToast]);

  const handleCopyMarkdown = useCallback(() => {
    if (!currentProject || nodes.length === 0) {
      pushToast('warning', 'Nothing to copy', 'Create at least one node before copying a Markdown spec.');
      return;
    }
    const markdownContent = generatePlanMarkdown(currentProject, nodes, edges);
    navigator.clipboard?.writeText(markdownContent).then(() => {
      pushToast('success', 'Markdown spec copied', 'Ready to paste into T3 Code or any IDE.');
    }).catch(() => {
      pushToast('error', 'Copy failed', 'Clipboard permission was denied.');
    });
  }, [currentProject, nodes, edges, pushToast]);

  const handleAutoLayoutNodes = useCallback(() => {
    if (!currentProjectId || nodes.length < 1) return;
    const laidOutNodes = autoLayoutNodes(nodes, edges);
    setNodesInternal(laidOutNodes);
    setEdgesInternal(prev => recomputeEdgeHandles(laidOutNodes, prev));
    commitHistory();
    if(canvasRef.current) canvasRef.current.fitView(laidOutNodes);
  }, [currentProjectId, nodes, edges, commitHistory, setNodesInternal, setEdgesInternal]);

  const handleReviewWorkspaceProposal = useCallback(async (
    proposalId: string,
    decision: 'approve' | 'reject'
  ) => {
    if (!currentProjectId || !isWorkspaceSyncActive) return;
    setIsReviewingProposal(true);
    try {
      const result = await workspaceSyncService.reviewProposal(currentProjectId, proposalId, decision);
      setWorkspaceProposals(Array.isArray(result.proposals) ? result.proposals : []);
      if (decision === 'approve') {
        const nextNodes: NodeData[] = (result.nodes || []).map((node: NodeData) => ({
          ...node,
          width: node.width || NODE_WIDTH,
          height: node.height || NODE_HEIGHT,
          tags: Array.isArray(node.tags) ? node.tags : [],
          iconId: node.iconId || 'github',
          githubIssueUrl: node.githubIssueUrl || undefined,
        }));
        const nextEdges: EdgeData[] = result.edges || [];
        lastSyncedWorkspaceHashRef.current.set(
          currentProjectId,
          JSON.stringify({ nodes: nextNodes, edges: nextEdges })
        );
        dispatch({
          type: 'INIT_PROJECT_STATE',
          payload: {
            nodes: nextNodes,
            edges: nextEdges,
            selectedNodeIds: [],
            selectedEdgeId: null,
            history: [{ nodes: nextNodes, edges: nextEdges, selectedNodeIds: [], selectedEdgeId: null }],
            historyIndex: 0,
          },
        });
        if (canvasRef.current) canvasRef.current.fitView(nextNodes);
        pushToast('success', 'Proposal applied', `"${result.proposal.title}" applied to canvas.`);
      } else {
        pushToast('info', 'Proposal rejected', `"${result.proposal.title}" dismissed.`);
      }
    } catch (error) {
      pushToast('error', 'Review failed', error instanceof Error ? error.message : 'Unable to review proposal.');
    } finally {
      setIsReviewingProposal(false);
    }
  }, [currentProjectId, isWorkspaceSyncActive, pushToast]);

  const handleCheckNodeDrift = useCallback(async (nodeId: string) => {
    if (!currentProjectId || !isWorkspaceSyncActive) return;
    try {
      const currentHash = JSON.stringify({ nodes: nodesRef.current, edges: edgesRef.current });
      if (lastSyncedWorkspaceHashRef.current.get(currentProjectId) !== currentHash) {
        if (workspaceSaveTimerRef.current !== null) {
          window.clearTimeout(workspaceSaveTimerRef.current);
          workspaceSaveTimerRef.current = null;
        }
        await workspaceSyncService.saveCanvas(currentProjectId, nodesRef.current, edgesRef.current);
        lastSyncedWorkspaceHashRef.current.set(currentProjectId, currentHash);
      }
      const report = await workspaceSyncService.checkDrift(currentProjectId, { nodeId });
      const nextNodes: NodeData[] = (report.nodes || []).map((n: NodeData) => ({
        ...n,
        width: n.width || NODE_WIDTH,
        height: n.height || NODE_HEIGHT,
        tags: Array.isArray(n.tags) ? n.tags : [],
        iconId: n.iconId || 'github',
        githubIssueUrl: n.githubIssueUrl || undefined,
      }));
      lastSyncedWorkspaceHashRef.current.set(
        currentProjectId,
        JSON.stringify({ nodes: nextNodes, edges: edgesRef.current })
      );
      setNodesInternal(nextNodes);
      const checked = report.results.find((r) => r.nodeId === nodeId);
      if (!checked) {
        pushToast('info', 'No linked files', 'Add linked files to check drift on this node.');
      } else if (checked.drift.status === 'clean') {
        pushToast('success', 'Plan grounded', checked.drift.summary || 'All linked files clean.');
      } else if (checked.drift.status === 'drifted') {
        pushToast('warning', 'Drift detected', checked.drift.summary || 'Linked files changed.');
      } else {
        pushToast('error', 'Missing files', checked.drift.summary || 'Linked files are missing.');
      }
    } catch (error) {
      pushToast('error', 'Drift check failed', error instanceof Error ? error.message : 'Unable to check drift.');
    }
  }, [currentProjectId, isWorkspaceSyncActive, pushToast, setNodesInternal]);

  const handleRunNodeCheck = useCallback(async (nodeId: string, command: string) => {
    if (!currentProjectId || !isWorkspaceSyncActive) return null;
    try {
      const result = await workspaceSyncService.runNodeCheck(currentProjectId, nodeId, { command });
      const updatedNode: NodeData = {
        ...result.node,
        width: result.node.width || NODE_WIDTH,
        height: result.node.height || NODE_HEIGHT,
        tags: Array.isArray(result.node.tags) ? result.node.tags : [],
        iconId: result.node.iconId || 'github',
        githubIssueUrl: result.node.githubIssueUrl || undefined,
      };
      const nextNodes = nodesRef.current.map((n) => (n.id === nodeId ? updatedNode : n));
      lastSyncedWorkspaceHashRef.current.set(
        currentProjectId,
        JSON.stringify({ nodes: nextNodes, edges: edgesRef.current })
      );
      setNodesInternal(nextNodes);
      if (result.ok) {
        pushToast('success', 'Check passed', `Exit 0 in ${result.durationMs}ms.`);
      } else {
        pushToast('warning', 'Check failed', `Exit ${result.exitCode} in ${result.durationMs}ms.`);
      }
      return {
        ok: result.ok,
        exitCode: result.exitCode,
        durationMs: result.durationMs,
        stdout: result.stdout,
        stderr: result.stderr,
      };
    } catch (error) {
      pushToast('error', 'Run check failed', error instanceof Error ? error.message : 'Unable to run command.');
      return null;
    }
  }, [currentProjectId, isWorkspaceSyncActive, pushToast, setNodesInternal]);

  const handleToggleAutopilot = useCallback(async (nextState: AutopilotState) => {
    if (!currentProjectId || !isWorkspaceSyncActive) return;
    setIsMissionBusy(true);
    try {
      await workspaceSyncService.setAutopilotState(currentProjectId, nextState);
      await refreshMissionTelemetry(currentProjectId);
      pushToast(
        nextState === 'paused' ? 'warning' : 'success',
        nextState === 'paused' ? 'Autopilot paused' : 'Autopilot resumed',
        nextState === 'paused'
          ? 'Agents will pause claiming new tasks until resumed.'
          : 'Agents can claim and execute ready tasks.'
      );
    } catch (error) {
      pushToast('error', 'Autopilot update failed', error instanceof Error ? error.message : 'Unable to update autopilot.');
    } finally {
      setIsMissionBusy(false);
    }
  }, [currentProjectId, isWorkspaceSyncActive, refreshMissionTelemetry, pushToast]);

  const handleEnqueueCommand = useCallback(async (
    type: UiCommandType,
    nodeId?: string,
    payload?: Record<string, any>
  ) => {
    if (!currentProjectId || !isWorkspaceSyncActive) return;
    setIsMissionBusy(true);
    try {
      await workspaceSyncService.enqueueCommand(currentProjectId, { type, nodeId, payload });
      await refreshMissionTelemetry(currentProjectId);
      pushToast('info', 'Command queued', `Queued "${type}" for the next agent poll.`);
    } catch (error) {
      pushToast('error', 'Command failed', error instanceof Error ? error.message : 'Unable to queue command.');
    } finally {
      setIsMissionBusy(false);
    }
  }, [currentProjectId, isWorkspaceSyncActive, refreshMissionTelemetry, pushToast]);

  const handleLogActivity = useCallback(async (message: string) => {
    if (!currentProjectId || !isWorkspaceSyncActive) return;
    try {
      await workspaceSyncService.logActivity(currentProjectId, { message, actor: 'studio-ui' });
      await refreshMissionTelemetry(currentProjectId);
    } catch (error) {
      pushToast('error', 'Log failed', error instanceof Error ? error.message : 'Unable to log activity.');
    }
  }, [currentProjectId, isWorkspaceSyncActive, refreshMissionTelemetry, pushToast]);

  const handleCheckAllDrift = useCallback(async () => {
    if (!currentProjectId || !isWorkspaceSyncActive) return;
    setIsMissionBusy(true);
    try {
      const currentHash = JSON.stringify({ nodes: nodesRef.current, edges: edgesRef.current });
      if (lastSyncedWorkspaceHashRef.current.get(currentProjectId) !== currentHash) {
        if (workspaceSaveTimerRef.current !== null) {
          window.clearTimeout(workspaceSaveTimerRef.current);
          workspaceSaveTimerRef.current = null;
        }
        await workspaceSyncService.saveCanvas(currentProjectId, nodesRef.current, edgesRef.current);
        lastSyncedWorkspaceHashRef.current.set(currentProjectId, currentHash);
      }
      const report = await workspaceSyncService.checkDrift(currentProjectId);
      const nextNodes: NodeData[] = (report.nodes || []).map((n: NodeData) => ({
        ...n,
        width: n.width || NODE_WIDTH,
        height: n.height || NODE_HEIGHT,
        tags: Array.isArray(n.tags) ? n.tags : [],
        iconId: n.iconId || 'github',
        githubIssueUrl: n.githubIssueUrl || undefined,
      }));
      lastSyncedWorkspaceHashRef.current.set(
        currentProjectId,
        JSON.stringify({ nodes: nextNodes, edges: edgesRef.current })
      );
      setNodesInternal(nextNodes);
      await refreshMissionTelemetry(currentProjectId);
      pushToast(
        report.summary.missing > 0 ? 'error' : report.summary.drifted > 0 ? 'warning' : 'success',
        'Drift scan complete',
        `${report.summary.clean} clean · ${report.summary.drifted} drifted · ${report.summary.missing} missing`
      );
    } catch (error) {
      pushToast('error', 'Drift scan failed', error instanceof Error ? error.message : 'Unable to check drift.');
    } finally {
      setIsMissionBusy(false);
    }
  }, [currentProjectId, isWorkspaceSyncActive, refreshMissionTelemetry, pushToast, setNodesInternal]);

  const handleCopyWavePrompt = useCallback((waveNumber?: number) => {
    const computed =
      missionState?.waves && missionState.waves.length > 0
        ? { waves: missionState.waves, currentWave: missionState.currentWave }
        : computeClientWaves(nodesRef.current, edgesRef.current);
    const targetWaveNumber = waveNumber || computed.currentWave || 1;
    const wave = computed.waves.find((w) => w.wave === targetWaveNumber) || computed.waves[0];
    const waveNodeIds = new Set(wave?.nodeIds || []);
    const waveNodes = nodesRef.current.filter((n) => waveNodeIds.has(n.id));
    const prompt = buildT3WavePrompt({
      projectName: currentProjectName || 'CogniCraft Project',
      projectId: currentProjectId,
      waveNumber: wave?.wave || targetWaveNumber,
      waveNodes,
      allNodes: nodesRef.current,
      autopilotState: missionState?.autopilotState || 'running',
      gitBranch: gitTelemetry?.branch,
    });
    navigator.clipboard?.writeText(prompt).then(() => {
      pushToast('success', `Wave ${wave?.wave || targetWaveNumber} prompt copied`, 'Paste into T3 Code to dispatch agents.');
    }).catch(() => {
      pushToast('error', 'Copy failed', 'Clipboard permission was denied.');
    });
  }, [missionState, currentProjectName, currentProjectId, gitTelemetry?.branch, pushToast]);

  const handleFocusNodeFromMission = useCallback((nodeId: string, openInspector = false) => {
    if (!openInspector) {
      skipNextInspectorSwitchRef.current = true;
    }
    setSelectedNodeIdsInternal([nodeId]);
    setSelectedEdgeIdInternal(null);
    canvasRef.current?.focusNode(nodeId);
    if (openInspector) {
      setRightPanelTab('inspector');
    }
  }, [setSelectedNodeIdsInternal, setSelectedEdgeIdInternal]);

  const handleToggleGroupCollapse = useCallback((groupId: string) => {
    setWorkspaceGroups((prev) =>
      prev.map((g) => (g.id === groupId ? { ...g, collapsed: !g.collapsed } : g))
    );
  }, []);

  const handleCreateGroupFromSelection = useCallback(() => {
    if (selectedNodeIds.length === 0) {
      pushToast('info', 'Select nodes first', 'Select one or more nodes to create a collapsible group.');
      return;
    }
    const defaultTitle = `Epic ${workspaceGroupsRef.current.length + 1}`;
    const entered = window.prompt('Group / Epic title:', defaultTitle);
    const title = entered?.trim();
    if (!title) return;
    const palette = ['#3B82F6', '#10B981', '#8B5CF6', '#F59E0B', '#06B6D4'];
    const color = palette[workspaceGroupsRef.current.length % palette.length];
    const groupId = generateId('group');
    const newGroup: NodeGroup = {
      id: groupId,
      title,
      nodeIds: [...selectedNodeIds],
      collapsed: false,
      color,
    };
    const memberSet = new Set(selectedNodeIds);
    setWorkspaceGroups((prev) => [
      ...prev.map((g) => ({ ...g, nodeIds: g.nodeIds.filter((id) => !memberSet.has(id)) })),
      newGroup,
    ]);
    setNodesInternal((prev) =>
      prev.map((n) => (memberSet.has(n.id) ? { ...n, groupId } : n))
    );
    commitHistory();
    pushToast('success', 'Group created', `"${title}" groups ${selectedNodeIds.length} node(s).`);
  }, [selectedNodeIds, setNodesInternal, commitHistory, pushToast]);

  const handleSwitchWorkspace = useCallback(async (workspacePath: string) => {
    if (!isWorkspaceSyncActive) return;
    try {
      const switched = await workspaceSyncService.switchWorkspace({ workspacePath });
      const mappedProjects: LegacyProject[] = switched.projects.map((p) => ({
        id: p.id,
        name: p.name,
        ownerUsername: p.ownerUsername || 'local',
        createdAt: p.createdAt,
        githubRepoUrl: p.githubRepoUrl || '',
        teamMemberUsernames: p.teamMemberUsernames || [],
        teamMembers: p.teamMembers || [],
      }));
      setProjects(mappedProjects);
      setActiveStorePath(switched.storePath);
      if (mappedProjects.length > 0) {
        setCurrentProjectId(mappedProjects[0].id);
        loadProjectDataRef.current(mappedProjects[0].id);
      }
      pushToast('success', 'Workspace switched', workspacePath);
    } catch (error) {
      pushToast('error', 'Switch failed', error instanceof Error ? error.message : 'Unable to switch workspace.');
    }
  }, [isWorkspaceSyncActive, pushToast]);

  const handleSwitchToDefaultStore = useCallback(async () => {
    if (!isWorkspaceSyncActive) return;
    try {
      const switched = await workspaceSyncService.switchWorkspace({ useDefault: true });
      const mappedProjects: LegacyProject[] = switched.projects.map((p) => ({
        id: p.id,
        name: p.name,
        ownerUsername: p.ownerUsername || 'local',
        createdAt: p.createdAt,
        githubRepoUrl: p.githubRepoUrl || '',
        teamMemberUsernames: p.teamMemberUsernames || [],
        teamMembers: p.teamMembers || [],
      }));
      setProjects(mappedProjects);
      setActiveStorePath(switched.storePath);
      if (mappedProjects.length > 0) {
        setCurrentProjectId(mappedProjects[0].id);
        loadProjectDataRef.current(mappedProjects[0].id);
      }
      pushToast('success', 'Switched to Shared Studio Store', switched.storePath);
    } catch (error) {
      pushToast('error', 'Switch failed', error instanceof Error ? error.message : 'Unable to switch store.');
    }
  }, [isWorkspaceSyncActive, pushToast]);

  const handleUpdateNodeStatusQuick = useCallback((nodeId: string, nextStatus: NodeStatus) => {
    setNodesInternal((prev) =>
      prev.map((n) => (n.id === nodeId ? { ...n, status: nextStatus } : n))
    );
    commitHistory();
  }, [setNodesInternal, commitHistory]);

  const handleJumpToCanvasNode = useCallback((nodeId: string) => {
    setActiveView('canvas');
    setSelectedNodeIdsInternal([nodeId]);
    setSelectedEdgeIdInternal(null);
    window.setTimeout(() => {
      canvasRef.current?.focusNode(nodeId);
    }, 30);
  }, [setSelectedNodeIdsInternal, setSelectedEdgeIdInternal]);

  // Global V2 shortcuts: Ctrl/Cmd+K Command Palette, F Focus Path, M Minimap
  useEffect(() => {
    const onGlobalKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setIsCommandPaletteOpen((open) => !open);
        return;
      }
      const target = e.target as HTMLElement | null;
      const isEditingText =
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable);
      if (isEditingText || e.metaKey || e.ctrlKey || e.altKey) return;

      if (e.key.toLowerCase() === 'f') {
        e.preventDefault();
        setFocusPathMode((prev) => !prev);
      } else if (e.key.toLowerCase() === 'm') {
        e.preventDefault();
        setShowMinimap((prev) => !prev);
      }
    };
    window.addEventListener('keydown', onGlobalKey);
    return () => window.removeEventListener('keydown', onGlobalKey);
  }, []);


  const setNodesFromCanvas = useCallback((updater: React.SetStateAction<NodeData[]>) => {
    if (!currentProjectId) return;
    setNodesInternal(updater);
  }, [currentProjectId, setNodesInternal]);

  const setEdgesFromCanvas = useCallback((updater: React.SetStateAction<EdgeData[]>) => {
    if (!currentProjectId) return;
    setEdgesInternal(updater);
  }, [currentProjectId, setEdgesInternal]);

   const setSelectedNodeIdsFromCanvas = useCallback((updater: React.SetStateAction<string[]>) => {
    if (!currentProjectId) return;
    setSelectedNodeIdsInternal(updater);
  }, [currentProjectId, setSelectedNodeIdsInternal]);

  const setSelectedEdgeIdFromCanvas = useCallback((updater: React.SetStateAction<string|null>) => {
    if (!currentProjectId) return;
    setSelectedEdgeIdInternal(updater);
  }, [currentProjectId, setSelectedEdgeIdInternal]);

  const handleOpenContextMenu = useCallback((clientX: number, clientY: number, svgX: number, svgY: number) => {
    setContextMenuState({ clientX, clientY, svgX, svgY, kind: 'canvas' });
  }, []);

  const handleCloseContextMenu = useCallback(() => {
    setContextMenuState(null);
  }, []);

  const handleContextMenuCreateNode = useCallback(() => {
    if (contextMenuState?.kind === 'canvas' && contextMenuState.svgX !== undefined && contextMenuState.svgY !== undefined) {
      createNodeAtPosition({ x: contextMenuState.svgX, y: contextMenuState.svgY });
    }
    handleCloseContextMenu();
  }, [contextMenuState, createNodeAtPosition, handleCloseContextMenu]);

  const handleOpenEdgeContextMenu = useCallback((clientX: number, clientY: number, edgeId: string) => {
    setContextMenuState({ clientX, clientY, kind: 'edge', edgeId });
  }, []);

  const handleContextMenuDeleteEdge = useCallback(() => {
    if (contextMenuState?.kind !== 'edge' || !contextMenuState.edgeId) return;
    setEdgesInternal(prevEdges => prevEdges.filter(edge => edge.id !== contextMenuState.edgeId));
    setSelectedEdgeIdInternal(null);
    commitHistory();
    handleCloseContextMenu();
  }, [contextMenuState, setEdgesInternal, setSelectedEdgeIdInternal, commitHistory, handleCloseContextMenu]);

  // Automatically surface the Inspector tab when a node is selected directly on the canvas
  useEffect(() => {
    if (primarySelectedNodeId) {
      if (skipNextInspectorSwitchRef.current) {
        skipNextInspectorSwitchRef.current = false;
        return;
      }
      setRightPanelTab('inspector');
    }
  }, [primarySelectedNodeId]);

  const showOfflineBanner = !isOnline || !apiHealthy;
  const offlineMessage = !isOnline
    ? 'Offline mode — changes are saved locally in your browser.'
    : 'Backend unreachable — continuing locally until the API comes back.';

  const filteredNodes = useMemo(() => {
    const query = nodeSearchQuery.trim().toLowerCase();
    if (!query) return nodes;
    return nodes.filter(node => {
      const haystack = [
        node.title,
        node.description,
        ...(node.tags || [])
      ].join(' ').toLowerCase();
      return haystack.includes(query);
    });
  }, [nodeSearchQuery, nodes]);

  const filteredNodeIds = useMemo(() => new Set(filteredNodes.map(node => node.id)), [filteredNodes]);

  const filteredEdges = useMemo(() => {
    if (!nodeSearchQuery.trim()) return edges;
    return edges.filter(edge => filteredNodeIds.has(edge.sourceId) && filteredNodeIds.has(edge.targetId));
  }, [edges, filteredNodeIds, nodeSearchQuery]);

  return (
    <>
      {showOfflineBanner && (
        <div className="fixed top-0 left-0 right-0 z-40 h-9 bg-amber-950/90 backdrop-blur-md text-amber-200 text-[12px] px-4 flex items-center justify-between border-b border-amber-500/25">
          <span>{offlineMessage}</span>
          <button
            type="button"
            onClick={checkApiHealth}
            disabled={isCheckingHealth}
            className="text-[11px] font-medium px-2.5 py-0.5 rounded-md bg-amber-500/15 hover:bg-amber-500/25 border border-amber-500/25 disabled:opacity-50"
          >
            {isCheckingHealth ? 'Checking…' : 'Retry'}
          </button>
        </div>
      )}
      <div className={showOfflineBanner ? 'pt-9' : ''}>
        <MainLayout
          header={
            <Header
              onCreateNode={manuallyAddNode}
              onSettingsClick={toggleSettingsPanel}
              onExportMarkdown={handleExportMarkdown}
              currentUser={currentUser}
              projects={projects}
              currentProjectId={currentProjectId}
              currentProjectName={currentProjectName}
              currentProjectRepoUrl={currentProject?.githubRepoUrl}
              currentProjectTeamAvatars={currentProjectTeamAvatars}
              onSwitchProject={handleSwitchProject}
              nodeSearchQuery={nodeSearchQuery}
              onNodeSearchChange={setNodeSearchQuery}
              nodesCount={nodes.length}
              filteredNodesCount={filteredNodes.length}
              isRightPanelOpen={isRightPanelOpen}
              onToggleRightPanel={toggleRightPanel}
              onOpenCommandPalette={() => setIsCommandPaletteOpen(true)}
              workspaces={isWorkspaceSyncActive ? registeredWorkspaces : []}
              activeStorePath={activeStorePath}
              onSwitchWorkspace={(wp) => void handleSwitchWorkspace(wp)}
              onSwitchToDefaultStore={isWorkspaceSyncActive ? () => void handleSwitchToDefaultStore() : undefined}
            />
          }
          canvas={
            <main className="flex-1 relative bg-[#0B0C0F] min-w-0 overflow-hidden">
              {currentProjectId ? (
                <>
                  {/* Top-left floating view switcher pill */}
                  <div className="absolute top-4 left-4 z-20 inline-flex items-center gap-0.5 p-1 rounded-xl bg-[#13151C]/92 backdrop-blur-md border border-white/[0.09] shadow-[0_8px_24px_rgba(0,0,0,0.45)]">
                    {(['canvas', 'waves', 'timeline'] as const).map((view) => (
                      <button
                        key={view}
                        type="button"
                        onClick={() => setActiveView(view)}
                        className={`px-3 py-1 rounded-lg text-[11.5px] font-medium capitalize transition-colors ${
                          activeView === view
                            ? 'bg-accent/22 text-[#F3F4F6] border border-accent/35'
                            : 'text-[#8E96A8] hover:text-white border border-transparent'
                        }`}
                      >
                        {view}
                      </button>
                    ))}
                  </div>

                  <ProposalReviewBanner
                    proposals={workspaceProposals.filter((p) => p.status === 'pending')}
                    onReview={handleReviewWorkspaceProposal}
                    isBusy={isReviewingProposal}
                  />

                  <div className={activeView === 'canvas' ? 'w-full h-full' : 'hidden'}>
                      <NodePlannerCanvas
                        ref={canvasRef}
                        nodes={filteredNodes}
                        edges={filteredEdges}
                        groups={workspaceGroups}
                        onToggleGroupCollapse={handleToggleGroupCollapse}
                        focusPathMode={focusPathMode}
                        showMinimap={showMinimap}
                        setNodes={setNodesFromCanvas}
                        setEdges={setEdgesFromCanvas}
                        selectedNodeIds={selectedNodeIds}
                        setSelectedNodeIds={setSelectedNodeIdsFromCanvas}
                        selectedEdgeId={selectedEdgeId}
                        setSelectedEdgeId={setSelectedEdgeIdFromCanvas}
                        connectingInfo={connectingInfo}
                        setConnectingInfo={setConnectingInfo}
                        showGrid={showGrid}
                        onInteractionEnd={handleInteractionEnd}
                        onCanvasDoubleClick={createNodeAtPosition}
                        onCanvasContextMenu={handleOpenContextMenu}
                        onEdgeContextMenu={handleOpenEdgeContextMenu}
                        onZoomChange={setZoomPercent}
                      />
                      <LeftControlsToolbar
                        showGrid={showGrid}
                        zoomPercent={zoomPercent}
                        onToggleGrid={toggleGrid}
                        onZoomIn={zoomIn}
                        onZoomOut={zoomOut}
                        onResetZoom={resetZoom}
                        onFitToScreen={fitViewToNodes}
                        onUndo={handleUndo}
                        onRedo={handleRedo}
                        canUndo={currentProjectId ? historyIndex > 0 : false}
                        canRedo={currentProjectId ? historyIndex < history.length - 1 && history.length > 0 : false}
                        onAutoLayoutNodes={handleAutoLayoutNodes}
                        onClearCanvas={handleClearCanvas}
                        nodesCount={nodes.length}
                        edgesCount={edges.length}
                        isWorkspaceSyncActive={isWorkspaceSyncActive}
                        focusPathMode={focusPathMode}
                        onToggleFocusPath={() => setFocusPathMode((prev) => !prev)}
                        showMinimap={showMinimap}
                        onToggleMinimap={() => setShowMinimap((prev) => !prev)}
                        canGroupSelected={selectedNodeIds.length >= 1}
                        onGroupSelected={handleCreateGroupFromSelection}
                      />
                  </div>
                  {activeView === 'waves' && (
                    <WavesBoardView
                      nodes={filteredNodes}
                      edges={filteredEdges}
                      groups={workspaceGroups}
                      selectedNodeIds={selectedNodeIds}
                      onUpdateNodeStatus={handleUpdateNodeStatusQuick}
                      onSelectAndInspect={(nodeId) => handleFocusNodeFromMission(nodeId, true)}
                      onJumpToCanvas={handleJumpToCanvasNode}
                      onCopyWavePrompt={(waveNum) => handleCopyWavePrompt(waveNum)}
                    />
                  )}
                  {activeView === 'timeline' && (
                    <TimelineView
                      nodes={filteredNodes}
                      edges={filteredEdges}
                      groups={workspaceGroups}
                      selectedNodeIds={selectedNodeIds}
                      onSelectAndInspect={(nodeId) => handleFocusNodeFromMission(nodeId, true)}
                      onJumpToCanvas={handleJumpToCanvasNode}
                    />
                  )}
                </>
              ) : (
                <div className="w-full h-full flex items-center justify-center text-[13px] text-[#646C7E]">
                  Create or select a project from Settings to begin.
                </div>
              )}
            </main>
          }
          right={
            isRightPanelOpen ? (
              <aside className="w-[352px] h-full flex flex-col border-l border-white/[0.07] bg-[#101116] flex-shrink-0 min-h-0">
                {/* Segmented Tab Switcher */}
                <div className="px-3 pt-2.5 pb-2 border-b border-white/[0.06] flex-shrink-0">
                  <div className="grid grid-cols-2 gap-1 p-1 rounded-lg bg-[#0B0C0F] border border-white/[0.06]">
                    <button
                      type="button"
                      onClick={() => setRightPanelTab('mission')}
                      className={`px-3 py-1.5 rounded-md text-[12px] font-medium transition-colors flex items-center justify-center gap-1.5 ${
                        rightPanelTab === 'mission' || rightPanelTab === 'assistant'
                          ? 'bg-[#1A1D27] text-[#F3F4F6] shadow-sm border border-white/[0.07]'
                          : 'text-[#7E8799] hover:text-[#D5DAE5] border border-transparent'
                      }`}
                    >
                      <span
                        className={`w-1.5 h-1.5 rounded-full ${
                          missionState?.autopilotState === 'paused' ? 'bg-amber-400' : 'bg-emerald-400'
                        }`}
                      />
                      <span>Mission</span>
                      {(missionState?.commands || []).filter((c) => c.status === 'pending').length > 0 && (
                        <span className="font-mono text-[9.5px] px-1 rounded bg-cyan-500/20 text-cyan-200">
                          {(missionState?.commands || []).filter((c) => c.status === 'pending').length}
                        </span>
                      )}
                    </button>
                    <button
                      type="button"
                      onClick={() => setRightPanelTab('inspector')}
                      className={`px-3 py-1.5 rounded-md text-[12px] font-medium transition-colors flex items-center justify-center gap-1.5 ${
                        rightPanelTab === 'inspector'
                          ? 'bg-[#1A1D27] text-[#F3F4F6] shadow-sm border border-white/[0.07]'
                          : 'text-[#7E8799] hover:text-[#D5DAE5] border border-transparent'
                      }`}
                    >
                      <span>Inspector</span>
                      {selectedNodeDetails && (
                        <span className="w-1.5 h-1.5 rounded-full bg-accent" />
                      )}
                    </button>
                  </div>
                </div>

                <div className="flex-1 min-h-0 overflow-hidden">
                  {rightPanelTab === 'mission' ? (
                    <MissionControlPanel
                      projectId={currentProjectId}
                      projectName={currentProjectName}
                      nodes={nodes}
                      edges={edges}
                      isWorkspaceSyncActive={isWorkspaceSyncActive}
                      missionState={missionState}
                      gitTelemetry={gitTelemetry}
                      isBusy={isMissionBusy}
                      onToggleAutopilot={handleToggleAutopilot}
                      onEnqueueCommand={handleEnqueueCommand}
                      onLogActivity={handleLogActivity}
                      onCheckAllDrift={handleCheckAllDrift}
                      onCopyWavePrompt={handleCopyWavePrompt}
                      onFocusNode={handleFocusNodeFromMission}
                      onOpenOfflineAssistant={() => setRightPanelTab('assistant')}
                    />
                  ) : rightPanelTab === 'assistant' ? (
                    <div className="h-full flex flex-col min-h-0">
                      <div className="px-3.5 py-2 border-b border-white/[0.06] bg-[#0E1015] flex items-center justify-between flex-shrink-0">
                        <button
                          type="button"
                          onClick={() => setRightPanelTab('mission')}
                          className="text-[11.5px] font-medium text-[#93C5FD] hover:text-white transition-colors"
                        >
                          ← Back to Mission
                        </button>
                        <span className="font-mono text-[10px] text-[#646C7E]">Legacy local chat</span>
                      </div>
                      <div className="flex-1 min-h-0 overflow-hidden">
                        <ChatPanel
                          messages={chatMessages}
                          onSendMessage={
                            currentProjectId
                              ? handleSendChatMessage
                              : async () => {
                                  setChatMessages(prev => [
                                    ...prev,
                                    {
                                      id: generateId('error-system'),
                                      sender: 'ai',
                                      text: 'Cannot send message: No active project selected.',
                                      timestamp: Date.now(),
                                      isError: true,
                                    },
                                  ]);
                                }
                          }
                          isAiTyping={isAiTyping || !!currentAiMessageId}
                          onResetChat={currentProjectId ? handleResetChat : () => {}}
                          disabled={!currentProjectId}
                          requireAiApproval={requireAiApproval}
                          pendingAiActions={pendingAiActions}
                          onApplyPendingAiAction={applyPendingAiActions}
                          onDismissPendingAiAction={dismissPendingAiActions}
                        />
                      </div>
                    </div>
                  ) : (
                    <NodeEditorSidebar
                      node={selectedNodeDetails ?? null}
                      onUpdateNode={handleUpdateNode}
                      onDeleteNode={handleDeleteNode}
                      onAddSubtaskNode={(parentId, title) =>
                        currentProjectId && handleAddSubtaskNode(parentId, title, currentProjectId, `Subtask of selected parent.`)
                      }
                      onAddSubtaskNodes={(parentId, titles) =>
                        handleAddSubtaskNodes(parentId, titles, `Subtask of selected parent.`)
                      }
                      currentProjectGitHubRepoUrl={currentProject?.githubRepoUrl}
                      isWorkspaceSyncActive={isWorkspaceSyncActive}
                      onCheckNodeDrift={handleCheckNodeDrift}
                      onRunNodeCheck={handleRunNodeCheck}
                    />
                  )}
                </div>
              </aside>
            ) : null
          }
          settings={
            <SettingsPanel
              isOpen={isSettingsPanelOpen}
              onClose={toggleSettingsPanel}
              currentUser={currentUser}
              isBackendAuthenticated={isAuthenticated}
              onGitHubOAuthLogin={handleGitHubOAuthLogin}
              onLogin={handleLogin}
              onLogout={handleLogout}
              projects={projects}
              currentProjectId={currentProjectId}
              onCreateProject={handleCreateProject}
              onSwitchProject={handleSwitchProject}
              onDeleteProject={handleDeleteProject}
              onUpdateProjectDetails={handleUpdateProjectDetails}
              onExportMarkdown={handleExportMarkdown}
              onCopyMarkdown={handleCopyMarkdown}
              currentNodesCount={nodes.length}
              currentEdgesCount={edges.length}
              recentOpenclawActions={recentOpenclawActions}
              requireAiApproval={requireAiApproval}
              onToggleAiApproval={setRequireAiApproval}
              pendingAiActions={pendingAiActions}
              onApplyPendingAiAction={applyPendingAiActions}
              onDismissPendingAiAction={dismissPendingAiActions}
              workspaceProposals={workspaceProposals}
              onReviewWorkspaceProposal={handleReviewWorkspaceProposal}
            />
          }
          contextMenu={
            contextMenuState && currentProjectId ? (
              <ContextMenu
                clientX={contextMenuState.clientX}
                clientY={contextMenuState.clientY}
                onClose={handleCloseContextMenu}
                onCreateNodeAtPosition={contextMenuState.kind === 'canvas' ? handleContextMenuCreateNode : undefined}
                onCopyNodes={contextMenuState.kind === 'canvas' && selectedNodeIds.length > 0 ? copySelectedNodes : undefined}
                onPasteNodes={contextMenuState.kind === 'canvas' && copiedNodes?.length ? pasteCopiedNodes : undefined}
                onDeleteEdge={contextMenuState.kind === 'edge' ? handleContextMenuDeleteEdge : undefined}
              />
            ) : null
          }
        />
      </div>
      <CommandPalette
        isOpen={isCommandPaletteOpen}
        onClose={() => setIsCommandPaletteOpen(false)}
        nodes={nodes}
        projects={projects}
        currentProjectId={currentProjectId}
        workspaces={registeredWorkspaces}
        autopilotState={missionState?.autopilotState || 'running'}
        focusPathMode={focusPathMode}
        showMinimap={showMinimap}
        isWorkspaceSyncActive={isWorkspaceSyncActive}
        onSelectView={setActiveView}
        onToggleAutopilot={() =>
          void handleToggleAutopilot(missionState?.autopilotState === 'paused' ? 'running' : 'paused')
        }
        onCheckAllDrift={() => void handleCheckAllDrift()}
        onCopyWavePrompt={() => handleCopyWavePrompt()}
        onToggleFocusPath={() => setFocusPathMode((prev) => !prev)}
        onToggleMinimap={() => setShowMinimap((prev) => !prev)}
        onCreateNode={manuallyAddNode}
        onGroupSelected={handleCreateGroupFromSelection}
        onAutoLayout={handleAutoLayoutNodes}
        onFitView={fitViewToNodes}
        onExportMarkdown={handleExportMarkdown}
        onJumpToNode={handleJumpToCanvasNode}
        onSwitchProject={handleSwitchProject}
        onSwitchWorkspace={(wp) => void handleSwitchWorkspace(wp)}
      />
      <Toast toasts={toasts} onDismiss={dismissToast} />
    </>
  );
};

export default App;
