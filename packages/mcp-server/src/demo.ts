import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { WebSocket } from 'ws';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const serverEntry = path.resolve(__dirname, 'index.js');

async function runDemo() {
  console.log('=== Gloamward Local MCP Demo & Inspector ===\n');

  const transport = new StdioClientTransport({
    command: 'node',
    args: [serverEntry],
  });

  const client = new Client({ name: 'gloamward-demo-inspector', version: '1.0.0' }, { capabilities: {} });
  await client.connect(transport);
  console.log('[1] Connected to Gloamward MCP server over stdio.\n');

  // Simulate incoming Chrome/Edge extension event over ws://127.0.0.1:49152
  await new Promise<void>((resolve) => {
    const ws = new WebSocket('ws://127.0.0.1:49152');
    ws.on('open', () => {
      ws.send(
        JSON.stringify({
          type: 'usage_update',
          payload: {
            source: 'browser',
            platform: 'chatgpt',
            sessionId: 'demo-tab-1',
            model: 'gpt-4o',
            currentTokens: 42500,
            tokensDelta: 42500,
            contextCap: 128000,
            filesCount: 3,
            audioCount: 1,
            foldersCount: 0,
            messageCount: 14,
          },
        })
      );
      setTimeout(() => {
        ws.close();
        resolve();
      }, 200);
    });
    ws.on('error', () => resolve());
  });
  console.log('[2] Simulated browser extension WebSocket event (ChatGPT: 42,500 tokens, 3 files, 1 audio).\n');

  // Call gloamward_log_cli_usage
  const logRes = await client.callTool({
    name: 'gloamward_log_cli_usage',
    arguments: {
      platform: 'gemini-cli',
      sessionId: 'cli-demo-1',
      tokensDelta: 12800,
      model: 'gemini-2.5-pro',
      filesCount: 2,
    },
  });
  console.log('[3] Tool: gloamward_log_cli_usage');
  console.log((logRes.content as Array<{ text: string }>)[0].text, '\n');

  // Call gloamward_check_context_health
  const healthRes = await client.callTool({
    name: 'gloamward_check_context_health',
    arguments: {
      currentTokens: 112000,
      contextCap: 128000,
      filesCount: 8,
      audioCount: 2,
      foldersCount: 1,
      platform: 'chatgpt',
    },
  });
  console.log('[4] Tool: gloamward_check_context_health');
  console.log((healthRes.content as Array<{ text: string }>)[0].text, '\n');

  // Call gloamward_set_quota_limits
  const quotaRes = await client.callTool({
    name: 'gloamward_set_quota_limits',
    arguments: {
      platform: 'chatgpt',
      dayTokens: 300000,
      contextWarningPct: 60,
      contextCriticalPct: 85,
    },
  });
  console.log('[5] Tool: gloamward_set_quota_limits');
  console.log((quotaRes.content as Array<{ text: string }>)[0].text, '\n');

  // Call gloamward_get_usage_summary
  const summaryRes = await client.callTool({
    name: 'gloamward_get_usage_summary',
    arguments: {},
  });
  console.log('[6] Tool: gloamward_get_usage_summary');
  console.log((summaryRes.content as Array<{ text: string }>)[0].text, '\n');

  // Read gloamward://telemetry/live
  const liveResource = await client.readResource({ uri: 'gloamward://telemetry/live' });
  const liveText = (liveResource.contents[0] as { text: string }).text;
  console.log(`[7] Resource: gloamward://telemetry/live (${liveText.length} bytes)\n`);

  console.log('=== Local mcpServers Config (Antigravity / Claude Desktop) ===');
  console.log(
    JSON.stringify(
      {
        mcpServers: {
          gloamward: {
            command: 'node',
            args: [serverEntry],
          },
        },
      },
      null,
      2
    )
  );

  await client.close();
}

runDemo().catch((err) => {
  console.error('Demo failed:', err);
  process.exit(1);
});
