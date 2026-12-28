#!/usr/bin/env node
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..');
const DEFAULT_PORT = 4173;

const parseArgs = (argv) => {
  const args = argv.slice(2);
  const command = args[0] && !args[0].startsWith('-') ? args[0] : 'up';
  let port = DEFAULT_PORT;
  let noOpen = false;
  const positional = [];

  for (let i = command === args[0] ? 1 : 0; i < args.length; i += 1) {
    const token = args[i];
    if (token === '--no-open') {
      noOpen = true;
    } else if (token === '--port' && args[i + 1]) {
      const parsed = parseInt(args[i + 1], 10);
      if (Number.isFinite(parsed) && parsed > 0 && parsed < 65536) {
        port = parsed;
      }
      i += 1;
    } else if (token.startsWith('--port=')) {
      const parsed = parseInt(token.slice('--port='.length), 10);
      if (Number.isFinite(parsed) && parsed > 0 && parsed < 65536) {
        port = parsed;
      }
    } else if (token === '--help' || token === '-h') {
      return { command: 'help', port, noOpen, positional };
    } else if (!token.startsWith('-')) {
      positional.push(token);
    }
  }

  return { command, port, noOpen, positional };
};

const fetchJson = (url) =>
  new Promise((resolve, reject) => {
    const req = http.get(url, { timeout: 1500 }, (res) => {
      let body = '';
      res.on('data', (chunk) => {
        body += chunk;
      });
      res.on('end', () => {
        try {
          resolve({ status: res.statusCode || 0, data: JSON.parse(body) });
        } catch {
          resolve({ status: res.statusCode || 0, data: body });
        }
      });
    });
    req.on('error', reject);
    req.on('timeout', () => {
      req.destroy(new Error('timeout'));
    });
  });

const openBrowser = (url) => {
  try {
    if (process.platform === 'win32') {
      spawn('cmd.exe', ['/c', 'start', '', url], { detached: true, stdio: 'ignore' }).unref();
    } else if (process.platform === 'darwin') {
      spawn('open', [url], { detached: true, stdio: 'ignore' }).unref();
    } else {
      spawn('xdg-open', [url], { detached: true, stdio: 'ignore' }).unref();
    }
  } catch {
    // non-fatal
  }
};

const resolveIndexDbPath = () => {
  if (process.env.COGNICRAFT_INDEX_DB && process.env.COGNICRAFT_INDEX_DB.trim()) {
    return path.resolve(process.env.COGNICRAFT_INDEX_DB.trim());
  }
  return path.join(os.homedir(), '.cognicraft', 'index.db');
};

const printHelp = () => {
  console.log(`CogniCraft Studio CLI

Usage:
  cognicraft up [repo-path] [--port 4173] [--no-open]   Start single-port Studio UI + API + WS
  cognicraft status [--port 4173]                       Check running Studio server status
  cognicraft workspaces                                 List registered repo workspaces
`);
};

const runWorkspaces = () => {
  const dbPath = resolveIndexDbPath();
  if (!fs.existsSync(dbPath)) {
    console.log(JSON.stringify({ indexDbPath: dbPath, workspaces: [] }, null, 2));
    return;
  }
  const db = new DatabaseSync(dbPath, { readOnly: true });
  try {
    const rows = db
      .prepare('SELECT id, workspace_path, store_path, name, last_opened_at FROM workspaces ORDER BY last_opened_at DESC')
      .all();
    console.log(
      JSON.stringify(
        {
          indexDbPath: dbPath,
          workspaces: rows.map((row) => ({
            id: row.id,
            workspacePath: row.workspace_path,
            storePath: row.store_path,
            name: row.name,
            lastOpenedAt: row.last_opened_at,
          })),
        },
        null,
        2
      )
    );
  } catch {
    console.log(JSON.stringify({ indexDbPath: dbPath, workspaces: [] }, null, 2));
  } finally {
    db.close();
  }
};

const runStatus = async (port) => {
  try {
    const [health, status] = await Promise.all([
      fetchJson(`http://127.0.0.1:${port}/health`),
      fetchJson(`http://127.0.0.1:${port}/api/v1/workspace/status`),
    ]);
    console.log(
      JSON.stringify(
        {
          running: health.status === 200,
          url: `http://localhost:${port}`,
          health: health.data,
          workspace: status.data,
        },
        null,
        2
      )
    );
    if (health.status !== 200) {
      process.exitCode = 1;
    }
  } catch (err) {
    console.log(
      JSON.stringify(
        {
          running: false,
          url: `http://localhost:${port}`,
          error: err instanceof Error ? err.message : String(err),
        },
        null,
        2
      )
    );
    process.exitCode = 1;
  }
};

const runUp = async (port, noOpen, positional) => {
  const url = `http://localhost:${port}`;
  try {
    const existing = await fetchJson(`http://127.0.0.1:${port}/health`);
    if (existing.status === 200) {
      console.log(`[cognicraft] Studio is already running at ${url}`);
      if (!noOpen) openBrowser(url);
      return;
    }
  } catch {
    // not running yet
  }

  const backendEntry = path.join(ROOT_DIR, 'backend', 'dist', 'index.js');
  const distDir = path.join(ROOT_DIR, 'dist');
  const indexHtml = path.join(distDir, 'index.html');

  if (!fs.existsSync(backendEntry)) {
    console.error(`[cognicraft] Missing backend build at ${backendEntry}. Run: cd backend && npm run build`);
    process.exit(1);
  }
  if (!fs.existsSync(indexHtml)) {
    console.error(`[cognicraft] Missing frontend build at ${indexHtml}. Run: npm run build`);
    process.exit(1);
  }

  let storePath = process.env.COGNICRAFT_STORE_PATH || '';
  if (positional[0]) {
    storePath = path.join(path.resolve(positional[0]), '.cognicraft', 'plan.json');
  } else if (!storePath) {
    const localPlan = path.join(process.cwd(), '.cognicraft', 'plan.json');
    if (fs.existsSync(localPlan)) {
      storePath = localPlan;
    }
  }

  const env = {
    ...process.env,
    NODE_ENV: process.env.NODE_ENV || 'development',
    PORT: String(port),
    FRONTEND_URL: process.env.FRONTEND_URL || url,
    COGNICRAFT_LOCAL_WORKSPACE: 'true',
    COGNICRAFT_SERVE_UI: 'true',
    COGNICRAFT_DIST_DIR: distDir,
  };
  if (storePath) {
    env.COGNICRAFT_STORE_PATH = storePath;
  }

  console.log(`[cognicraft] Starting Studio at ${url}`);
  if (storePath) {
    console.log(`[cognicraft] Store: ${storePath}`);
  }

  const child = spawn(process.execPath, [backendEntry], {
    cwd: path.join(ROOT_DIR, 'backend'),
    env,
    stdio: 'inherit',
  });

  if (!noOpen) {
    setTimeout(() => {
      openBrowser(url);
    }, 1000).unref();
  }

  const forwardSignal = (signal) => {
    if (!child.killed) {
      child.kill(signal);
    }
  };
  process.on('SIGINT', () => forwardSignal('SIGINT'));
  process.on('SIGTERM', () => forwardSignal('SIGTERM'));

  child.on('exit', (code) => {
    process.exit(code ?? 0);
  });
};

const main = async () => {
  const { command, port, noOpen, positional } = parseArgs(process.argv);
  switch (command) {
    case 'up':
      await runUp(port, noOpen, positional);
      break;
    case 'status':
      await runStatus(port);
      break;
    case 'workspaces':
      runWorkspaces();
      break;
    case 'help':
      printHelp();
      break;
    default:
      console.error(`[cognicraft] Unknown command: ${command}`);
      printHelp();
      process.exit(1);
  }
};

main().catch((err) => {
  console.error('[cognicraft] Error:', err);
  process.exit(1);
});
