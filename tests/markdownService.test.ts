import { describe, it, expect } from 'vitest';
import { generatePlanMarkdown } from '../services/markdownService';
import { NodeStatus, type NodeData, type EdgeData, type Project } from '../types';

const project: Project = {
  id: '00000000-0000-4000-8000-000000000001',
  name: 'CogniCraft Spec',
  ownerUsername: 'alice',
  createdAt: Date.now(),
  githubRepoUrl: 'https://github.com/alice/cognicraft',
  teamMemberUsernames: ['alice', 'bob'],
};

describe('generatePlanMarkdown', () => {
  it('categorizes special sections, avoids duplicating Key Considerations, and uses GFM checkboxes', () => {
    const nodes: NodeData[] = [
      {
        id: 'tech',
        x: 0,
        y: 0,
        title: 'Technology Stack',
        description: 'React + Express + PostgreSQL',
        status: NodeStatus.Done,
      },
      {
        id: 'dm',
        x: 0,
        y: 0,
        title: 'Data Model: User',
        description: 'id: UUID (PK)',
        status: NodeStatus.ToDo,
      },
      {
        id: 'api',
        x: 0,
        y: 0,
        title: 'API: GET /health',
        description: 'Returns server health status',
        status: NodeStatus.InProgress,
      },
      {
        id: 'auth',
        x: 0,
        y: 0,
        title: 'Authentication Strategy',
        description: 'GitHub OAuth + JWT',
        status: NodeStatus.ToDo,
      },
      {
        id: 'cons',
        x: 0,
        y: 0,
        title: 'Key Considerations',
        description: 'Keep local-only automation locked down.',
        status: NodeStatus.ToDo,
      },
      {
        id: 't1',
        x: 0,
        y: 0,
        title: 'Implement canvas',
        description: 'SVG canvas with zoom/pan',
        status: NodeStatus.InProgress,
      },
      {
        id: 't2',
        x: 0,
        y: 0,
        title: 'Ship release',
        description: 'Final checks',
        status: NodeStatus.Done,
      },
    ];
    const edges: EdgeData[] = [{ id: 'e1', sourceId: 't1', targetId: 't2' }];

    const md = generatePlanMarkdown(project, nodes, edges);

    expect(md).toContain('React + Express + PostgreSQL');
    expect(md).toContain('### 2.1. User');
    expect(md).toContain('### 3.1. GET /health');
    expect(md).toContain('GitHub OAuth + JWT');

    // Key Considerations appears exactly once (Section 6 only, not duplicated in Section 5)
    const matches = md.match(/Keep local-only automation locked down\./g) || [];
    expect(matches).toHaveLength(1);

    // Valid GFM checkboxes only (no non-standard [/])
    expect(md).not.toContain('[/]');
    expect(md).toContain('[ ] **Implement canvas**');
    expect(md).toContain('[x] **Ship release**');
  });
});
