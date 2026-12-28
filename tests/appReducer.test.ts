import { describe, it, expect } from 'vitest';
import { appReducer, createInitialAppState } from '../appReducer';
import { HISTORY_LIMIT } from '../constants';
import { NodeStatus, type NodeData, type EdgeData } from '../types';

const makeNode = (id: string, title = id): NodeData => ({
  id,
  x: 0,
  y: 0,
  title,
  description: '',
  status: NodeStatus.ToDo,
});

const makeEdge = (id: string, sourceId: string, targetId: string): EdgeData => ({
  id,
  sourceId,
  targetId,
});

describe('appReducer', () => {
  it('initializes project state cleanly', () => {
    const base = createInitialAppState();
    const node = makeNode('n1');
    const next = appReducer(base, {
      type: 'INIT_PROJECT_STATE',
      payload: {
        nodes: [node],
        edges: [],
        selectedNodeIds: ['n1'],
        selectedEdgeId: null,
        history: [{ nodes: [node], edges: [], selectedNodeIds: ['n1'], selectedEdgeId: null }],
        historyIndex: 0,
      },
    });
    expect(next.nodes).toEqual([node]);
    expect(next.selectedNodeIds).toEqual(['n1']);
    expect(next.historyIndex).toBe(0);
  });

  it('supports SET_NODES, SET_EDGES, COMMIT_HISTORY, UNDO, and REDO', () => {
    let state = createInitialAppState();
    state = appReducer(state, { type: 'SET_NODES', updater: [makeNode('n1')] });
    state = appReducer(state, { type: 'COMMIT_HISTORY' });
    expect(state.historyIndex).toBe(1);

    state = appReducer(state, { type: 'SET_NODES', updater: (prev) => [...prev, makeNode('n2')] });
    state = appReducer(state, { type: 'SET_EDGES', updater: [makeEdge('e1', 'n1', 'n2')] });
    state = appReducer(state, { type: 'COMMIT_HISTORY' });
    expect(state.historyIndex).toBe(2);
    expect(state.nodes).toHaveLength(2);
    expect(state.edges).toHaveLength(1);

    state = appReducer(state, { type: 'UNDO' });
    expect(state.historyIndex).toBe(1);
    expect(state.nodes).toHaveLength(1);
    expect(state.edges).toHaveLength(0);

    state = appReducer(state, { type: 'UNDO' });
    expect(state.historyIndex).toBe(0);
    expect(state.nodes).toHaveLength(0);

    // Undo at index 0 is a no-op
    state = appReducer(state, { type: 'UNDO' });
    expect(state.historyIndex).toBe(0);

    state = appReducer(state, { type: 'REDO' });
    expect(state.historyIndex).toBe(1);
    expect(state.nodes).toHaveLength(1);
  });

  it('bounds history to HISTORY_LIMIT entries', () => {
    let state = createInitialAppState();
    for (let i = 0; i < HISTORY_LIMIT + 15; i++) {
      state = appReducer(state, { type: 'SET_NODES', updater: [makeNode(`n${i}`)] });
      state = appReducer(state, { type: 'COMMIT_HISTORY' });
    }
    expect(state.history).toHaveLength(HISTORY_LIMIT);
    expect(state.historyIndex).toBe(HISTORY_LIMIT - 1);
    expect(state.nodes[0].id).toBe(`n${HISTORY_LIMIT + 14}`);
  });
});
