import assert from 'node:assert/strict';
import test from 'node:test';
import { JSDOM } from 'jsdom';
import esbuild from 'esbuild';

async function loadModule(entry) {
  const res = await esbuild.build({
    entryPoints: [entry],
    bundle: true,
    write: false,
    format: 'esm',
    platform: 'neutral',
  });
  const code = res.outputFiles[0].text;
  return import(`data:text/javascript;base64,${Buffer.from(code).toString('base64')}`);
}

test('ChatGPT vs. Claude telemetry isolation and sessionKey namespacing', async () => {
  const { scanDocument } = await loadModule('src/detectors.ts');

  const gptDom = new JSDOM(`
    <!DOCTYPE html>
    <html><body>
      <div data-message-author-role="user">${'a'.repeat(360)}</div>
    </body></html>
  `);
  const gptScan = scanDocument(gptDom.window.document, 'chatgpt.com', '/c/thread-123');
  assert.equal(gptScan.platform, 'chatgpt');
  assert.equal(gptScan.conversationId, 'thread-123');
  assert.equal(gptScan.sessionKey, 'chatgpt:thread-123');

  const claudeDom = new JSDOM(`
    <!DOCTYPE html>
    <html><body>
      <div data-testid="user-message">${'b'.repeat(720)}</div>
    </body></html>
  `);
  const claudeScan = scanDocument(claudeDom.window.document, 'claude.ai', '/chat/claude-999');
  assert.equal(claudeScan.platform, 'claude');
  assert.equal(claudeScan.conversationId, 'claude-999');
  assert.equal(claudeScan.sessionKey, 'claude:claude-999');
  assert.notEqual(gptScan.sessionKey, claudeScan.sessionKey);
});

test('accurate token/attachment headroom calculation and exhaustion banner snapping', async () => {
  const { scanDocument } = await loadModule('src/detectors.ts');
  const dom = new JSDOM(`
    <!DOCTYPE html>
    <html><body>
      <div data-message-author-role="user">Hello <pre><code>const x = 1;</code></pre></div>
      <textarea id="prompt-textarea">${'draft '.repeat(60)}</textarea>
      <div data-testid="attachment-1">spec.pdf</div>
      <div data-testid="attachment-2">voice-note.mp3</div>
      <div data-testid="attachment-3">src-folder directory</div>
      <div>You've reached your usage limit for GPT-4o.</div>
    </body></html>
  `);

  const result = scanDocument(dom.window.document, 'chatgpt.com', '/c/abc');
  assert.equal(result.filesCount, 1);
  assert.equal(result.audioCount, 1);
  assert.equal(result.foldersCount, 1);
  assert.equal(result.rateLimitNotice, 'Platform usage limit reached');
  assert.equal(result.estimatedMessagesLeft, 0);
  assert.ok(result.currentTokens >= result.contextCap * 0.9);
});

test('GloamwardHud clamps top-edge position on expand and collapses via × button', async () => {
  const { GloamwardHud } = await loadModule('src/hud.ts');
  const dom = new JSDOM('<!DOCTYPE html><html><body></body></html>', {
    url: 'https://chatgpt.com/c/test',
  });
  globalThis.document = dom.window.document;

  const origCreate = dom.window.document.createElement.bind(dom.window.document);
  dom.window.document.createElement = (tag) => {
    const el = origCreate(tag);
    el.showPopover = () => {};
    return el;
  };

  // Start parked at the very top-right edge (top: 2px, left: 1250px)
  const hud = new GloamwardHud(
    dom.window.document,
    {
      onPositionChange: () => {},
      onSessionReset: () => {},
    },
    { left: 1250, top: 2 }
  );

  // Trigger clamps to >= 12px
  assert.ok(hud.getPosition().top >= 12);

  // Expand into 85mm x 55mm panel and verify strict viewport clamping
  hud.setExpanded(true);
  assert.equal(hud.isExpanded(), true);
  const pos = hud.getPosition();
  assert.ok(pos.top >= 12, 'Expanded panel top must be >= 12px');
  assert.ok(pos.left >= 12, 'Expanded panel left must be >= 12px');
  assert.ok(pos.left <= 1280 - 321 - 12, 'Expanded panel left must stay inside right viewport edge');

  // Collapse via × button
  const shadow = hud.shadow;
  const closeBtn = shadow.getElementById('gw-close-btn');
  assert.ok(closeBtn, 'Explicit × close button must exist');
  closeBtn.click();
  assert.equal(hud.isExpanded(), false);
});

test('Model + Effort (Low vs High) multipliers and hidden thinking tokens', async () => {
  const { computeEffectiveBurn, scanDocument } = await loadModule('src/detectors.ts');

  const lowSol = computeEffectiveBurn(1000, 'GPT-6.2 Sol', 'low', 0);
  const highAstra = computeEffectiveBurn(1000, 'GPT-6.2 Astra', 'high', 10);

  assert.equal(lowSol.multiplier, 0.7);
  assert.equal(lowSol.effectiveBurnTokens, 700);
  assert.equal(highAstra.multiplier, 7.0); // 4.0 * 1.75
  assert.equal(highAstra.hiddenThinkingTokens, 900); // 10s * 90 tok/s
  assert.equal(highAstra.effectiveBurnTokens, (1000 + 900) * 7);

  // Manual override per conversation
  const dom = new JSDOM('<!DOCTYPE html><html><body><div data-message-author-role="user">Hello</div></body></html>');
  const overridden = scanDocument(dom.window.document, 'chatgpt.com', '/c/ov-1', {
    overrideModel: 'Claude Opus',
    overrideEffort: 'max',
  });
  assert.equal(overridden.model, 'Claude Opus');
  assert.equal(overridden.effort, 'max');
  assert.equal(overridden.multiplier, 10); // 4.0 * 2.5
});

test('Live Tabs strip renders concurrent tabs and triggers onFocusTab', async () => {
  const { GloamwardHud, scanDocument } = await (async () => {
    const h = await loadModule('src/hud.ts');
    const d = await loadModule('src/detectors.ts');
    return { ...h, ...d };
  })();

  const dom = new JSDOM('<!DOCTYPE html><html><body><div data-message-author-role="user">Hi</div></body></html>');
  globalThis.document = dom.window.document;
  const origCreate = dom.window.document.createElement.bind(dom.window.document);
  dom.window.document.createElement = (tag) => {
    const el = origCreate(tag);
    el.showPopover = () => {};
    return el;
  };

  let focusedTabId = null;
  const hud = new GloamwardHud(dom.window.document, {
    onPositionChange: () => {},
    onSessionReset: () => {},
    onFocusTab: (id) => {
      focusedTabId = id;
    },
  });

  const scan = scanDocument(dom.window.document, 'chatgpt.com', '/c/1');
  hud.update(scan, undefined, [
    { tabId: 42, platformLabel: 'Gemini', model: 'Gemini Pro', effort: 'high', pct: 44, isGenerating: true },
  ]);

  const pill = hud.shadow.querySelector('.gw-tab-pill');
  assert.ok(pill, 'Live tab pill should render');
  assert.ok(pill.textContent.includes('Gemini Pro • high: 44% ⚡Gen'));
  pill.click();
  assert.equal(focusedTabId, 42);
});

test('background notifications: generation complete on inactive tab & 85% deduplication', async () => {
  const store = {};
  const createdNotifications = [];
  const clearedNotifications = [];
  const focusedWindows = [];
  const activatedTabs = [];
  let onMessageHandler = null;
  let onClickedHandler = null;

  const makeStorage = () => ({
    async get(keys) {
      const out = {};
      for (const k of keys) out[k] = store[k];
      return out;
    },
    async set(obj) {
      Object.assign(store, obj);
    },
  });

  globalThis.chrome = {
    storage: { local: makeStorage(), session: makeStorage() },
    alarms: { create: () => {}, onAlarm: { addListener: () => {} } },
    tabs: {
      onRemoved: { addListener: () => {} },
      update: async (id, opts) => {
        activatedTabs.push({ id, opts });
      },
    },
    windows: {
      update: async (id, opts) => {
        focusedWindows.push({ id, opts });
      },
    },
    runtime: {
      getURL: (p) => `chrome-extension://test-id/${p}`,
      connectNative: () => {
        throw new Error('no native host in test');
      },
      onInstalled: { addListener: () => {} },
      onMessage: {
        addListener: (fn) => {
          onMessageHandler = fn;
        },
      },
    },
    notifications: {
      create: (id, opts) => {
        createdNotifications.push({ id, opts });
      },
      clear: async (id) => {
        clearedNotifications.push(id);
      },
      onClicked: {
        addListener: (fn) => {
          onClickedHandler = fn;
        },
      },
    },
  };

  await loadModule('src/background.ts');
  assert.ok(onMessageHandler, 'onMessage listener should be registered');
  assert.ok(onClickedHandler, 'onClicked listener should be registered');

  const sendScan = (payload, active) =>
    new Promise((resolve) => {
      onMessageHandler(
        { type: 'gloamward_scan', payload },
        { tab: { id: 77, windowId: 9, active } },
        resolve
      );
    });

  // 1. Start generating on inactive tab
  await sendScan(
    {
      platform: 'gemini',
      platformLabel: 'Gemini',
      conversationId: 'conv-1',
      sessionKey: 'gemini:conv-1',
      model: 'Gemini Pro',
      currentTokens: 20000,
      effectiveBurnTokens: 20000,
      contextCap: 100000,
      isGenerating: true,
    },
    false
  );
  assert.equal(createdNotifications.length, 0);

  // 2. Finish generating on inactive tab -> fires Ready notification
  await sendScan(
    {
      platform: 'gemini',
      platformLabel: 'Gemini',
      conversationId: 'conv-1',
      sessionKey: 'gemini:conv-1',
      model: 'Gemini Pro',
      currentTokens: 25000,
      effectiveBurnTokens: 25000,
      contextCap: 100000,
      isGenerating: false,
    },
    false
  );
  assert.equal(createdNotifications.length, 1);
  assert.equal(createdNotifications[0].opts.title, 'Gloamward • Gemini Ready');
  assert.equal(createdNotifications[0].opts.iconUrl, 'chrome-extension://test-id/icons/icon128.png');

  // 3. Cross 85% threshold twice -> fires 85% warning only once
  await sendScan(
    {
      platform: 'gemini',
      platformLabel: 'Gemini',
      conversationId: 'conv-1',
      sessionKey: 'gemini:conv-1',
      model: 'Gemini Pro',
      currentTokens: 88000,
      effectiveBurnTokens: 88000,
      contextCap: 100000,
      isGenerating: false,
    },
    true
  );
  await sendScan(
    {
      platform: 'gemini',
      platformLabel: 'Gemini',
      conversationId: 'conv-1',
      sessionKey: 'gemini:conv-1',
      model: 'Gemini Pro',
      currentTokens: 92000,
      effectiveBurnTokens: 92000,
      contextCap: 100000,
      isGenerating: false,
    },
    true
  );
  assert.equal(createdNotifications.length, 2);
  assert.equal(createdNotifications[1].opts.title, 'Gloamward • 85% Limit Warning (Gemini)');

  // 4. Clicking notification focuses window, activates tab, and clears notification
  onClickedHandler(createdNotifications[0].id);
  assert.deepEqual(focusedWindows, [{ id: 9, opts: { focused: true } }]);
  assert.deepEqual(activatedTabs, [{ id: 77, opts: { active: true } }]);
  assert.deepEqual(clearedNotifications, [createdNotifications[0].id]);
});
