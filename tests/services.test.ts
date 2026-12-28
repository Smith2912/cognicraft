import { describe, it, expect, beforeEach } from 'vitest';
import { normalizeApiBaseUrl, buildUrl } from '../services/config';
import { toBackendNode, fromBackendNode, toBackendEdge, fromBackendEdge } from '../services/projectService';
import { isSafeHttpUrl, isValidGitHubIssueUrl } from '../services/urlUtils';
import { projectRepository } from '../services/projectRepository';
import { NodeStatus, type NodeData, type EdgeData } from '../types';

const createMemoryStorage = (): Storage => {
  const store = new Map<string, string>();
  return {
    get length() { return store.size; },
    clear: () => store.clear(),
    getItem: (key: string) => store.get(key) ?? null,
    key: (index: number) => Array.from(store.keys())[index] ?? null,
    removeItem: (key: string) => { store.delete(key); },
    setItem: (key: string, value: string) => { store.set(key, String(value)); },
  };
};

describe('config & urlUtils', () => {
  it('normalizes API base URL without double /api prefixes', () => {
    expect(normalizeApiBaseUrl('')).toBe('');
    expect(normalizeApiBaseUrl('/api')).toBe('');
    expect(normalizeApiBaseUrl('/api/')).toBe('');
    expect(normalizeApiBaseUrl('http://localhost:3001')).toBe('http://localhost:3001');
    expect(normalizeApiBaseUrl('http://localhost:3001/api')).toBe('http://localhost:3001');
    expect(normalizeApiBaseUrl('http://localhost:3001/api/')).toBe('http://localhost:3001');
  });

  it('builds relative endpoint paths with encoded params', () => {
    expect(buildUrl('/api/v1/projects/:id/canvas', { id: 'abc/123' })).toBe('/api/v1/projects/abc%2F123/canvas');
  });

  it('allows only http/https URLs and blocks javascript/data URIs', () => {
    expect(isSafeHttpUrl('https://github.com/org/repo')).toBe(true);
    expect(isSafeHttpUrl('http://localhost:3001')).toBe(true);
    expect(isSafeHttpUrl('javascript:alert(1)')).toBe(false);
    expect(isSafeHttpUrl('data:text/html,<script>alert(1)</script>')).toBe(false);
    expect(isSafeHttpUrl('')).toBe(false);

    expect(isValidGitHubIssueUrl('https://github.com/org/repo/issues/42')).toBe(true);
    expect(isValidGitHubIssueUrl('https://evil.example/org/repo/issues/42')).toBe(false);
    expect(isValidGitHubIssueUrl('javascript://github.com/issues/1')).toBe(false);
  });
});

describe('projectService DTO mappers', () => {
  it('round-trips nodes and edges between camelCase and snake_case', () => {
    const node: NodeData = {
      id: '11111111-1111-4111-8111-111111111111',
      x: 120.4,
      y: 240.6,
      title: 'Design Schema',
      description: 'Add tags column',
      status: NodeStatus.InProgress,
      width: 220,
      height: 100,
      tags: ['Database'],
      iconId: 'database',
      githubIssueUrl: 'https://github.com/org/repo/issues/9',
    };
    const dto = toBackendNode(node);
    expect(dto.x_position).toBe(120);
    expect(dto.y_position).toBe(241);
    expect(dto.icon_id).toBe('database');
    expect(dto.tags).toEqual(['Database']);

    const back = fromBackendNode(dto);
    expect(back).toEqual({
      ...node,
      x: 120,
      y: 241,
    });

    const edge: EdgeData = {
      id: '22222222-2222-4222-8222-222222222222',
      sourceId: node.id,
      targetId: '33333333-3333-4333-8333-333333333333',
      sourceHandle: 'right',
      targetHandle: 'left',
    };
    const edgeDto = toBackendEdge(edge);
    expect(edgeDto.source_node_id).toBe(edge.sourceId);
    expect(edgeDto.target_node_id).toBe(edge.targetId);
    expect(fromBackendEdge(edgeDto)).toEqual(edge);
  });
});

describe('projectRepository', () => {
  beforeEach(() => {
    Object.defineProperty(globalThis, 'localStorage', {
      value: createMemoryStorage(),
      configurable: true,
    });
  });

  it('includes chatMessages in snapshot hash', () => {
    const base = {
      nodes: [],
      edges: [],
      chatMessages: [],
      selectedNodeIds: [],
      selectedEdgeId: null,
      history: [],
      historyIndex: 0,
    };
    const withChat = {
      ...base,
      chatMessages: [{ id: 'm1', sender: 'user' as const, text: 'hello', timestamp: 1 }],
    };
    expect(projectRepository.hashSnapshot(withChat)).not.toBe(projectRepository.hashSnapshot(base));
  });

  it('recovers from corrupt non-array JSON without crashing', () => {
    localStorage.setItem('plannerNodes_p1', '{}');
    localStorage.setItem('plannerEdges_p1', 'null');
    localStorage.setItem('plannerChatMessages_p1', '"not-an-array"');
    const snapshot = projectRepository.loadProjectSnapshot('p1');
    expect(snapshot.hasCorruptData).toBe(true);
    expect(snapshot.nodes).toEqual([]);
    expect(snapshot.edges).toEqual([]);
    expect(snapshot.chatMessages).toEqual([]);
  });
});
