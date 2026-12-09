#!/usr/bin/env node
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { startWsBridge } from './bridge.js';
import { createGloamwardServer } from './server.js';

async function main() {
  const bridge = await startWsBridge();
  const server = createGloamwardServer();
  const transport = new StdioServerTransport();
  await server.connect(transport);

  const shutdown = async () => {
    await bridge.close();
    process.exit(0);
  };

  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}

main().catch((err) => {
  console.error('Gloamward MCP server error:', err);
  process.exit(1);
});
