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
    client = new Client({ name: 'test-client', version: '1.0.0' });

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

  it('exposes all 19 tools and resources', async () => {
    const toolsResult = await client.listTools();
    const names = toolsResult.tools.map((t) => t.name).sort();
    expect(names).toHaveLength(19);
    expect(names).toEqual(
      [
        'auto_layout',
        'bulk_apply',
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
        'search_nodes',
        'update_node',
        'update_project',
      ].sort()
    );

    const resourcesResult = await client.listResources();
    expect(resourcesResult.resources.some((r) => r.uri === 'cognicraft://projects')).toBe(true);

    const templatesResult = await client.listResourceTemplates();
    expect(templatesResult.resourceTemplates.map((t) => t.uriTemplate)).toContain(
      'cognicraft://project/{projectId}/canvas'
    );
    expect(templatesResult.resourceTemplates.map((t) => t.uriTemplate)).toContain(
      'cognicraft://project/{projectId}/spec.md'
    );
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

    // Check ready tasks: schema (upstream stack=Done) and notes (no upstream) are ready; api/ui are blocked by upstream To Do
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
