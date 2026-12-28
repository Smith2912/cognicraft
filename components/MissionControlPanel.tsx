import React, { useMemo, useState } from 'react';
import { AutopilotState, EdgeData, NodeData, NodeStatus, UiCommandType } from '../types';
import { NODE_STATUS_CONFIG } from '../constants';
import { computeClientWaves, formatRelativeTime } from '../services/missionUtils';
import type { GitTelemetry, MissionStateResponse } from '../services/workspaceSyncService';
import { ClipboardIcon, SlidersIcon } from './icons';

interface MissionControlPanelProps {
  projectId: string | null;
  projectName: string;
  nodes: NodeData[];
  edges: EdgeData[];
  isWorkspaceSyncActive: boolean;
  missionState: MissionStateResponse | null;
  gitTelemetry: GitTelemetry | null;
  isBusy?: boolean;
  onToggleAutopilot: (nextState: AutopilotState) => Promise<void>;
  onEnqueueCommand: (
    type: UiCommandType,
    nodeId?: string,
    payload?: Record<string, any>
  ) => Promise<void>;
  onLogActivity: (message: string) => Promise<void>;
  onCheckAllDrift: () => Promise<void>;
  onCopyWavePrompt: (waveNumber?: number) => void;
  onFocusNode: (nodeId: string, openInspector?: boolean) => void;
  onOpenOfflineAssistant: () => void;
}

const activityDotColor = (type: string): string => {
  if (type.includes('completed') || type.includes('approved') || type === 'task_verified') return '#34D399';
  if (type.includes('claimed') || type.includes('command')) return '#22D3EE';
  if (type.includes('rejected') || type.includes('deleted') || type.includes('failed')) return '#F87171';
  if (type.includes('drift') || type.includes('autopilot') || type.includes('proposal')) return '#FBBF24';
  return '#60A5FA';
};

const MissionControlPanel: React.FC<MissionControlPanelProps> = ({
  projectId,
  nodes,
  edges,
  isWorkspaceSyncActive,
  missionState,
  gitTelemetry,
  isBusy = false,
  onToggleAutopilot,
  onEnqueueCommand,
  onLogActivity,
  onCheckAllDrift,
  onCopyWavePrompt,
  onFocusNode,
  onOpenOfflineAssistant,
}) => {
  const [noteInput, setNoteInput] = useState('');
  const [isSendingNote, setIsSendingNote] = useState(false);

  const autopilotState: AutopilotState = missionState?.autopilotState || 'running';
  const nodeById = useMemo(() => new Map(nodes.map((n) => [n.id, n])), [nodes]);

  const { waves, currentWave } = useMemo(() => {
    if (missionState?.waves && missionState.waves.length > 0) {
      return { waves: missionState.waves, currentWave: missionState.currentWave };
    }
    return computeClientWaves(nodes, edges);
  }, [missionState?.waves, missionState?.currentWave, nodes, edges]);

  const doneCount = useMemo(() => nodes.filter((n) => n.status === NodeStatus.Done).length, [nodes]);
  const blockedNodes = useMemo(() => nodes.filter((n) => n.status === NodeStatus.Blocked), [nodes]);
  const driftedNodes = useMemo(
    () => nodes.filter((n) => n.drift?.status === 'drifted' || n.drift?.status === 'missing'),
    [nodes]
  );
  const readyNodes = useMemo(() => {
    if (missionState?.readySummary?.ready) return missionState.readySummary.ready;
    return nodes.filter((node) => {
      if (node.status !== NodeStatus.ToDo) return false;
      if (node.claim && (!node.claim.expiresAt || node.claim.expiresAt > Date.now())) return false;
      const incoming = edges.filter((e) => e.targetId === node.id);
      return incoming.every((edge) => nodeById.get(edge.sourceId)?.status === NodeStatus.Done);
    });
  }, [missionState?.readySummary?.ready, nodes, edges, nodeById]);

  const pendingCommands = useMemo(
    () => (missionState?.commands || []).filter((c) => c.status === 'pending'),
    [missionState?.commands]
  );
  const recentActivity = useMemo(
    () => (missionState?.recentActivity || []).slice(0, 30),
    [missionState?.recentActivity]
  );

  const handleSubmitNote = async (e: React.FormEvent) => {
    e.preventDefault();
    const message = noteInput.trim();
    if (!message || !isWorkspaceSyncActive || !projectId) return;
    setIsSendingNote(true);
    try {
      await onLogActivity(message);
      setNoteInput('');
    } finally {
      setIsSendingNote(false);
    }
  };

  return (
    <div className="bg-[#101116] h-full flex flex-col text-[#F3F4F6] min-h-0">
      {/* 1. Autopilot & Repo Bar */}
      <div className="px-3.5 py-2.5 border-b border-white/[0.06] space-y-2 flex-shrink-0">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <span
              className={`inline-flex items-center gap-1.5 font-mono text-[10.5px] font-medium px-2 py-0.5 rounded-full border ${
                autopilotState === 'paused'
                  ? 'bg-amber-500/12 border-amber-500/30 text-amber-300'
                  : 'bg-emerald-500/12 border-emerald-500/30 text-emerald-300'
              }`}
            >
              <span
                className={`w-1.5 h-1.5 rounded-full ${
                  autopilotState === 'paused' ? 'bg-amber-400' : 'bg-emerald-400'
                }`}
              />
              {autopilotState === 'paused' ? 'Paused' : 'Running'}
            </span>
            {currentWave > 0 && (
              <span className="font-mono text-[10.5px] text-[#8E96A8]">
                Wave {currentWave}/{waves.length}
              </span>
            )}
          </div>
          <button
            type="button"
            disabled={!isWorkspaceSyncActive || !projectId || isBusy}
            onClick={() => onToggleAutopilot(autopilotState === 'paused' ? 'running' : 'paused')}
            className={`px-2.5 py-1 rounded-md text-[11px] font-medium border transition-colors disabled:opacity-40 disabled:cursor-not-allowed ${
              autopilotState === 'paused'
                ? 'bg-emerald-500/15 hover:bg-emerald-500/25 border-emerald-500/35 text-emerald-200'
                : 'bg-white/[0.05] hover:bg-white/[0.1] border-white/[0.09] text-[#D5DAE5]'
            }`}
          >
            {autopilotState === 'paused' ? 'Resume' : 'Pause'}
          </button>
        </div>

        <div className="flex items-center justify-between gap-2">
          {gitTelemetry?.isGitRepo ? (
            <div className="flex items-center gap-1.5 min-w-0">
              <span
                className="font-mono text-[10px] px-1.5 py-0.5 rounded bg-white/[0.05] border border-white/[0.08] text-[#B4BCCB] truncate max-w-[160px]"
                title={gitTelemetry.repoRoot}
              >
                {gitTelemetry.branch || 'detached'}
                {gitTelemetry.headSha ? `@${gitTelemetry.headSha}` : ''}
              </span>
              <span
                className={`font-mono text-[10px] px-1.5 py-0.5 rounded border flex-shrink-0 ${
                  gitTelemetry.dirtyFiles.length > 0
                    ? 'bg-amber-500/12 border-amber-500/30 text-amber-300'
                    : 'bg-emerald-500/10 border-emerald-500/25 text-emerald-300'
                }`}
              >
                {gitTelemetry.dirtyFiles.length > 0 ? `${gitTelemetry.dirtyFiles.length} dirty` : 'clean'}
              </span>
            </div>
          ) : (
            <span className="font-mono text-[10px] text-[#646C7E]">
              {isWorkspaceSyncActive ? 'Workspace sync connected' : 'Offline local mode'}
            </span>
          )}
          <button
            type="button"
            disabled={!isWorkspaceSyncActive || !projectId || isBusy}
            onClick={onCheckAllDrift}
            className="px-2 py-0.5 rounded-md bg-white/[0.04] hover:bg-white/[0.09] border border-white/[0.08] text-[10.5px] font-medium text-[#B4BCCB] hover:text-white transition-colors disabled:opacity-40 disabled:cursor-not-allowed flex-shrink-0"
          >
            Check Drift
          </button>
        </div>
      </div>

      {/* Scrollable Body */}
      <div className="flex-1 overflow-y-auto px-3.5 py-3 space-y-4 min-h-0">
        {/* 2. Dispatch Button + Metrics Strip */}
        <div className="space-y-2">
          <button
            type="button"
            disabled={!projectId || nodes.length === 0}
            onClick={() => onCopyWavePrompt(currentWave || undefined)}
            className="w-full inline-flex items-center justify-center gap-2 px-3 py-2 rounded-lg bg-[#3B82F6]/20 hover:bg-[#3B82F6]/30 border border-[#3B82F6]/40 text-[12px] font-medium text-[#BFDBFE] transition-colors disabled:opacity-40 disabled:cursor-not-allowed"
          >
            <ClipboardIcon className="w-3.5 h-3.5" />
            <span>
              {currentWave > 0 ? `Copy Wave ${currentWave} Prompt` : 'Copy Wave Prompt'}
            </span>
          </button>

          <div className="grid grid-cols-4 gap-1.5">
            <div className="px-2 py-1.5 rounded-lg bg-[#161820] border border-white/[0.06] text-center">
              <div className="font-mono text-[11px] font-semibold text-[#F3F4F6]">
                {doneCount}/{nodes.length}
              </div>
              <div className="text-[9.5px] uppercase tracking-wider text-[#6E778B]">Done</div>
            </div>
            <button
              type="button"
              disabled={readyNodes.length === 0}
              onClick={() => readyNodes[0] && onFocusNode(readyNodes[0].id, false)}
              className="px-2 py-1.5 rounded-lg bg-[#161820] hover:bg-[#1B1E28] border border-white/[0.06] text-center disabled:opacity-60"
            >
              <div className="font-mono text-[11px] font-semibold text-cyan-300">{readyNodes.length}</div>
              <div className="text-[9.5px] uppercase tracking-wider text-[#6E778B]">Ready</div>
            </button>
            <button
              type="button"
              disabled={blockedNodes.length === 0}
              onClick={() => blockedNodes[0] && onFocusNode(blockedNodes[0].id, false)}
              className="px-2 py-1.5 rounded-lg bg-[#161820] hover:bg-[#1B1E28] border border-white/[0.06] text-center disabled:opacity-60"
            >
              <div className="font-mono text-[11px] font-semibold text-rose-300">{blockedNodes.length}</div>
              <div className="text-[9.5px] uppercase tracking-wider text-[#6E778B]">Blocked</div>
            </button>
            <button
              type="button"
              disabled={driftedNodes.length === 0}
              onClick={() => driftedNodes[0] && onFocusNode(driftedNodes[0].id, false)}
              className="px-2 py-1.5 rounded-lg bg-[#161820] hover:bg-[#1B1E28] border border-white/[0.06] text-center disabled:opacity-60"
            >
              <div className="font-mono text-[11px] font-semibold text-amber-300">{driftedNodes.length}</div>
              <div className="text-[9.5px] uppercase tracking-wider text-[#6E778B]">Drift</div>
            </button>
          </div>
        </div>

        {/* 3. Execution Waves */}
        <section className="space-y-2">
          <div className="flex items-center justify-between">
            <h3 className="text-[11px] font-medium uppercase tracking-wider text-[#7E8799]">
              Execution Waves
            </h3>
            <span className="font-mono text-[10px] text-[#646C7E]">{waves.length} total</span>
          </div>

          {waves.length === 0 ? (
            <div className="p-3 rounded-lg bg-[#161820] border border-white/[0.06] text-[12px] text-[#7E8799] text-center">
              Add nodes or approve a plan proposal to populate execution waves.
            </div>
          ) : (
            <div className="space-y-2">
              {waves.map((wave) => {
                const pct = wave.total > 0 ? Math.round((wave.done / wave.total) * 100) : 0;
                const isCurrent = wave.wave === currentWave;
                return (
                  <div
                    key={wave.wave}
                    className={`rounded-lg border bg-[#161820] overflow-hidden ${
                      isCurrent ? 'border-[#3B82F6]/35' : 'border-white/[0.06]'
                    }`}
                  >
                    <div className="px-2.5 py-2 border-b border-white/[0.05] space-y-1.5">
                      <div className="flex items-center justify-between text-[11.5px]">
                        <span className="font-semibold text-[#E5E7EB]">
                          Wave {wave.wave}
                          {isCurrent && (
                            <span className="ml-1.5 font-mono text-[9px] uppercase px-1.5 py-[1px] rounded bg-[#3B82F6]/20 text-[#93C5FD]">
                              Active
                            </span>
                          )}
                        </span>
                        <span className="font-mono text-[10.5px] text-[#8E96A8]">
                          {wave.done}/{wave.total} ({pct}%)
                        </span>
                      </div>
                      <div className="h-1 rounded-full bg-white/[0.06] overflow-hidden">
                        <div
                          className="h-full bg-[#3B82F6] transition-all duration-300"
                          style={{ width: `${pct}%` }}
                        />
                      </div>
                    </div>

                    <div className="divide-y divide-white/[0.04]">
                      {wave.nodes.map((waveNode) => {
                        const fullNode = nodeById.get(waveNode.id);
                        const statusVal = (waveNode.status as NodeStatus) || NodeStatus.ToDo;
                        const statusCfg =
                          NODE_STATUS_CONFIG[statusVal] || NODE_STATUS_CONFIG[NodeStatus.ToDo];
                        const activeClaim =
                          fullNode?.claim &&
                          (!fullNode.claim.expiresAt || fullNode.claim.expiresAt > Date.now())
                            ? fullNode.claim
                            : undefined;
                        const needsRetry =
                          statusVal === NodeStatus.Blocked ||
                          fullNode?.verification?.status === 'failed';
                        const canDispatch =
                          !activeClaim && statusVal === NodeStatus.ToDo;

                        return (
                          <div
                            key={waveNode.id}
                            className="px-2.5 py-1.5 flex items-center gap-1.5 hover:bg-white/[0.03] transition-colors"
                          >
                            <button
                              type="button"
                              onClick={() => onFocusNode(waveNode.id, false)}
                              className="flex-1 flex items-center gap-2 min-w-0 text-left"
                              title="Focus node on canvas"
                            >
                              <span
                                className="w-1.5 h-1.5 rounded-full flex-shrink-0"
                                style={{ backgroundColor: statusCfg.dotColor }}
                              />
                              <span className="text-[11.5px] text-[#D5DAE5] truncate">
                                {waveNode.title}
                              </span>
                            </button>

                            <div className="flex items-center gap-1 flex-shrink-0">
                              {activeClaim && (
                                <button
                                  type="button"
                                  disabled={!isWorkspaceSyncActive || isBusy}
                                  onClick={() => onEnqueueCommand('release_claim', waveNode.id)}
                                  className="inline-flex items-center gap-1 font-mono text-[9.5px] px-1.5 py-0.5 rounded bg-cyan-500/12 hover:bg-cyan-500/20 border border-cyan-500/30 text-cyan-200 max-w-[92px] disabled:opacity-40"
                                  title={`Queue release for ${activeClaim.agentId}`}
                                >
                                  <span className="truncate">{activeClaim.agentId}</span>
                                  <span>×</span>
                                </button>
                              )}
                              {needsRetry && isWorkspaceSyncActive && (
                                <button
                                  type="button"
                                  disabled={isBusy}
                                  onClick={() => onEnqueueCommand('retry_node', waveNode.id)}
                                  className="font-mono text-[9.5px] px-1.5 py-0.5 rounded bg-amber-500/15 hover:bg-amber-500/25 border border-amber-500/30 text-amber-200 disabled:opacity-40"
                                >
                                  Retry
                                </button>
                              )}
                              {canDispatch && isWorkspaceSyncActive && (
                                <button
                                  type="button"
                                  disabled={isBusy}
                                  onClick={() => onEnqueueCommand('dispatch_node', waveNode.id)}
                                  className="font-mono text-[9.5px] px-1.5 py-0.5 rounded bg-white/[0.05] hover:bg-[#3B82F6]/25 border border-white/[0.09] hover:border-[#3B82F6]/40 text-[#B4BCCB] hover:text-white disabled:opacity-40"
                                >
                                  Dispatch
                                </button>
                              )}
                              <button
                                type="button"
                                onClick={() => onFocusNode(waveNode.id, true)}
                                className="p-1 rounded text-[#646C7E] hover:text-[#F3F4F6] hover:bg-white/[0.07]"
                                title="Open in Inspector"
                                aria-label={`Inspect ${waveNode.title}`}
                              >
                                <SlidersIcon className="w-3 h-3" />
                              </button>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </section>

        {/* 4. Pending UI -> Agent Commands */}
        {pendingCommands.length > 0 && (
          <section className="space-y-1.5">
            <h3 className="text-[11px] font-medium uppercase tracking-wider text-[#7E8799]">
              Queued Commands ({pendingCommands.length})
            </h3>
            <div className="space-y-1">
              {pendingCommands.map((cmd) => {
                const targetTitle = cmd.nodeId ? nodeById.get(cmd.nodeId)?.title : undefined;
                return (
                  <div
                    key={cmd.id}
                    className="px-2.5 py-1.5 rounded-lg bg-cyan-500/8 border border-cyan-500/20 flex items-center justify-between gap-2 text-[11px]"
                  >
                    <div className="min-w-0">
                      <div className="font-mono text-cyan-200 truncate">{cmd.type}</div>
                      {targetTitle && (
                        <div className="text-[10.5px] text-[#8E96A8] truncate">{targetTitle}</div>
                      )}
                    </div>
                    <span className="font-mono text-[9.5px] text-[#7E8799] flex-shrink-0">
                      {formatRelativeTime(cmd.createdAt)}
                    </span>
                  </div>
                );
              })}
            </div>
          </section>
        )}

        {/* 5. Live Activity Feed */}
        <section className="space-y-2">
          <div className="flex items-center justify-between">
            <h3 className="text-[11px] font-medium uppercase tracking-wider text-[#7E8799]">
              Activity Feed
            </h3>
            <span className="font-mono text-[10px] text-[#646C7E]">{recentActivity.length}</span>
          </div>

          {recentActivity.length === 0 ? (
            <div className="p-3 rounded-lg bg-[#161820] border border-white/[0.06] text-[11.5px] text-[#7E8799] leading-relaxed">
              Agent actions (<code className="font-mono text-[10px] text-[#9CA3B2]">claim_task</code>,{' '}
              <code className="font-mono text-[10px] text-[#9CA3B2]">verify_node</code>,{' '}
              <code className="font-mono text-[10px] text-[#9CA3B2]">complete_task</code>,{' '}
              <code className="font-mono text-[10px] text-[#9CA3B2]">check_drift</code>,{' '}
              <code className="font-mono text-[10px] text-[#9CA3B2]">log_activity</code>) stream here live.
            </div>
          ) : (
            <div className="space-y-1.5">
              {recentActivity.map((event) => {
                const body = (
                  <div className="flex items-start gap-2 min-w-0">
                    <span
                      className="w-1.5 h-1.5 rounded-full mt-1.5 flex-shrink-0"
                      style={{ backgroundColor: activityDotColor(event.type) }}
                    />
                    <div className="flex-1 min-w-0 space-y-0.5">
                      <div className="text-[11.5px] text-[#D5DAE5] leading-snug break-words">
                        {event.message}
                      </div>
                      <div className="flex items-center gap-1.5 text-[10px] font-mono text-[#6E778B]">
                        <span className="px-1 py-[0.5px] rounded bg-white/[0.04] border border-white/[0.06] text-[#9CA3B2]">
                          {event.actor}
                        </span>
                        <span>{formatRelativeTime(event.createdAt)}</span>
                      </div>
                    </div>
                  </div>
                );
                return event.nodeId && nodeById.has(event.nodeId) ? (
                  <button
                    key={event.id}
                    type="button"
                    onClick={() => onFocusNode(event.nodeId!, false)}
                    className="w-full text-left px-2.5 py-2 rounded-lg bg-[#161820] hover:bg-[#1B1E28] border border-white/[0.05] transition-colors"
                  >
                    {body}
                  </button>
                ) : (
                  <div
                    key={event.id}
                    className="px-2.5 py-2 rounded-lg bg-[#161820] border border-white/[0.05]"
                  >
                    {body}
                  </div>
                );
              })}
            </div>
          )}
        </section>
      </div>

      {/* 6. Footer Quick Note + Offline Chat */}
      <div className="px-3.5 py-2.5 border-t border-white/[0.07] bg-[#0E1015] space-y-2 flex-shrink-0">
        <form onSubmit={handleSubmitNote} className="flex items-center gap-1.5">
          <input
            type="text"
            value={noteInput}
            onChange={(e) => setNoteInput(e.target.value)}
            disabled={!isWorkspaceSyncActive || !projectId || isSendingNote}
            placeholder={
              isWorkspaceSyncActive ? 'Log mission note…' : 'Connect sync to log notes'
            }
            className="flex-1 px-2.5 py-1.5 bg-[#161820] border border-white/[0.08] rounded-lg text-[12px] text-[#F3F4F6] placeholder-[#646C7E] focus:outline-none focus:border-accent/60 disabled:opacity-50"
          />
          <button
            type="submit"
            disabled={!isWorkspaceSyncActive || !projectId || !noteInput.trim() || isSendingNote}
            className="px-2.5 py-1.5 rounded-lg bg-white/[0.06] hover:bg-white/[0.11] border border-white/[0.09] text-[11.5px] font-medium text-[#D5DAE5] disabled:opacity-40"
          >
            Log
          </button>
        </form>
        <div className="flex items-center justify-between text-[11px]">
          <span className="text-[#646C7E]">T3 Code MCP drives execution</span>
          <button
            type="button"
            onClick={onOpenOfflineAssistant}
            className="text-[#8E96A8] hover:text-[#F3F4F6] underline decoration-white/[0.15] underline-offset-2 transition-colors"
          >
            Offline Chat
          </button>
        </div>
      </div>
    </div>
  );
};

export default MissionControlPanel;
