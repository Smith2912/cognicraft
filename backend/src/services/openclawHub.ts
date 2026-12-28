import type { WebSocket } from 'ws';

const clientsByProject = new Map<string, Set<WebSocket>>();

export const addClient = (projectId: string, socket: WebSocket) => {
  const set = clientsByProject.get(projectId) || new Set<WebSocket>();
  set.add(socket);
  clientsByProject.set(projectId, set);
};

export const removeClient = (projectId: string, socket: WebSocket) => {
  const set = clientsByProject.get(projectId);
  if (!set) return;
  set.delete(socket);
  if (set.size === 0) clientsByProject.delete(projectId);
};

export const hasClients = (projectId: string): boolean => {
  const set = clientsByProject.get(projectId);
  return Boolean(set && set.size > 0);
};

export const broadcastAction = (projectId: string, action: any): number => {
  const set = clientsByProject.get(projectId);
  if (!set || set.size === 0) return 0;
  const payload = JSON.stringify({ type: 'action', action });
  let delivered = 0;

  for (const client of Array.from(set)) {
    if (client.readyState !== 1) {
      set.delete(client);
      continue;
    }
    try {
      client.send(payload);
      delivered += 1;
    } catch {
      set.delete(client);
    }
  }

  if (set.size === 0) {
    clientsByProject.delete(projectId);
  }
  return delivered;
};
