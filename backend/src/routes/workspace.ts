import path from 'node:path';
import express from 'express';
import { isLocalAddress } from '../middleware/openclawAuth.js';
import { withIndexDb } from '../services/indexDb.js';
import {
  checkProjectDrift,
  getGitTelemetry,
  runVerificationCommand,
} from '../services/repoGrounder.js';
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

router.get('/workspaces', (_req, res) => {
  const workspaces = withIndexDb((db) => db.listWorkspaces());
  return res.json({
    activeStorePath: workspaceStore.getStorePath(),
    workspaces,
  });
});

router.post('/workspaces/switch', (req, res) => {
  const { workspacePath, storePath, useDefault, originClientId } = req.body || {};

  let targetStore = '';
  if (useDefault === true) {
    workspaceStore.resetActiveStorePathOverride();
    targetStore = workspaceStore.getStorePath();
  } else if (typeof storePath === 'string' && storePath.trim()) {
    targetStore = path.resolve(storePath.trim());
  } else if (typeof workspacePath === 'string' && workspacePath.trim()) {
    targetStore = path.join(path.resolve(workspacePath.trim()), '.cognicraft', 'plan.json');
  }

  if (!targetStore) {
    return res.status(400).json({
      error: 'Bad Request',
      message: 'Provide workspacePath, storePath, or useDefault: true',
    });
  }

  const switched = workspaceStore.setActiveStorePath(targetStore);
  const { projects } = workspaceStore.listProjects();
  broadcastWorkspaceUpdate({
    updatedAt: switched.updatedAt,
    projectIds: projects.map((p) => p.id),
    originClientId: typeof originClientId === 'string' ? originClientId : undefined,
  });

  return res.json({
    ...switched,
    projects,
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
      autopilotState: project.autopilotState === 'paused' ? 'paused' : 'running',
      workspacePath: project.workspacePath,
    },
    nodes: project.nodes,
    edges: project.edges,
    groups: project.groups || [],
    proposals: project.proposals || [],
    autopilotState: project.autopilotState === 'paused' ? 'paused' : 'running',
    updatedAt: project.updatedAt,
  });
});

router.get('/projects/:projectId/mission', (req, res) => {
  const limitRaw = typeof req.query.activityLimit === 'string' ? parseInt(req.query.activityLimit, 10) : 40;
  const activityLimit = Number.isFinite(limitRaw) ? limitRaw : 40;
  const statusRaw = req.query.commandStatus;
  const commandStatus =
    statusRaw === 'acked' || statusRaw === 'all' || statusRaw === 'pending' ? statusRaw : 'pending';

  const mission = workspaceStore.getMissionState(req.params.projectId, {
    activityLimit,
    commandStatus,
  });
  if (!mission) {
    return res.status(404).json({ error: 'Not Found', message: 'Project not found' });
  }
  return res.json(mission);
});

router.post('/projects/:projectId/autopilot', (req, res) => {
  const { projectId } = req.params;
  const { state, actor, reason, originClientId } = req.body || {};
  if (state !== 'running' && state !== 'paused') {
    return res.status(400).json({
      error: 'Bad Request',
      message: 'state must be "running" or "paused"',
    });
  }

  const result = workspaceStore.setAutopilotState(
    projectId,
    state,
    typeof actor === 'string' && actor.trim() ? actor.trim() : 'ui',
    typeof reason === 'string' ? reason : undefined
  );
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

router.post('/projects/:projectId/commands', (req, res) => {
  const { projectId } = req.params;
  const project = workspaceStore.getProject(projectId);
  if (!project) {
    return res.status(404).json({ error: 'Not Found', message: 'Project not found' });
  }
  const { type, nodeId, payload, issuedBy, originClientId } = req.body || {};
  if (typeof type !== 'string' || !type.trim()) {
    return res.status(400).json({ error: 'Bad Request', message: 'command type is required' });
  }

  const command = withIndexDb((db) => {
    const created = db.enqueueCommand({
      projectId,
      type,
      nodeId: typeof nodeId === 'string' ? nodeId : undefined,
      payload: payload && typeof payload === 'object' ? payload : undefined,
      issuedBy: typeof issuedBy === 'string' ? issuedBy : 'ui',
    });
    db.logActivity({
      projectId,
      type: 'command_enqueued',
      actor: created.issuedBy,
      nodeId: created.nodeId,
      message: `Queued command "${created.type}"`,
      metadata: { commandId: created.id },
    });
    return created;
  });

  if (command.type === 'pause_autopilot' || command.type === 'resume_autopilot') {
    workspaceStore.setAutopilotState(
      projectId,
      command.type === 'pause_autopilot' ? 'paused' : 'running',
      command.issuedBy,
      `Triggered by ${command.type} command`
    );
  }

  broadcastWorkspaceUpdate({
    updatedAt: Date.now(),
    projectIds: [projectId],
    originClientId: typeof originClientId === 'string' ? originClientId : undefined,
  });

  return res.status(201).json({ command });
});

router.post('/projects/:projectId/activity', (req, res) => {
  const { projectId } = req.params;
  const project = workspaceStore.getProject(projectId);
  if (!project) {
    return res.status(404).json({ error: 'Not Found', message: 'Project not found' });
  }
  const { type, actor, message, nodeId, metadata, originClientId } = req.body || {};
  if (typeof message !== 'string' || !message.trim()) {
    return res.status(400).json({ error: 'Bad Request', message: 'message is required' });
  }

  const event = withIndexDb((db) =>
    db.logActivity({
      projectId,
      type: typeof type === 'string' && type.trim() ? type.trim() : 'custom',
      actor: typeof actor === 'string' && actor.trim() ? actor.trim() : 'ui',
      message,
      nodeId: typeof nodeId === 'string' ? nodeId : undefined,
      metadata: metadata && typeof metadata === 'object' ? metadata : undefined,
    })
  );

  broadcastWorkspaceUpdate({
    updatedAt: Date.now(),
    projectIds: [projectId],
    originClientId: typeof originClientId === 'string' ? originClientId : undefined,
  });

  return res.status(201).json({ event });
});

const resolveTargetRepo = (projectWorkspacePath: string | undefined, override?: unknown): string => {
  if (typeof override === 'string' && override.trim()) {
    return path.resolve(override.trim());
  }
  if (projectWorkspacePath && projectWorkspacePath.trim()) {
    return path.resolve(projectWorkspacePath.trim());
  }
  const storePath = workspaceStore.getStorePath();
  if (path.basename(storePath) === 'plan.json' && path.basename(path.dirname(storePath)) === '.cognicraft') {
    return path.dirname(path.dirname(storePath));
  }
  return process.cwd();
};

router.get('/projects/:projectId/git', (req, res) => {
  const project = workspaceStore.getProject(req.params.projectId);
  if (!project) {
    return res.status(404).json({ error: 'Not Found', message: 'Project not found' });
  }
  const targetRepo = resolveTargetRepo(project.workspacePath, req.query.repoPath);
  return res.json(getGitTelemetry(targetRepo));
});

router.post('/projects/:projectId/drift', (req, res) => {
  const { projectId } = req.params;
  const project = workspaceStore.getProject(projectId);
  if (!project) {
    return res.status(404).json({ error: 'Not Found', message: 'Project not found' });
  }
  const { nodeId, repoPath, originClientId } = req.body || {};
  const targetRepo = resolveTargetRepo(project.workspacePath, repoPath);
  const report = checkProjectDrift(project.nodes, targetRepo, {
    nodeId: typeof nodeId === 'string' && nodeId.trim() ? nodeId.trim() : undefined,
  });

  const saved = workspaceStore.applyDriftResults(
    projectId,
    report.results.map((r) => ({ nodeId: r.nodeId, drift: r.drift }))
  );
  if (!saved) {
    return res.status(404).json({ error: 'Not Found', message: 'Project not found' });
  }

  withIndexDb((db) =>
    db.logActivity({
      projectId,
      type: 'drift_checked',
      actor: 'studio-ui',
      nodeId: typeof nodeId === 'string' && nodeId.trim() ? nodeId.trim() : undefined,
      message: `Checked drift on ${report.summary.totalChecked} node(s): ${report.summary.clean} clean, ${report.summary.drifted} drifted, ${report.summary.missing} missing`,
      metadata: report.summary,
    })
  );

  broadcastWorkspaceUpdate({
    updatedAt: saved.updatedAt,
    projectIds: [projectId],
    originClientId: typeof originClientId === 'string' ? originClientId : undefined,
  });

  return res.json({
    ...report,
    nodes: saved.nodes,
    updatedAt: saved.updatedAt,
  });
});

router.post('/projects/:projectId/nodes/:nodeId/run-check', (req, res) => {
  const { projectId, nodeId } = req.params;
  const { command, repoPath, confirmUserAction, originClientId } = req.body || {};

  if (confirmUserAction !== true) {
    return res.status(400).json({
      error: 'Bad Request',
      message: 'Explicit user confirmation (confirmUserAction: true) is required to run a check command.',
    });
  }

  const project = workspaceStore.getProject(projectId);
  if (!project) {
    return res.status(404).json({ error: 'Not Found', message: 'Project not found' });
  }
  const node = project.nodes.find((n) => n.id === nodeId);
  if (!node) {
    return res.status(404).json({ error: 'Not Found', message: 'Node not found' });
  }

  const cmd =
    typeof command === 'string' && command.trim()
      ? command.trim()
      : node.verification?.command?.trim() || '';
  if (!cmd) {
    return res.status(400).json({ error: 'Bad Request', message: 'Verification command is required' });
  }
  if (cmd.length > 300 || /[\r\n]/.test(cmd)) {
    return res.status(400).json({
      error: 'Bad Request',
      message: 'Verification command must be a single line up to 300 characters',
    });
  }

  const targetRepo = resolveTargetRepo(project.workspacePath, repoPath);
  try {
    const execResult = runVerificationCommand(targetRepo, cmd);
    const summary = execResult.timedOut
      ? `Command timed out after ${execResult.durationMs}ms`
      : execResult.ok
      ? `Passed in ${execResult.durationMs}ms (exit 0)`
      : `Failed in ${execResult.durationMs}ms (exit ${execResult.exitCode})`;

    const verification = {
      status: execResult.ok ? ('passed' as const) : ('failed' as const),
      command: cmd,
      summary,
      verifiedBy: 'studio-run-check',
      verifiedAt: Date.now(),
      filesTouched:
        node.verification?.filesTouched && node.verification.filesTouched.length > 0
          ? node.verification.filesTouched
          : node.linkedFiles || [],
    };

    const saved = workspaceStore.applyVerificationResult(projectId, nodeId, verification);
    if (!saved) {
      return res.status(404).json({ error: 'Not Found', message: 'Project or node not found' });
    }

    withIndexDb((db) =>
      db.logActivity({
        projectId,
        type: 'task_verified',
        actor: 'studio-run-check',
        nodeId,
        message: `Run Check ${verification.status.toUpperCase()} for "${node.title}": ${summary}`,
        metadata: { status: verification.status, command: cmd, exitCode: execResult.exitCode },
      })
    );

    broadcastWorkspaceUpdate({
      updatedAt: saved.updatedAt,
      projectIds: [projectId],
      originClientId: typeof originClientId === 'string' ? originClientId : undefined,
    });

    return res.json({
      ...execResult,
      node: saved.node,
      updatedAt: saved.updatedAt,
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Failed to run verification command';
    return res.status(400).json({ error: 'Bad Request', message });
  }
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
  const { nodes, edges, groups, originClientId } = req.body || {};

  if (!Array.isArray(nodes) || !Array.isArray(edges)) {
    return res.status(400).json({ error: 'Bad Request', message: 'nodes and edges arrays are required' });
  }

  const result = workspaceStore.saveCanvas(
    projectId,
    nodes,
    edges,
    Array.isArray(groups) ? groups : undefined
  );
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
