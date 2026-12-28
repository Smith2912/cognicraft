import { NODE_HEIGHT, NODE_WIDTH } from '../constants';
import { EdgeData, NodeData, NodeGroup, NodeStatus } from '../types';

export interface FocusLineageResult {
  nodeIds: Set<string>;
  edgeIds: Set<string>;
}

export interface GroupFrameGeometry {
  x: number;
  y: number;
  width: number;
  height: number;
  memberNodes: NodeData[];
  doneCount: number;
}

export const COLLAPSED_GROUP_WIDTH = 280;
export const COLLAPSED_GROUP_HEIGHT = 68;

/**
 * Computes all upstream ancestors and downstream descendants connected to seedNodeIds.
 * Cycle-safe BFS in both directions.
 */
export const computeFocusLineage = (
  seedNodeIds: string[],
  edges: EdgeData[]
): FocusLineageResult => {
  const nodeIds = new Set<string>(seedNodeIds);
  const edgeIds = new Set<string>();
  if (seedNodeIds.length === 0) {
    return { nodeIds, edgeIds };
  }

  const incoming = new Map<string, EdgeData[]>();
  const outgoing = new Map<string, EdgeData[]>();

  for (const edge of edges) {
    const outList = outgoing.get(edge.sourceId) ?? [];
    outList.push(edge);
    outgoing.set(edge.sourceId, outList);

    const inList = incoming.get(edge.targetId) ?? [];
    inList.push(edge);
    incoming.set(edge.targetId, inList);
  }

  // Upstream BFS
  const upQueue = [...seedNodeIds];
  const upVisited = new Set<string>(seedNodeIds);
  while (upQueue.length > 0) {
    const current = upQueue.shift();
    if (!current) continue;
    for (const edge of incoming.get(current) ?? []) {
      edgeIds.add(edge.id);
      if (!upVisited.has(edge.sourceId)) {
        upVisited.add(edge.sourceId);
        nodeIds.add(edge.sourceId);
        upQueue.push(edge.sourceId);
      }
    }
  }

  // Downstream BFS
  const downQueue = [...seedNodeIds];
  const downVisited = new Set<string>(seedNodeIds);
  while (downQueue.length > 0) {
    const current = downQueue.shift();
    if (!current) continue;
    for (const edge of outgoing.get(current) ?? []) {
      edgeIds.add(edge.id);
      if (!downVisited.has(edge.targetId)) {
        downVisited.add(edge.targetId);
        nodeIds.add(edge.targetId);
        downQueue.push(edge.targetId);
      }
    }
  }

  return { nodeIds, edgeIds };
};

export const getGroupMemberNodes = (group: NodeGroup, nodes: NodeData[]): NodeData[] => {
  const idSet = new Set(group.nodeIds || []);
  return nodes.filter((node) => node.groupId === group.id || idSet.has(node.id));
};

export const computeGroupFrame = (
  group: NodeGroup,
  nodes: NodeData[]
): GroupFrameGeometry | null => {
  const memberNodes = getGroupMemberNodes(group, nodes);
  const doneCount = memberNodes.filter((n) => n.status === NodeStatus.Done).length;

  if (memberNodes.length === 0) {
    if (typeof group.x === 'number' && typeof group.y === 'number') {
      return {
        x: group.x,
        y: group.y,
        width: group.collapsed ? COLLAPSED_GROUP_WIDTH : group.width || COLLAPSED_GROUP_WIDTH,
        height: group.collapsed ? COLLAPSED_GROUP_HEIGHT : group.height || 160,
        memberNodes,
        doneCount: 0,
      };
    }
    return null;
  }

  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const node of memberNodes) {
    const w = node.width || NODE_WIDTH;
    const h = node.height || NODE_HEIGHT;
    minX = Math.min(minX, node.x);
    minY = Math.min(minY, node.y);
    maxX = Math.max(maxX, node.x + w);
    maxY = Math.max(maxY, node.y + h);
  }

  if (group.collapsed) {
    return {
      x: minX,
      y: minY,
      width: COLLAPSED_GROUP_WIDTH,
      height: COLLAPSED_GROUP_HEIGHT,
      memberNodes,
      doneCount,
    };
  }

  const padX = 24;
  const padTop = 44;
  const padBottom = 24;
  return {
    x: minX - padX,
    y: minY - padTop,
    width: maxX - minX + padX * 2,
    height: maxY - minY + padTop + padBottom,
    memberNodes,
    doneCount,
  };
};
