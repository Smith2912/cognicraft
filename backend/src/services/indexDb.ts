import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { config } from '../config/env.js';

export interface IndexWorkspaceRegistration {
  id: string;
  workspacePath: string;
  storePath: string;
  name: string;
  lastOpenedAt: number;
}

export interface IndexActivityEvent {
  id: string;
  projectId: string;
  type: string;
  actor: string;
  message: string;
  nodeId?: string;
  metadata?: Record<string, any>;
  createdAt: number;
}

export interface IndexUiCommand {
  id: string;
  projectId: string;
  type: string;
  nodeId?: string;
  payload?: Record<string, any>;
  issuedBy: string;
  status: 'pending' | 'acked';
  createdAt: number;
  ackedAt?: number;
  ackedBy?: string;
  note?: string;
}

export const resolveIndexDbPath = (override?: string): string => {
  if (override && override.trim().length > 0) {
    return path.resolve(override.trim());
  }
  const envOverride = process.env.COGNICRAFT_INDEX_DB || config.COGNICRAFT_INDEX_DB;
  if (envOverride && envOverride.trim().length > 0) {
    return path.resolve(envOverride.trim());
  }
  return path.join(os.homedir(), '.cognicraft', 'index.db');
};

const parseJsonObject = (raw: unknown): Record<string, any> | undefined => {
  if (typeof raw !== 'string' || !raw.trim()) return undefined;
  try {
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? (parsed as Record<string, any>) : undefined;
  } catch {
    return undefined;
  }
};

const mapWorkspaceRow = (row: Record<string, unknown>): IndexWorkspaceRegistration => ({
  id: String(row.id ?? ''),
  workspacePath: String(row.workspace_path ?? ''),
  storePath: String(row.store_path ?? ''),
  name: String(row.name ?? ''),
  lastOpenedAt: Number(row.last_opened_at ?? 0),
});

const mapActivityRow = (row: Record<string, unknown>): IndexActivityEvent => ({
  id: String(row.id ?? ''),
  projectId: String(row.project_id ?? ''),
  type: String(row.type ?? 'custom'),
  actor: String(row.actor ?? 'system'),
  message: String(row.message ?? ''),
  nodeId: row.node_id ? String(row.node_id) : undefined,
  metadata: parseJsonObject(row.metadata_json),
  createdAt: Number(row.created_at ?? 0),
});

const mapCommandRow = (row: Record<string, unknown>): IndexUiCommand => ({
  id: String(row.id ?? ''),
  projectId: String(row.project_id ?? ''),
  type: String(row.type ?? 'custom'),
  nodeId: row.node_id ? String(row.node_id) : undefined,
  payload: parseJsonObject(row.payload_json),
  issuedBy: String(row.issued_by ?? 'ui'),
  status: row.status === 'acked' ? 'acked' : 'pending',
  createdAt: Number(row.created_at ?? 0),
  ackedAt: row.acked_at !== null && row.acked_at !== undefined ? Number(row.acked_at) : undefined,
  ackedBy: row.acked_by ? String(row.acked_by) : undefined,
  note: row.note ? String(row.note) : undefined,
});

export class CogniCraftIndexDb {
  public readonly dbPath: string;
  private readonly db: DatabaseSync;

  constructor(dbPath?: string) {
    this.dbPath = resolveIndexDbPath(dbPath);
    fs.mkdirSync(path.dirname(this.dbPath), { recursive: true });
    this.db = new DatabaseSync(this.dbPath);
    this.db.exec(`
      PRAGMA journal_mode = WAL;
      PRAGMA busy_timeout = 3000;
      PRAGMA foreign_keys = ON;

      CREATE TABLE IF NOT EXISTS workspaces (
        id TEXT PRIMARY KEY,
        workspace_path TEXT NOT NULL UNIQUE,
        store_path TEXT NOT NULL,
        name TEXT NOT NULL,
        last_opened_at INTEGER NOT NULL
      );

      CREATE TABLE IF NOT EXISTS activity_events (
        id TEXT PRIMARY KEY,
        project_id TEXT NOT NULL,
        type TEXT NOT NULL,
        actor TEXT NOT NULL,
        message TEXT NOT NULL,
        node_id TEXT,
        metadata_json TEXT,
        created_at INTEGER NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_activity_project_created
        ON activity_events (project_id, created_at DESC);

      CREATE TABLE IF NOT EXISTS ui_commands (
        id TEXT PRIMARY KEY,
        project_id TEXT NOT NULL,
        type TEXT NOT NULL,
        node_id TEXT,
        payload_json TEXT,
        issued_by TEXT NOT NULL,
        status TEXT NOT NULL,
        created_at INTEGER NOT NULL,
        acked_at INTEGER,
        acked_by TEXT,
        note TEXT
      );

      CREATE INDEX IF NOT EXISTS idx_commands_project_status_created
        ON ui_commands (project_id, status, created_at ASC);
    `);
  }

  public registerWorkspace(input: {
    workspacePath: string;
    storePath: string;
    name: string;
    lastOpenedAt?: number;
  }): IndexWorkspaceRegistration {
    const workspacePath = path.resolve(input.workspacePath);
    const storePath = path.resolve(input.storePath);
    const name = input.name.trim() || path.basename(workspacePath);
    const lastOpenedAt = input.lastOpenedAt ?? Date.now();
    const candidateId = crypto.randomUUID();

    this.db
      .prepare(
        `INSERT INTO workspaces (id, workspace_path, store_path, name, last_opened_at)
         VALUES (?, ?, ?, ?, ?)
         ON CONFLICT(workspace_path) DO UPDATE SET
           store_path = excluded.store_path,
           name = excluded.name,
           last_opened_at = excluded.last_opened_at`
      )
      .run(candidateId, workspacePath, storePath, name, lastOpenedAt);

    const row = this.db
      .prepare('SELECT * FROM workspaces WHERE workspace_path = ?')
      .get(workspacePath) as Record<string, unknown> | undefined;
    if (!row) {
      throw new Error(`Failed to register workspace: ${workspacePath}`);
    }
    return mapWorkspaceRow(row);
  }

  public listWorkspaces(): IndexWorkspaceRegistration[] {
    const rows = this.db
      .prepare('SELECT * FROM workspaces ORDER BY last_opened_at DESC')
      .all() as Array<Record<string, unknown>>;
    return rows.map(mapWorkspaceRow);
  }

  public removeWorkspace(workspacePathOrId: string): boolean {
    const target = workspacePathOrId.trim();
    if (!target) return false;
    const resolved = path.resolve(target);
    const result = this.db
      .prepare('DELETE FROM workspaces WHERE id = ? OR workspace_path = ? OR workspace_path = ?')
      .run(target, target, resolved);
    return Number(result.changes) > 0;
  }

  public logActivity(input: {
    projectId: string;
    type: string;
    actor: string;
    message: string;
    nodeId?: string;
    metadata?: Record<string, any>;
    createdAt?: number;
  }): IndexActivityEvent {
    const id = crypto.randomUUID();
    const createdAt = input.createdAt ?? Date.now();
    const type = input.type.trim() || 'custom';
    const actor = input.actor.trim() || 'system';
    const message = input.message.trim();
    const nodeId = input.nodeId?.trim() || undefined;
    const metadataJson = input.metadata ? JSON.stringify(input.metadata) : null;

    this.db
      .prepare(
        `INSERT INTO activity_events (id, project_id, type, actor, message, node_id, metadata_json, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(id, input.projectId, type, actor, message, nodeId ?? null, metadataJson, createdAt);

    return {
      id,
      projectId: input.projectId,
      type,
      actor,
      message,
      nodeId,
      metadata: input.metadata,
      createdAt,
    };
  }

  public listActivity(
    projectId: string,
    options: { limit?: number; since?: number } = {}
  ): IndexActivityEvent[] {
    const limit = Math.max(1, Math.min(500, Math.floor(options.limit ?? 50)));
    const rows =
      typeof options.since === 'number'
        ? (this.db
            .prepare(
              `SELECT * FROM activity_events
               WHERE project_id = ? AND created_at >= ?
               ORDER BY created_at DESC
               LIMIT ?`
            )
            .all(projectId, options.since, limit) as Array<Record<string, unknown>>)
        : (this.db
            .prepare(
              `SELECT * FROM activity_events
               WHERE project_id = ?
               ORDER BY created_at DESC
               LIMIT ?`
            )
            .all(projectId, limit) as Array<Record<string, unknown>>);

    return rows.map(mapActivityRow);
  }

  public enqueueCommand(input: {
    projectId: string;
    type: string;
    nodeId?: string;
    payload?: Record<string, any>;
    issuedBy?: string;
    createdAt?: number;
  }): IndexUiCommand {
    const id = crypto.randomUUID();
    const createdAt = input.createdAt ?? Date.now();
    const type = input.type.trim() || 'custom';
    const nodeId = input.nodeId?.trim() || undefined;
    const issuedBy = input.issuedBy?.trim() || 'ui';
    const payloadJson = input.payload ? JSON.stringify(input.payload) : null;

    this.db
      .prepare(
        `INSERT INTO ui_commands (id, project_id, type, node_id, payload_json, issued_by, status, created_at)
         VALUES (?, ?, ?, ?, ?, ?, 'pending', ?)`
      )
      .run(id, input.projectId, type, nodeId ?? null, payloadJson, issuedBy, createdAt);

    return {
      id,
      projectId: input.projectId,
      type,
      nodeId,
      payload: input.payload,
      issuedBy,
      status: 'pending',
      createdAt,
    };
  }

  public pollCommands(
    projectId: string,
    options: { status?: 'pending' | 'acked' | 'all'; limit?: number } = {}
  ): IndexUiCommand[] {
    const status = options.status ?? 'pending';
    const limit = Math.max(1, Math.min(200, Math.floor(options.limit ?? 50)));
    const rows =
      status === 'all'
        ? (this.db
            .prepare(
              `SELECT * FROM ui_commands
               WHERE project_id = ?
               ORDER BY created_at ASC
               LIMIT ?`
            )
            .all(projectId, limit) as Array<Record<string, unknown>>)
        : (this.db
            .prepare(
              `SELECT * FROM ui_commands
               WHERE project_id = ? AND status = ?
               ORDER BY created_at ASC
               LIMIT ?`
            )
            .all(projectId, status, limit) as Array<Record<string, unknown>>);

    return rows.map(mapCommandRow);
  }

  public ackCommand(
    commandId: string,
    input: { ackedBy?: string; note?: string; projectId?: string } = {}
  ): IndexUiCommand | null {
    const existing = input.projectId
      ? (this.db
          .prepare('SELECT * FROM ui_commands WHERE id = ? AND project_id = ?')
          .get(commandId, input.projectId) as Record<string, unknown> | undefined)
      : (this.db.prepare('SELECT * FROM ui_commands WHERE id = ?').get(commandId) as
          | Record<string, unknown>
          | undefined);
    if (!existing) return null;

    const ackedAt = Date.now();
    const ackedBy = input.ackedBy?.trim() || 'agent';
    const note = input.note?.trim() || null;

    this.db
      .prepare(
        `UPDATE ui_commands
         SET status = 'acked', acked_at = ?, acked_by = ?, note = COALESCE(?, note)
         WHERE id = ?`
      )
      .run(ackedAt, ackedBy, note, commandId);

    const updated = this.db.prepare('SELECT * FROM ui_commands WHERE id = ?').get(commandId) as
      | Record<string, unknown>
      | undefined;
    return updated ? mapCommandRow(updated) : null;
  }

  public close(): void {
    this.db.close();
  }
}

export const withIndexDb = <T>(fn: (db: CogniCraftIndexDb) => T, dbPath?: string): T => {
  const db = new CogniCraftIndexDb(dbPath);
  try {
    return fn(db);
  } finally {
    db.close();
  }
};
