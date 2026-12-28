import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import request from 'supertest';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../src/index.js';
import { resetActiveStorePathOverride } from '../src/services/workspaceStore.js';

describe('local workspace sync routes', () => {
  let tmpDir: string;
  let storePath: string;
  let indexDbPath: string;
  const originalStore = process.env.COGNICRAFT_STORE_PATH;
  const originalIndexDb = process.env.COGNICRAFT_INDEX_DB;
  const originalEnabled = process.env.COGNICRAFT_LOCAL_WORKSPACE;

  beforeEach(() => {
    resetActiveStorePathOverride();
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cognicraft-workspace-test-'));
    storePath = path.join(tmpDir, 'store.json');
    indexDbPath = path.join(tmpDir, 'index.db');
    process.env.COGNICRAFT_STORE_PATH = storePath;
    process.env.COGNICRAFT_INDEX_DB = indexDbPath;
    process.env.COGNICRAFT_LOCAL_WORKSPACE = 'true';
  });

  afterEach(() => {
    resetActiveStorePathOverride();
    if (originalStore === undefined) delete process.env.COGNICRAFT_STORE_PATH;
    else process.env.COGNICRAFT_STORE_PATH = originalStore;

    if (originalIndexDb === undefined) delete process.env.COGNICRAFT_INDEX_DB;
    else process.env.COGNICRAFT_INDEX_DB = originalIndexDb;

    if (originalEnabled === undefined) delete process.env.COGNICRAFT_LOCAL_WORKSPACE;
    else process.env.COGNICRAFT_LOCAL_WORKSPACE = originalEnabled;

    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('supports status, project CRUD, and canvas save/load against JSON store', async () => {
    const app = createApp();

    const status = await request(app).get('/api/v1/workspace/status');
    expect(status.status).toBe(200);
    expect(status.body.enabled).toBe(true);
    expect(status.body.storePath).toBe(storePath);
    expect(status.body.projectCount).toBe(0);

    const created = await request(app)
      .post('/api/v1/workspace/projects')
      .send({ name: 'MCP Synced Project', githubRepoUrl: 'https://github.com/Smith2912/cognicraft' });
    expect(created.status).toBe(201);
    const projectId = created.body.project.id;

    const listed = await request(app).get('/api/v1/workspace/projects');
    expect(listed.status).toBe(200);
    expect(listed.body.projects).toHaveLength(1);
    expect(listed.body.projects[0].name).toBe('MCP Synced Project');

    const updated = await request(app)
      .put(`/api/v1/workspace/projects/${projectId}`)
      .send({ name: 'Renamed Sync Project' });
    expect(updated.status).toBe(200);
    expect(updated.body.project.name).toBe('Renamed Sync Project');

    const savedCanvas = await request(app)
      .put(`/api/v1/workspace/projects/${projectId}/canvas`)
      .send({
        nodes: [
          {
            id: 'node-1',
            x: 40,
            y: 40,
            title: 'Technology Stack',
            description: 'React + Express + MCP',
            status: 'Done',
          },
        ],
        edges: [],
      });
    expect(savedCanvas.status).toBe(200);
    expect(savedCanvas.body.project.nodeCount).toBe(1);

    const fetchedCanvas = await request(app).get(`/api/v1/workspace/projects/${projectId}/canvas`);
    expect(fetchedCanvas.status).toBe(200);
    expect(fetchedCanvas.body.nodes).toHaveLength(1);
    expect(fetchedCanvas.body.nodes[0].title).toBe('Technology Stack');

    const deleted = await request(app).delete(`/api/v1/workspace/projects/${projectId}`);
    expect(deleted.status).toBe(204);

    const afterDelete = await request(app).get('/api/v1/workspace/projects');
    expect(afterDelete.body.projects).toHaveLength(0);
  });

  it('returns 503 when local workspace sync is disabled', async () => {
    process.env.COGNICRAFT_LOCAL_WORKSPACE = 'false';
    const app = createApp();
    const res = await request(app).get('/api/v1/workspace/status');
    expect(res.status).toBe(503);
  });

  it('rejects unsafe githubRepoUrl values', async () => {
    const app = createApp();
    const res = await request(app)
      .post('/api/v1/workspace/projects')
      .send({ name: 'Unsafe', githubRepoUrl: 'javascript:alert(1)' });
    expect(res.status).toBe(400);
  });

  it('lists and reviews pending agent plan proposals with approve and reject semantics', async () => {
    const app = createApp();
    const created = await request(app)
      .post('/api/v1/workspace/projects')
      .send({ name: 'Proposal Gate Test' });
    const projectId = created.body.project.id;

    // Seed two proposals directly into the shared JSON store (simulating cognicraft-mcp)
    const raw = JSON.parse(fs.readFileSync(storePath, 'utf8'));
    raw.projects[0].proposals = [
      {
        id: 'prop-approve',
        projectId,
        title: 'Add API + UI',
        proposedBy: 'architect-agent',
        createdAt: Date.now(),
        status: 'pending',
        autoLayout: true,
        operations: [
          { type: 'CREATE_NODE', ref: 'a', title: 'API: POST /items', description: 'Create item' },
          { type: 'CREATE_NODE', ref: 'b', title: 'Items UI', description: 'Render list' },
          { type: 'CREATE_EDGE', sourceRef: 'a', targetRef: 'b' },
        ],
      },
      {
        id: 'prop-reject',
        projectId,
        title: 'Unwanted Scope',
        proposedBy: 'other-agent',
        createdAt: Date.now(),
        status: 'pending',
        operations: [{ type: 'CREATE_NODE', title: 'No Thanks' }],
      },
    ];
    fs.writeFileSync(storePath, JSON.stringify(raw, null, 2), 'utf8');

    const canvasBefore = await request(app).get(`/api/v1/workspace/projects/${projectId}/canvas`);
    expect(canvasBefore.body.proposals).toHaveLength(2);
    expect(canvasBefore.body.nodes).toHaveLength(0);

    const rejected = await request(app)
      .post(`/api/v1/workspace/projects/${projectId}/proposals/prop-reject/review`)
      .send({ decision: 'reject', reviewNote: 'Skip for now' });
    expect(rejected.status).toBe(200);
    expect(rejected.body.proposal.status).toBe('rejected');
    expect(rejected.body.nodes).toHaveLength(0);

    const approved = await request(app)
      .post(`/api/v1/workspace/projects/${projectId}/proposals/prop-approve/review`)
      .send({ decision: 'approve' });
    expect(approved.status).toBe(200);
    expect(approved.body.proposal.status).toBe('approved');
    expect(approved.body.nodes).toHaveLength(2);
    expect(approved.body.edges).toHaveLength(1);
    expect(approved.body.edges[0].sourceHandle).toBe('bottom');
    expect(approved.body.edges[0].targetHandle).toBe('top');
  });

  it('supports Mission Control endpoints, autopilot pause, SQLite commands/activity, groups, and hybrid workspace switching', async () => {
    const app = createApp();
    const repoDir = path.join(tmpDir, 'repo-workspace');
    const switched = await request(app)
      .post('/api/v1/workspace/workspaces/switch')
      .send({ workspacePath: repoDir });
    expect(switched.status).toBe(200);
    expect(switched.body.storePath).toBe(path.join(repoDir, '.cognicraft', 'plan.json'));

    const created = await request(app)
      .post('/api/v1/workspace/projects')
      .send({ name: 'Mission Control API Test' });
    expect(created.status).toBe(201);
    const projectId = created.body.project.id;

    // Verify hybrid files exist and workspace registered
    expect(fs.existsSync(path.join(repoDir, '.cognicraft', '.gitignore'))).toBe(true);
    expect(fs.existsSync(path.join(repoDir, '.cognicraft', 'runtime.local.json'))).toBe(true);

    const workspacesRes = await request(app).get('/api/v1/workspace/workspaces');
    expect(workspacesRes.status).toBe(200);
    expect(workspacesRes.body.workspaces).toHaveLength(1);
    expect(workspacesRes.body.workspaces[0].workspacePath).toBe(path.resolve(repoDir));

    // Save canvas with groups and claim (claim must be stripped from plan.json)
    const saved = await request(app)
      .put(`/api/v1/workspace/projects/${projectId}/canvas`)
      .send({
        nodes: [
          {
            id: 'n1',
            x: 40,
            y: 40,
            title: 'Spec',
            description: 'Done spec',
            status: 'Done',
            claim: { agentId: 'worker-a', claimedAt: Date.now(), expiresAt: Date.now() + 60_000 },
          },
          { id: 'n2', x: 40, y: 200, title: 'Build', description: 'Next', status: 'To Do', groupId: 'g1' },
        ],
        edges: [{ id: 'e1', sourceId: 'n1', targetId: 'n2' }],
        groups: [{ id: 'g1', title: 'Epic 1', nodeIds: ['n2'], color: '#3B82F6' }],
      });
    expect(saved.status).toBe(200);
    expect(saved.body.project.groupCount).toBe(1);

    const planJson = JSON.parse(fs.readFileSync(path.join(repoDir, '.cognicraft', 'plan.json'), 'utf8'));
    expect(planJson.projects[0].nodes.every((n: any) => n.claim === undefined)).toBe(true);

    const canvasRes = await request(app).get(`/api/v1/workspace/projects/${projectId}/canvas`);
    expect(canvasRes.body.groups).toHaveLength(1);
    expect(canvasRes.body.nodes.find((n: any) => n.id === 'n1').claim.agentId).toBe('worker-a');

    // Autopilot toggle
    const paused = await request(app)
      .post(`/api/v1/workspace/projects/${projectId}/autopilot`)
      .send({ state: 'paused', reason: 'Manual review' });
    expect(paused.status).toBe(200);
    expect(paused.body.autopilotState).toBe('paused');

    // Command queue (resume_autopilot also updates state)
    const cmdRes = await request(app)
      .post(`/api/v1/workspace/projects/${projectId}/commands`)
      .send({ type: 'resume_autopilot', issuedBy: 'human' });
    expect(cmdRes.status).toBe(201);
    expect(cmdRes.body.command.status).toBe('pending');

    // Activity log
    const actRes = await request(app)
      .post(`/api/v1/workspace/projects/${projectId}/activity`)
      .send({ actor: 'human', message: 'Checked wave 2', type: 'custom' });
    expect(actRes.status).toBe(201);

    // Mission state endpoint
    const missionRes = await request(app).get(`/api/v1/workspace/projects/${projectId}/mission`);
    expect(missionRes.status).toBe(200);
    expect(missionRes.body.autopilotState).toBe('running');
    expect(missionRes.body.waves).toHaveLength(2);
    expect(missionRes.body.currentWave).toBe(2);
    expect(missionRes.body.groups).toHaveLength(1);
    expect(missionRes.body.commands).toHaveLength(1);
    expect(missionRes.body.recentActivity.length).toBeGreaterThanOrEqual(3);
  });
});
