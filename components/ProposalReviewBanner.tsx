import React, { useState } from 'react';
import { PlanProposal } from '../types';
import { CheckIcon, ChevronDownIcon, XMarkIcon } from './icons';

interface ProposalReviewBannerProps {
  proposals: PlanProposal[];
  onReview: (proposalId: string, decision: 'approve' | 'reject') => void;
  isBusy?: boolean;
}

const summarizeOperations = (operations: Array<Record<string, any>>) => {
  let nodes = 0;
  let updates = 0;
  let edges = 0;
  let subtasks = 0;
  let deletes = 0;

  for (const op of operations) {
    if (op.type === 'CREATE_NODE') nodes += 1;
    else if (op.type === 'UPDATE_NODE') updates += 1;
    else if (op.type === 'CREATE_EDGE') edges += 1;
    else if (op.type === 'CREATE_SUBTASKS') subtasks += Array.isArray(op.subtasks) ? op.subtasks.length : 0;
    else if (op.type === 'DELETE_NODE' || op.type === 'DELETE_EDGE') deletes += 1;
  }

  const parts: string[] = [];
  if (nodes > 0) parts.push(`+${nodes} ${nodes === 1 ? 'node' : 'nodes'}`);
  if (subtasks > 0) parts.push(`+${subtasks} ${subtasks === 1 ? 'subtask' : 'subtasks'}`);
  if (edges > 0) parts.push(`+${edges} ${edges === 1 ? 'edge' : 'edges'}`);
  if (updates > 0) parts.push(`${updates} ${updates === 1 ? 'update' : 'updates'}`);
  if (deletes > 0) parts.push(`-${deletes} ${deletes === 1 ? 'delete' : 'deletes'}`);
  return parts.join(' · ') || `${operations.length} ops`;
};

const formatOperationLabel = (op: Record<string, any>): string => {
  switch (op.type) {
    case 'CREATE_NODE':
      return `Create node: ${op.title || 'Untitled'}`;
    case 'UPDATE_NODE':
      return `Update node: ${op.title || op.targetRef || op.nodeId || 'node'}`;
    case 'DELETE_NODE':
      return `Delete node: ${op.targetRef || op.nodeId || 'node'}`;
    case 'CREATE_EDGE':
      return `Connect ${op.sourceRef || op.sourceNodeId || '?'} → ${op.targetRef || op.targetNodeId || '?'}`;
    case 'DELETE_EDGE':
      return `Delete edge: ${op.edgeId || `${op.sourceNodeId} → ${op.targetNodeId}`}`;
    case 'CREATE_SUBTASKS':
      return `Add ${Array.isArray(op.subtasks) ? op.subtasks.length : 0} subtask(s) under ${op.parentNodeTitle || op.parentRef || op.parentNodeId || 'parent'}`;
    default:
      return String(op.type || 'Operation');
  }
};

const ProposalReviewBanner: React.FC<ProposalReviewBannerProps> = ({
  proposals,
  onReview,
  isBusy = false,
}) => {
  const [expanded, setExpanded] = useState(false);

  if (!proposals || proposals.length === 0) return null;
  const current = proposals[0];
  const ops = Array.isArray(current.operations) ? current.operations : [];

  return (
    <div
      role="region"
      aria-label="Pending agent plan proposal"
      className="absolute top-4 left-1/2 -translate-x-1/2 z-30 w-[min(640px,calc(100%-2.5rem))] rounded-xl bg-[#13151C]/95 backdrop-blur-md border border-amber-500/30 shadow-[0_18px_48px_rgba(0,0,0,0.65)] overflow-hidden"
    >
      <div className="px-4 py-3 flex items-center justify-between gap-3">
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2 flex-wrap">
            <span className="inline-flex items-center gap-1.5 font-mono text-[10px] font-semibold uppercase tracking-wider text-amber-300">
              <span className="w-1.5 h-1.5 rounded-full bg-amber-400 animate-pulse" />
              Agent Proposal
            </span>
            {proposals.length > 1 && (
              <span className="font-mono text-[10px] px-1.5 py-0.5 rounded bg-amber-500/15 text-amber-200 border border-amber-500/25">
                1 of {proposals.length}
              </span>
            )}
            <span className="font-mono text-[10.5px] text-[#7E8799]">
              by {current.proposedBy}
            </span>
            <span className="font-mono text-[10.5px] text-[#9CA3B2]">
              · {summarizeOperations(ops)}
            </span>
          </div>
          <div className="text-[13px] font-semibold text-[#F3F4F6] truncate mt-0.5">
            {current.title}
          </div>
          {current.summary && (
            <p className="text-[11.5px] text-[#9CA3B2] truncate mt-0.5">{current.summary}</p>
          )}
        </div>

        <div className="flex items-center gap-1.5 flex-shrink-0">
          <button
            type="button"
            onClick={() => setExpanded((prev) => !prev)}
            className="inline-flex items-center gap-1 px-2 py-1.5 rounded-lg text-[11.5px] font-medium text-[#9CA3B2] hover:text-white hover:bg-white/[0.06] transition-colors"
            aria-expanded={expanded}
          >
            <span>Details</span>
            <ChevronDownIcon className={`w-3.5 h-3.5 transition-transform ${expanded ? 'rotate-180' : ''}`} />
          </button>
          <button
            type="button"
            onClick={() => onReview(current.id, 'reject')}
            disabled={isBusy}
            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-rose-500/10 hover:bg-rose-500/20 border border-rose-500/25 text-[11.5px] font-medium text-rose-300 transition-colors disabled:opacity-40"
          >
            <XMarkIcon className="w-3.5 h-3.5" />
            <span>Reject</span>
          </button>
          <button
            type="button"
            onClick={() => onReview(current.id, 'approve')}
            disabled={isBusy}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#F3F4F6] hover:bg-white text-[#0B0C0F] text-[12px] font-semibold transition-colors disabled:opacity-40"
          >
            <CheckIcon className="w-3.5 h-3.5" />
            <span>Approve &amp; Apply</span>
          </button>
        </div>
      </div>

      {expanded && (
        <div className="px-4 py-2.5 border-t border-white/[0.07] bg-[#0D0F14]/90 max-h-44 overflow-y-auto space-y-1">
          {ops.map((op, idx) => (
            <div
              key={idx}
              className="flex items-center gap-2 font-mono text-[11px] text-[#C5CBD8] py-0.5"
            >
              <span className="text-[#646C7E] w-4 text-right flex-shrink-0">{idx + 1}.</span>
              <span className="truncate">{formatOperationLabel(op)}</span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
};

export default ProposalReviewBanner;
