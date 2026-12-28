import { apiClient, ApiResponse } from './apiClient.js';
import { API_CONFIG } from './config.js';

export type OpenClawActionType = 'CREATE_NODE' | 'UPDATE_NODE' | 'CREATE_SUBTASKS' | 'CREATE_EDGE';

export interface OpenClawAction {
  actionId?: string;
  projectId: string;
  action: OpenClawActionType;
  payload: any;
}

class OpenClawService {
  private getToken(): string | undefined {
    const token = import.meta.env.VITE_OPENCLAW_TOKEN as string | undefined;
    return token && token.trim().length > 0 ? token.trim() : undefined;
  }

  public isConfigured(): boolean {
    return Boolean(this.getToken());
  }

  private buildHeaders() {
    const token = this.getToken();
    return token ? { 'X-OpenClaw-Token': token } : undefined;
  }

  async enqueueAction(action: OpenClawAction): Promise<void> {
    await apiClient.post('/api/v1/openclaw/queue', action, { headers: this.buildHeaders(), _silent: true });
  }

  async enqueueBulk(projectId: string, actions: OpenClawAction[]): Promise<void> {
    await apiClient.post('/api/v1/openclaw/bulk', { projectId, actions }, { headers: this.buildHeaders(), _silent: true });
  }

  async pollActions(projectId: string): Promise<OpenClawAction[]> {
    const response: ApiResponse<{ actions: OpenClawAction[] }> = await apiClient.get(
      `/api/v1/openclaw/poll?projectId=${encodeURIComponent(projectId)}`,
      { headers: this.buildHeaders(), _silent: true }
    );
    return response.data.actions || [];
  }

  connectWebSocket(projectId: string, onAction: (action: OpenClawAction) => void): WebSocket {
    const baseOrigin = API_CONFIG.BASE_URL || window.location.origin;
    const url = new URL('/api/v1/openclaw/ws', baseOrigin);
    url.protocol = url.protocol === 'https:' ? 'wss:' : 'ws:';
    url.searchParams.set('projectId', projectId);

    const ws = new WebSocket(url.toString());
    const token = this.getToken();

    ws.addEventListener('open', () => {
      if (token) {
        ws.send(JSON.stringify({ type: 'auth', token }));
      }
    });

    ws.addEventListener('message', (event) => {
      try {
        const data = JSON.parse(event.data);
        if (data?.type === 'action' && data.action) {
          onAction(data.action as OpenClawAction);
        }
      } catch {
        // ignore malformed messages
      }
    });

    return ws;
  }
}

export const openclawService = new OpenClawService();
