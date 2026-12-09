# Gloamward

> **Watch context before it disappears.**

Gloamward is a local-first, privacy-preserving monorepo for monitoring AI context bloat, attachment overhead, and quota burn across browser AI interfaces and local CLI tools.

## Architecture

- **`packages/extension`** — Cross-browser Manifest V3 extension for Google Chrome and Microsoft Edge (`chrome://extensions` / `edge://extensions`).
- **`packages/mcp-server`** — Local Model Context Protocol (MCP) server (`stdio` transport) with a Native Messaging host (`com.gloamward.bridge`) and localhost WebSocket bridge (`ws://127.0.0.1:49152`).

## Key Capabilities

- **Top-Layer Glassmorphism HUD:** Mounts inside `popover="manual"` + closed Shadow DOM (`42px × 42px` draggable circular glass trigger with emerald/amber/crimson progress ring → `85mm × 55mm` viewport-clamped panel with explicit `×` close button).
- **Per-Platform & Per-Thread Isolation:** Namespaces telemetry by `${platform}:${conversationId}` and isolates Day/Week/Month quota buckets per platform (`chatgpt`, `claude`, `gemini`, `perplexity`, `aistudio`).
- **Calibrated BPE + Model/Effort Weighting:** Estimates prose, code, turn overhead, attachments, live composer text, and hidden reasoning/thinking tokens with one-click Model & Effort (`Low`/`Med`/`High`/`Max`) overrides.
- **Concurrent Multi-Tab Monitoring & Desktop Alerts:** Tracks background AI tabs while hidden, displays a side-by-side **Live Tabs** strip, and fires `chrome.notifications` when a background tab finishes generating or crosses 85% capacity.

## Local Quickstart

```powershell
npm install
npm run build
npm test
```

### Load in Chrome / Edge
1. Open `chrome://extensions` or `edge://extensions` and enable **Developer mode**.
2. Click **Load unpacked** and select `<path-to-gloamward>/packages/extension/dist`.
3. Open the Gloamward popup, click **Copy Extension ID**, and register the Native Messaging host:
   ```powershell
   npm run install-native-host -- --chrome-id <YOUR_EXTENSION_ID>
   ```

### Connect MCP Server (Antigravity / Claude Desktop)
```json
{
  "mcpServers": {
    "gloamward": {
      "command": "node",
      "args": ["<path-to-gloamward>/packages/mcp-server/dist/index.js"]
    }
  }
}
```
