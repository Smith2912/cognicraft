import { NodeData, EdgeData } from '../types';
import { NODE_WIDTH as DEFAULT_NODE_WIDTH, NODE_HEIGHT as DEFAULT_NODE_HEIGHT, GRID_SIZE } from '../constants';

const Y_SPACING_PARENT_CHILD = DEFAULT_NODE_HEIGHT * 0.75;
const X_SPACING_SIBLING_SUBTREE = DEFAULT_NODE_WIDTH * 0.3;
const X_ROOT_SPACING = DEFAULT_NODE_WIDTH * 0.5;

interface LayoutNode extends NodeData {
  _children: LayoutNode[];
  _parents: string[];
  _x: number;
  _y: number;
  _width: number;
  _height: number;
  _subtreeWidth: number;
  _isRootCandidate: boolean;
}

function buildGraph(originalNodes: NodeData[], edges: EdgeData[]): Map<string, LayoutNode> {
  const nodeMap = new Map<string, LayoutNode>();

  originalNodes.forEach((n) => {
    nodeMap.set(n.id, {
      ...n,
      _children: [],
      _parents: [],
      _x: n.x,
      _y: n.y,
      _width: n.width || DEFAULT_NODE_WIDTH,
      _height: n.height || DEFAULT_NODE_HEIGHT,
      _subtreeWidth: n.width || DEFAULT_NODE_WIDTH,
      _isRootCandidate: true,
    });
  });

  edges.forEach((edge) => {
    const source = nodeMap.get(edge.sourceId);
    const target = nodeMap.get(edge.targetId);
    if (source && target && source.id !== target.id) {
      if (!source._children.some((child) => child.id === target.id)) {
        source._children.push(target);
      }
      if (!target._parents.includes(source.id)) {
        target._parents.push(source.id);
      }
      target._isRootCandidate = false;
    }
  });

  return nodeMap;
}

function computeSubtreeWidths(
  node: LayoutNode,
  treeChildren: Map<string, LayoutNode[]>,
  computed: Set<string>,
  activeStack: Set<string>,
  claimedChildren: Set<string>
): number {
  if (computed.has(node.id)) {
    return node._subtreeWidth;
  }
  activeStack.add(node.id);

  // Claim each non-cycle child once so DAG shared children are not double-counted or re-positioned
  const ownedChildren: LayoutNode[] = [];
  for (const child of node._children) {
    if (activeStack.has(child.id) || claimedChildren.has(child.id)) {
      continue;
    }
    claimedChildren.add(child.id);
    ownedChildren.push(child);
  }
  treeChildren.set(node.id, ownedChildren);

  if (ownedChildren.length === 0) {
    node._subtreeWidth = node._width;
  } else {
    let childrenTotalWidth = 0;
    ownedChildren.forEach((child, index) => {
      childrenTotalWidth += computeSubtreeWidths(child, treeChildren, computed, activeStack, claimedChildren);
      if (index < ownedChildren.length - 1) {
        childrenTotalWidth += X_SPACING_SIBLING_SUBTREE;
      }
    });
    node._subtreeWidth = Math.max(node._width, childrenTotalWidth);
  }

  activeStack.delete(node.id);
  computed.add(node.id);
  return node._subtreeWidth;
}

function assignPositions(
  node: LayoutNode,
  currentX: number,
  currentY: number,
  treeChildren: Map<string, LayoutNode[]>,
  positioned: Set<string>
): void {
  if (positioned.has(node.id)) return;
  positioned.add(node.id);

  node._x = currentX + (node._subtreeWidth - node._width) / 2;
  node._y = currentY;

  const children = treeChildren.get(node.id) || [];
  if (children.length > 0) {
    const childrenY = currentY + node._height + Y_SPACING_PARENT_CHILD;
    let childStartX = currentX;

    children.forEach((child) => {
      assignPositions(child, childStartX, childrenY, treeChildren, positioned);
      childStartX += child._subtreeWidth + X_SPACING_SIBLING_SUBTREE;
    });
  }
}

export const autoLayoutNodes = (
  originalNodes: NodeData[],
  edges: EdgeData[]
): NodeData[] => {
  if (originalNodes.length === 0) return [];

  const nodeMap = buildGraph(originalNodes, edges);
  const originalXMap = new Map(originalNodes.map((n) => [n.id, n.x]));

  const roots: LayoutNode[] = [];
  nodeMap.forEach((node) => {
    if (node._isRootCandidate) {
      roots.push(node);
    }
  });

  if (roots.length === 0 && nodeMap.size > 0) {
    const firstNode = nodeMap.values().next().value;
    if (firstNode) {
      roots.push(firstNode);
    }
  }

  roots.sort((a, b) => (originalXMap.get(a.id) || 0) - (originalXMap.get(b.id) || 0));

  const treeChildren = new Map<string, LayoutNode[]>();
  const computed = new Set<string>();
  const activeStack = new Set<string>();
  const claimedChildren = new Set<string>(roots.map((r) => r.id));

  // Build spanning forest from explicit roots first
  for (const root of roots) {
    computeSubtreeWidths(root, treeChildren, computed, activeStack, claimedChildren);
  }

  // Pick up any remaining disconnected cycle components
  nodeMap.forEach((node) => {
    if (!computed.has(node.id)) {
      claimedChildren.add(node.id);
      roots.push(node);
      computeSubtreeWidths(node, treeChildren, computed, activeStack, claimedChildren);
    }
  });

  const positioned = new Set<string>();
  let currentGlobalX = GRID_SIZE;
  const initialY = GRID_SIZE;

  for (const root of roots) {
    if (!positioned.has(root.id)) {
      assignPositions(root, currentGlobalX, initialY, treeChildren, positioned);
      currentGlobalX += root._subtreeWidth + X_ROOT_SPACING;
    }
  }

  return originalNodes.map((n) => {
    const layoutInfo = nodeMap.get(n.id);
    if (layoutInfo) {
      return {
        ...n,
        x: Math.round(layoutInfo._x / GRID_SIZE) * GRID_SIZE,
        y: Math.round(layoutInfo._y / GRID_SIZE) * GRID_SIZE,
      };
    }
    return n;
  });
};
