import React from 'react';
import { NodeData, Point } from '../types';
import { NODE_WIDTH, NODE_HEIGHT, COLORS } from '../constants';

type HandleSide = 'top' | 'bottom' | 'left' | 'right';

interface EdgeItemProps {
  id: string;
  sourceNode: NodeData;
  targetNode: NodeData;
  sourceHandlePosition?: HandleSide;
  targetHandlePosition?: HandleSide;
  isSelected: boolean;
  isDimmed?: boolean;
  isHighlighted?: boolean;
  onEdgeClick: (edgeId: string) => void;
  onEdgeContextMenu?: (edgeId: string, clientX: number, clientY: number) => void;
}

const getHandlePosition = (node: NodeData, position?: HandleSide): Point => {
  const w = node.width || NODE_WIDTH;
  const h = node.height || NODE_HEIGHT;
  const { x, y } = node;

  switch (position) {
    case 'top': return { x: x + w / 2, y };
    case 'bottom': return { x: x + w / 2, y: y + h };
    case 'left': return { x, y: y + h / 2 };
    case 'right': return { x: x + w, y: y + h / 2 };
    default: return { x: x + w / 2, y: y + h / 2 };
  }
};

const getHandleNormal = (position?: HandleSide, fallbackDx = 0, fallbackDy = 0): Point => {
  switch (position) {
    case 'top': return { x: 0, y: -1 };
    case 'bottom': return { x: 0, y: 1 };
    case 'left': return { x: -1, y: 0 };
    case 'right': return { x: 1, y: 0 };
    default: {
      if (Math.abs(fallbackDx) >= Math.abs(fallbackDy)) {
        return { x: fallbackDx >= 0 ? 1 : -1, y: 0 };
      }
      return { x: 0, y: fallbackDy >= 0 ? 1 : -1 };
    }
  }
};

const EdgeItem = ({
  id,
  sourceNode,
  targetNode,
  sourceHandlePosition,
  targetHandlePosition,
  isSelected,
  isDimmed = false,
  isHighlighted = false,
  onEdgeClick,
  onEdgeContextMenu,
}: EdgeItemProps): React.JSX.Element => {
  const p1 = getHandlePosition(sourceNode, sourceHandlePosition);
  const p2 = getHandlePosition(targetNode, targetHandlePosition);

  const dx = p2.x - p1.x;
  const dy = p2.y - p1.y;
  const dist = Math.hypot(dx, dy);
  const offset = Math.max(48, Math.min(140, dist * 0.42));

  const n1 = getHandleNormal(sourceHandlePosition, dx, dy);
  const n2 = getHandleNormal(targetHandlePosition, -dx, -dy);

  const c1x = p1.x + n1.x * offset;
  const c1y = p1.y + n1.y * offset;
  const c2x = p2.x + n2.x * offset;
  const c2y = p2.y + n2.y * offset;

  const pathData = `M ${p1.x} ${p1.y} C ${c1x} ${c1y}, ${c2x} ${c2y}, ${p2.x} ${p2.y}`;

  const handleMouseDown = (e: React.MouseEvent<SVGPathElement>) => {
    e.stopPropagation();
    onEdgeClick(id);
  };

  const handleContextMenu = (e: React.MouseEvent<SVGPathElement>) => {
    if (!onEdgeContextMenu) return;
    e.preventDefault();
    e.stopPropagation();
    onEdgeContextMenu(id, e.clientX, e.clientY);
  };

  return (
    <g
      className="cursor-pointer"
      opacity={isDimmed ? 0.14 : 1}
      style={{ transition: 'opacity 150ms ease' }}
      aria-label={`Connection from ${sourceNode.title} to ${targetNode.title}${isSelected ? ' (Selected)' : ''}`}
    >
      {/* Generous invisible hit area for effortless clicking & right-clicking */}
      <path
        d={pathData}
        stroke="transparent"
        strokeWidth={14}
        fill="none"
        onMouseDown={handleMouseDown}
        onContextMenu={handleContextMenu}
      />
      {(isSelected || isHighlighted) && (
        <path
          d={pathData}
          stroke={isSelected ? 'rgba(59, 130, 246, 0.25)' : 'rgba(96, 165, 250, 0.2)'}
          strokeWidth={isSelected ? 6 : 5}
          fill="none"
          strokeLinecap="round"
          className="pointer-events-none"
        />
      )}
      <path
        d={pathData}
        stroke={isSelected ? COLORS.edgeSelected : isHighlighted ? '#60A5FA' : COLORS.edgeDefault}
        strokeWidth={isSelected ? 2.25 : isHighlighted ? 2.1 : 1.75}
        fill="none"
        strokeLinecap="round"
        markerEnd={isSelected || isHighlighted ? 'url(#arrowhead-selected)' : 'url(#arrowhead)'}
        className="pointer-events-none transition-colors duration-150"
      />
    </g>
  );
};

export default React.memo(EdgeItem);
