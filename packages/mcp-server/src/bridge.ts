import { WebSocketServer, WebSocket } from 'ws';
import { loadTelemetry, recordUsage, type RecordUsageInput } from './telemetry.js';

export interface BridgeHandle {
  port: number;
  close: () => Promise<void>;
}

export function startWsBridge(port = Number(process.env.GLOAMWARD_WS_PORT ?? 49152)): Promise<BridgeHandle> {
  return new Promise((resolve) => {
    const wss = new WebSocketServer({ host: '127.0.0.1', port });

    wss.on('listening', () => {
      resolve({
        port,
        close: () =>
          new Promise<void>((res) => {
            wss.close(() => res());
          }),
      });
    });

    wss.on('error', () => {
      // If port is already bound by another local instance, still resolve cleanly
      resolve({
        port,
        close: async () => {},
      });
    });

    wss.on('connection', (ws: WebSocket) => {
      ws.send(JSON.stringify({ type: 'telemetry_sync', data: loadTelemetry() }));

      ws.on('message', (raw) => {
        try {
          const msg = JSON.parse(raw.toString()) as { type: string; payload?: RecordUsageInput };
          if (msg.type === 'usage_update' && msg.payload) {
            const updated = recordUsage(msg.payload);
            const broadcast = JSON.stringify({ type: 'telemetry_sync', data: updated });
            for (const client of wss.clients) {
              if (client.readyState === WebSocket.OPEN) {
                client.send(broadcast);
              }
            }
          } else if (msg.type === 'ping') {
            ws.send(JSON.stringify({ type: 'pong', timestamp: Date.now() }));
          }
        } catch {
          // Ignore malformed frames
        }
      });
    });
  });
}
