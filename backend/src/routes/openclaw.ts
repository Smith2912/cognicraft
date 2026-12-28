import express from 'express';
import { v4 as uuidv4, validate as isUuid } from 'uuid';
import { Project, Node, Edge } from '../models/index.js';
import { NodeStatus } from '../models/Node.js';
import { broadcastAction, hasClients } from '../services/openclawHub.js';
import { requireOpenClawAuth } from '../middleware/openclawAuth.js';

const router = express.Router();

const MAX_QUEUED_ACTIONS_PER_PROJECT = 200;
const MAX_QUEUED_PROJECTS = 100;

const actionQueue = new Map<string, any[]>();

const enqueue = (projectId: string, action: any) => {
  if (!actionQueue.has(projectId) && actionQueue.size >= MAX_QUEUED_PROJECTS) {
    const oldestKey = actionQueue.keys().next().value;
    if (oldestKey) actionQueue.delete(oldestKey);
  }
  const queue = actionQueue.get(projectId) || [];
  queue.push(action);
  if (queue.length > MAX_QUEUED_ACTIONS_PER_PROJECT) {
    queue.splice(0, queue.length - MAX_QUEUED_ACTIONS_PER_PROJECT);
  }
  actionQueue.set(projectId, queue);
};

const dispatchAction = (projectId: string, actionName: string, payload: any) => {
  const queued = {
    actionId: uuidv4(),
    projectId,
    action: actionName,
    payload,
  };
  if (hasClients(projectId)) {
    const delivered = broadcastAction(projectId, queued);
    if (delivered > 0) return queued;
  }
  enqueue(projectId, queued);
  return queued;
};

router.post('/queue', requireOpenClawAuth, async (req, res) => {
  const { projectId, action, payload } = req.body || {};
  if (!projectId || typeof projectId !== 'string' || !action || typeof action !== 'string') {
    return res.status(400).json({ error: 'Bad Request', message: 'projectId and action are required' });
  }

  const queued = dispatchAction(projectId, action, payload);
  return res.json({ success: true, actionId: queued.actionId });
});

router.post('/bulk', requireOpenClawAuth, async (req, res) => {
  const { projectId, actions } = req.body || {};
  if (!projectId || typeof projectId !== 'string' || !Array.isArray(actions)) {
    return res.status(400).json({ error: 'Bad Request', message: 'projectId and actions are required' });
  }

  const invalid = actions.some((entry: any) => !entry || typeof entry !== 'object' || typeof entry.action !== 'string' || !entry.action.trim());
  if (invalid) {
    return res.status(400).json({ error: 'Bad Request', message: 'Each action must be an object with a non-empty string action' });
  }

  actions.forEach((entry: any) => {
    dispatchAction(projectId, entry.action, entry.payload);
  });

  return res.json({ success: true, queued: actions.length });
});

router.get('/poll', requireOpenClawAuth, async (req, res) => {
  const projectId = req.query.projectId as string | undefined;
  if (!projectId) {
    return res.status(400).json({ error: 'Bad Request', message: 'projectId is required' });
  }

  const queue = actionQueue.get(projectId) || [];
  actionQueue.set(projectId, []);
  return res.json({ actions: queue });
});

const VALID_STATUSES = new Set<string>(Object.values(NodeStatus));
const normalizeUrl = (value: unknown): string | null => {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
};

router.post('/action', requireOpenClawAuth, async (req, res) => {
  const { projectId, action, payload } = req.body || {};
  if (!projectId || typeof projectId !== 'string' || !action || typeof action !== 'string') {
    return res.status(400).json({ error: 'Bad Request', message: 'projectId and action are required' });
  }

  if (!isUuid(projectId)) {
    return res.status(400).json({ error: 'Bad Request', message: 'projectId must be a valid UUID' });
  }

  try {
    const project = await Project.findByPk(projectId);
    if (!project) {
      return res.status(404).json({ error: 'Not Found', message: 'Project not found' });
    }

    if (action === 'CREATE_NODE') {
      const id = (typeof payload?.id === 'string' && isUuid(payload.id)) ? payload.id : uuidv4();
      const status = VALID_STATUSES.has(payload?.status) ? payload.status : NodeStatus.ToDo;
      const node = await Node.create({
        id,
        project_id: projectId,
        title: typeof payload?.title === 'string' && payload.title.trim() ? payload.title.trim() : 'Untitled',
        description: typeof payload?.description === 'string' ? payload.description : '',
        status,
        x_position: Math.round(Number(payload?.x ?? 0)),
        y_position: Math.round(Number(payload?.y ?? 0)),
        width: Math.round(Number(payload?.width ?? 200)),
        height: Math.round(Number(payload?.height ?? 150)),
        tags: Array.isArray(payload?.tags) ? payload.tags.filter((t: unknown) => typeof t === 'string') : [],
        icon_id: typeof payload?.iconId === 'string' && payload.iconId ? payload.iconId : 'github',
        github_issue_url: normalizeUrl(payload?.githubIssueUrl),
      });
      return res.json({ success: true, action, node });
    }

    if (action === 'UPDATE_NODE') {
      const nodeId = payload?.nodeId;
      if (!nodeId || typeof nodeId !== 'string' || !isUuid(nodeId)) {
        return res.status(400).json({ error: 'Bad Request', message: 'Valid UUID nodeId is required' });
      }

      const updates: Record<string, any> = {};
      if (typeof payload?.title === 'string' && payload.title.trim()) updates.title = payload.title.trim();
      if (typeof payload?.description === 'string') updates.description = payload.description;
      if (VALID_STATUSES.has(payload?.status)) updates.status = payload.status;
      if (payload?.x !== undefined) updates.x_position = Math.round(Number(payload.x));
      if (payload?.y !== undefined) updates.y_position = Math.round(Number(payload.y));
      if (payload?.width !== undefined) updates.width = Math.round(Number(payload.width));
      if (payload?.height !== undefined) updates.height = Math.round(Number(payload.height));
      if (Array.isArray(payload?.tags)) updates.tags = payload.tags.filter((t: unknown) => typeof t === 'string');
      if (typeof payload?.iconId === 'string' && payload.iconId) updates.icon_id = payload.iconId;
      if (payload?.githubIssueUrl !== undefined) updates.github_issue_url = normalizeUrl(payload.githubIssueUrl);

      const [affectedCount] = await Node.update(updates, { where: { id: nodeId, project_id: projectId } });
      if (affectedCount === 0) {
        return res.status(404).json({ error: 'Not Found', message: 'Node not found' });
      }
      return res.json({ success: true, action, nodeId });
    }

    if (action === 'CREATE_SUBTASKS') {
      const parentNodeId = payload?.parentNodeId;
      const parentNodeTitle = payload?.parentNodeTitle;
      const subtasks = Array.isArray(payload?.subtasks) ? payload.subtasks : [];
      if (!parentNodeId && !parentNodeTitle) {
        return res.status(400).json({ error: 'Bad Request', message: 'parentNodeId or parentNodeTitle is required' });
      }
      if (parentNodeId && (typeof parentNodeId !== 'string' || !isUuid(parentNodeId))) {
        return res.status(400).json({ error: 'Bad Request', message: 'parentNodeId must be a valid UUID' });
      }
      if (subtasks.length === 0) {
        return res.status(400).json({ error: 'Bad Request', message: 'subtasks are required' });
      }

      const parentNode = parentNodeId
        ? await Node.findOne({ where: { id: parentNodeId, project_id: projectId } })
        : await Node.findOne({ where: { title: parentNodeTitle, project_id: projectId } });

      if (!parentNode) {
        return res.status(404).json({ error: 'Not Found', message: 'Parent node not found' });
      }

      const transaction = await Node.sequelize!.transaction();
      try {
        const createdNodes: Node[] = [];
        const createdEdges: Edge[] = [];
        const baseX = parentNode.x_position;
        const baseY = parentNode.y_position + (parentNode.height || 150) + 120;

        for (let i = 0; i < subtasks.length; i++) {
          const task = subtasks[i] || {};
          const nodeId = (typeof task.id === 'string' && isUuid(task.id)) ? task.id : uuidv4();
          const status = VALID_STATUSES.has(task.status) ? task.status : NodeStatus.ToDo;
          const newNode = await Node.create({
            id: nodeId,
            project_id: projectId,
            title: typeof task.title === 'string' && task.title.trim() ? task.title.trim() : `Subtask ${i + 1}`,
            description: typeof task.description === 'string' ? task.description : '',
            status,
            x_position: Math.round(Number(task.x ?? baseX)),
            y_position: Math.round(Number(task.y ?? baseY + i * 160)),
            width: Math.round(Number(task.width ?? 200)),
            height: Math.round(Number(task.height ?? 150)),
            tags: Array.isArray(task.tags) ? task.tags.filter((t: unknown) => typeof t === 'string') : [],
            icon_id: typeof task.iconId === 'string' && task.iconId ? task.iconId : 'github',
            github_issue_url: normalizeUrl(task.githubIssueUrl),
          }, { transaction });
          createdNodes.push(newNode);

          const edge = await Edge.create({
            id: uuidv4(),
            project_id: projectId,
            source_node_id: parentNode.id,
            target_node_id: newNode.id,
            source_handle: task.sourceHandle,
            target_handle: task.targetHandle,
          }, { transaction });
          createdEdges.push(edge);
        }

        await transaction.commit();
        return res.json({ success: true, action, parentNodeId: parentNode.id, nodes: createdNodes, edges: createdEdges });
      } catch (error) {
        await transaction.rollback();
        throw error;
      }
    }

    if (action === 'CREATE_EDGE') {
      const sourceNodeId = payload?.sourceNodeId;
      const targetNodeId = payload?.targetNodeId;
      if (!sourceNodeId || !targetNodeId || !isUuid(sourceNodeId) || !isUuid(targetNodeId)) {
        return res.status(400).json({ error: 'Bad Request', message: 'Valid UUID sourceNodeId and targetNodeId are required' });
      }

      const [sourceNode, targetNode] = await Promise.all([
        Node.findOne({ where: { id: sourceNodeId, project_id: projectId } }),
        Node.findOne({ where: { id: targetNodeId, project_id: projectId } }),
      ]);
      if (!sourceNode || !targetNode) {
        return res.status(404).json({ error: 'Not Found', message: 'Source or target node not found in project' });
      }

      const edge = await Edge.create({
        id: (typeof payload?.id === 'string' && isUuid(payload.id)) ? payload.id : uuidv4(),
        project_id: projectId,
        source_node_id: sourceNodeId,
        target_node_id: targetNodeId,
        source_handle: payload?.sourceHandle,
        target_handle: payload?.targetHandle,
      });
      return res.json({ success: true, action, edge });
    }

    return res.status(400).json({ error: 'Bad Request', message: `Unsupported action: ${action}` });
  } catch (error) {
    console.error('OpenClaw action error:', error);
    return res.status(500).json({ error: 'Internal Server Error', message: 'Failed to process OpenClaw action' });
  }
});

export default router;
