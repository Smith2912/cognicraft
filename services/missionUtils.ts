import { AutopilotState, EdgeData, NodeData, NodeStatus, TaskClaim } from '../types';

export interface ClientWaveNode {
  id: string;
  title: string;
  status: NodeStatus;
  claim?: TaskClaim;
  groupId?: string;
  verificationStatus?: string;
}

export interface ClientWaveSummary {
  wave: number;
  total: number;
  done: number;
  inProgress: number;
  blocked: number;
  todo: number;
  nodeIds: string[];
  nodes: ClientWaveNode[];
}

export const computeClientWaves = (
  nodes: NodeData[],
  edges: EdgeData[]
): { waves: ClientWaveSummary[]; currentWave: number } => {
  if (nodes.length === 0) {
    return { waves: [], currentWave: 0 };
  }

  const nodeIds = new Set(nodes.map((n) => n.id));
  const incomingCount = new Map<string, number>();
  const outgoing = new Map<string, string[]>();
  const depth = new Map<string, number>();

  for (const node of nodes) {
    incomingCount.set(node.id, 0);
    outgoing.set(node.id, []);
    depth.set(node.id, 0);
  }

  for (const edge of edges) {
    if (!nodeIds.has(edge.sourceId) || !nodeIds.has(edge.targetId) || edge.sourceId === edge.targetId) {
      continue;
    }
    outgoing.get(edge.sourceId)?.push(edge.targetId);
    incomingCount.set(edge.targetId, (incomingCount.get(edge.targetId) ?? 0) + 1);
  }

  const queue: string[] = [];
  for (const [id, count] of incomingCount.entries()) {
    if (count === 0) queue.push(id);
  }

  const visited = new Set<string>();
  let head = 0;
  while (head < queue.length) {
    const id = queue[head];
    head += 1;
    if (!id) continue;
    visited.add(id);
    const currentDepth = depth.get(id) ?? 0;
    for (const next of outgoing.get(id) ?? []) {
      if (currentDepth + 1 > (depth.get(next) ?? 0)) {
        depth.set(next, currentDepth + 1);
      }
      const nextCount = (incomingCount.get(next) ?? 1) - 1;
      incomingCount.set(next, nextCount);
      if (nextCount === 0) {
        queue.push(next);
      }
    }
  }

  if (visited.size < nodes.length) {
    const maxAssigned = Math.max(0, ...Array.from(visited).map((id) => depth.get(id) ?? 0));
    const fallbackWave = visited.size > 0 ? maxAssigned + 1 : 0;
    for (const node of nodes) {
      if (!visited.has(node.id)) {
        depth.set(node.id, fallbackWave);
      }
    }
  }

  const buckets = new Map<number, NodeData[]>();
  for (const node of nodes) {
    const idx = depth.get(node.id) ?? 0;
    const list = buckets.get(idx) ?? [];
    list.push(node);
    buckets.set(idx, list);
  }

  const waves: ClientWaveSummary[] = Array.from(buckets.keys())
    .sort((a, b) => a - b)
    .map((key, idx) => {
      const bucket = (buckets.get(key) ?? []).slice().sort((a, b) => a.title.localeCompare(b.title));
      let todo = 0;
      let inProgress = 0;
      let done = 0;
      let blocked = 0;
      for (const node of bucket) {
        switch (node.status) {
          case NodeStatus.InProgress:
            inProgress += 1;
            break;
          case NodeStatus.Done:
            done += 1;
            break;
          case NodeStatus.Blocked:
            blocked += 1;
            break;
          default:
            todo += 1;
            break;
        }
      }
      return {
        wave: idx + 1,
        total: bucket.length,
        done,
        inProgress,
        blocked,
        todo,
        nodeIds: bucket.map((n) => n.id),
        nodes: bucket.map((n) => ({
          id: n.id,
          title: n.title,
          status: n.status,
          claim: n.claim,
          groupId: n.groupId,
          verificationStatus: n.verification?.status,
        })),
      };
    });

  const activeWave = waves.find((w) => w.done < w.total);
  const currentWave = activeWave ? activeWave.wave : waves[waves.length - 1]?.wave ?? 0;
  return { waves, currentWave };
};

export const buildT3WavePrompt = (input: {
  projectName: string;
  projectId?: string | null;
  waveNumber: number;
  waveNodes: NodeData[];
  allNodes: NodeData[];
  autopilotState: AutopilotState;
  gitBranch?: string;
}): string => {
  const { projectName, projectId, waveNumber, waveNodes, allNodes, autopilotState, gitBranch } = input;
  const doneCount = allNodes.filter((n) => n.status === NodeStatus.Done).length;
  const lines: string[] = [
    `# CogniCraft Mission Brief — ${projectName} (Wave ${waveNumber})`,
    '',
    `- **Project ID:** \`${projectId || 'local'}\``,
    `- **Progress:** ${doneCount}/${allNodes.length} done`,
    `- **Autopilot State:** \`${autopilotState}\``,
  ];
  if (gitBranch) {
    lines.push(`- **Branch:** \`${gitBranch}\``);
  }
  lines.push('', '## Target Wave Tasks');

  if (waveNodes.length === 0) {
    lines.push('- No tasks in this wave.');
  } else {
    for (const node of waveNodes) {
      const claimTag = node.claim ? ` [claimed by ${node.claim.agentId}]` : '';
      lines.push(`- **${node.title}** (\`${node.id}\`) — *${node.status}*${claimTag}`);
      if (node.linkedFiles && node.linkedFiles.length > 0) {
        lines.push(`  - Linked files: ${node.linkedFiles.map((f) => `\`${f}\``).join(', ')}`);
      }
      const unchecked = (node.acceptanceCriteria || []).filter((c) => !c.done);
      if (unchecked.length > 0) {
        lines.push('  - Open criteria:');
        for (const c of unchecked) {
          lines.push(`    - [ ] ${c.text}`);
        }
      }
    }
  }

  lines.push(
    '',
    '## CogniCraft MCP Workflow',
    '1. Call `get_mission_state` and `poll_commands` first and acknowledge handled UI commands with `ack_command`.',
    '2. Honor `autopilotState === "paused"` — do not call `claim_task` while paused.',
    '3. Claim each ready task atomically via `claim_task` (with unique `agentId`, `branch`, `threadId`).',
    '4. Log key milestones via `log_activity` and run passive `check_drift` if files changed.',
    '5. Record test/build proof via `verify_node` and finish with `complete_task` to unlock the next wave.'
  );

  return lines.join('\n');
};

export const formatRelativeTime = (timestamp: number, now = Date.now()): string => {
  const diffSec = Math.max(0, Math.floor((now - timestamp) / 1000));
  if (diffSec < 10) return 'just now';
  if (diffSec < 60) return `${diffSec}s ago`;
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin}m ago`;
  const diffHours = Math.floor(diffMin / 60);
  if (diffHours < 24) return `${diffHours}h ago`;
  const diffDays = Math.floor(diffHours / 24);
  return `${diffDays}d ago`;
};
