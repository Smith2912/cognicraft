import { McpServer, ResourceTemplate } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { BulkOperation, CogniCraftStore, resolveStorePath } from './store.js';
import { NodeStatus } from './types.js';

const workspacePathSchema = z
  .string()
  .optional()
  .describe('Optional repo/workspace directory path to target <workspacePath>/.cognicraft/plan.json instead of the shared Studio store.');

const statusSchema = z.enum([
  NodeStatus.ToDo,
  NodeStatus.InProgress,
  NodeStatus.Done,
  NodeStatus.Blocked,
]);

const handleSchema = z.enum(['top', 'bottom', 'left', 'right']);
const specCategorySchema = z.enum(['STACK', 'SCHEMA', 'API', 'AUTH', 'NOTES']);
const teamMemberSchema = z.object({
  username: z.string().min(1),
  role: z.enum(['editor', 'viewer']).default('editor'),
});

const subtaskInputSchema = z.object({
  title: z.string().min(1),
  description: z.string().optional(),
  status: statusSchema.optional(),
  tags: z.array(z.string()).optional(),
  iconId: z.string().optional(),
  githubIssueUrl: z.string().optional(),
  ref: z.string().optional().describe('Optional alias usable by later operations in the same bulk_apply call.'),
});

const bulkOperationSchema = z.discriminatedUnion('type', [
  z.object({
    type: z.literal('CREATE_NODE'),
    ref: z.string().optional(),
    id: z.string().optional(),
    title: z.string().min(1),
    description: z.string().optional(),
    status: statusSchema.optional(),
    x: z.number().optional(),
    y: z.number().optional(),
    width: z.number().optional(),
    height: z.number().optional(),
    tags: z.array(z.string()).optional(),
    iconId: z.string().optional(),
    githubIssueUrl: z.string().optional(),
  }),
  z.object({
    type: z.literal('UPDATE_NODE'),
    nodeId: z.string().optional(),
    targetRef: z.string().optional(),
    title: z.string().min(1).optional(),
    description: z.string().optional(),
    status: statusSchema.optional(),
    x: z.number().optional(),
    y: z.number().optional(),
    width: z.number().optional(),
    height: z.number().optional(),
    tags: z.array(z.string()).optional(),
    iconId: z.string().optional(),
    githubIssueUrl: z.string().nullable().optional(),
  }),
  z.object({
    type: z.literal('DELETE_NODE'),
    nodeId: z.string().optional(),
    targetRef: z.string().optional(),
  }),
  z.object({
    type: z.literal('CREATE_EDGE'),
    sourceNodeId: z.string().optional(),
    targetNodeId: z.string().optional(),
    sourceRef: z.string().optional(),
    targetRef: z.string().optional(),
    sourceHandle: handleSchema.optional(),
    targetHandle: handleSchema.optional(),
  }),
  z.object({
    type: z.literal('DELETE_EDGE'),
    edgeId: z.string().optional(),
    sourceNodeId: z.string().optional(),
    targetNodeId: z.string().optional(),
  }),
  z.object({
    type: z.literal('CREATE_SUBTASKS'),
    parentNodeId: z.string().optional(),
    parentNodeTitle: z.string().optional(),
    parentRef: z.string().optional(),
    subtasks: z.array(subtaskInputSchema).min(1),
  }),
]);

const jsonResult = (data: unknown) => ({
  content: [{ type: 'text' as const, text: JSON.stringify(data, null, 2) }],
});

const errorResult = (error: unknown) => ({
  content: [
    {
      type: 'text' as const,
      text: error instanceof Error ? error.message : String(error),
    },
  ],
  isError: true,
});

const varToString = (value: string | string[] | undefined): string => {
  if (Array.isArray(value)) return value[0] || '';
  return value || '';
};

export interface CreateCogniCraftMcpServerOptions {
  defaultStorePath?: string;
}

export const createCogniCraftMcpServer = (
  options: CreateCogniCraftMcpServerOptions = {}
): McpServer => {
  const getStore = (workspacePath?: string): CogniCraftStore => {
    if (workspacePath && workspacePath.trim().length > 0) {
      return new CogniCraftStore(resolveStorePath(workspacePath));
    }
    return new CogniCraftStore(options.defaultStorePath || resolveStorePath());
  };

  const server = new McpServer({
    name: 'cognicraft',
    version: '1.0.0',
  });

  // --- Project Tools (5) ---
  server.registerTool(
    'list_projects',
    {
      title: 'List CogniCraft Projects',
      description: 'List all planning projects with node/edge counts and status breakdowns.',
      inputSchema: { workspacePath: workspacePathSchema },
    },
    async ({ workspacePath }) => {
      try {
        return jsonResult(getStore(workspacePath).listProjects());
      } catch (err) {
        return errorResult(err);
      }
    }
  );

  server.registerTool(
    'get_project',
    {
      title: 'Get CogniCraft Project',
      description: 'Get metadata and status summary for one project.',
      inputSchema: {
        projectId: z.string().min(1),
        workspacePath: workspacePathSchema,
      },
    },
    async ({ projectId, workspacePath }) => {
      try {
        return jsonResult(getStore(workspacePath).getProject(projectId));
      } catch (err) {
        return errorResult(err);
      }
    }
  );

  server.registerTool(
    'create_project',
    {
      title: 'Create CogniCraft Project',
      description: 'Create a new architecture/planning project.',
      inputSchema: {
        name: z.string().min(1),
        githubRepoUrl: z.string().optional(),
        teamMembers: z.array(teamMemberSchema).optional(),
        ownerUsername: z.string().optional(),
        workspacePath: workspacePathSchema,
      },
    },
    async ({ name, githubRepoUrl, teamMembers, ownerUsername, workspacePath }) => {
      try {
        return jsonResult(
          getStore(workspacePath).createProject({
            name,
            githubRepoUrl,
            teamMembers,
            ownerUsername,
          })
        );
      } catch (err) {
        return errorResult(err);
      }
    }
  );

  server.registerTool(
    'update_project',
    {
      title: 'Update CogniCraft Project',
      description: 'Update a project name, linked GitHub repository URL, or team members.',
      inputSchema: {
        projectId: z.string().min(1),
        name: z.string().min(1).optional(),
        githubRepoUrl: z.string().nullable().optional(),
        teamMembers: z.array(teamMemberSchema).optional(),
        workspacePath: workspacePathSchema,
      },
    },
    async ({ projectId, name, githubRepoUrl, teamMembers, workspacePath }) => {
      try {
        return jsonResult(
          getStore(workspacePath).updateProject(projectId, {
            name,
            githubRepoUrl,
            teamMembers,
          })
        );
      } catch (err) {
        return errorResult(err);
      }
    }
  );

  server.registerTool(
    'delete_project',
    {
      title: 'Delete CogniCraft Project',
      description: 'Permanently delete a project and all of its nodes and edges.',
      inputSchema: {
        projectId: z.string().min(1),
        workspacePath: workspacePathSchema,
      },
    },
    async ({ projectId, workspacePath }) => {
      try {
        return jsonResult(getStore(workspacePath).deleteProject(projectId));
      } catch (err) {
        return errorResult(err);
      }
    }
  );

  // --- Read & Planning Tools (4) ---
  server.registerTool(
    'get_canvas',
    {
      title: 'Get Project Canvas',
      description: 'Retrieve all nodes, edges, project metadata, and status stats for a project.',
      inputSchema: {
        projectId: z.string().min(1),
        workspacePath: workspacePathSchema,
      },
    },
    async ({ projectId, workspacePath }) => {
      try {
        return jsonResult(getStore(workspacePath).getCanvas(projectId));
      } catch (err) {
        return errorResult(err);
      }
    }
  );

  server.registerTool(
    'get_node',
    {
      title: 'Get Node Details',
      description: 'Retrieve one node along with its upstream dependencies, downstream children, and connected edges.',
      inputSchema: {
        projectId: z.string().min(1),
        nodeId: z.string().optional(),
        title: z.string().optional(),
        workspacePath: workspacePathSchema,
      },
    },
    async ({ projectId, nodeId, title, workspacePath }) => {
      try {
        return jsonResult(getStore(workspacePath).getNode(projectId, { nodeId, title }));
      } catch (err) {
        return errorResult(err);
      }
    }
  );

  server.registerTool(
    'search_nodes',
    {
      title: 'Search Nodes',
      description: 'Filter nodes in a project by free-text query, status, tag, or spec category (STACK/SCHEMA/API/AUTH/NOTES).',
      inputSchema: {
        projectId: z.string().min(1),
        query: z.string().optional(),
        status: statusSchema.optional(),
        tag: z.string().optional(),
        specCategory: specCategorySchema.optional(),
        workspacePath: workspacePathSchema,
      },
    },
    async ({ projectId, query, status, tag, specCategory, workspacePath }) => {
      try {
        return jsonResult(
          getStore(workspacePath).searchNodes(projectId, {
            query,
            status: status as NodeStatus | undefined,
            tag,
            specCategory,
          })
        );
      } catch (err) {
        return errorResult(err);
      }
    }
  );

  server.registerTool(
    'get_ready_tasks',
    {
      title: 'Get Ready Tasks',
      description: 'Return all "To Do" nodes whose upstream dependencies are all "Done", plus In Progress and Blocked counts. Ideal for multi-agent task dispatch.',
      inputSchema: {
        projectId: z.string().min(1),
        workspacePath: workspacePathSchema,
      },
    },
    async ({ projectId, workspacePath }) => {
      try {
        return jsonResult(getStore(workspacePath).getReadyTasks(projectId));
      } catch (err) {
        return errorResult(err);
      }
    }
  );

  // --- Graph Mutation Tools (8) ---
  server.registerTool(
    'create_node',
    {
      title: 'Create Node',
      description: 'Create a single node on the project canvas. Auto-positions if x/y are omitted.',
      inputSchema: {
        projectId: z.string().min(1),
        title: z.string().min(1),
        description: z.string().optional(),
        status: statusSchema.optional(),
        x: z.number().optional(),
        y: z.number().optional(),
        width: z.number().optional(),
        height: z.number().optional(),
        tags: z.array(z.string()).optional(),
        iconId: z.string().optional(),
        githubIssueUrl: z.string().optional(),
        workspacePath: workspacePathSchema,
      },
    },
    async ({ projectId, workspacePath, status, ...rest }) => {
      try {
        return jsonResult(
          getStore(workspacePath).createNode(projectId, {
            ...rest,
            status: status as NodeStatus | undefined,
          })
        );
      } catch (err) {
        return errorResult(err);
      }
    }
  );

  server.registerTool(
    'update_node',
    {
      title: 'Update Node',
      description: 'Update any fields of an existing node (title, description, status, tags, iconId, position, size, githubIssueUrl).',
      inputSchema: {
        projectId: z.string().min(1),
        nodeId: z.string().min(1),
        title: z.string().min(1).optional(),
        description: z.string().optional(),
        status: statusSchema.optional(),
        x: z.number().optional(),
        y: z.number().optional(),
        width: z.number().optional(),
        height: z.number().optional(),
        tags: z.array(z.string()).optional(),
        iconId: z.string().optional(),
        githubIssueUrl: z.string().nullable().optional(),
        workspacePath: workspacePathSchema,
      },
    },
    async ({ projectId, nodeId, workspacePath, status, ...updates }) => {
      try {
        return jsonResult(
          getStore(workspacePath).updateNode(projectId, nodeId, {
            ...updates,
            status: status as NodeStatus | undefined,
          })
        );
      } catch (err) {
        return errorResult(err);
      }
    }
  );

  server.registerTool(
    'delete_node',
    {
      title: 'Delete Node',
      description: 'Delete a node and cascade-remove all connected edges.',
      inputSchema: {
        projectId: z.string().min(1),
        nodeId: z.string().min(1),
        workspacePath: workspacePathSchema,
      },
    },
    async ({ projectId, nodeId, workspacePath }) => {
      try {
        return jsonResult(getStore(workspacePath).deleteNode(projectId, nodeId));
      } catch (err) {
        return errorResult(err);
      }
    }
  );

  server.registerTool(
    'create_subtasks',
    {
      title: 'Create Subtasks',
      description: 'Batch-create non-overlapping child nodes linked from a parent node (by parentNodeId or parentNodeTitle).',
      inputSchema: {
        projectId: z.string().min(1),
        parentNodeId: z.string().optional(),
        parentNodeTitle: z.string().optional(),
        subtasks: z.array(subtaskInputSchema).min(1),
        workspacePath: workspacePathSchema,
      },
    },
    async ({ projectId, parentNodeId, parentNodeTitle, subtasks, workspacePath }) => {
      try {
        return jsonResult(
          getStore(workspacePath).createSubtasks(projectId, {
            parentNodeId,
            parentNodeTitle,
            subtasks: subtasks.map((s) => ({
              ...s,
              status: s.status as NodeStatus | undefined,
            })),
          })
        );
      } catch (err) {
        return errorResult(err);
      }
    }
  );

  server.registerTool(
    'create_edge',
    {
      title: 'Create Edge',
      description: 'Create a directed dependency edge between two nodes (deduplicates exact pairs and rejects self-loops).',
      inputSchema: {
        projectId: z.string().min(1),
        sourceNodeId: z.string().min(1),
        targetNodeId: z.string().min(1),
        sourceHandle: handleSchema.optional(),
        targetHandle: handleSchema.optional(),
        workspacePath: workspacePathSchema,
      },
    },
    async ({ projectId, sourceNodeId, targetNodeId, sourceHandle, targetHandle, workspacePath }) => {
      try {
        return jsonResult(
          getStore(workspacePath).createEdge(projectId, {
            sourceNodeId,
            targetNodeId,
            sourceHandle,
            targetHandle,
          })
        );
      } catch (err) {
        return errorResult(err);
      }
    }
  );

  server.registerTool(
    'delete_edge',
    {
      title: 'Delete Edge',
      description: 'Delete an edge by edgeId, or by sourceNodeId + targetNodeId.',
      inputSchema: {
        projectId: z.string().min(1),
        edgeId: z.string().optional(),
        sourceNodeId: z.string().optional(),
        targetNodeId: z.string().optional(),
        workspacePath: workspacePathSchema,
      },
    },
    async ({ projectId, edgeId, sourceNodeId, targetNodeId, workspacePath }) => {
      try {
        return jsonResult(
          getStore(workspacePath).deleteEdge(projectId, {
            edgeId,
            sourceNodeId,
            targetNodeId,
          })
        );
      } catch (err) {
        return errorResult(err);
      }
    }
  );

  server.registerTool(
    'bulk_apply',
    {
      title: 'Bulk Apply Graph Operations',
      description: 'Atomically execute multiple CREATE_NODE, UPDATE_NODE, DELETE_NODE, CREATE_EDGE, DELETE_EDGE, and CREATE_SUBTASKS operations. Use "ref" on CREATE_NODE and reference it via sourceRef/targetRef/parentRef in subsequent operations. Set autoLayout=true to lay out cleanly.',
      inputSchema: {
        projectId: z.string().min(1),
        operations: z.array(bulkOperationSchema).min(1),
        autoLayout: z.boolean().optional(),
        workspacePath: workspacePathSchema,
      },
    },
    async ({ projectId, operations, autoLayout, workspacePath }) => {
      try {
        return jsonResult(
          getStore(workspacePath).bulkApply(projectId, {
            operations: operations as BulkOperation[],
            autoLayout,
          })
        );
      } catch (err) {
        return errorResult(err);
      }
    }
  );

  server.registerTool(
    'auto_layout',
    {
      title: 'Auto-Layout Canvas',
      description: 'Run CogniCraft’s layered DAG auto-layout algorithm and snap all nodes to the grid.',
      inputSchema: {
        projectId: z.string().min(1),
        workspacePath: workspacePathSchema,
      },
    },
    async ({ projectId, workspacePath }) => {
      try {
        return jsonResult(getStore(workspacePath).autoLayout(projectId));
      } catch (err) {
        return errorResult(err);
      }
    }
  );

  // --- Spec Export / Import Tools (2) ---
  server.registerTool(
    'export_markdown_spec',
    {
      title: 'Export Markdown Spec',
      description: 'Compile a project graph into CogniCraft’s structured 6-section GitHub-Flavored Markdown specification.',
      inputSchema: {
        projectId: z.string().min(1),
        workspacePath: workspacePathSchema,
      },
    },
    async ({ projectId, workspacePath }) => {
      try {
        const result = getStore(workspacePath).exportMarkdownSpec(projectId);
        return {
          content: [{ type: 'text' as const, text: result.markdown }],
        };
      } catch (err) {
        return errorResult(err);
      }
    }
  );

  server.registerTool(
    'import_markdown_spec',
    {
      title: 'Import Markdown Spec',
      description: 'Parse a Markdown specification or PRD into structured CogniCraft nodes and edges, auto-laid out cleanly.',
      inputSchema: {
        markdown: z.string().min(1),
        projectId: z.string().optional().describe('Target existing project ID. If omitted, creates a new project.'),
        projectName: z.string().optional().describe('Name when creating a new project.'),
        replaceExisting: z.boolean().optional().describe('When targeting an existing project, replace its graph instead of appending.'),
        workspacePath: workspacePathSchema,
      },
    },
    async ({ markdown, projectId, projectName, replaceExisting, workspacePath }) => {
      try {
        return jsonResult(
          getStore(workspacePath).importMarkdownSpec({
            markdown,
            projectId,
            projectName,
            replaceExisting,
          })
        );
      } catch (err) {
        return errorResult(err);
      }
    }
  );

  // --- MCP Resources (3) ---
  server.registerResource(
    'projects',
    'cognicraft://projects',
    {
      title: 'CogniCraft Projects',
      description: 'List of all projects in the default CogniCraft store.',
      mimeType: 'application/json',
    },
    async (uri) => ({
      contents: [
        {
          uri: uri.href,
          mimeType: 'application/json',
          text: JSON.stringify(getStore().listProjects(), null, 2),
        },
      ],
    })
  );

  server.registerResource(
    'project-canvas',
    new ResourceTemplate('cognicraft://project/{projectId}/canvas', { list: undefined }),
    {
      title: 'CogniCraft Project Canvas',
      description: 'Full JSON canvas (nodes, edges, stats) for a specific project.',
      mimeType: 'application/json',
    },
    async (uri, variables) => {
      const projectId = varToString(variables.projectId);
      return {
        contents: [
          {
            uri: uri.href,
            mimeType: 'application/json',
            text: JSON.stringify(getStore().getCanvas(projectId), null, 2),
          },
        ],
      };
    }
  );

  server.registerResource(
    'project-spec',
    new ResourceTemplate('cognicraft://project/{projectId}/spec.md', { list: undefined }),
    {
      title: 'CogniCraft Project Markdown Spec',
      description: 'Structured 6-section Markdown specification generated from a project graph.',
      mimeType: 'text/markdown',
    },
    async (uri, variables) => {
      const projectId = varToString(variables.projectId);
      const result = getStore().exportMarkdownSpec(projectId);
      return {
        contents: [
          {
            uri: uri.href,
            mimeType: 'text/markdown',
            text: result.markdown,
          },
        ],
      };
    }
  );

  return server;
};
