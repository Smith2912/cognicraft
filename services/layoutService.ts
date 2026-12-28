import { NodeData, EdgeData } from '../types';
import { NODE_WIDTH as DEFAULT_NODE_WIDTH, NODE_HEIGHT as DEFAULT_NODE_HEIGHT, GRID_SIZE } from '../constants';

const X_GAP = 60;
const Y_GAP = 80;

type HandlePosition = 'top' | 'bottom' | 'left' | 'right';

const snap = (value: number): number => Math.max(GRID_SIZE, Math.round(value / GRID_SIZE) * GRID_SIZE);

export const recomputeEdgeHandles = (nodes: NodeData[], edges: EdgeData[]): EdgeData[] => {
  const byId = new Map(nodes.map((node) => [node.id, node]));

  return edges.map((edge) => {
    const source = byId.get(edge.sourceId);
    const target = byId.get(edge.targetId);
    if (!source || !target) return edge;

    const sourceW = source.width || DEFAULT_NODE_WIDTH;
    const sourceH = source.height || DEFAULT_NODE_HEIGHT;
    const targetW = target.width || DEFAULT_NODE_WIDTH;
    const targetH = target.height || DEFAULT_NODE_HEIGHT;

    const sx = source.x + sourceW / 2;
    const sy = source.y + sourceH / 2;
    const tx = target.x + targetW / 2;
    const ty = target.y + targetH / 2;
    const dx = tx - sx;
    const dy = ty - sy;

    let sourceHandle: HandlePosition;
    let targetHandle: HandlePosition;

    if (Math.abs(dy) >= (sourceH + targetH) * 0.4) {
      if (dy >= 0) {
        sourceHandle = 'bottom';
        targetHandle = 'top';
      } else {
        sourceHandle = 'top';
        targetHandle = 'bottom';
      }
    } else if (dx >= 0) {
      sourceHandle = 'right';
      targetHandle = 'left';
    } else {
      sourceHandle = 'left';
      targetHandle = 'right';
    }

    return {
      ...edge,
      sourceHandle,
      targetHandle,
    };
  });
};

export const autoLayoutNodes = (
  originalNodes: NodeData[],
  edges: EdgeData[]
): NodeData[] => {
  if (originalNodes.length === 0) return [];

  const nodeMap = new Map(originalNodes.map((n) => [n.id, n]));
  const indexMap = new Map(originalNodes.map((n, i) => [n.id, i]));
  const originalXMap = new Map(originalNodes.map((n) => [n.id, n.x]));

  const outgoing = new Map<string, string[]>();
  const incoming = new Map<string, string[]>();
  for (const n of originalNodes) {
    outgoing.set(n.id, []);
    incoming.set(n.id, []);
  }

  for (const edge of edges) {
    if (edge.sourceId === edge.targetId) continue;
    if (!nodeMap.has(edge.sourceId) || !nodeMap.has(edge.targetId)) continue;
    const out = outgoing.get(edge.sourceId)!;
    if (!out.includes(edge.targetId)) {
      out.push(edge.targetId);
      incoming.get(edge.targetId)!.push(edge.sourceId);
    }
  }

  const compareInitial = (a: string, b: string): number => {
    const dx = (originalXMap.get(a) ?? 0) - (originalXMap.get(b) ?? 0);
    if (dx !== 0) return dx;
    return (indexMap.get(a) ?? 0) - (indexMap.get(b) ?? 0);
  };

  // Detect and exclude back-edges using DFS to guarantee an acyclic DAG
  const dagOutgoing = new Map<string, string[]>();
  const dagIncoming = new Map<string, string[]>();
  for (const n of originalNodes) {
    dagOutgoing.set(n.id, []);
    dagIncoming.set(n.id, []);
  }

  const visited = new Set<string>();
  const activeStack = new Set<string>();

  const dfs = (id: string) => {
    visited.add(id);
    activeStack.add(id);
    const children = [...(outgoing.get(id) || [])].sort(compareInitial);
    for (const childId of children) {
      if (activeStack.has(childId)) {
        continue; // skip back-edge to break cycles
      }
      dagOutgoing.get(id)!.push(childId);
      dagIncoming.get(childId)!.push(id);
      if (!visited.has(childId)) {
        dfs(childId);
      }
    }
    activeStack.delete(id);
  };

  const roots = originalNodes
    .filter((n) => (incoming.get(n.id)?.length || 0) === 0)
    .map((n) => n.id)
    .sort(compareInitial);

  for (const rootId of roots) {
    if (!visited.has(rootId)) dfs(rootId);
  }
  const remaining = originalNodes.map((n) => n.id).sort(compareInitial);
  for (const id of remaining) {
    if (!visited.has(id)) dfs(id);
  }

  // Compute longest-path layer depth over the acyclic graph
  const layerMap = new Map<string, number>();
  const computeLayer = (id: string): number => {
    if (layerMap.has(id)) return layerMap.get(id)!;
    const parents = dagIncoming.get(id) || [];
    const depth = parents.length === 0 ? 0 : Math.max(...parents.map((p) => computeLayer(p) + 1));
    layerMap.set(id, depth);
    return depth;
  };
  for (const n of originalNodes) {
    computeLayer(n.id);
  }

  // Group nodes by layer
  const maxLayer = Math.max(0, ...Array.from(layerMap.values()));
  const layers: string[][] = Array.from({ length: maxLayer + 1 }, () => []);
  for (const n of originalNodes) {
    layers[layerMap.get(n.id) ?? 0].push(n.id);
  }

  const widthOf = (id: string): number => nodeMap.get(id)?.width || DEFAULT_NODE_WIDTH;
  const heightOf = (id: string): number => nodeMap.get(id)?.height || DEFAULT_NODE_HEIGHT;

  const rowWidth = (ids: string[]): number => {
    if (ids.length === 0) return 0;
    const sumWidths = ids.reduce((acc, id) => acc + widthOf(id), 0);
    return sumWidths + (ids.length - 1) * X_GAP;
  };

  const maxRowWidth = Math.max(...layers.map(rowWidth), DEFAULT_NODE_WIDTH);
  const placed = new Map<string, { x: number; y: number }>();

  let currentY = GRID_SIZE;
  for (let layerIndex = 0; layerIndex < layers.length; layerIndex += 1) {
    const row = layers[layerIndex];
    if (row.length === 0) continue;

    if (layerIndex === 0) {
      row.sort(compareInitial);
    } else {
      const barycenter = (id: string): number => {
        const earlierParents = (dagIncoming.get(id) || []).filter((p) => placed.has(p));
        if (earlierParents.length === 0) return originalXMap.get(id) ?? 0;
        const sumCenters = earlierParents.reduce((acc, p) => acc + placed.get(p)!.x + widthOf(p) / 2, 0);
        return sumCenters / earlierParents.length;
      };
      row.sort((a, b) => {
        const diff = barycenter(a) - barycenter(b);
        if (diff !== 0) return diff;
        return compareInitial(a, b);
      });
    }

    const totalW = rowWidth(row);
    const earlierParents =
      row.length === 1
        ? (dagIncoming.get(row[0]) || []).filter((p) => placed.has(p))
        : [];

    let startX: number;
    if (row.length === 1 && earlierParents.length === 1) {
      const parentId = earlierParents[0];
      const parentCenter = placed.get(parentId)!.x + widthOf(parentId) / 2;
      startX = parentCenter - widthOf(row[0]) / 2;
    } else {
      startX = GRID_SIZE + (maxRowWidth - totalW) / 2;
    }

    let cursorX = Math.max(GRID_SIZE, startX);
    let maxHeightInRow = DEFAULT_NODE_HEIGHT;
    for (const id of row) {
      placed.set(id, {
        x: snap(cursorX),
        y: snap(currentY),
      });
      cursorX += widthOf(id) + X_GAP;
      maxHeightInRow = Math.max(maxHeightInRow, heightOf(id));
    }

    currentY += maxHeightInRow + Y_GAP;
  }

  return originalNodes.map((n) => {
    const pos = placed.get(n.id);
    return pos ? { ...n, x: pos.x, y: pos.y } : n;
  });
};
