import React, { useMemo, useRef, useState } from 'react';
import { NODE_HEIGHT, NODE_STATUS_CONFIG, NODE_WIDTH } from '../constants';
import { NodeData, NodeGroup, NodeStatus } from '../types';
import { computeGroupFrame } from '../services/graphUtils';

interface CanvasMinimapProps {
  nodes: NodeData[];
  groups?: NodeGroup[];
  viewBox: [number, number, number, number];
  selectedNodeIds: string[];
  onPanTo: (worldX: number, worldY: number) => void;
}

const MINIMAP_W = 188;
const MINIMAP_H = 116;

const CanvasMinimap: React.FC<CanvasMinimapProps> = ({
  nodes,
  groups = [],
  viewBox,
  selectedNodeIds,
  onPanTo,
}) => {
  const svgRef = useRef<SVGSVGElement>(null);
  const [isDragging, setIsDragging] = useState(false);

  const bounds = useMemo(() => {
    let minX = viewBox[0];
    let minY = viewBox[1];
    let maxX = viewBox[0] + viewBox[2];
    let maxY = viewBox[1] + viewBox[3];

    for (const node of nodes) {
      const w = node.width || NODE_WIDTH;
      const h = node.height || NODE_HEIGHT;
      minX = Math.min(minX, node.x);
      minY = Math.min(minY, node.y);
      maxX = Math.max(maxX, node.x + w);
      maxY = Math.max(maxY, node.y + h);
    }

    const pad = 120;
    const width = Math.max(200, maxX - minX + pad * 2);
    const height = Math.max(140, maxY - minY + pad * 2);
    return { x: minX - pad, y: minY - pad, width, height };
  }, [nodes, viewBox]);

  const selectedSet = useMemo(() => new Set(selectedNodeIds), [selectedNodeIds]);

  const panFromEvent = (clientX: number, clientY: number) => {
    const svg = svgRef.current;
    if (!svg) return;
    const rect = svg.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;

    const aspect = bounds.width / bounds.height;
    const boxAspect = rect.width / rect.height;
    let drawW = rect.width;
    let drawH = rect.height;
    let offsetX = 0;
    let offsetY = 0;
    if (aspect > boxAspect) {
      drawH = rect.width / aspect;
      offsetY = (rect.height - drawH) / 2;
    } else {
      drawW = rect.height * aspect;
      offsetX = (rect.width - drawW) / 2;
    }
    const nx = Math.max(0, Math.min(1, (clientX - rect.left - offsetX) / drawW));
    const ny = Math.max(0, Math.min(1, (clientY - rect.top - offsetY) / drawH));
    onPanTo(bounds.x + nx * bounds.width, bounds.y + ny * bounds.height);
  };

  return (
    <div
      className="absolute bottom-14 right-5 z-20 hidden lg:block rounded-xl bg-[#111319]/88 backdrop-blur-md border border-white/[0.08] shadow-[0_10px_28px_rgba(0,0,0,0.5)] overflow-hidden select-none"
      style={{ width: MINIMAP_W, height: MINIMAP_H }}
      aria-label="Canvas minimap"
    >
      <svg
        ref={svgRef}
        width={MINIMAP_W}
        height={MINIMAP_H}
        viewBox={`${bounds.x} ${bounds.y} ${bounds.width} ${bounds.height}`}
        preserveAspectRatio="xMidYMid meet"
        className="cursor-pointer block"
        onMouseDown={(e) => {
          e.preventDefault();
          e.stopPropagation();
          setIsDragging(true);
          panFromEvent(e.clientX, e.clientY);
        }}
        onMouseMove={(e) => {
          if (!isDragging) return;
          e.stopPropagation();
          panFromEvent(e.clientX, e.clientY);
        }}
        onMouseUp={() => setIsDragging(false)}
        onMouseLeave={() => setIsDragging(false)}
      >
        {groups.map((group) => {
          const frame = computeGroupFrame(group, nodes);
          if (!frame) return null;
          return (
            <rect
              key={group.id}
              x={frame.x}
              y={frame.y}
              width={frame.width}
              height={frame.height}
              rx={16}
              fill={group.color || '#3B82F6'}
              fillOpacity={0.08}
              stroke={group.color || '#3B82F6'}
              strokeOpacity={0.35}
              strokeWidth={Math.max(4, bounds.width * 0.004)}
            />
          );
        })}

        {nodes.map((node) => {
          const statusCfg = NODE_STATUS_CONFIG[node.status] || NODE_STATUS_CONFIG[NodeStatus.ToDo];
          const isSelected = selectedSet.has(node.id);
          return (
            <rect
              key={node.id}
              x={node.x}
              y={node.y}
              width={node.width || NODE_WIDTH}
              height={node.height || NODE_HEIGHT}
              rx={12}
              fill={isSelected ? '#3B82F6' : statusCfg.dotColor}
              fillOpacity={isSelected ? 0.95 : 0.65}
            />
          );
        })}

        <rect
          x={viewBox[0]}
          y={viewBox[1]}
          width={viewBox[2]}
          height={viewBox[3]}
          rx={10}
          fill="rgba(59, 130, 246, 0.08)"
          stroke="#60A5FA"
          strokeWidth={Math.max(6, bounds.width * 0.006)}
        />
      </svg>
    </div>
  );
};

export default CanvasMinimap;
