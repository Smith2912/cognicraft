import { describe, expect, it } from 'vitest';
import {
  COLLAPSED_GROUP_HEIGHT,
  COLLAPSED_GROUP_WIDTH,
  computeFocusLineage,
  computeGroupFrame,
} from '../services/graphUtils';
import { EdgeData, NodeData, NodeGroup, NodeStatus } from '../types';

const makeNode = (
  id: string,
  x: number,
  y: number,
  status: NodeStatus = NodeStatus.ToDo,
  groupId?: string
): NodeData => ({
  id,
  title: id,
  description: '',
  status,
  x,
  y,
  width: 200,
  height: 100,
  groupId,
});

describe('graphUtils', () => {
  it('computes upstream and downstream focus lineage while excluding unrelated branches', () => {
    const edges: EdgeData[] = [
      { id: 'e1', sourceId: 'a', targetId: 'b' },
      { id: 'e2', sourceId: 'b', targetId: 'c' },
      { id: 'e3', sourceId: 'c', targetId: 'd' },
      { id: 'e4', sourceId: 'x', targetId: 'y' },
    ];
    const lineage = computeFocusLineage(['b'], edges);
    expect(Array.from(lineage.nodeIds).sort()).toEqual(['a', 'b', 'c', 'd']);
    expect(Array.from(lineage.edgeIds).sort()).toEqual(['e1', 'e2', 'e3']);
  });

  it('handles cycles safely in computeFocusLineage', () => {
    const edges: EdgeData[] = [
      { id: 'e1', sourceId: 'a', targetId: 'b' },
      { id: 'e2', sourceId: 'b', targetId: 'a' },
    ];
    const lineage = computeFocusLineage(['a'], edges);
    expect(Array.from(lineage.nodeIds).sort()).toEqual(['a', 'b']);
    expect(Array.from(lineage.edgeIds).sort()).toEqual(['e1', 'e2']);
  });

  it('computes expanded, collapsed, and empty group frame geometry', () => {
    const nodes = [
      makeNode('n1', 100, 100, NodeStatus.Done, 'g1'),
      makeNode('n2', 400, 220, NodeStatus.ToDo),
    ];
    const expanded: NodeGroup = { id: 'g1', title: 'Core', nodeIds: ['n1', 'n2'], collapsed: false };
    const expandedFrame = computeGroupFrame(expanded, nodes);
    expect(expandedFrame).not.toBeNull();
    expect(expandedFrame!.x).toBe(76);
    expect(expandedFrame!.y).toBe(56);
    expect(expandedFrame!.width).toBe(548);
    expect(expandedFrame!.height).toBe(288);
    expect(expandedFrame!.doneCount).toBe(1);

    const collapsed: NodeGroup = { ...expanded, collapsed: true };
    const collapsedFrame = computeGroupFrame(collapsed, nodes);
    expect(collapsedFrame!.x).toBe(100);
    expect(collapsedFrame!.y).toBe(100);
    expect(collapsedFrame!.width).toBe(COLLAPSED_GROUP_WIDTH);
    expect(collapsedFrame!.height).toBe(COLLAPSED_GROUP_HEIGHT);

    const emptyNoCoords: NodeGroup = { id: 'g2', title: 'Empty', nodeIds: [] };
    expect(computeGroupFrame(emptyNoCoords, nodes)).toBeNull();
  });
});
