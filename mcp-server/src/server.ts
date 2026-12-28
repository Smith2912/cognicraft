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

const acceptanceCriterionInputSchema = z.union([
  z.string().min(1),
  z.object({
    id: z.string().optional(),
    text: z.string().min(1),
    done: z.boolean().optional(),
  }),
]);

const claimInputSchema = z.object({
  agentId: z.string().min(1),
  claimedAt: z.number().optional(),
  expiresAt: z.number().optional(),
  threadId: z.string().optional(),
  branch: z.string().optional(),
  prUrl: z.string().optional(),
});

const verificationInputSchema = z.object({
  status: z.enum(['unverified', 'passed', 'failed']),
  summary: z.string().optional(),
  command: z.string().optional(),
  verifiedBy: z.string().optional(),
  verifiedAt: z.number().optional(),
  filesTouched: z.array(z.string()).optional(),
});

const subtaskInputSchema = z.object({
  title: z.string().min(1),
  description: z.string().optional(),
  status: statusSchema.optional(),
  tags: z.array(z.string()).optional(),
  iconId: z.string().optional(),
  githubIssueUrl: z.string().optional(),
  acceptanceCriteria: z.array(acceptanceCriterionInputSchema).optional(),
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
    claim: claimInputSchema.optional(),
    acceptanceCriteria: z.array(acceptanceCriterionInputSchema).optional(),
    verification: verificationInputSchema.optional(),
    linkedFiles: z.array(z.string()).optional(),
    groupId: z.string().nullable().optional(),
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
    claim: claimInputSchema.nullable().optional(),
    acceptanceCriteria: z.array(acceptanceCriterionInputSchema).optional(),
    verification: verificationInputSchema.nullable().optional(),
    linkedFiles: z.array(z.string()).optional(),
    groupId: z.string().nullable().optional(),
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
  indexDbPath?: string;
}

export const createCogniCraftMcpServer = (
  options: CreateCogniCraftMcpServerOptions = {}
): McpServer => {
  const getStore = (workspacePath?: string): CogniCraftStore => {
    if (workspacePath && workspacePath.trim().length > 0) {
      return new CogniCraftStore(resolveStorePath(workspacePath), options.indexDbPath);
    }
    return new CogniCraftStore(options.defaultStorePath || resolveStorePath(), options.indexDbPath);
  };

  const server = new McpServer({
    name: 'cognicraft',
    version: '2.0.0',
  });

  // --- Project Tools (5) ---
  server.registerTool(
    'list_projects',
    {
      title: 'List CogniCraft Projects',
      description: 'List all planning projects with node/edge counts, pending proposal counts, and status breakdowns.',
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
      description: 'Permanently delete a project and all of its nodes, edges, and proposals.',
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
      description: 'Retrieve all nodes, edges, proposals, project metadata, and status stats for a project.',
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
      description: 'Retrieve one node along with its upstream dependencies, downstream children, connected edges, claim, acceptance criteria, and verification proof.',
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
      description: 'Filter nodes in a project by free-text query (includes title, description, tags, claim agent/branch), status, tag, or spec category.',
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
      description: 'Return all unclaimed "To Do" nodes whose upstream dependencies are all "Done", plus active claimed tasks, expired claims, In Progress, and Blocked lists.',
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

  // --- Agentic Control Plane Tools (7) ---
  server.registerTool(
    'claim_task',
    {
      title: 'Claim Task Atomically',
      description: 'Atomically claim a node (or the next ready unclaimed task if nodeId is omitted) with a cross-process lockfile and expiring lease so parallel agents never duplicate work.',
      inputSchema: {
        projectId: z.string().min(1),
        nodeId: z.string().optional().describe('Omit to auto-claim the next ready unclaimed task.'),
        agentId: z.string().min(1),
        leaseMinutes: z.number().min(1).optional().describe('Lease duration in minutes (default 30).'),
        threadId: z.string().optional(),
        branch: z.string().optional(),
        prUrl: z.string().optional(),
        force: z.boolean().optional().describe('Override an active claim held by another agent.'),
        workspacePath: workspacePathSchema,
      },
    },
    async ({ projectId, workspacePath, ...input }) => {
      try {
        return jsonResult(getStore(workspacePath).claimTask(projectId, input));
      } catch (err) {
        return errorResult(err);
      }
    }
  );

  server.registerTool(
    'release_task',
    {
      title: 'Release Task Claim',
      description: 'Release a claimed node back to "To Do" (or "Blocked" with an optional blocker reason appended to description).',
      inputSchema: {
        projectId: z.string().min(1),
        nodeId: z.string().min(1),
        agentId: z.string().optional(),
        nextStatus: statusSchema.optional(),
        reason: z.string().optional(),
        force: z.boolean().optional(),
        workspacePath: workspacePathSchema,
      },
    },
    async ({ projectId, workspacePath, nextStatus, ...rest }) => {
      try {
        return jsonResult(
          getStore(workspacePath).releaseTask(projectId, {
            ...rest,
            nextStatus: nextStatus as NodeStatus | undefined,
          })
        );
      } catch (err) {
        return errorResult(err);
      }
    }
  );

  server.registerTool(
    'verify_node',
    {
      title: 'Record Node Verification',
      description: 'Record structured verification proof (passed/failed, summary, command, filesTouched, verifiedBy), update acceptance criteria, and optionally attach a PR URL.',
      inputSchema: {
        projectId: z.string().min(1),
        nodeId: z.string().min(1),
        status: z.enum(['passed', 'failed']),
        summary: z.string().min(1),
        command: z.string().optional(),
        verifiedBy: z.string().optional(),
        filesTouched: z.array(z.string()).optional(),
        criteriaUpdates: z
          .array(
            z.object({
              id: z.string().optional(),
              index: z.number().int().min(0).optional(),
              done: z.boolean(),
            })
          )
          .optional(),
        markAllCriteriaDone: z.boolean().optional(),
        prUrl: z.string().optional(),
        workspacePath: workspacePathSchema,
      },
    },
    async ({ projectId, workspacePath, ...input }) => {
      try {
        return jsonResult(getStore(workspacePath).verifyNode(projectId, input));
      } catch (err) {
        return errorResult(err);
      }
    }
  );

  server.registerTool(
    'complete_task',
    {
      title: 'Complete Task & Return Unlocked Wave',
      description: 'Mark a node Done, clear its claim, optionally record verification proof/criteria completion, enforce requireVerification, and return newly unlocked downstream tasks.',
      inputSchema: {
        projectId: z.string().min(1),
        nodeId: z.string().min(1),
        agentId: z.string().optional(),
        summary: z.string().optional(),
        command: z.string().optional(),
        verifiedBy: z.string().optional(),
        filesTouched: z.array(z.string()).optional(),
        prUrl: z.string().optional(),
        markAllCriteriaDone: z.boolean().optional(),
        requireVerification: z.boolean().optional(),
        force: z.boolean().optional(),
        workspacePath: workspacePathSchema,
      },
    },
    async ({ projectId, workspacePath, ...input }) => {
      try {
        return jsonResult(getStore(workspacePath).completeTask(projectId, input));
      } catch (err) {
        return errorResult(err);
      }
    }
  );

  server.registerTool(
    'propose_plan',
    {
      title: 'Propose Plan for Human Approval',
      description: 'Queue a bulk graph mutation as a pending proposal shown live in the Obsidian Studio approval banner without modifying the canvas until approved.',
      inputSchema: {
        projectId: z.string().min(1),
        title: z.string().min(1),
        summary: z.string().optional(),
        proposedBy: z.string().min(1),
        operations: z.array(bulkOperationSchema).min(1),
        autoLayout: z.boolean().optional(),
        workspacePath: workspacePathSchema,
      },
    },
    async ({ projectId, operations, workspacePath, ...rest }) => {
      try {
        return jsonResult(
          getStore(workspacePath).proposePlan(projectId, {
            ...rest,
            operations: operations as BulkOperation[],
          })
        );
      } catch (err) {
        return errorResult(err);
      }
    }
  );

  server.registerTool(
    'list_proposals',
    {
      title: 'List Plan Proposals',
      description: 'List pending, approved, or rejected agent plan proposals for a project.',
      inputSchema: {
        projectId: z.string().min(1),
        status: z.enum(['pending', 'approved', 'rejected']).optional(),
        workspacePath: workspacePathSchema,
      },
    },
    async ({ projectId, status, workspacePath }) => {
      try {
        return jsonResult(getStore(workspacePath).listProposals(projectId, { status }));
      } catch (err) {
        return errorResult(err);
      }
    }
  );

  server.registerTool(
    'review_proposal',
    {
      title: 'Review Plan Proposal',
      description: 'Approve (atomically applies operations + auto-layout + edge handle recalculation) or reject a pending plan proposal.',
      inputSchema: {
        projectId: z.string().min(1),
        proposalId: z.string().min(1),
        decision: z.enum(['approve', 'reject']),
        reviewNote: z.string().optional(),
        workspacePath: workspacePathSchema,
      },
    },
    async ({ projectId, workspacePath, ...input }) => {
      try {
        return jsonResult(getStore(workspacePath).reviewProposal(projectId, input));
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
        claim: claimInputSchema.optional(),
        acceptanceCriteria: z.array(acceptanceCriterionInputSchema).optional(),
        verification: verificationInputSchema.optional(),
        linkedFiles: z.array(z.string()).optional(),
        groupId: z.string().nullable().optional(),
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
      description: 'Update any fields of an existing node (including claim, acceptanceCriteria, verification, linkedFiles, and groupId).',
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
        claim: claimInputSchema.nullable().optional(),
        acceptanceCriteria: z.array(acceptanceCriterionInputSchema).optional(),
        verification: verificationInputSchema.nullable().optional(),
        linkedFiles: z.array(z.string()).optional(),
        groupId: z.string().nullable().optional(),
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
      description: 'Run CogniCraft’s layered DAG auto-layout algorithm, recompute edge handles, and snap all nodes to the grid.',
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
      description: 'Compile a project graph into CogniCraft’s structured 6-section GitHub-Flavored Markdown specification (includes claims, acceptance criteria, and verification records).',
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

  // --- Mission Control, Telemetry, Commands & Groups Tools (7) ---
  server.registerTool(
    'get_mission_state',
    {
      title: 'Get Mission Control State',
      description: 'Return autopilot state, execution waves, active claims, pending proposals, groups, recent SQLite activity feed, and queued UI→Agent commands.',
      inputSchema: {
        projectId: z.string().min(1),
        activityLimit: z.number().int().min(1).max(200).optional(),
        commandStatus: z.enum(['pending', 'acked', 'all']).optional(),
        workspacePath: workspacePathSchema,
      },
    },
    async ({ projectId, activityLimit, commandStatus, workspacePath }) => {
      try {
        return jsonResult(
          getStore(workspacePath).getMissionState(projectId, { activityLimit, commandStatus })
        );
      } catch (err) {
        return errorResult(err);
      }
    }
  );

  server.registerTool(
    'log_activity',
    {
      title: 'Log Agent Activity Event',
      description: 'Append a structured event to the global SQLite Mission Control activity stream.',
      inputSchema: {
        projectId: z.string().min(1),
        actor: z.string().min(1),
        message: z.string().min(1),
        type: z.string().optional(),
        nodeId: z.string().optional(),
        metadata: z.record(z.string(), z.any()).optional(),
        workspacePath: workspacePathSchema,
      },
    },
    async ({ projectId, workspacePath, ...input }) => {
      try {
        return jsonResult(getStore(workspacePath).logActivity(projectId, input));
      } catch (err) {
        return errorResult(err);
      }
    }
  );

  server.registerTool(
    'poll_commands',
    {
      title: 'Poll UI→Agent Commands',
      description: 'Read queued bidirectional commands issued from Mission Control (pause, resume, retry, dispatch, release).',
      inputSchema: {
        projectId: z.string().min(1),
        status: z.enum(['pending', 'acked', 'all']).optional(),
        limit: z.number().int().min(1).max(200).optional(),
        workspacePath: workspacePathSchema,
      },
    },
    async ({ projectId, status, limit, workspacePath }) => {
      try {
        return jsonResult(getStore(workspacePath).pollCommands(projectId, { status, limit }));
      } catch (err) {
        return errorResult(err);
      }
    }
  );

  server.registerTool(
    'ack_command',
    {
      title: 'Acknowledge UI Command',
      description: 'Mark a queued Mission Control command as acknowledged after processing it.',
      inputSchema: {
        projectId: z.string().min(1),
        commandId: z.string().min(1),
        ackedBy: z.string().optional(),
        note: z.string().optional(),
        workspacePath: workspacePathSchema,
      },
    },
    async ({ projectId, commandId, ackedBy, note, workspacePath }) => {
      try {
        return jsonResult(
          getStore(workspacePath).ackCommand(projectId, { commandId, ackedBy, note })
        );
      } catch (err) {
        return errorResult(err);
      }
    }
  );

  server.registerTool(
    'create_group',
    {
      title: 'Create Epic/Wave Group',
      description: 'Group related canvas nodes into a collapsible epic or wave container.',
      inputSchema: {
        projectId: z.string().min(1),
        title: z.string().min(1),
        nodeIds: z.array(z.string()).optional(),
        color: z.string().optional(),
        collapsed: z.boolean().optional(),
        workspacePath: workspacePathSchema,
      },
    },
    async ({ projectId, workspacePath, ...input }) => {
      try {
        return jsonResult(getStore(workspacePath).createGroup(projectId, input));
      } catch (err) {
        return errorResult(err);
      }
    }
  );

  server.registerTool(
    'update_group',
    {
      title: 'Update Epic/Wave Group',
      description: 'Rename, recolor, collapse/expand, resize, or reassign nodes in a group.',
      inputSchema: {
        projectId: z.string().min(1),
        groupId: z.string().min(1),
        title: z.string().min(1).optional(),
        nodeIds: z.array(z.string()).optional(),
        color: z.string().nullable().optional(),
        collapsed: z.boolean().optional(),
        x: z.number().optional(),
        y: z.number().optional(),
        width: z.number().optional(),
        height: z.number().optional(),
        workspacePath: workspacePathSchema,
      },
    },
    async ({ projectId, groupId, workspacePath, ...updates }) => {
      try {
        return jsonResult(getStore(workspacePath).updateGroup(projectId, groupId, updates));
      } catch (err) {
        return errorResult(err);
      }
    }
  );

  server.registerTool(
    'delete_group',
    {
      title: 'Delete Epic/Wave Group',
      description: 'Remove a group container while preserving all member nodes on the canvas.',
      inputSchema: {
        projectId: z.string().min(1),
        groupId: z.string().min(1),
        workspacePath: workspacePathSchema,
      },
    },
    async ({ projectId, groupId, workspacePath }) => {
      try {
        return jsonResult(getStore(workspacePath).deleteGroup(projectId, groupId));
      } catch (err) {
        return errorResult(err);
      }
    }
  );

  // --- Repo Grounding & Passive Drift Tools (2) ---
  server.registerTool(
    'scan_codebase',
    {
      title: 'Scan Codebase & Ground Plan',
      description: 'Fast gitignore-aware repository scanner (uses git ls-files with BFS fallback; up to 25k files). Detects Rust Cargo & JS/TS workspaces, crate/package dependency DAG edges, scripts, routes, and git branch/worktrees, and optionally queues a grounded plan proposal with linkedFiles.',
      inputSchema: {
        repoPath: z.string().optional().describe('Repository directory to scan (defaults to workspacePath or cwd).'),
        projectId: z.string().optional().describe('Optional project ID for activity logging and autoPropose.'),
        autoPropose: z.boolean().optional().describe('If true with projectId, queue a pending proposal from discovered stack/crates/packages/routes.'),
        proposedBy: z.string().optional(),
        maxFiles: z.number().int().min(20).max(25000).optional().describe('Maximum files to inspect (default 5000, max 25000).'),
        maxDepth: z.number().int().min(1).max(16).optional().describe('Maximum relative directory depth (default 8, max 16).'),
        respectGitignore: z.boolean().optional().describe('Use git ls-files / .gitignore filtering (default true).'),
        focusPaths: z.array(z.string()).optional().describe('Optional subdirectory prefixes to focus the scan (e.g. ["crates", "scripts"]).'),
        excludeDirs: z.array(z.string()).optional().describe('Additional directory names to skip.'),
        maxSuggestedNodes: z.number().int().min(3).max(40).optional().describe('Maximum suggested nodes in autoPropose (default 20, max 40).'),
        workspacePath: workspacePathSchema,
      },
    },
    async ({
      repoPath,
      projectId,
      autoPropose,
      proposedBy,
      maxFiles,
      maxDepth,
      respectGitignore,
      focusPaths,
      excludeDirs,
      maxSuggestedNodes,
      workspacePath,
    }) => {
      try {
        return jsonResult(
          getStore(workspacePath).scanCodebase({
            repoPath,
            projectId,
            autoPropose,
            proposedBy,
            maxFiles,
            maxDepth,
            respectGitignore,
            focusPaths,
            excludeDirs,
            maxSuggestedNodes,
          })
        );
      } catch (err) {
        return errorResult(err);
      }
    }
  );

  server.registerTool(
    'check_drift',
    {
      title: 'Check Passive Plan-vs-Code Drift',
      description: 'Read-only check comparing node linkedFiles / verification.filesTouched against filesystem existence, git dirty files, and mtime after verifiedAt. Updates ephemeral drift status without executing shell commands.',
      inputSchema: {
        projectId: z.string().min(1),
        nodeId: z.string().optional().describe('Optional single node ID to check; omit to check all grounded nodes.'),
        repoPath: z.string().optional().describe('Repository root directory override.'),
        workspacePath: workspacePathSchema,
      },
    },
    async ({ projectId, nodeId, repoPath, workspacePath }) => {
      try {
        return jsonResult(getStore(workspacePath).checkDrift(projectId, { nodeId, repoPath }));
      } catch (err) {
        return errorResult(err);
      }
    }
  );

  // --- MCP Resources (5) ---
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
      description: 'Full JSON canvas (nodes, edges, proposals, stats) for a specific project.',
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

  server.registerResource(
    'project-proposals',
    new ResourceTemplate('cognicraft://project/{projectId}/proposals', { list: undefined }),
    {
      title: 'CogniCraft Project Plan Proposals',
      description: 'Pending and historical agent plan proposals for a project.',
      mimeType: 'application/json',
    },
    async (uri, variables) => {
      const projectId = varToString(variables.projectId);
      return {
        contents: [
          {
            uri: uri.href,
            mimeType: 'application/json',
            text: JSON.stringify(getStore().listProposals(projectId), null, 2),
          },
        ],
      };
    }
  );

  server.registerResource(
    'project-mission',
    new ResourceTemplate('cognicraft://project/{projectId}/mission', { list: undefined }),
    {
      title: 'CogniCraft Project Mission State',
      description: 'Live autopilot state, execution waves, active claims, recent SQLite activity, and queued UI commands.',
      mimeType: 'application/json',
    },
    async (uri, variables) => {
      const projectId = varToString(variables.projectId);
      return {
        contents: [
          {
            uri: uri.href,
            mimeType: 'application/json',
            text: JSON.stringify(getStore().getMissionState(projectId), null, 2),
          },
        ],
      };
    }
  );

  return server;
};
