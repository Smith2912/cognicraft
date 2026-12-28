import express from 'express';
import { isLocalAddress } from '../middleware/openclawAuth.js';
import { isLocalWorkspaceEnabled, workspaceStore } from '../services/workspaceStore.js';
import { broadcastWorkspaceUpdate } from '../services/workspaceHub.js';

const router = express.Router();

const requireLocalWorkspace = (
  req: express.Request,
  res: express.Response,
  next: express.NextFunction
) => {
  if (!isLocalWorkspaceEnabled()) {
    return res.status(503).json({
      error: 'Service Unavailable',
      message: 'Local workspace sync is disabled',
    });
  }
  if (!isLocalAddress(req.socket?.remoteAddress)) {
    return res.status(403).json({
      error: 'Forbidden',
      message: 'Local workspace sync is loopback-only',
    });
  }
  return next();
};

router.use(requireLocalWorkspace);

router.get('/status', (_req, res) => {
  const { storePath, updatedAt, projects } = workspaceStore.listProjects();
  return res.json({
    enabled: true,
    storePath,
    projectCount: projects.length,
    updatedAt,
  });
});

router.get('/projects', (_req, res) => {
  return res.json(workspaceStore.listProjects());
});

router.post('/projects', (req, res) => {
  try {
    const {
      id,
      name,
      ownerUsername,
      githubRepoUrl,
      teamMembers,
      teamMemberUsernames,
      nodes,
      edges,
      originClientId,
    } = req.body || {};

    if (!name || typeof name !== 'string' || !name.trim()) {
      return res.status(400).json({ error: 'Bad Request', message: 'name is required' });
    }

    const result = workspaceStore.createProject({
      id,
      name,
      ownerUsername,
      githubRepoUrl,
      teamMembers,
      teamMemberUsernames,
      nodes,
      edges,
    });

    broadcastWorkspaceUpdate({
      updatedAt: result.updatedAt,
      projectIds: [result.project.id],
      originClientId: typeof originClientId === 'string' ? originClientId : undefined,
    });

    return res.status(201).json(result);
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Failed to create project';
    return res.status(400).json({ error: 'Bad Request', message });
  }
});

router.put('/projects/:projectId', (req, res) => {
  try {
    const { projectId } = req.params;
    const { name, githubRepoUrl, teamMembers, teamMemberUsernames, originClientId } = req.body || {};
    const result = workspaceStore.updateProject(projectId, {
      name,
      githubRepoUrl,
      teamMembers,
      teamMemberUsernames,
    });
    if (!result) {
      return res.status(404).json({ error: 'Not Found', message: 'Project not found' });
    }

    broadcastWorkspaceUpdate({
      updatedAt: result.updatedAt,
      projectIds: [projectId],
      originClientId: typeof originClientId === 'string' ? originClientId : undefined,
    });

    return res.json(result);
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Failed to update project';
    return res.status(400).json({ error: 'Bad Request', message });
  }
});

router.delete('/projects/:projectId', (req, res) => {
  const { projectId } = req.params;
  const originClientId =
    typeof req.query.originClientId === 'string'
      ? req.query.originClientId
      : typeof req.body?.originClientId === 'string'
      ? req.body.originClientId
      : undefined;

  const result = workspaceStore.deleteProject(projectId);
  if (!result.deleted) {
    return res.status(404).json({ error: 'Not Found', message: 'Project not found' });
  }

  broadcastWorkspaceUpdate({
    updatedAt: result.updatedAt,
    projectIds: [projectId],
    originClientId,
  });

  return res.status(204).send();
});

router.get('/projects/:projectId/canvas', (req, res) => {
  const project = workspaceStore.getProject(req.params.projectId);
  if (!project) {
    return res.status(404).json({ error: 'Not Found', message: 'Project not found' });
  }
  return res.json({
    project: {
      id: project.id,
      name: project.name,
      ownerUsername: project.ownerUsername,
      createdAt: project.createdAt,
      updatedAt: project.updatedAt,
      githubRepoUrl: project.githubRepoUrl,
      teamMemberUsernames: project.teamMemberUsernames,
      teamMembers: project.teamMembers,
    },
    nodes: project.nodes,
    edges: project.edges,
    proposals: project.proposals || [],
    updatedAt: project.updatedAt,
  });
});

router.get('/projects/:projectId/proposals', (req, res) => {
  const proposals = workspaceStore.listProposals(req.params.projectId);
  if (proposals === null) {
    return res.status(404).json({ error: 'Not Found', message: 'Project not found' });
  }
  return res.json({ proposals });
});

router.post('/projects/:projectId/proposals/:proposalId/review', (req, res) => {
  const { projectId, proposalId } = req.params;
  const { decision, reviewNote, originClientId } = req.body || {};

  if (decision !== 'approve' && decision !== 'reject') {
    return res.status(400).json({
      error: 'Bad Request',
      message: 'decision must be "approve" or "reject"',
    });
  }

  try {
    const result = workspaceStore.reviewProposal(projectId, proposalId, {
      decision,
      reviewNote: typeof reviewNote === 'string' ? reviewNote : undefined,
    });
    if (!result) {
      return res.status(404).json({ error: 'Not Found', message: 'Project or proposal not found' });
    }

    broadcastWorkspaceUpdate({
      updatedAt: result.updatedAt,
      projectIds: [projectId],
      originClientId: typeof originClientId === 'string' ? originClientId : undefined,
    });

    return res.json(result);
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Failed to review proposal';
    return res.status(409).json({ error: 'Conflict', message });
  }
});

router.put('/projects/:projectId/canvas', (req, res) => {
  const { projectId } = req.params;
  const { nodes, edges, originClientId } = req.body || {};

  if (!Array.isArray(nodes) || !Array.isArray(edges)) {
    return res.status(400).json({ error: 'Bad Request', message: 'nodes and edges arrays are required' });
  }

  const result = workspaceStore.saveCanvas(projectId, nodes, edges);
  if (!result) {
    return res.status(404).json({ error: 'Not Found', message: 'Project not found' });
  }

  broadcastWorkspaceUpdate({
    updatedAt: result.updatedAt,
    projectIds: [projectId],
    originClientId: typeof originClientId === 'string' ? originClientId : undefined,
  });

  return res.json(result);
});

export default router;
