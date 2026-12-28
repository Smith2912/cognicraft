import { describe, it, expect, vi, beforeEach } from 'vitest';
import request from 'supertest';

process.env.NODE_ENV = 'test';
process.env.GITHUB_CLIENT_ID = '';
process.env.GITHUB_CLIENT_SECRET = '';
process.env.JWT_SECRET = 'test-jwt-secret-key-at-least-32-characters-long';
process.env.REFRESH_TOKEN_SECRET = 'test-refresh-secret-key-at-least-32-chars-long';

import app from '../src/index.js';
import { User, Project, Node, Edge } from '../src/models/index.js';
import {
  generateAccessToken,
  generateRefreshToken,
  createOAuthExchangeCode,
} from '../src/utils/auth.js';

const OWNER_ID = '00000000-0000-4000-8000-000000000010';
const EDITOR_ID = '00000000-0000-4000-8000-000000000020';
const PROJECT_ID = '00000000-0000-4000-8000-000000000100';
const NODE_ID = '00000000-0000-4000-8000-000000001000';
const NODE_ID_2 = '00000000-0000-4000-8000-000000002000';
const EDGE_ID = '00000000-0000-4000-8000-000000003000';

const ownerUser: any = {
  id: OWNER_ID,
  username: 'owner',
  subscription_tier: 'free',
  toPublicJSON() {
    return { id: OWNER_ID, username: 'owner', subscription_tier: 'free' };
  },
};

const editorUser: any = {
  id: EDITOR_ID,
  username: 'editor',
  subscription_tier: 'free',
  toPublicJSON() {
    return { id: EDITOR_ID, username: 'editor', subscription_tier: 'free' };
  },
};

const makeMockProject = (overrides: Record<string, any> = {}) => {
  const project: any = {
    id: PROJECT_ID,
    name: 'Test Project',
    owner_user_id: OWNER_ID,
    github_repo_url: 'https://github.com/owner/repo',
    team_member_usernames: ['editor'],
    team_members: [{ username: 'editor', role: 'editor' }],
    update: vi.fn(async function (this: any, updates: Record<string, any>) {
      Object.assign(this, updates);
      return this;
    }),
    destroy: vi.fn(async () => undefined),
    ...overrides,
  };
  return project;
};

describe('Backend HTTP routes', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it('GET /health returns 200 ok', async () => {
    const res = await request(app).get('/health');
    expect(res.status).toBe(200);
    expect(res.body.status).toBe('ok');
  });

  it('GET /api/v1/auth/github returns 503 when OAuth is unconfigured', async () => {
    const res = await request(app).get('/api/v1/auth/github');
    expect(res.status).toBe(503);
  });

  it('POST /api/v1/auth/exchange and POST /api/v1/auth/refresh issue valid token pairs', async () => {
    vi.spyOn(User, 'findByPk').mockResolvedValue(ownerUser);

    const code = createOAuthExchangeCode(OWNER_ID);
    const exchangeRes = await request(app).post('/api/v1/auth/exchange').send({ code });
    expect(exchangeRes.status).toBe(200);
    expect(exchangeRes.body.token).toBeTruthy();
    expect(exchangeRes.body.refresh_token).toBeTruthy();
    expect(exchangeRes.body.user.username).toBe('owner');

    // Code replay rejected
    const replayRes = await request(app).post('/api/v1/auth/exchange').send({ code });
    expect(replayRes.status).toBe(401);

    const refreshToken = generateRefreshToken(ownerUser);
    const refreshRes = await request(app).post('/api/v1/auth/refresh').send({ refresh_token: refreshToken });
    expect(refreshRes.status).toBe(200);
    expect(refreshRes.body.token).toBeTruthy();
    expect(refreshRes.body.refresh_token).toBeTruthy();
  });

  it('DELETE /api/v1/projects/:id rejects non-owner editor with 403 and deletes Edge before Node for owner', async () => {
    const project = makeMockProject();
    vi.spyOn(Project, 'findByPk').mockResolvedValue(project);
    vi.spyOn(User, 'findByPk').mockResolvedValue(editorUser);

    const editorToken = generateAccessToken(editorUser);
    const forbiddenRes = await request(app)
      .delete(`/api/v1/projects/${PROJECT_ID}`)
      .set('Authorization', `Bearer ${editorToken}`);
    expect(forbiddenRes.status).toBe(403);

    vi.spyOn(User, 'findByPk').mockResolvedValue(ownerUser);
    const order: string[] = [];
    const fakeTx = { commit: vi.fn(), rollback: vi.fn() };
    Object.defineProperty(Project, 'sequelize', {
      value: { transaction: vi.fn(async () => fakeTx) },
      configurable: true,
    });
    vi.spyOn(Edge, 'destroy').mockImplementation(async () => { order.push('edge'); return 1; });
    vi.spyOn(Node, 'destroy').mockImplementation(async () => { order.push('node'); return 1; });

    const ownerToken = generateAccessToken(ownerUser);
    const okRes = await request(app)
      .delete(`/api/v1/projects/${PROJECT_ID}`)
      .set('Authorization', `Bearer ${ownerToken}`);
    expect(okRes.status).toBe(204);
    expect(order).toEqual(['edge', 'node']);
    expect(project.destroy).toHaveBeenCalledTimes(1);
    expect(fakeTx.commit).toHaveBeenCalledTimes(1);
  });

  it('PUT /api/v1/projects/:id rejects non-owner team changes and preserves existing team when omitted', async () => {
    const project = makeMockProject();
    vi.spyOn(Project, 'findByPk').mockResolvedValue(project);
    vi.spyOn(User, 'findByPk').mockResolvedValue(editorUser);

    const editorToken = generateAccessToken(editorUser);
    const teamChangeRes = await request(app)
      .put(`/api/v1/projects/${PROJECT_ID}`)
      .set('Authorization', `Bearer ${editorToken}`)
      .send({ name: 'Renamed', team_members: [{ username: 'mallory', role: 'editor' }] });
    expect(teamChangeRes.status).toBe(403);

    const renameOnlyRes = await request(app)
      .put(`/api/v1/projects/${PROJECT_ID}`)
      .set('Authorization', `Bearer ${editorToken}`)
      .send({ name: 'Renamed Safely' });
    expect(renameOnlyRes.status).toBe(200);
    expect(project.update).toHaveBeenCalledWith({ name: 'Renamed Safely' });
    expect(project.team_members).toEqual([{ username: 'editor', role: 'editor' }]);
  });

  it('PUT /api/v1/projects/:id/canvas deletes Edge before Node and rejects non-UUID IDs', async () => {
    const project = makeMockProject();
    vi.spyOn(Project, 'findByPk').mockResolvedValue(project);
    vi.spyOn(Project, 'update').mockResolvedValue([1] as any);
    vi.spyOn(User, 'findByPk').mockResolvedValue(ownerUser);

    const ownerToken = generateAccessToken(ownerUser);

    const badUuidRes = await request(app)
      .put(`/api/v1/projects/${PROJECT_ID}/canvas`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({
        nodes: [{ id: 'node-123', title: 'Bad', x_position: 0, y_position: 0 }],
        edges: [],
      });
    expect(badUuidRes.status).toBe(400);

    const order: string[] = [];
    const fakeTx = { commit: vi.fn(), rollback: vi.fn() };
    Object.defineProperty(Node, 'sequelize', {
      value: { transaction: vi.fn(async () => fakeTx) },
      configurable: true,
    });
    vi.spyOn(Edge, 'destroy').mockImplementation(async () => { order.push('edge'); return 1; });
    vi.spyOn(Node, 'destroy').mockImplementation(async () => { order.push('node'); return 2; });
    vi.spyOn(Node, 'bulkCreate').mockResolvedValue([] as any);
    vi.spyOn(Edge, 'bulkCreate').mockResolvedValue([] as any);

    const okRes = await request(app)
      .put(`/api/v1/projects/${PROJECT_ID}/canvas`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({
        nodes: [
          { id: NODE_ID, title: 'One', x_position: 10, y_position: 20, tags: ['Backend'] },
          { id: NODE_ID_2, title: 'Two', x_position: 100, y_position: 20 },
        ],
        edges: [{ id: EDGE_ID, source_node_id: NODE_ID, target_node_id: NODE_ID_2 }],
      });
    expect(okRes.status).toBe(200);
    expect(order).toEqual(['edge', 'node']);
    expect(fakeTx.commit).toHaveBeenCalledTimes(1);
  });

  it('PUT /api/v1/projects/:id/nodes/:nodeId strips disallowed fields to prevent mass assignment', async () => {
    const project = makeMockProject();
    const mockNode: any = {
      id: NODE_ID,
      project_id: PROJECT_ID,
      title: 'Original',
      update: vi.fn(async (data: Record<string, any>) => data),
    };
    vi.spyOn(Project, 'findByPk').mockResolvedValue(project);
    vi.spyOn(User, 'findByPk').mockResolvedValue(ownerUser);
    vi.spyOn(Node, 'findOne').mockResolvedValue(mockNode);

    const ownerToken = generateAccessToken(ownerUser);
    const res = await request(app)
      .put(`/api/v1/projects/${PROJECT_ID}/nodes/${NODE_ID}`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({
        title: 'Updated',
        project_id: '99999999-9999-4999-8999-999999999999',
        id: '88888888-8888-4888-8888-888888888888',
        tags: ['Frontend'],
      });

    expect(res.status).toBe(200);
    expect(mockNode.update).toHaveBeenCalledWith({
      title: 'Updated',
      tags: ['Frontend'],
    });
  });
});
