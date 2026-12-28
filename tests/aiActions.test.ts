import { describe, it, expect, vi } from 'vitest';
import { parseAiActionsFromResponse } from '../services/aiActions';

describe('parseAiActionsFromResponse', () => {
  it('parses a valid CREATE_NODE array block', () => {
    const response = [
      '```json',
      JSON.stringify([
        {
          action: 'CREATE_NODE',
          title: 'Build API',
          description: 'REST endpoints',
          tags: ['Backend'],
          iconId: 'api',
          githubIssueUrl: 'https://github.com/org/repo/issues/1',
        },
      ]),
      '```',
    ].join('\n');

    const actions = parseAiActionsFromResponse(response);
    expect(actions).toHaveLength(1);
    expect(actions[0]).toEqual({
      action: 'CREATE_NODE',
      title: 'Build API',
      description: 'REST endpoints',
      tags: ['Backend'],
      iconId: 'api',
      githubIssueUrl: 'https://github.com/org/repo/issues/1',
    });
  });

  it('parses a valid CREATE_SUBTASKS single object block with defaults', () => {
    const response = [
      '```json',
      JSON.stringify({
        action: 'CREATE_SUBTASKS',
        parentNodeTitle: 'Build API',
        subtasks: [{ title: 'Define routes' }],
      }),
      '```',
    ].join('\n');

    const actions = parseAiActionsFromResponse(response);
    expect(actions).toHaveLength(1);
    expect(actions[0]).toEqual({
      action: 'CREATE_SUBTASKS',
      parentNodeTitle: 'Build API',
      subtasks: [
        {
          title: 'Define routes',
          description: '',
          tags: [],
          iconId: 'github',
          githubIssueUrl: undefined,
        },
      ],
    });
  });

  it('rejects mixed prose and JSON code blocks', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const response = 'Here are some tasks:\n```json\n[{"action":"CREATE_NODE","title":"X"}]\n```';
    expect(parseAiActionsFromResponse(response)).toEqual([]);
    warn.mockRestore();
  });

  it('rejects unknown fields, invalid iconId, and invalid githubIssueUrl', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const badExtra = '```json\n{"action":"CREATE_NODE","title":"X","evil":true}\n```';
    const badIcon = '```json\n{"action":"CREATE_NODE","title":"X","iconId":"skull"}\n```';
    const badUrl = '```json\n{"action":"CREATE_NODE","title":"X","githubIssueUrl":"not-a-url"}\n```';

    expect(parseAiActionsFromResponse(badExtra)).toEqual([]);
    expect(parseAiActionsFromResponse(badIcon)).toEqual([]);
    expect(parseAiActionsFromResponse(badUrl)).toEqual([]);
    warn.mockRestore();
  });
});
