import type { WebSocket } from 'ws';
import type { WorkspaceChangeEvent } from './workspaceStore.js';

const workspaceClients = new Set<WebSocket>();

export const addWorkspaceClient = (socket: WebSocket) => {
  workspaceClients.add(socket);
};

export const removeWorkspaceClient = (socket: WebSocket) => {
  workspaceClients.delete(socket);
};

export const broadcastWorkspaceUpdate = (event: WorkspaceChangeEvent): number => {
  if (workspaceClients.size === 0) return 0;
  const payload = JSON.stringify({ type: 'workspace_updated', ...event });
  let delivered = 0;

  for (const client of Array.from(workspaceClients)) {
    if (client.readyState !== 1) {
      workspaceClients.delete(client);
      continue;
    }
    try {
      client.send(payload);
      delivered += 1;
    } catch {
      workspaceClients.delete(client);
    }
  }

  return delivered;
};
