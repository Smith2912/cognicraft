import { describe, it, expect } from 'vitest';
import { autoLayoutNodes, recomputeEdgeHandles } from '../services/layoutService';
import { NodeStatus, type NodeData, type EdgeData } from '../types';

const node = (id: string, x = 0, y = 0): NodeData => ({
  id,
  x,
  y,
  title: id,
  description: '',
  status: NodeStatus.ToDo,
});

const edge = (id: string, sourceId: string, targetId: string): EdgeData => ({
  id,
  sourceId,
  targetId,
});

describe('autoLayoutNodes', () => {
  it('returns empty array for empty input', () => {
    expect(autoLayoutNodes([], [])).toEqual([]);
  });

  it('lays out a simple tree top-to-bottom without NaN coordinates', () => {
    const nodes = [node('root'), node('c1'), node('c2')];
    const edges = [edge('e1', 'root', 'c1'), edge('e2', 'root', 'c2')];
    const laidOut = autoLayoutNodes(nodes, edges);

    const byId = new Map(laidOut.map((n) => [n.id, n]));
    expect(byId.get('c1')!.y).toBeGreaterThan(byId.get('root')!.y);
    expect(byId.get('c2')!.y).toBe(byId.get('c1')!.y);
    expect(byId.get('c2')!.x).toBeGreaterThan(byId.get('c1')!.x);
    laidOut.forEach((n) => {
      expect(Number.isFinite(n.x)).toBe(true);
      expect(Number.isFinite(n.y)).toBe(true);
    });
  });

  it('handles DAG shared children without duplicating roots or overlapping', () => {
    const nodes = [node('a', 0, 0), node('b', 300, 0), node('shared', 150, 200)];
    const edges = [edge('e1', 'a', 'shared'), edge('e2', 'b', 'shared')];
    const laidOut = autoLayoutNodes(nodes, edges);
    const byId = new Map(laidOut.map((n) => [n.id, n]));

    expect(byId.get('a')!.y).toBe(byId.get('b')!.y);
    expect(byId.get('shared')!.y).toBeGreaterThan(byId.get('a')!.y);
    expect(byId.get('b')!.x).toBeGreaterThan(byId.get('a')!.x);
  });

  it('terminates cleanly on cyclic graphs and disconnected components', () => {
    const nodes = [node('a'), node('b'), node('c'), node('solo')];
    const edges = [edge('e1', 'a', 'b'), edge('e2', 'b', 'c'), edge('e3', 'c', 'a')];
    const laidOut = autoLayoutNodes(nodes, edges);

    expect(laidOut).toHaveLength(4);
    laidOut.forEach((n) => {
      expect(Number.isFinite(n.x)).toBe(true);
      expect(Number.isFinite(n.y)).toBe(true);
    });
  });

  it('centers multi-parent DAG layers symmetrically with compact gaps', () => {
    const nodes = [node('p1', 0, 0), node('p2', 40, 0), node('p3', 80, 0), node('child', 0, 0)];
    const edges = [
      edge('e1', 'p1', 'child'),
      edge('e2', 'p2', 'child'),
      edge('e3', 'p3', 'child'),
    ];
    const laidOut = autoLayoutNodes(nodes, edges);
    const byId = new Map(laidOut.map((n) => [n.id, n]));

    expect(byId.get('p1')!.y).toBe(byId.get('p2')!.y);
    expect(byId.get('p2')!.y).toBe(byId.get('p3')!.y);
    expect(byId.get('child')!.y).toBeGreaterThan(byId.get('p1')!.y);
    // Child x should match middle parent x (centered under the 3-parent row)
    expect(byId.get('child')!.x).toBe(byId.get('p2')!.x);
  });

  it('recomputes optimal edge handles for vertical and horizontal edges', () => {
    const nodes = [
      { ...node('top', 100, 20), width: 264, height: 128 },
      { ...node('bottom', 100, 260), width: 264, height: 128 },
      { ...node('right', 460, 20), width: 264, height: 128 },
    ];
    const updated = recomputeEdgeHandles(nodes, [
      { ...edge('ev', 'top', 'bottom'), sourceHandle: 'right', targetHandle: 'left' },
      { ...edge('eh', 'top', 'right'), sourceHandle: 'bottom', targetHandle: 'top' },
    ]);

    expect(updated[0].sourceHandle).toBe('bottom');
    expect(updated[0].targetHandle).toBe('top');
    expect(updated[1].sourceHandle).toBe('right');
    expect(updated[1].targetHandle).toBe('left');
  });
});
