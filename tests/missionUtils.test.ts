import { describe, expect, it } from 'vitest';
import { buildT3WavePrompt, computeClientWaves, formatRelativeTime } from '../services/missionUtils';
import { EdgeData, NodeData, NodeStatus } from '../types';

const makeNode = (id: string, title: string, status: NodeStatus = NodeStatus.ToDo, extra: Partial<NodeData> = {}): NodeData => ({
  id,
  title,
  description: '',
  status,
  x: 0,
  y: 0,
  ...extra,
});

describe('missionUtils', () => {
  it('computes topological waves and currentWave cleanly', () => {
    expect(computeClientWaves([], [])).toEqual({ waves: [], currentWave: 0 });

    const nodes = [
      makeNode('a', 'Alpha Spec', NodeStatus.Done),
      makeNode('b', 'Beta API', NodeStatus.InProgress),
      makeNode('c', 'Gamma UI', NodeStatus.ToDo),
      makeNode('d', 'Delta Parallel', NodeStatus.Done),
    ];
    const edges: EdgeData[] = [
      { id: 'e1', sourceId: 'a', targetId: 'b' },
      { id: 'e2', sourceId: 'b', targetId: 'c' },
    ];

    const result = computeClientWaves(nodes, edges);
    expect(result.waves).toHaveLength(3);
    expect(result.waves[0].nodeIds.sort()).toEqual(['a', 'd']);
    expect(result.waves[0].done).toBe(2);
    expect(result.waves[1].nodeIds).toEqual(['b']);
    expect(result.waves[1].inProgress).toBe(1);
    expect(result.waves[2].nodeIds).toEqual(['c']);
    expect(result.currentWave).toBe(2);
  });

  it('handles cyclic graphs without hanging', () => {
    const nodes = [makeNode('x', 'Node X'), makeNode('y', 'Node Y')];
    const edges: EdgeData[] = [
      { id: 'e1', sourceId: 'x', targetId: 'y' },
      { id: 'e2', sourceId: 'y', targetId: 'x' },
    ];
    const result = computeClientWaves(nodes, edges);
    expect(result.waves).toHaveLength(1);
    expect(result.waves[0].total).toBe(2);
  });

  it('builds a T3 Code wave prompt with task details and MCP instructions', () => {
    const waveNode = makeNode('n-1', 'API Endpoint', NodeStatus.ToDo, {
      linkedFiles: ['backend/src/routes/items.ts'],
      acceptanceCriteria: [
        { id: 'c1', text: 'Unit tests pass', done: false },
        { id: 'c2', text: 'Route stubbed', done: true },
      ],
    });
    const prompt = buildT3WavePrompt({
      projectName: 'Analytics Studio',
      projectId: 'proj-123',
      waveNumber: 2,
      waveNodes: [waveNode],
      allNodes: [waveNode, makeNode('n-0', 'Schema', NodeStatus.Done)],
      autopilotState: 'running',
      gitBranch: 'feat/wave-2',
    });

    expect(prompt).toContain('Analytics Studio (Wave 2)');
    expect(prompt).toContain('proj-123');
    expect(prompt).toContain('1/2 done');
    expect(prompt).toContain('feat/wave-2');
    expect(prompt).toContain('backend/src/routes/items.ts');
    expect(prompt).toContain('Unit tests pass');
    expect(prompt).not.toContain('Route stubbed');
    expect(prompt).toContain('claim_task');
    expect(prompt).toContain('complete_task');
  });

  it('formats relative timestamps concisely', () => {
    const now = 1_000_000;
    expect(formatRelativeTime(now - 2_000, now)).toBe('just now');
    expect(formatRelativeTime(now - 25_000, now)).toBe('25s ago');
    expect(formatRelativeTime(now - 3 * 60_000, now)).toBe('3m ago');
    expect(formatRelativeTime(now - 2 * 3600_000, now)).toBe('2h ago');
    expect(formatRelativeTime(now - 4 * 86400_000, now)).toBe('4d ago');
  });
});
