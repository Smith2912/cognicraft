#!/usr/bin/env node
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { createCogniCraftMcpServer } from './server.js';

async function main() {
  const server = createCogniCraftMcpServer();
  const transport = new StdioServerTransport();
  await server.connect(transport);
}

main().catch((error) => {
  console.error('[cognicraft-mcp] Fatal startup error:', error);
  process.exit(1);
});
