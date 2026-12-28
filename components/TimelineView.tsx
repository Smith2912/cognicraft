import React, { useMemo } from 'react';
import { NODE_STATUS_CONFIG } from '../constants';
import { EdgeData, NodeData, NodeGroup, NodeStatus } from '../types';
import { computeClientWaves } from '../services/missionUtils';

interface TimelineViewProps {
  nodes: NodeData[];
  edges: EdgeData[];
  groups?: NodeGroup[];
  selectedNodeIds: string[];
  onSelectAndInspect: (nodeId: string) => void;
  onJumpToCanvas: (nodeId: string) => void;
}

const TimelineView: React.FC<TimelineViewProps> = ({
  nodes,
  edges,
  groups = [],
  selectedNodeIds,
  onSelectAndInspect,
  onJumpToCanvas,
}) => {
  const { waves, currentWave } = useMemo(() => computeClientWaves(nodes, edges), [nodes, edges]);
  const nodeById = useMemo(() => new Map(nodes.map((n) => [n.id, n])), [nodes]);
  const groupById = useMemo(() => new Map(groups.map((g) => [g.id, g])), [groups]);
  const selectedSet = useMemo(() => new Set(selectedNodeIds), [selectedNodeIds]);

  const upstreamCountByNode = useMemo(() => {
    const map = new Map<string, number>();
    for (const edge of edges) {
      map.set(edge.targetId, (map.get(edge.targetId) ?? 0) + 1);
    }
    return map;
  }, [edges]);

  if (nodes.length === 0) {
    return (
      <div className="w-full h-full flex items-center justify-center bg-[#0B0C0F] text-[13px] text-[#646C7E]">
        No nodes yet — add tasks to visualize the dependency timeline.
      </div>
    );
  }

  const colCount = Math.max(1, waves.length);

  return (
    <div className="w-full h-full overflow-auto bg-[#0B0C0F] pt-16 pb-20 px-5">
      <div className="w-full max-w-6xl mx-auto rounded-xl border border-white/[0.07] bg-[#101116] overflow-x-auto">
        <div style={{ minWidth: `${224 + colCount * 116}px` }}>
        {/* Header track */}
        <div
          className="grid border-b border-white/[0.07] bg-[#13151C]"
          style={{ gridTemplateColumns: `224px repeat(${colCount}, minmax(116px, 1fr))` }}
        >
          <div className="px-3.5 py-3 text-[11px] font-medium uppercase tracking-wider text-[#7E8799] border-r border-white/[0.06]">
            Task / Group
          </div>
          {waves.map((wave) => {
            const isCurrent = wave.wave === currentWave;
            return (
              <div
                key={wave.wave}
                className={`px-2.5 py-3 border-r last:border-r-0 border-white/[0.05] flex items-center justify-between gap-1.5 ${
                  isCurrent ? 'bg-[#3B82F6]/10' : ''
                }`}
              >
                <span className="text-[11.5px] font-semibold text-[#F3F4F6] whitespace-nowrap">Wave {wave.wave}</span>
                <span className="font-mono text-[10px] text-[#8E96A8] flex-shrink-0">
                  {wave.done}/{wave.total}
                </span>
              </div>
            );
          })}
        </div>

        {/* Task rows ordered wave-by-wave */}
        <div className="divide-y divide-white/[0.05]">
          {waves.flatMap((wave, waveIndex) =>
            wave.nodeIds.map((nodeId) => {
              const node = nodeById.get(nodeId);
              if (!node) return null;
              const statusCfg = NODE_STATUS_CONFIG[node.status] || NODE_STATUS_CONFIG[NodeStatus.ToDo];
              const group = node.groupId ? groupById.get(node.groupId) : undefined;
              const depCount = upstreamCountByNode.get(node.id) ?? 0;
              const activeClaim =
                node.claim && (!node.claim.expiresAt || node.claim.expiresAt > Date.now())
                  ? node.claim
                  : undefined;
              const isSelected = selectedSet.has(node.id);

              return (
                <div
                  key={node.id}
                  className={`grid items-stretch transition-colors ${
                    isSelected ? 'bg-accent/10' : 'hover:bg-white/[0.025]'
                  }`}
                  style={{ gridTemplateColumns: `224px repeat(${colCount}, minmax(116px, 1fr))` }}
                >
                  <div className="px-3.5 py-2.5 border-r border-white/[0.05] flex items-center justify-between gap-2 min-w-0">
                    <button
                      type="button"
                      onClick={() => onSelectAndInspect(node.id)}
                      className="flex-1 text-left min-w-0"
                    >
                      <div className="text-[11.5px] font-medium text-[#E5E7EB] truncate">
                        {node.title}
                      </div>
                      <div className="flex items-center gap-1.5 mt-0.5 text-[9.5px] font-mono text-[#6E778B]">
                        {group && (
                          <span className="inline-flex items-center gap-1 truncate max-w-[100px]">
                            <span
                              className="w-1.5 h-1.5 rounded-full flex-shrink-0"
                              style={{ backgroundColor: group.color || '#3B82F6' }}
                            />
                            {group.title}
                          </span>
                        )}
                        {depCount > 0 && <span>{depCount} dep{depCount === 1 ? '' : 's'}</span>}
                      </div>
                    </button>
                    <button
                      type="button"
                      onClick={() => onJumpToCanvas(node.id)}
                      className="px-1.5 py-0.5 rounded font-mono text-[9.5px] text-[#93C5FD] hover:bg-accent/20 flex-shrink-0"
                    >
                      Map
                    </button>
                  </div>

                  {/* Gantt track cells */}
                  <div
                    className="relative py-2.5 px-1.5 grid items-center"
                    style={{
                      gridColumn: `2 / span ${colCount}`,
                      gridTemplateColumns: `repeat(${colCount}, minmax(116px, 1fr))`,
                    }}
                  >
                    {/* Faint gridlines */}
                    <div
                      className="absolute inset-0 grid pointer-events-none"
                      style={{ gridTemplateColumns: `repeat(${colCount}, minmax(116px, 1fr))` }}
                    >
                      {waves.map((w) => (
                        <div
                          key={`bg-${node.id}-${w.wave}`}
                          className={`border-r last:border-r-0 border-white/[0.04] ${
                            w.wave === currentWave ? 'bg-[#3B82F6]/[0.04]' : ''
                          }`}
                        />
                      ))}
                    </div>

                    {/* Schedule bar aligned to wave index */}
                    <button
                      type="button"
                      onClick={() => onSelectAndInspect(node.id)}
                      className="relative z-10 h-7 rounded-md px-2 flex items-center justify-between gap-1 text-[10px] font-medium border transition-colors text-left overflow-hidden"
                      style={{
                        gridColumn: `${waveIndex + 1} / span 1`,
                        backgroundColor: statusCfg.bgColor,
                        borderColor: statusCfg.borderColor,
                        color: statusCfg.textColor,
                      }}
                      title={`${node.title} — ${node.status}`}
                    >
                      <span className="truncate">{node.status}</span>
                      <span className="flex items-center gap-1 flex-shrink-0 font-mono text-[9px]">
                        {activeClaim && <span className="text-cyan-200">{activeClaim.agentId}</span>}
                        {node.drift?.status === 'drifted' && <span className="text-amber-300">DRIFT</span>}
                        {node.drift?.status === 'missing' && <span className="text-rose-300">MISS</span>}
                        {node.verification?.status === 'passed' && <span className="text-emerald-300">✓</span>}
                      </span>
                    </button>
                  </div>
                </div>
              );
            })
          )}
        </div>
        </div>
      </div>
    </div>
  );
};

export default TimelineView;
