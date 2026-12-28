import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { createCogniCraftMcpServer } from '../src/server.js';

const parseToolJson = (result: any) => {
  const text = result.content?.[0]?.text ?? '';
  return JSON.parse(text);
};

describe('cognicraft-mcp server', () => {
  let tmpDir: string;
  let storePath: string;
  let client: Client;
  let serverClose: () => Promise<void>;

  beforeEach(async () => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cognicraft-mcp-test-'));
    storePath = path.join(tmpDir, 'store.json');

    const mcpServer = createCogniCraftMcpServer({ defaultStorePath: storePath });
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
    client = new Client({ name: 'test-client', version: '1.1.0' });

    await Promise.all([mcpServer.connect(serverTransport), client.connect(clientTransport)]);
    serverClose = async () => {
      await client.close();
      await mcpServer.close();
    };
  });

  afterEach(async () => {
    await serverClose();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('exposes all 26 tools and 4 resources/templates', async () => {
    const toolsResult = await client.listTools();
    const names = toolsResult.tools.map((t) => t.name).sort();
    expect(names).toHaveLength(26);
    expect(names).toEqual(
      [
        'auto_layout',
        'bulk_apply',
        'claim_task',
        'complete_task',
        'create_edge',
        'create_node',
        'create_project',
        'create_subtasks',
        'delete_edge',
        'delete_node',
        'delete_project',
        'export_markdown_spec',
        'get_canvas',
        'get_node',
        'get_project',
        'get_ready_tasks',
        'import_markdown_spec',
        'list_projects',
        'list_proposals',
        'propose_plan',
        'release_task',
        'review_proposal',
        'search_nodes',
        'update_node',
        'update_project',
        'verify_node',
      ].sort()
    );

    const resourcesResult = await client.listResources();
    expect(resourcesResult.resources.some((r) => r.uri === 'cognicraft://projects')).toBe(true);

    const templatesResult = await client.listResourceTemplates();
    const templates = templatesResult.resourceTemplates.map((t) => t.uriTemplate);
    expect(templates).toContain('cognicraft://project/{projectId}/canvas');
    expect(templates).toContain('cognicraft://project/{projectId}/spec.md');
    expect(templates).toContain('cognicraft://project/{projectId}/proposals');
  });

  it('supports full project lifecycle, ref-linked bulk_apply, ready tasks, search, subtasks, and cascades', async () => {
    const project = parseToolJson(
      await client.callTool({
        name: 'create_project',
        arguments: {
          name: 'SaaS Billing Platform',
          githubRepoUrl: 'https://github.com/Smith2912/cognicraft',
        },
      })
    );
    expect(project.id).toBeTruthy();

    const bulk = parseToolJson(
      await client.callTool({
        name: 'bulk_apply',
        arguments: {
          projectId: project.id,
          autoLayout: true,
          operations: [
            {
              type: 'CREATE_NODE',
              ref: 'stack',
              title: 'Technology Stack',
              description: 'React 19 + Node/Express + PostgreSQL',
              status: 'Done',
              tags: ['Architecture'],
              iconId: 'gear',
            },
            {
              type: 'CREATE_NODE',
              ref: 'schema',
              title: 'Data Model: Subscription',
              description: 'id: UUID (PK)\norg_id: UUID\nplan: ENUM',
              status: 'To Do',
              tags: ['Database'],
              iconId: 'database',
            },
            {
              type: 'CREATE_NODE',
              ref: 'api',
              title: 'API: POST /v1/checkout',
              description: 'Create checkout session and emit webhook.',
              status: 'To Do',
              tags: ['API', 'Backend'],
              iconId: 'api',
            },
            {
              type: 'CREATE_NODE',
              ref: 'auth',
              title: 'Authentication Strategy',
              description: 'GitHub OAuth with JWT refresh rotation.',
              status: 'Done',
              tags: ['Auth'],
              iconId: 'github',
            },
            {
              type: 'CREATE_NODE',
              ref: 'ui',
              title: 'Build Pricing UI',
              description: 'Responsive tier grid and billing toggle.',
              status: 'To Do',
              tags: ['Frontend'],
              iconId: 'frontend',
            },
            {
              type: 'CREATE_NODE',
              ref: 'notes',
              title: 'Key Considerations',
              description: 'Rate limit checkout endpoints.',
              status: 'To Do',
              tags: ['Research'],
              iconId: 'feature',
            },
            { type: 'CREATE_EDGE', sourceRef: 'stack', targetRef: 'schema' },
            { type: 'CREATE_EDGE', sourceRef: 'schema', targetRef: 'api' },
            { type: 'CREATE_EDGE', sourceRef: 'auth', targetRef: 'api' },
            { type: 'CREATE_EDGE', sourceRef: 'api', targetRef: 'ui' },
          ],
        },
      })
    );
    expect(bulk.nodeCount).toBe(6);
    expect(bulk.edgeCount).toBe(4);

    // Check grid-snapped layout and recomputed vertical edge handles
    const canvas = parseToolJson(
      await client.callTool({ name: 'get_canvas', arguments: { projectId: project.id } })
    );
    expect(canvas.nodes).toHaveLength(6);
    for (const node of canvas.nodes) {
      expect(node.x % 20).toBe(0);
      expect(node.y % 20).toBe(0);
    }
    for (const edge of canvas.edges) {
      expect(edge.sourceHandle).toBe('bottom');
      expect(edge.targetHandle).toBe('top');
    }

    // Check ready tasks
    const readyBefore = parseToolJson(
      await client.callTool({ name: 'get_ready_tasks', arguments: { projectId: project.id } })
    );
    expect(readyBefore.ready.map((n: any) => n.title).sort()).toEqual([
      'Data Model: Subscription',
      'Key Considerations',
    ]);

    // Completing schema unlocks API endpoint
    parseToolJson(
      await client.callTool({
        name: 'update_node',
        arguments: {
          projectId: project.id,
          nodeId: bulk.refMap.schema,
          status: 'Done',
        },
      })
    );
    const readyAfter = parseToolJson(
      await client.callTool({ name: 'get_ready_tasks', arguments: { projectId: project.id } })
    );
    expect(readyAfter.ready.map((n: any) => n.title)).toContain('API: POST /v1/checkout');

    // Search filters
    const apiSearch = parseToolJson(
      await client.callTool({
        name: 'search_nodes',
        arguments: { projectId: project.id, specCategory: 'API' },
      })
    );
    expect(apiSearch.total).toBe(1);
    expect(apiSearch.nodes[0].title).toBe('API: POST /v1/checkout');

    // Create subtasks and read node dependencies
    const subtasksRes = parseToolJson(
      await client.callTool({
        name: 'create_subtasks',
        arguments: {
          projectId: project.id,
          parentNodeId: bulk.refMap.api,
          subtasks: [{ title: 'Validate plan tier' }, { title: 'Emit webhook event' }],
        },
      })
    );
    expect(subtasksRes.nodes).toHaveLength(2);
    expect(subtasksRes.edges).toHaveLength(2);

    const apiDetail = parseToolJson(
      await client.callTool({
        name: 'get_node',
        arguments: { projectId: project.id, nodeId: bulk.refMap.api },
      })
    );
    expect(apiDetail.upstreamNodes).toHaveLength(2);
    expect(apiDetail.downstreamNodes).toHaveLength(3);

    // Export Markdown spec and verify all 6 sections
    const exportRes = await client.callTool({
      name: 'export_markdown_spec',
      arguments: { projectId: project.id },
    });
    const md = (exportRes.content as any)[0].text as string;
    expect(md).toContain('## 1. Core Technologies');
    expect(md).toContain('## 2. Data Models (Database Schema)');
    expect(md).toContain('## 3. API Endpoints');
    expect(md).toContain('## 4. Authentication & Authorization');
    expect(md).toContain('## 5. Task Breakdown / Feature Implementation Plan');
    expect(md).toContain('## 6. Key Considerations & Future Work');
    expect(md).toContain('Validate plan tier');

    // Import Markdown back into a new project
    const imported = parseToolJson(
      await client.callTool({
        name: 'import_markdown_spec',
        arguments: { markdown: md, projectName: 'Reimported Billing' },
      })
    );
    expect(imported.importedNodes).toBeGreaterThanOrEqual(6);
    expect(imported.project.name).toBe('Reimported Billing');

    // Read MCP resources
    const projectsRes = await client.readResource({ uri: 'cognicraft://projects' });
    const projectsJson = JSON.parse((projectsRes.contents[0] as any).text);
    expect(projectsJson.projects).toHaveLength(2);

    const specRes = await client.readResource({ uri: `cognicraft://project/${project.id}/spec.md` });
    expect((specRes.contents[0] as any).text).toContain('# Project: SaaS Billing Platform');

    const canvasRes = await client.readResource({ uri: `cognicraft://project/${project.id}/canvas` });
    expect(JSON.parse((canvasRes.contents[0] as any).text).nodes).toHaveLength(8);

    // Delete edge and delete node (cascade edges)
    const deletedEdge = parseToolJson(
      await client.callTool({
        name: 'delete_edge',
        arguments: {
          projectId: project.id,
          sourceNodeId: bulk.refMap.stack,
          targetNodeId: bulk.refMap.schema,
        },
      })
    );
    expect(deletedEdge.deletedCount).toBe(1);

    const deletedNode = parseToolJson(
      await client.callTool({
        name: 'delete_node',
        arguments: { projectId: project.id, nodeId: bulk.refMap.api },
      })
    );
    expect(deletedNode.removedEdges).toBe(5);
  });

  it('supports atomic task claiming, verification proof, completion wave unlocking, and proposal review gate', async () => {
    const project = parseToolJson(
      await client.callTool({
        name: 'create_project',
        arguments: { name: 'Agentic Control Plane' },
      })
    );

    // Propose plan without mutating canvas
    const proposalRes = parseToolJson(
      await client.callTool({
        name: 'propose_plan',
        arguments: {
          projectId: project.id,
          title: 'Initial 2-node pipeline',
          summary: 'Adds upstream builder and downstream deployer.',
          proposedBy: 'architect-agent',
          autoLayout: true,
          operations: [
            {
              type: 'CREATE_NODE',
              ref: 'build',
              title: 'Build Service',
              description: 'Compile and unit test.',
              acceptanceCriteria: ['Typecheck passes', 'Unit tests pass'],
            },
            {
              type: 'CREATE_NODE',
              ref: 'deploy',
              title: 'Deploy Service',
              description: 'Roll out container.',
            },
            { type: 'CREATE_EDGE', sourceRef: 'build', targetRef: 'deploy' },
          ],
        },
      })
    );
    expect(proposalRes.operationSummary.creates).toBe(2);
    expect(proposalRes.operationSummary.edges).toBe(1);

    // Canvas must still be empty before approval
    const canvasBefore = parseToolJson(
      await client.callTool({ name: 'get_canvas', arguments: { projectId: project.id } })
    );
    expect(canvasBefore.nodes).toHaveLength(0);

    // Reject a separate proposal and verify canvas stays untouched
    const rejectProp = parseToolJson(
      await client.callTool({
        name: 'propose_plan',
        arguments: {
          projectId: project.id,
          title: 'Unwanted Extra Node',
          proposedBy: 'rogue-agent',
          operations: [{ type: 'CREATE_NODE', title: 'Should Not Exist' }],
        },
      })
    );
    const rejected = parseToolJson(
      await client.callTool({
        name: 'review_proposal',
        arguments: {
          projectId: project.id,
          proposalId: rejectProp.proposal.id,
          decision: 'reject',
          reviewNote: 'Out of scope',
        },
      })
    );
    expect(rejected.proposal.status).toBe('rejected');

    // Read proposals MCP resource
    const proposalsResource = await client.readResource({
      uri: `cognicraft://project/${project.id}/proposals`,
    });
    expect(JSON.parse((proposalsResource.contents[0] as any).text).total).toBe(2);

    // Approve initial proposal
    const approved = parseToolJson(
      await client.callTool({
        name: 'review_proposal',
        arguments: {
          projectId: project.id,
          proposalId: proposalRes.proposal.id,
          decision: 'approve',
        },
      })
    );
    expect(approved.proposal.status).toBe('approved');
    expect(approved.nodeCount).toBe(2);
    expect(approved.edgeCount).toBe(1);

    const buildId = approved.refMap.build;

    // Auto-claim next ready task
    const claimed = parseToolJson(
      await client.callTool({
        name: 'claim_task',
        arguments: {
          projectId: project.id,
          agentId: 'worker-1',
          branch: 'feat/build',
          threadId: 'thread-abc',
        },
      })
    );
    expect(claimed.claimed).toBe(true);
    expect(claimed.node.id).toBe(buildId);
    expect(claimed.node.status).toBe('In Progress');

    // Second agent cannot claim same node
    const conflict = parseToolJson(
      await client.callTool({
        name: 'claim_task',
        arguments: { projectId: project.id, nodeId: buildId, agentId: 'worker-2' },
      })
    );
    expect(conflict.claimed).toBe(false);
    expect(conflict.reason).toBe('already_claimed');
    expect(conflict.existingClaim.agentId).toBe('worker-1');

    // Release as Blocked and verify blocker reason appended
    const released = parseToolJson(
      await client.callTool({
        name: 'release_task',
        arguments: {
          projectId: project.id,
          nodeId: buildId,
          agentId: 'worker-1',
          nextStatus: 'Blocked',
          reason: 'Missing registry creds',
        },
      })
    );
    expect(released.node.claim).toBeUndefined();
    expect(released.node.status).toBe('Blocked');
    expect(released.node.description).toContain('Blocker: Missing registry creds');

    // Re-claim and fail requireVerification gate before verifying
    parseToolJson(
      await client.callTool({
        name: 'claim_task',
        arguments: { projectId: project.id, nodeId: buildId, agentId: 'worker-1' },
      })
    );
    const unverifiedErr = await client.callTool({
      name: 'complete_task',
      arguments: {
        projectId: project.id,
        nodeId: buildId,
        agentId: 'worker-1',
        requireVerification: true,
      },
    });
    expect(unverifiedErr.isError).toBe(true);

    // Record verification proof + mark criteria done
    const verified = parseToolJson(
      await client.callTool({
        name: 'verify_node',
        arguments: {
          projectId: project.id,
          nodeId: buildId,
          status: 'passed',
          summary: 'All build checks passed',
          command: 'npm test',
          verifiedBy: 'worker-1',
          filesTouched: ['src/index.ts', 'tests/build.test.ts'],
          markAllCriteriaDone: true,
          prUrl: 'https://github.com/Smith2912/cognicraft/pull/99',
        },
      })
    );
    expect(verified.verification.status).toBe('passed');
    expect(verified.acceptanceCriteria.every((c: any) => c.done)).toBe(true);

    // Complete task and verify Deploy Service is returned in newlyUnlockedTasks
    const completed = parseToolJson(
      await client.callTool({
        name: 'complete_task',
        arguments: {
          projectId: project.id,
          nodeId: buildId,
          agentId: 'worker-1',
          requireVerification: true,
        },
      })
    );
    expect(completed.completedNode.status).toBe('Done');
    expect(completed.completedNode.claim).toBeUndefined();
    expect(completed.newlyUnlockedTasks.map((n: any) => n.title)).toEqual(['Deploy Service']);

    // Verify Markdown export includes acceptance criteria and verification summary
    const mdRes = await client.callTool({
      name: 'export_markdown_spec',
      arguments: { projectId: project.id },
    });
    const md = (mdRes.content as any)[0].text as string;
    expect(md).toContain('Acceptance Criteria:');
    expect(md).toContain('[x] Typecheck passes');
    expect(md).toContain('Verification: **PASSED**');
    expect(md).toContain('`npm test`');
  });

  it('rejects unsafe URLs and supports repo-local workspacePath targeting', async () => {
    const proj = parseToolJson(
      await client.callTool({
        name: 'create_project',
        arguments: { name: 'Safety Check' },
      })
    );

    const badNode = await client.callTool({
      name: 'create_node',
      arguments: {
        projectId: proj.id,
        title: 'Bad link',
        githubIssueUrl: 'javascript:alert(1)',
      },
    });
    expect(badNode.isError).toBe(true);

    const repoDir = path.join(tmpDir, 'my-repo');
    const localProj = parseToolJson(
      await client.callTool({
        name: 'create_project',
        arguments: { name: 'Repo Local Plan', workspacePath: repoDir },
      })
    );
    expect(localProj.name).toBe('Repo Local Plan');
    expect(fs.existsSync(path.join(repoDir, '.cognicraft', 'plan.json'))).toBe(true);
  });
});
