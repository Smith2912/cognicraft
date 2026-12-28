import express from 'express';
import { authenticateToken, AuthenticatedRequest } from '../middleware/auth.js';
import { Project, User, Node, Edge } from '../models/index.js';
import { body, param, validationResult } from 'express-validator';
import { Op, WhereOptions } from 'sequelize';

const router = express.Router();

const OWNER_PUBLIC_ATTRIBUTES = ['id', 'username', 'avatar_url'];

// Validation middleware
const validateProject = [
  body('name')
    .trim()
    .isLength({ min: 1, max: 255 })
    .withMessage('Project name must be between 1 and 255 characters'),
  body('github_repo_url')
    .optional({ values: 'falsy' })
    .isURL({ protocols: ['http', 'https'], require_protocol: true })
    .withMessage('GitHub repository URL must be a valid http or https URL'),
  body('team_member_usernames')
    .optional()
    .isArray()
    .withMessage('Team member usernames must be an array'),
  body('team_member_usernames.*')
    .optional()
    .isString()
    .trim()
    .isLength({ min: 1 })
    .withMessage('Team member username is required'),
  body('team_members')
    .optional()
    .isArray()
    .withMessage('Team members must be an array'),
  body('team_members.*.username')
    .optional()
    .isString()
    .trim()
    .isLength({ min: 1 })
    .withMessage('Team member username is required'),
  body('team_members.*.role')
    .optional()
    .isIn(['editor', 'viewer'])
    .withMessage('Team member role must be editor or viewer'),
];

const validateProjectId = [
  param('projectId')
    .isUUID()
    .withMessage('Project ID must be a valid UUID'),
];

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

const normalizeRepoUrl = (value: unknown): string | null | undefined => {
  if (value === undefined) return undefined;
  if (value === null) return null;
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
};

const normalizeTeamMembers = (
  teamMembers?: Array<{ username: string; role: 'editor' | 'viewer' }>,
  teamUsernames?: string[]
): Array<{ username: string; role: 'editor' | 'viewer' }> => {
  const source = Array.isArray(teamMembers)
    ? teamMembers
    : (Array.isArray(teamUsernames) ? teamUsernames.map((username) => ({ username, role: 'editor' as const })) : []);

  const deduped = new Map<string, { username: string; role: 'editor' | 'viewer' }>();
  for (const member of source) {
    const username = typeof member?.username === 'string' ? member.username.trim() : '';
    if (!username) continue;
    const role: 'editor' | 'viewer' = member?.role === 'viewer' ? 'viewer' : 'editor';
    deduped.set(username, { username, role });
  }
  return Array.from(deduped.values());
};

// Helper function to check project ownership/access
const checkProjectAccess = async (
  projectId: string,
  userId: string,
  username: string,
  requiredPermission: 'read' | 'write' | 'owner' = 'read'
): Promise<Project | null> => {
  try {
    const project = await Project.findByPk(projectId, {
      include: [{ model: User, as: 'owner', attributes: OWNER_PUBLIC_ATTRIBUTES }],
    });

    if (!project) {
      return null;
    }

    const teamUsernames = Array.isArray(project.team_member_usernames)
      ? project.team_member_usernames
      : [];
    const teamMembers = Array.isArray(project.team_members)
      ? project.team_members
      : [];

    const isOwner = project.owner_user_id === userId;
    if (requiredPermission === 'owner') {
      return isOwner ? project : null;
    }

    const memberEntry = teamMembers.find((member) => member?.username === username);
    const isTeamMember = !!memberEntry || teamUsernames.includes(username);
    const role = memberEntry?.role || (isTeamMember ? 'editor' : undefined);

    if (requiredPermission === 'write') {
      return (isOwner || role === 'editor') ? project : null;
    }

    return (isOwner || isTeamMember) ? project : null;
  } catch {
    return null;
  }
};

// GET /api/v1/projects - List user's projects
router.get('/', authenticateToken, async (req: express.Request, res: express.Response) => {
  try {
    const user = (req as AuthenticatedRequest).user;

    const accessWhere = {
      [Op.or]: [
        { owner_user_id: user.id },
        { team_member_usernames: { [Op.contains]: [user.username] } },
        { team_members: { [Op.contains]: [{ username: user.username }] } },
      ],
    } as WhereOptions;

    const projects = await Project.findAll({
      where: accessWhere,
      include: [{ model: User, as: 'owner', attributes: OWNER_PUBLIC_ATTRIBUTES }],
      order: [['updated_at', 'DESC']],
    });

    res.json({ projects });
  } catch (error) {
    console.error('Error fetching projects:', error);
    res.status(500).json({
      error: 'Internal Server Error',
      message: 'Failed to fetch projects',
    });
  }
});

// GET /api/v1/projects/:projectId - Get specific project with canvas data
router.get('/:projectId',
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

      const project = await checkProjectAccess(projectId, user.id, user.username, 'read');

      if (!project) {
        return res.status(404).json({
          error: 'Not Found',
          message: 'Project not found or access denied',
        });
      }

      const nodes = await Node.findAll({ where: { project_id: projectId } });
      const edges = await Edge.findAll({ where: { project_id: projectId } });

      res.json({
        project,
        canvas: {
          nodes,
          edges,
        },
      });
    } catch (error) {
      console.error('Error fetching project:', error);
      res.status(500).json({
        error: 'Internal Server Error',
        message: 'Failed to fetch project',
      });
    }
  }
);

// POST /api/v1/projects - Create new project
router.post('/',
  validateProject,
  authenticateToken,
  async (req: express.Request, res: express.Response) => {
    if (!checkValidation(req, res)) return;

    try {
      const user = (req as AuthenticatedRequest).user;
      const { name, github_repo_url, team_member_usernames, team_members } = req.body;

      const normalizedMembers = normalizeTeamMembers(team_members, team_member_usernames);
      const normalizedUsernames = normalizedMembers.map((member) => member.username);
      const repoUrl = normalizeRepoUrl(github_repo_url);

      const project = await Project.create({
        name,
        github_repo_url: repoUrl ?? undefined,
        owner_user_id: user.id,
        team_member_usernames: normalizedUsernames,
        team_members: normalizedMembers,
      });

      const projectWithOwner = await Project.findByPk(project.id, {
        include: [{ model: User, as: 'owner', attributes: OWNER_PUBLIC_ATTRIBUTES }],
      });

      res.status(201).json({ project: projectWithOwner });
    } catch (error) {
      console.error('Error creating project:', error);
      res.status(500).json({
        error: 'Internal Server Error',
        message: 'Failed to create project',
      });
    }
  }
);

// PUT /api/v1/projects/:projectId - Update project
router.put('/:projectId',
  validateProjectId,
  validateProject,
  authenticateToken,
  async (req: express.Request, res: express.Response) => {
    if (!checkValidation(req, res)) return;

    try {
      const user = (req as AuthenticatedRequest).user;
      const { projectId } = req.params;
      const { name, github_repo_url, team_member_usernames, team_members } = req.body;

      if (!projectId) {
        return res.status(400).json({ error: 'Bad Request', message: 'Project ID is required' });
      }

      const project = await checkProjectAccess(projectId, user.id, user.username, 'write');

      if (!project) {
        return res.status(404).json({
          error: 'Not Found',
          message: 'Project not found or access denied',
        });
      }

      const updates: Record<string, any> = { name };
      const repoUrl = normalizeRepoUrl(github_repo_url);
      if (repoUrl !== undefined) {
        updates.github_repo_url = repoUrl;
      }

      const wantsTeamChange = team_members !== undefined || team_member_usernames !== undefined;
      if (wantsTeamChange) {
        if (project.owner_user_id !== user.id) {
          return res.status(403).json({
            error: 'Forbidden',
            message: 'Only project owners can modify team members',
          });
        }
        const normalizedMembers = normalizeTeamMembers(team_members, team_member_usernames);
        updates.team_members = normalizedMembers;
        updates.team_member_usernames = normalizedMembers.map((member) => member.username);
      }

      await project.update(updates);

      const updatedProject = await Project.findByPk(projectId, {
        include: [{ model: User, as: 'owner', attributes: OWNER_PUBLIC_ATTRIBUTES }],
      });

      res.json({ project: updatedProject });
    } catch (error) {
      console.error('Error updating project:', error);
      res.status(500).json({
        error: 'Internal Server Error',
        message: 'Failed to update project',
      });
    }
  }
);

// DELETE /api/v1/projects/:projectId - Delete project (owner only)
router.delete('/:projectId',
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

      const readableProject = await checkProjectAccess(projectId, user.id, user.username, 'read');
      if (!readableProject) {
        return res.status(404).json({
          error: 'Not Found',
          message: 'Project not found or access denied',
        });
      }

      if (readableProject.owner_user_id !== user.id) {
        return res.status(403).json({
          error: 'Forbidden',
          message: 'Only project owners can delete projects',
        });
      }

      const transaction = await Project.sequelize!.transaction();
      try {
        // Delete edges before nodes to satisfy foreign key constraints
        await Edge.destroy({ where: { project_id: projectId }, transaction });
        await Node.destroy({ where: { project_id: projectId }, transaction });
        await readableProject.destroy({ transaction });
        await transaction.commit();
      } catch (error) {
        await transaction.rollback();
        throw error;
      }

      res.status(204).send();
    } catch (error) {
      console.error('Error deleting project:', error);
      res.status(500).json({
        error: 'Internal Server Error',
        message: 'Failed to delete project',
      });
    }
  }
);

export default router;
