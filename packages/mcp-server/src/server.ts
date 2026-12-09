import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import {
  checkContextHealth,
  getUsageSummary,
  loadTelemetry,
  recordUsage,
  setQuotaLimits,
} from './telemetry.js';

export function createGloamwardServer(): McpServer {
  const server = new McpServer({
    name: 'gloamward-mcp',
    version: '1.0.0',
  });

  server.tool(
    'gloamward_get_usage_summary',
    'Returns Day, Week, and Month token & attachment usage across Chrome/Edge AI tabs and CLI sessions.',
    {
      platform: z.string().optional().describe('Optional platform filter (e.g., chatgpt, claude, gemini, cli)'),
    },
    async ({ platform }) => {
      const summary = getUsageSummary(platform);
      return {
        content: [{ type: 'text', text: JSON.stringify(summary, null, 2) }],
      };
    }
  );

  server.tool(
    'gloamward_check_context_health',
    'Checks current token count and file/audio/folder uploads against context bloat thresholds and returns actionable warnings.',
    {
      currentTokens: z.number().min(0).describe('Current estimated tokens in the conversation'),
      contextCap: z.number().min(1000).optional().describe('Model context window cap (default 128000)'),
      filesCount: z.number().min(0).optional().describe('Number of uploaded files'),
      audioCount: z.number().min(0).optional().describe('Number of uploaded audio clips'),
      foldersCount: z.number().min(0).optional().describe('Number of uploaded folders'),
      platform: z.string().optional().describe('AI platform name'),
    },
    async (args) => {
      const health = checkContextHealth(args);
      return {
        content: [{ type: 'text', text: JSON.stringify(health, null, 2) }],
      };
    }
  );

  server.tool(
    'gloamward_log_cli_usage',
    'Records token and file/audio/folder usage from CLI tools or test scripts into ~/.gloamward/telemetry.json.',
    {
      platform: z.string().describe('Tool or model name (e.g., gemini-cli, claude-code, codex)'),
      sessionId: z.string().describe('Unique session identifier'),
      tokensDelta: z.number().min(0).describe('Tokens consumed in this step'),
      model: z.string().optional().describe('Model identifier'),
      filesCount: z.number().min(0).optional().default(0),
      audioCount: z.number().min(0).optional().default(0),
      foldersCount: z.number().min(0).optional().default(0),
    },
    async (args) => {
      const state = recordUsage({
        source: 'cli',
        platform: args.platform,
        sessionId: args.sessionId,
        model: args.model,
        tokensDelta: args.tokensDelta,
        filesCount: args.filesCount,
        audioCount: args.audioCount,
        foldersCount: args.foldersCount,
      });
      return {
        content: [
          {
            type: 'text',
            text: JSON.stringify(
              {
                recorded: true,
                updatedAt: state.updatedAt,
                totalEvents: state.events.length,
              },
              null,
              2
            ),
          },
        ],
      };
    }
  );

  server.tool(
    'gloamward_set_quota_limits',
    'Updates custom daily, weekly, monthly token limits and context thresholds per AI tool or globally.',
    {
      platform: z.string().optional().describe('Platform name or "default" for global limits'),
      dayTokens: z.number().min(1000).optional(),
      weekTokens: z.number().min(1000).optional(),
      monthTokens: z.number().min(1000).optional(),
      contextWarningPct: z.number().min(10).max(99).optional(),
      contextCriticalPct: z.number().min(20).max(100).optional(),
    },
    async (args) => {
      const state = setQuotaLimits(args);
      return {
        content: [
          {
            type: 'text',
            text: JSON.stringify(
              {
                updated: true,
                defaultLimits: state.defaultLimits,
                toolLimits: state.toolLimits,
              },
              null,
              2
            ),
          },
        ],
      };
    }
  );

  server.resource('gloamward-live-telemetry', 'gloamward://telemetry/live', async (uri) => {
    const state = loadTelemetry();
    return {
      contents: [
        {
          uri: uri.href,
          mimeType: 'application/json',
          text: JSON.stringify(state, null, 2),
        },
      ],
    };
  });

  return server;
}
