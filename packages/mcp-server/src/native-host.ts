import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { startWsBridge, type BridgeHandle } from './bridge.js';
import { loadTelemetry, recordUsage, type RecordUsageInput } from './telemetry.js';

const logDir = path.join(os.homedir(), '.gloamward');
const logPath = path.join(logDir, 'native-host.log');

function logDiagnostic(message: string): void {
  try {
    if (!fs.existsSync(logDir)) fs.mkdirSync(logDir, { recursive: true });
    fs.appendFileSync(logPath, `[${new Date().toISOString()}] ${message}\n`, 'utf8');
  } catch {
    // Ignore logging errors
  }
}

function sendNativeMessage(payload: unknown): void {
  const json = Buffer.from(JSON.stringify(payload), 'utf8');
  const header = Buffer.alloc(4);
  header.writeUInt32LE(json.length, 0);
  process.stdout.write(Buffer.concat([header, json]));
}

async function main(): Promise<void> {
  let bridge: BridgeHandle | null = null;
  try {
    bridge = await startWsBridge();
  } catch (err) {
    logDiagnostic(`WS bridge skipped: ${String(err)}`);
  }

  let buffer = Buffer.alloc(0);

  process.stdin.on('data', (chunk: Buffer) => {
    buffer = Buffer.concat([buffer, chunk]);

    while (buffer.length >= 4) {
      const msgLen = buffer.readUInt32LE(0);
      if (buffer.length < 4 + msgLen) break;

      const msgBuf = buffer.subarray(4, 4 + msgLen);
      buffer = buffer.subarray(4 + msgLen);

      try {
        const msg = JSON.parse(msgBuf.toString('utf8')) as {
          type?: string;
          payload?: RecordUsageInput;
        };

        if (msg.type === 'usage_update' && msg.payload) {
          const state = recordUsage(msg.payload);
          sendNativeMessage({ type: 'telemetry_sync', ok: true, updatedAt: state.updatedAt });
        } else if (msg.type === 'ping') {
          sendNativeMessage({ type: 'pong', ok: true, timestamp: Date.now() });
        } else if (msg.type === 'get_telemetry') {
          sendNativeMessage({ type: 'telemetry_sync', ok: true, data: loadTelemetry() });
        }
      } catch (err) {
        logDiagnostic(`Failed to process native message: ${String(err)}`);
      }
    }
  });

  const cleanup = async () => {
    if (bridge) {
      await bridge.close().catch(() => {});
    }
    process.exit(0);
  };

  process.stdin.on('end', cleanup);
  process.stdin.on('close', cleanup);
  process.on('SIGINT', cleanup);
  process.on('SIGTERM', cleanup);
}

main().catch((err) => {
  logDiagnostic(`Fatal native-host error: ${String(err)}`);
  process.exit(1);
});
