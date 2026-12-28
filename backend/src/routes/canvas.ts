import express from 'express';
import { Op } from 'sequelize';
import { authenticateToken, AuthenticatedRequest } from '../middleware/auth.js';
import { Project, Node, Edge } from '../models/index.js';
import { body, param, validationResult } from 'express-validator';
import { NodeStatus } from '../models/Node.js';

const router = express.Router();

const VALID_HANDLES = ['top', 'bottom', 'left', 'right'];
const VALID_STATUSES = Object.values(NodeStatus);

// Validation middleware
const validateCanvasState = [
  body('nodes')
    .isArray()
    .withMessage('Nodes must be an array'),
  body('nodes.*.id')
    .isUUID()
    .withMessage('Node ID must be a valid UUID'),
  body('nodes.*.title')
    .trim()
    .isLength({ min: 1, max: 1000 })
    .withMessage('Node title must be between 1 and 1000 characters'),
  body('nodes.*.status')
    .optional()
    .isIn(VALID_STATUSES)
    .withMessage('Invalid node status'),
  body('nodes.*.x_position')
    .isFloat()
    .withMessage('Node x position must be a number'),
  body('nodes.*.y_position')
    .isFloat()
    .withMessage('Node y position must be a number'),
  body('nodes.*.tags')
    .optional()
    .isArray()
    .withMessage('Node tags must be an array'),
  body('nodes.*.github_issue_url')
    .optional({ values: 'falsy' })
    .isURL({ protocols: ['http', 'https'], require_protocol: true })
    .withMessage('GitHub issue URL must be a valid http or https URL'),
  body('edges')
    .isArray()
    .withMessage('Edges must be an array'),
  body('edges.*.id')
    .isUUID()
    .withMessage('Edge ID must be a valid UUID'),
  body('edges.*.source_node_id')
    .isUUID()
    .withMessage('Source node ID must be a valid UUID'),
  body('edges.*.target_node_id')
    .isUUID()
    .withMessage('Target node ID must be a valid UUID'),
  body('edges.*.source_handle')
    .optional({ values: 'falsy' })
    .isIn(VALID_HANDLES)
    .withMessage('Invalid source handle'),
  body('edges.*.target_handle')
    .optional({ values: 'falsy' })
    .isIn(VALID_HANDLES)
    .withMessage('Invalid target handle'),
];

const validateSingleNodeCreate = [
  body('id')
    .isUUID()
    .withMessage('Node ID must be a valid UUID'),
  body('title')
    .trim()
    .isLength({ min: 1, max: 1000 })
    .withMessage('Node title must be between 1 and 1000 characters'),
  body('description')
    .optional()
    .isString()
    .withMessage('Node description must be a string'),
  body('status')
    .optional()
    .isIn(VALID_STATUSES)
    .withMessage('Invalid node status'),
  body('x_position')
    .isFloat()
    .withMessage('Node x position must be a number'),
  body('y_position')
    .isFloat()
    .withMessage('Node y position must be a number'),
  body('width')
    .optional()
    .isFloat({ min: 1 })
    .withMessage('Node width must be a positive number'),
  body('height')
    .optional()
    .isFloat({ min: 1 })
    .withMessage('Node height must be a positive number'),
  body('tags')
    .optional()
    .isArray()
    .withMessage('Node tags must be an array'),
  body('icon_id')
    .optional()
    .isString()
    .withMessage('Node icon_id must be a string'),
  body('github_issue_url')
    .optional({ values: 'falsy' })
    .isURL({ protocols: ['http', 'https'], require_protocol: true })
    .withMessage('GitHub issue URL must be a valid http or https URL'),
];

const validateSingleNodeUpdate = [
  body('title')
    .optional()
    .trim()
    .isLength({ min: 1, max: 1000 })
    .withMessage('Node title must be between 1 and 1000 characters'),
  body('description')
    .optional()
    .isString()
    .withMessage('Node description must be a string'),
  body('status')
    .optional()
    .isIn(VALID_STATUSES)
    .withMessage('Invalid node status'),
  body('x_position')
    .optional()
    .isFloat()
    .withMessage('Node x position must be a number'),
  body('y_position')
    .optional()
    .isFloat()
    .withMessage('Node y position must be a number'),
  body('width')
    .optional()
    .isFloat({ min: 1 })
    .withMessage('Node width must be a positive number'),
  body('height')
    .optional()
    .isFloat({ min: 1 })
    .withMessage('Node height must be a positive number'),
  body('tags')
    .optional()
    .isArray()
    .withMessage('Node tags must be an array'),
  body('icon_id')
    .optional()
    .isString()
    .withMessage('Node icon_id must be a string'),
  body('github_issue_url')
    .optional({ values: 'falsy' })
    .isURL({ protocols: ['http', 'https'], require_protocol: true })
    .withMessage('GitHub issue URL must be a valid http or https URL'),
];

const validateProjectId = [
  param('projectId')
    .isUUID()
    .withMessage('Project ID must be a valid UUID'),
];

const validateNodeId = [
  param('nodeId')
    .isUUID()
    .withMessage('Node ID must be a valid UUID'),
];

const normalizeNullableUrl = (value: unknown): string | null => {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
};

const sanitizeTags = (value: unknown): string[] => {
  if (!Array.isArray(value)) return [];
  return value.filter((item): item is string => typeof item === 'string' && item.trim().length > 0);
};

const sanitizeNodeCreate = (raw: any, projectId: string) => ({
  id: raw.id,
  project_id: projectId,
  title: typeof raw.title === 'string' ? raw.title.trim() : '',
  description: typeof raw.description === 'string' ? raw.description : '',
  status: VALID_STATUSES.includes(raw.status) ? raw.status : NodeStatus.ToDo,
  x_position: Math.round(Number(raw.x_position)),
  y_position: Math.round(Number(raw.y_position)),
  width: raw.width !== undefined ? Math.round(Number(raw.width)) : 200,
  height: raw.height !== undefined ? Math.round(Number(raw.height)) : 150,
  tags: sanitizeTags(raw.tags),
  icon_id: typeof raw.icon_id === 'string' && raw.icon_id.trim() ? raw.icon_id.trim() : 'github',
  github_issue_url: normalizeNullableUrl(raw.github_issue_url),
});

const sanitizeNodeUpdate = (raw: any): Record<string, any> => {
  const updates: Record<string, any> = {};
  if (raw.title !== undefined) updates.title = String(raw.title).trim();
  if (raw.description !== undefined) updates.description = String(raw.description);
  if (raw.status !== undefined) updates.status = raw.status;
  if (raw.x_position !== undefined) updates.x_position = Math.round(Number(raw.x_position));
  if (raw.y_position !== undefined) updates.y_position = Math.round(Number(raw.y_position));
  if (raw.width !== undefined) updates.width = Math.round(Number(raw.width));
  if (raw.height !== undefined) updates.height = Math.round(Number(raw.height));
  if (raw.tags !== undefined) updates.tags = sanitizeTags(raw.tags);
  if (raw.icon_id !== undefined) updates.icon_id = String(raw.icon_id).trim() || 'github';
  if (raw.github_issue_url !== undefined) updates.github_issue_url = normalizeNullableUrl(raw.github_issue_url);
  return updates;
};

const sanitizeEdgeCreate = (raw: any, projectId: string) => ({
  id: raw.id,
  project_id: projectId,
  source_node_id: raw.source_node_id,
  target_node_id: raw.target_node_id,
  source_handle: VALID_HANDLES.includes(raw.source_handle) ? raw.source_handle : undefined,
  target_handle: VALID_HANDLES.includes(raw.target_handle) ? raw.target_handle : undefined,
});

// Helper function to check validation errors
const checkValidation = (req: express.Request, res: express.Response): boolean => {
  const errors = validationResult(req);
  if (!errors.isEmpty()) {
    res.status(400).json({
      error: 'Validation Error',
      message: 'Invalid request data',
      details: errors.array(),
    });
    return false;
  }
  return true;
};

// Helper function to check project ownership
const checkProjectOwnership = async (
  projectId: string,
  userId: string,
  username: string,
  requiredPermission: 'read' | 'write' = 'read'
): Promise<boolean> => {
  try {
    const project = await Project.findByPk(projectId);
    if (!project) return false;

    const teamUsernames = Array.isArray(project.team_member_usernames)
      ? project.team_member_usernames
      : [];
    const teamMembers = Array.isArray(project.team_members)
      ? project.team_members
      : [];

    const isOwner = project.owner_user_id === userId;
    const memberEntry = teamMembers.find((member) => member?.username === username);
    const isTeamMember = !!memberEntry || teamUsernames.includes(username);
    const role = memberEntry?.role || (isTeamMember ? 'editor' : undefined);

    if (requiredPermission === 'write') {
      return isOwner || role === 'editor';
    }

    return isOwner || isTeamMember;
  } catch {
    return false;
  }
};

// GET /api/v1/projects/:projectId/canvas - Get canvas state
router.get('/:projectId/canvas',
  validateProjectId,
  authenticateToken,
  async (req: express.Request, res: express.Response) => {
    if (!checkValidation(req, res)) return;

    try {
      const user = (req as AuthenticatedRequest).user;
      const { projectId } = req.params;

      if (!projectId) {
        return res.status(400).json({ error: 'Bad Request', message: 'Project ID is required' });
      }

      const hasAccess = await checkProjectOwnership(projectId, user.id, user.username, 'read');
      if (!hasAccess) {
        return res.status(404).json({
          error: 'Not Found',
          message: 'Project not found or access denied',
        });
      }

      const nodes = await Node.findAll({
        where: { project_id: projectId },
        order: [['created_at', 'ASC']],
      });

      const edges = await Edge.findAll({
        where: { project_id: projectId },
        order: [['created_at', 'ASC']],
      });

      res.json({ nodes, edges });
    } catch (error) {
      console.error('Error fetching canvas state:', error);
      res.status(500).json({
        error: 'Internal Server Error',
        message: 'Failed to fetch canvas state',
      });
    }
  }
);

// PUT /api/v1/projects/:projectId/canvas - Save canvas state
router.put('/:projectId/canvas',
  validateProjectId,
  validateCanvasState,
  authenticateToken,
  async (req: express.Request, res: express.Response) => {
    if (!checkValidation(req, res)) return;

    try {
      const user = (req as AuthenticatedRequest).user;
      const { projectId } = req.params;
      const { nodes, edges } = req.body;

      if (!projectId) {
        return res.status(400).json({ error: 'Bad Request', message: 'Project ID is required' });
      }

      const hasAccess = await checkProjectOwnership(projectId, user.id, user.username, 'write');
      if (!hasAccess) {
        return res.status(404).json({
          error: 'Not Found',
          message: 'Project not found or access denied',
        });
      }

      const transaction = await Node.sequelize!.transaction();

      try {
        // Delete edges before nodes to satisfy foreign key constraints
        await Edge.destroy({ where: { project_id: projectId }, transaction });
        await Node.destroy({ where: { project_id: projectId }, transaction });

        const nodeData = nodes.map((node: any) => sanitizeNodeCreate(node, projectId));
        if (nodeData.length > 0) {
          await Node.bulkCreate(nodeData, { transaction });
        }

        const edgeData = edges.map((edge: any) => sanitizeEdgeCreate(edge, projectId));
        if (edgeData.length > 0) {
          await Edge.bulkCreate(edgeData, { transaction });
        }

        await transaction.commit();

        await Project.update(
          { updated_at: new Date() },
          { where: { id: projectId } }
        );

        res.json({
          message: 'Canvas state saved successfully',
          nodes_count: nodes.length,
          edges_count: edges.length,
        });
      } catch (error) {
        await transaction.rollback();
        throw error;
      }
    } catch (error) {
      console.error('Error saving canvas state:', error);
      res.status(500).json({
        error: 'Internal Server Error',
        message: 'Failed to save canvas state',
      });
    }
  }
);

// POST /api/v1/projects/:projectId/nodes - Create a single node
router.post('/:projectId/nodes',
  validateProjectId,
  validateSingleNodeCreate,
  authenticateToken,
  async (req: express.Request, res: express.Response) => {
    if (!checkValidation(req, res)) return;

    try {
      const user = (req as AuthenticatedRequest).user;
      const { projectId } = req.params;

      if (!projectId) {
        return res.status(400).json({ error: 'Bad Request', message: 'Project ID is required' });
      }

      const hasAccess = await checkProjectOwnership(projectId, user.id, user.username, 'write');
      if (!hasAccess) {
        return res.status(404).json({
          error: 'Not Found',
          message: 'Project not found or access denied',
        });
      }

      const node = await Node.create(sanitizeNodeCreate(req.body, projectId));
      res.status(201).json({ node });
    } catch (error) {
      console.error('Error creating node:', error);
      res.status(500).json({
        error: 'Internal Server Error',
        message: 'Failed to create node',
      });
    }
  }
);

// PUT /api/v1/projects/:projectId/nodes/:nodeId - Update a node
router.put('/:projectId/nodes/:nodeId',
  validateProjectId,
  validateNodeId,
  validateSingleNodeUpdate,
  authenticateToken,
  async (req: express.Request, res: express.Response) => {
    if (!checkValidation(req, res)) return;

    try {
      const user = (req as AuthenticatedRequest).user;
      const { projectId, nodeId } = req.params;

      if (!projectId || !nodeId) {
        return res.status(400).json({ error: 'Bad Request', message: 'Project ID and Node ID are required' });
      }

      const hasAccess = await checkProjectOwnership(projectId, user.id, user.username, 'write');
      if (!hasAccess) {
        return res.status(404).json({
          error: 'Not Found',
          message: 'Project not found or access denied',
        });
      }

      const node = await Node.findOne({
        where: { id: nodeId, project_id: projectId },
      });

      if (!node) {
        return res.status(404).json({
          error: 'Not Found',
          message: 'Node not found',
        });
      }

      await node.update(sanitizeNodeUpdate(req.body));
      res.json({ node });
    } catch (error) {
      console.error('Error updating node:', error);
      res.status(500).json({
        error: 'Internal Server Error',
        message: 'Failed to update node',
      });
    }
  }
);

// DELETE /api/v1/projects/:projectId/nodes/:nodeId - Delete a node
router.delete('/:projectId/nodes/:nodeId',
  validateProjectId,
  validateNodeId,
  authenticateToken,
  async (req: express.Request, res: express.Response) => {
    if (!checkValidation(req, res)) return;

    try {
      const user = (req as AuthenticatedRequest).user;
      const { projectId, nodeId } = req.params;

      if (!projectId || !nodeId) {
        return res.status(400).json({ error: 'Bad Request', message: 'Project ID and Node ID are required' });
      }

      const hasAccess = await checkProjectOwnership(projectId, user.id, user.username, 'write');
      if (!hasAccess) {
        return res.status(404).json({
          error: 'Not Found',
          message: 'Project not found or access denied',
        });
      }

      await Edge.destroy({
        where: {
          project_id: projectId,
          [Op.or]: [
            { source_node_id: nodeId },
            { target_node_id: nodeId },
          ],
        },
      });

      const deletedCount = await Node.destroy({
        where: { id: nodeId, project_id: projectId },
      });

      if (deletedCount === 0) {
        return res.status(404).json({
          error: 'Not Found',
          message: 'Node not found',
        });
      }

      res.status(204).send();
    } catch (error) {
      console.error('Error deleting node:', error);
      res.status(500).json({
        error: 'Internal Server Error',
        message: 'Failed to delete node',
      });
    }
  }
);

export default router;
