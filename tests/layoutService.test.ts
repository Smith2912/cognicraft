import { describe, it, expect } from 'vitest';
import { autoLayoutNodes } from '../services/layoutService';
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
});
