import React, { useMemo } from 'react';
import { NODE_STATUS_CONFIG } from '../constants';
import { EdgeData, NodeData, NodeGroup, NodeStatus } from '../types';
import { computeClientWaves } from '../services/missionUtils';
import { ClipboardIcon } from './icons';

interface WavesBoardViewProps {
  nodes: NodeData[];
  edges: EdgeData[];
  groups?: NodeGroup[];
  selectedNodeIds: string[];
  onUpdateNodeStatus: (nodeId: string, status: NodeStatus) => void;
  onSelectAndInspect: (nodeId: string) => void;
  onJumpToCanvas: (nodeId: string) => void;
  onCopyWavePrompt: (waveNumber: number) => void;
}

const WavesBoardView: React.FC<WavesBoardViewProps> = ({
  nodes,
  edges,
  groups = [],
  selectedNodeIds,
  onUpdateNodeStatus,
  onSelectAndInspect,
  onJumpToCanvas,
  onCopyWavePrompt,
}) => {
  const { waves, currentWave } = useMemo(() => computeClientWaves(nodes, edges), [nodes, edges]);
  const nodeById = useMemo(() => new Map(nodes.map((n) => [n.id, n])), [nodes]);
  const groupById = useMemo(() => new Map(groups.map((g) => [g.id, g])), [groups]);
  const selectedSet = useMemo(() => new Set(selectedNodeIds), [selectedNodeIds]);

  if (nodes.length === 0) {
    return (
      <div className="w-full h-full flex items-center justify-center bg-[#0B0C0F] text-[13px] text-[#646C7E]">
        No nodes yet — create a node or approve a plan proposal to populate wave swimlanes.
      </div>
    );
  }

  return (
    <div className="w-full h-full overflow-x-auto overflow-y-hidden bg-[#0B0C0F] pt-16 pb-20 px-6">
      <div className="flex items-start gap-4 h-full min-w-max">
        {waves.map((wave) => {
          const pct = wave.total > 0 ? Math.round((wave.done / wave.total) * 100) : 0;
          const isCurrent = wave.wave === currentWave;
          return (
            <section
              key={wave.wave}
              className={`w-[308px] max-h-full flex flex-col rounded-xl border bg-[#101116] overflow-hidden ${
                isCurrent ? 'border-[#3B82F6]/40 shadow-[0_0_0_1px_rgba(59,130,246,0.12)]' : 'border-white/[0.07]'
              }`}
            >
              {/* Column header */}
              <div className="px-3.5 py-3 border-b border-white/[0.06] space-y-2 flex-shrink-0">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <h3 className="text-[13px] font-semibold text-[#F3F4F6]">Wave {wave.wave}</h3>
                    {isCurrent && (
                      <span className="font-mono text-[9.5px] uppercase px-1.5 py-[1px] rounded bg-[#3B82F6]/20 text-[#93C5FD]">
                        Active
                      </span>
                    )}
                  </div>
                  <span className="font-mono text-[11px] text-[#8E96A8]">
                    {wave.done}/{wave.total} ({pct}%)
                  </span>
                </div>
                <div className="h-1.5 rounded-full bg-white/[0.06] overflow-hidden">
                  <div
                    className="h-full bg-[#3B82F6] transition-all duration-300"
                    style={{ width: `${pct}%` }}
                  />
                </div>
                <button
                  type="button"
                  onClick={() => onCopyWavePrompt(wave.wave)}
                  className="w-full inline-flex items-center justify-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-white/[0.04] hover:bg-[#3B82F6]/20 border border-white/[0.08] hover:border-[#3B82F6]/40 text-[11.5px] font-medium text-[#D5DAE5] hover:text-white transition-colors"
                >
                  <ClipboardIcon className="w-3.5 h-3.5" />
                  <span>Copy Wave {wave.wave} Prompt</span>
                </button>
              </div>

              {/* Cards */}
              <div className="flex-1 overflow-y-auto p-2.5 space-y-2.5 min-h-0">
                {wave.nodeIds.map((nodeId) => {
                  const node = nodeById.get(nodeId);
                  if (!node) return null;
                  const statusCfg = NODE_STATUS_CONFIG[node.status] || NODE_STATUS_CONFIG[NodeStatus.ToDo];
                  const activeClaim =
                    node.claim && (!node.claim.expiresAt || node.claim.expiresAt > Date.now())
                      ? node.claim
                      : undefined;
                  const criteria = node.acceptanceCriteria || [];
                  const criteriaDone = criteria.filter((c) => c.done).length;
                  const group = node.groupId ? groupById.get(node.groupId) : undefined;
                  const isSelected = selectedSet.has(node.id);

                  return (
                    <article
                      key={node.id}
                      className={`p-3 rounded-lg bg-[#161820] border space-y-2 transition-colors ${
                        isSelected ? 'border-accent/60 bg-[#181B25]' : 'border-white/[0.07] hover:border-white/[0.14]'
                      }`}
                    >
                      <div className="flex items-start justify-between gap-2">
                        <h4 className="text-[12.5px] font-semibold text-[#F3F4F6] leading-snug">
                          {node.title}
                        </h4>
                        <div className="flex items-center gap-1 flex-shrink-0">
                          {node.verification?.status === 'passed' && (
                            <span className="font-mono text-[9.5px] font-bold px-1 py-[1px] rounded bg-emerald-500/15 border border-emerald-500/30 text-emerald-300">
                              ✓
                            </span>
                          )}
                          {node.drift?.status === 'drifted' && (
                            <span className="font-mono text-[8.5px] font-semibold uppercase px-1.5 py-[1px] rounded bg-amber-500/15 border border-amber-500/35 text-amber-300">
                              DRIFT
                            </span>
                          )}
                          {node.drift?.status === 'missing' && (
                            <span className="font-mono text-[8.5px] font-semibold uppercase px-1.5 py-[1px] rounded bg-rose-500/15 border border-rose-500/35 text-rose-300">
                              MISSING
                            </span>
                          )}
                        </div>
                      </div>

                      {node.description && (
                        <p className="text-[11px] text-[#8E96A8] line-clamp-2 leading-relaxed">
                          {node.description}
                        </p>
                      )}

                      <div className="flex flex-wrap items-center gap-1">
                        {group && (
                          <span className="inline-flex items-center gap-1 font-mono text-[9.5px] px-1.5 py-[1px] rounded bg-white/[0.05] border border-white/[0.08] text-[#B4BCCB]">
                            <span
                              className="w-1.5 h-1.5 rounded-full"
                              style={{ backgroundColor: group.color || '#3B82F6' }}
                            />
                            {group.title}
                          </span>
                        )}
                        {activeClaim && (
                          <span className="font-mono text-[9.5px] px-1.5 py-[1px] rounded bg-cyan-500/12 border border-cyan-500/30 text-cyan-200">
                            {activeClaim.agentId}
                          </span>
                        )}
                        {criteria.length > 0 && (
                          <span className="font-mono text-[9.5px] px-1.5 py-[1px] rounded bg-white/[0.04] border border-white/[0.08] text-[#9CA3B2]">
                            {criteriaDone}/{criteria.length}
                          </span>
                        )}
                      </div>

                      <div className="flex items-center justify-between gap-2 pt-1.5 border-t border-white/[0.05]">
                        <select
                          value={node.status}
                          onChange={(e) => onUpdateNodeStatus(node.id, e.target.value as NodeStatus)}
                          className="text-[10.5px] font-medium px-2 py-0.5 rounded-md border focus:outline-none cursor-pointer"
                          style={{
                            color: statusCfg.textColor,
                            backgroundColor: statusCfg.bgColor,
                            borderColor: statusCfg.borderColor,
                          }}
                          aria-label={`Status for ${node.title}`}
                        >
                          {Object.values(NodeStatus).map((s) => (
                            <option key={s} value={s} className="bg-[#161820] text-[#F3F4F6]">
                              {s}
                            </option>
                          ))}
                        </select>

                        <div className="flex items-center gap-1">
                          <button
                            type="button"
                            onClick={() => onSelectAndInspect(node.id)}
                            className="px-2 py-0.5 rounded text-[10.5px] font-medium text-[#B4BCCB] hover:text-white hover:bg-white/[0.08]"
                          >
                            Inspect
                          </button>
                          <button
                            type="button"
                            onClick={() => onJumpToCanvas(node.id)}
                            className="px-2 py-0.5 rounded text-[10.5px] font-medium text-[#93C5FD] hover:text-white hover:bg-accent/20"
                          >
                            Canvas
                          </button>
                        </div>
                      </div>
                    </article>
                  );
                })}
              </div>
            </section>
          );
        })}
      </div>
    </div>
  );
};

export default WavesBoardView;
