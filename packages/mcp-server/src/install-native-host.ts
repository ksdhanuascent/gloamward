import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const HOST_NAME = 'com.gloamward.bridge';

function parseArgs(argv: string[]): { chromeId?: string; edgeId?: string } {
  const result: { chromeId?: string; edgeId?: string } = {};
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--chrome-id' && argv[i + 1]) {
      result.chromeId = argv[++i].trim();
    } else if (argv[i] === '--edge-id' && argv[i + 1]) {
      result.edgeId = argv[++i].trim();
    }
  }
  return result;
}

function main(): void {
  const { chromeId, edgeId } = parseArgs(process.argv.slice(2));
  const ids = [chromeId, edgeId].filter((id): id is string => Boolean(id));

  if (ids.length === 0) {
    console.error('Usage: npm run install-native-host -- --chrome-id <EXTENSION_ID> [--edge-id <EDGE_ID>]');
    console.error('Tip: Open the Gloamward extension popup in Chrome/Edge and click "Copy Extension ID".');
    process.exit(1);
  }

  const gloamwardDir = path.join(os.homedir(), '.gloamward');
  fs.mkdirSync(gloamwardDir, { recursive: true });

  const nativeHostJs = path.resolve(__dirname, 'native-host.js');
  const batPath = path.join(gloamwardDir, 'gloamward-host.bat');
  const manifestPath = path.join(gloamwardDir, `${HOST_NAME}.json`);

  const batContent = `@echo off\r\n"${process.execPath}" "${nativeHostJs}" %*\r\n`;
  fs.writeFileSync(batPath, batContent, 'utf8');

  const manifest = {
    name: HOST_NAME,
    description: 'Gloamward local MCP & telemetry native messaging host',
    path: batPath,
    type: 'stdio',
    allowed_origins: ids.map((id) => `chrome-extension://${id}/`),
  };
  fs.writeFileSync(manifestPath, JSON.stringify(manifest, null, 2), 'utf8');

  const regKeys = [
    `HKCU\\Software\\Google\\Chrome\\NativeMessagingHosts\\${HOST_NAME}`,
    `HKCU\\Software\\Microsoft\\Edge\\NativeMessagingHosts\\${HOST_NAME}`,
  ];

  for (const key of regKeys) {
    execFileSync('reg.exe', ['add', key, '/ve', '/t', 'REG_SZ', '/d', manifestPath, '/f'], {
      stdio: 'inherit',
    });
  }

  console.log('\nGloamward Native Messaging host installed successfully!');
  console.log(`- Launcher: ${batPath}`);
  console.log(`- Manifest: ${manifestPath}`);
  console.log(`- Allowed origins: ${manifest.allowed_origins.join(', ')}`);
}

main();
