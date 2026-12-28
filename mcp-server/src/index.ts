#!/usr/bin/env node
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { createCogniCraftMcpServer } from './server.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const isStudioReachable = (port: number): Promise<boolean> =>
  new Promise((resolve) => {
    const req = http.get(`http://127.0.0.1:${port}/health`, { timeout: 400 }, (res) => {
      res.resume();
      resolve(res.statusCode === 200);
    });
    req.on('error', () => resolve(false));
    req.on('timeout', () => {
      req.destroy();
      resolve(false);
    });
  });

const maybeAutoBootUi = async (): Promise<void> => {
  if (process.env.COGNICRAFT_AUTO_UI !== '1') return;
  const port = parseInt(process.env.COGNICRAFT_UI_PORT || '4173', 10) || 4173;
  try {
    const alreadyUp = await isStudioReachable(port);
    if (alreadyUp) return;
    const cliPath = path.resolve(__dirname, '..', '..', 'bin', 'cognicraft.mjs');
    if (!fs.existsSync(cliPath)) return;
    const child = spawn(process.execPath, [cliPath, 'up', '--no-open', '--port', String(port)], {
      detached: true,
      stdio: 'ignore',
      env: process.env,
    });
    child.unref();
  } catch (error) {
    console.error('[cognicraft-mcp] Optional auto-UI boot failed:', error);
  }
};

async function main() {
  const server = createCogniCraftMcpServer();
  const transport = new StdioServerTransport();
  await server.connect(transport);
  void maybeAutoBootUi();
}

main().catch((error) => {
  console.error('[cognicraft-mcp] Fatal startup error:', error);
  process.exit(1);
});
