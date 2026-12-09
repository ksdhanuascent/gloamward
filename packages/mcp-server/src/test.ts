import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { checkContextHealth, getUsageSummary, recordUsage, setQuotaLimits } from './telemetry.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

test('telemetry aggregation, context health, and quota limits', () => {
  const tmpFile = path.join(os.tmpdir(), `gloamward-test-${Date.now()}.json`);
  process.env.GLOAMWARD_TELEMETRY_PATH = tmpFile;

  try {
    recordUsage({
      source: 'browser',
      platform: 'claude',
      sessionId: 's1',
      tokensDelta: 15000,
      filesCount: 2,
    });
    recordUsage({
      source: 'cli',
      platform: 'gemini-cli',
      sessionId: 'c1',
      tokensDelta: 5000,
      audioCount: 1,
    });

    const summary = getUsageSummary();
    assert.equal(summary.periods.day.tokens, 20000);
    assert.equal(summary.periods.day.browserTokens, 15000);
    assert.equal(summary.periods.day.cliTokens, 5000);
    assert.equal(summary.periods.day.files, 2);
    assert.equal(summary.periods.day.audio, 1);

    const health = checkContextHealth({ currentTokens: 110000, contextCap: 128000 });
    assert.equal(health.status, 'critical');
    assert.ok(health.warnings.length >= 1);

    const updated = setQuotaLimits({ platform: 'claude', dayTokens: 500000 });
    assert.equal(updated.toolLimits.claude.dayTokens, 500000);
  } finally {
    if (fs.existsSync(tmpFile)) fs.unlinkSync(tmpFile);
    delete process.env.GLOAMWARD_TELEMETRY_PATH;
  }
});

test('MCP stdio server executes tools and resource', async () => {
  const tmpFile = path.join(os.tmpdir(), `gloamward-mcp-test-${Date.now()}.json`);
  const serverEntry = path.resolve(__dirname, 'index.js');

  const transport = new StdioClientTransport({
    command: 'node',
    args: [serverEntry],
    env: {
      ...process.env,
      GLOAMWARD_TELEMETRY_PATH: tmpFile,
      GLOAMWARD_WS_PORT: '49159',
    },
  });

  const client = new Client({ name: 'gloamward-test-client', version: '1.0.0' }, { capabilities: {} });
  await client.connect(transport);

  try {
    const res = await client.callTool({
      name: 'gloamward_log_cli_usage',
      arguments: {
        platform: 'codex',
        sessionId: 'test-1',
        tokensDelta: 4000,
      },
    });
    const parsed = JSON.parse((res.content as Array<{ text: string }>)[0].text);
    assert.equal(parsed.recorded, true);

    const summaryRes = await client.callTool({
      name: 'gloamward_get_usage_summary',
      arguments: {},
    });
    const summary = JSON.parse((summaryRes.content as Array<{ text: string }>)[0].text);
    assert.equal(summary.periods.day.tokens, 4000);

    const live = await client.readResource({ uri: 'gloamward://telemetry/live' });
    assert.ok((live.contents[0] as { text: string }).text.includes('codex'));
  } finally {
    await client.close();
    if (fs.existsSync(tmpFile)) fs.unlinkSync(tmpFile);
  }
});
