import React from 'react';
import { NodeData, NodeStatus } from '../types';
import { NODE_WIDTH, NODE_HEIGHT, NODE_STATUS_CONFIG, RESIZE_HANDLE_SIZE, COLORS } from '../constants';
import { ICON_MAP, LinkIcon } from './icons';
import { isValidGitHubIssueUrl as checkValidGitHubIssueUrl } from '../services/urlUtils';

interface NodeItemProps {
  node: NodeData;
  isSelected: boolean;
  isConnecting: boolean;
  isDimmed?: boolean;
  onNodeMouseDown: (e: React.MouseEvent<SVGGElement>, nodeId: string) => void;
  onNodeClick: (e: React.MouseEvent<SVGGElement>, nodeId: string) => void;
  onConnectStart: (nodeId: string, position: 'top' | 'bottom' | 'left' | 'right', shiftKey: boolean) => void;
  onNodeResizeStart: (e: React.MouseEvent<SVGRectElement>, nodeId: string) => void;
}

const getSpecCategory = (title: string): string | null => {
  const lower = title.toLowerCase();
  if (lower.includes('technology stack') || lower.includes('tech stack')) return 'STACK';
  if (lower.startsWith('data model:') || lower.startsWith('schema:')) return 'SCHEMA';
  if (lower.startsWith('api:')) return 'API';
  if (lower.includes('authentication') || lower.includes('authorization') || lower.includes('auth strategy')) return 'AUTH';
  if (lower.includes('considerations') || lower.includes('future work')) return 'NOTES';
  return null;
};

const NodeItem: React.FC<NodeItemProps> = ({
  node,
  isSelected,
  isConnecting,
  isDimmed = false,
  onNodeMouseDown,
  onNodeClick,
  onConnectStart,
  onNodeResizeStart,
}) => {
  const width = node.width || NODE_WIDTH;
  const height = node.height || NODE_HEIGHT;
  const statusConfig = NODE_STATUS_CONFIG[node.status] || NODE_STATUS_CONFIG[NodeStatus.ToDo];
  const specCategory = getSpecCategory(node.title);

  const handleConnectMouseDown = (e: React.MouseEvent, position: 'top' | 'bottom' | 'left' | 'right') => {
    e.preventDefault();
    e.stopPropagation();
    onConnectStart(node.id, position, e.shiftKey);
  };

  const handleResizeMouseDown = (e: React.MouseEvent<SVGRectElement>) => {
    e.preventDefault();
    e.stopPropagation();
    onNodeResizeStart(e, node.id);
  };

  const SelectedIcon = ICON_MAP[node.iconId || 'default'] || ICON_MAP.default;
  const tags = Array.isArray(node.tags) ? node.tags : [];
  const maxTagsToShow = width >= 250 ? 2 : 1;
  const tagsToDisplay = tags.slice(0, maxTagsToShow);
  const extraTagsCount = Math.max(0, tags.length - maxTagsToShow);
  const isValidGitHubIssueUrl = checkValidGitHubIssueUrl(node.githubIssueUrl);
  const activeClaim =
    node.claim && (!node.claim.expiresAt || node.claim.expiresAt > Date.now())
      ? node.claim
      : undefined;
  const criteria = Array.isArray(node.acceptanceCriteria) ? node.acceptanceCriteria : [];
  const criteriaDone = criteria.filter((c) => c.done).length;
  const verificationStatus = node.verification?.status;

  return (
    <g
      transform={`translate(${node.x}, ${node.y})`}
      onMouseDown={(e) => onNodeMouseDown(e, node.id)}
      onClick={(e) => onNodeClick(e, node.id)}
      opacity={isDimmed ? 0.2 : 1}
      style={{ transition: 'opacity 150ms ease' }}
      className={`grab ${isConnecting ? 'cursor-crosshair' : ''}`}
      aria-label={`Node: ${node.title}, Status: ${node.status}${isSelected ? ', Selected' : ''}`}
    >
      {/* Card shell */}
      <rect
        width={width}
        height={height}
        rx={12}
        ry={12}
        fill={COLORS.nodeBg}
        stroke={isSelected ? COLORS.darkAccent : COLORS.nodeBorder}
        strokeWidth={isSelected ? 1.75 : 1}
        style={{
          filter: isSelected
            ? 'drop-shadow(0 0 0 rgba(0,0,0,0)) drop-shadow(0 0 12px rgba(59,130,246,0.28)) drop-shadow(0 12px 28px rgba(0,0,0,0.55))'
            : 'drop-shadow(0 8px 20px rgba(0,0,0,0.42))',
        }}
      />

      {/* Subtle vertical status accent bar */}
      <rect
        x={1}
        y={14}
        width={3}
        height={Math.max(24, height - 28)}
        rx={1.5}
        fill={statusConfig.accentBar}
        opacity={isSelected ? 0.95 : 0.7}
        className="pointer-events-none"
      />

      <foreignObject x="0" y="0" width={width} height={height} style={{ pointerEvents: isConnecting ? 'none' : 'auto' }}>
        <div
          className="h-full px-3.5 py-2 flex flex-col justify-between overflow-hidden select-none"
          style={{ pointerEvents: isConnecting ? 'none' : 'auto' }}
        >
          {/* Header block: compact eyebrow row + full-width title & description */}
          <div className="min-w-0">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-1.5 min-w-0">
                <div className="w-5 h-5 rounded-md bg-white/[0.05] border border-white/[0.08] flex items-center justify-center flex-shrink-0 text-[#B4BCCB]">
                  <SelectedIcon className="w-3 h-3" />
                </div>
                {specCategory && (
                  <span className="font-mono text-[9px] font-medium tracking-wider uppercase px-1.5 py-[1px] rounded bg-white/[0.05] border border-white/[0.08] text-[#8E98AC] flex-shrink-0">
                    {specCategory}
                  </span>
                )}
              </div>
              <div className="flex items-center gap-1 flex-shrink-0">
                {activeClaim && (
                  <span
                    className="inline-flex items-center gap-1 font-mono text-[9px] font-medium px-1.5 py-[1px] rounded bg-cyan-500/12 border border-cyan-500/30 text-cyan-300 max-w-[76px]"
                    title={`Claimed by ${activeClaim.agentId}${activeClaim.branch ? ` (${activeClaim.branch})` : ''}`}
                  >
                    <span className="w-1.5 h-1.5 rounded-full bg-cyan-400 flex-shrink-0" />
                    <span className="truncate">{activeClaim.agentId}</span>
                  </span>
                )}
                {criteria.length > 0 && (
                  <span
                    className={`font-mono text-[9px] font-medium px-1.5 py-[1px] rounded border flex-shrink-0 ${
                      criteriaDone === criteria.length
                        ? 'bg-emerald-500/12 border-emerald-500/30 text-emerald-300'
                        : 'bg-white/[0.04] border-white/[0.08] text-[#9CA3B2]'
                    }`}
                    title={`${criteriaDone} of ${criteria.length} acceptance criteria done`}
                  >
                    {criteriaDone}/{criteria.length}
                  </span>
                )}
                {verificationStatus === 'passed' && (
                  <span
                    className="font-mono text-[9.5px] font-bold px-1 py-[1px] rounded bg-emerald-500/15 border border-emerald-500/30 text-emerald-300 flex-shrink-0"
                    title={node.verification?.summary || 'Verification passed'}
                  >
                    ✓
                  </span>
                )}
                {verificationStatus === 'failed' && (
                  <span
                    className="font-mono text-[9.5px] font-bold px-1.5 py-[1px] rounded bg-rose-500/15 border border-rose-500/30 text-rose-300 flex-shrink-0"
                    title={node.verification?.summary || 'Verification failed'}
                  >
                    !
                  </span>
                )}
                {node.drift?.status === 'drifted' && (
                  <span
                    className="font-mono text-[8.5px] font-semibold uppercase px-1.5 py-[1px] rounded bg-amber-500/15 border border-amber-500/35 text-amber-300 flex-shrink-0"
                    title={`${node.drift.summary || 'Linked files drifted'}${node.drift.changedFiles?.length ? `\n${node.drift.changedFiles.join('\n')}` : ''}`}
                  >
                    DRIFT
                  </span>
                )}
                {node.drift?.status === 'missing' && (
                  <span
                    className="font-mono text-[8.5px] font-semibold uppercase px-1.5 py-[1px] rounded bg-rose-500/15 border border-rose-500/35 text-rose-300 flex-shrink-0"
                    title={`${node.drift.summary || 'Linked files missing'}${node.drift.missingFiles?.length ? `\n${node.drift.missingFiles.join('\n')}` : ''}`}
                  >
                    MISSING
                  </span>
                )}
                {isValidGitHubIssueUrl && (
                  <a
                    href={node.githubIssueUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="w-5 h-5 rounded-md flex items-center justify-center text-[#7E8799] hover:text-[#F3F4F6] hover:bg-white/[0.08] transition-colors flex-shrink-0"
                    onClick={(e) => e.stopPropagation()}
                    title="View linked GitHub Issue"
                    aria-label="View GitHub Issue"
                  >
                    <LinkIcon className="w-3 h-3" />
                  </a>
                )}
              </div>
            </div>

            <div
              className="mt-1 text-[12.5px] font-semibold leading-[1.25] text-[#F3F4F6] truncate"
              title={node.title}
            >
              {node.title}
            </div>
            <p
              className="mt-0.5 text-[11px] leading-[1.35] text-[#8E96A8] line-clamp-2"
              title={node.description}
            >
              {node.description || 'No description'}
            </p>
          </div>

          {/* Footer row: semantic status micro-pill + compact monospace tags */}
          <div className="flex items-center justify-between gap-2 pt-1.5 border-t border-white/[0.05] min-w-0">
            <span
              className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full text-[10.5px] font-medium flex-shrink-0"
              style={{
                color: statusConfig.textColor,
                backgroundColor: statusConfig.bgColor,
                border: `1px solid ${statusConfig.borderColor}`,
              }}
            >
              <span
                className="w-1.5 h-1.5 rounded-full flex-shrink-0"
                style={{ backgroundColor: statusConfig.dotColor }}
              />
              {node.status}
            </span>

            {tagsToDisplay.length > 0 && (
              <div className="flex items-center gap-1 min-w-0 overflow-hidden" title={tags.join(', ')}>
                {tagsToDisplay.map((tag) => (
                  <span
                    key={tag}
                    className="font-mono text-[10px] px-1.5 py-0.5 rounded bg-white/[0.04] border border-white/[0.06] text-[#9EA7B8] truncate max-w-[104px]"
                  >
                    {tag}
                  </span>
                ))}
                {extraTagsCount > 0 && (
                  <span className="font-mono text-[10px] text-[#6E778B] flex-shrink-0">
                    +{extraTagsCount}
                  </span>
                )}
              </div>
            )}
          </div>
        </div>
      </foreignObject>

      {/* Connection handles */}
      {(isSelected || isConnecting) && (
        <>
          <circle cx={width / 2} cy={0} r={5.5} fill={COLORS.nodeBg} stroke={COLORS.darkAccent} strokeWidth={2} className="cursor-pointer hover:fill-[#3B82F6]" onMouseDown={(e) => handleConnectMouseDown(e, 'top')} />
          <circle cx={width / 2} cy={height} r={5.5} fill={COLORS.nodeBg} stroke={COLORS.darkAccent} strokeWidth={2} className="cursor-pointer hover:fill-[#3B82F6]" onMouseDown={(e) => handleConnectMouseDown(e, 'bottom')} />
          <circle cx={0} cy={height / 2} r={5.5} fill={COLORS.nodeBg} stroke={COLORS.darkAccent} strokeWidth={2} className="cursor-pointer hover:fill-[#3B82F6]" onMouseDown={(e) => handleConnectMouseDown(e, 'left')} />
          <circle cx={width} cy={height / 2} r={5.5} fill={COLORS.nodeBg} stroke={COLORS.darkAccent} strokeWidth={2} className="cursor-pointer hover:fill-[#3B82F6]" onMouseDown={(e) => handleConnectMouseDown(e, 'right')} />
        </>
      )}

      {/* Resize corner handle */}
      {isSelected && (
        <rect
          x={width - RESIZE_HANDLE_SIZE / 2}
          y={height - RESIZE_HANDLE_SIZE / 2}
          width={RESIZE_HANDLE_SIZE}
          height={RESIZE_HANDLE_SIZE}
          rx={2.5}
          fill={COLORS.darkAccent}
          stroke={COLORS.nodeBg}
          strokeWidth={1.5}
          className="cursor-nwse-resize hover:opacity-100 opacity-90"
          onMouseDown={handleResizeMouseDown}
        />
      )}
    </g>
  );
};

export default React.memo(NodeItem);
