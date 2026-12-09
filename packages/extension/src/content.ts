import { detectPlatform, getTranscriptContainer, scanDocument, type EffortLevel } from './detectors';
import { GloamwardHud, type ActiveTabSummary, type HudPosition } from './hud';

const FOREGROUND_SCAN_MS = 800;
const BACKGROUND_SCAN_MS = 1500;
const fallbackTabId = `tab-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;

let hud: GloamwardHud | null = null;
let lastScanAt = 0;
let pendingScan = false;
let tokenBaseline = 0;
let lastPathname = location.pathname;
let sessionOverrides: Record<string, { model?: string; effort?: EffortLevel }> = {};

function scheduleScan(): void {
  if (pendingScan) return;
  const interval = document.visibilityState === 'hidden' ? BACKGROUND_SCAN_MS : FOREGROUND_SCAN_MS;
  const elapsed = Date.now() - lastScanAt;
  const delay = Math.max(0, interval - elapsed);
  pendingScan = true;

  const run = () => {
    pendingScan = false;
    lastScanAt = Date.now();
    performScan();
  };

  setTimeout(() => {
    if (document.visibilityState === 'visible' && typeof requestIdleCallback === 'function') {
      requestIdleCallback(run, { timeout: 500 });
    } else {
      run();
    }
  }, delay);
}

function handleNavigationChange(): void {
  if (location.pathname !== lastPathname) {
    lastPathname = location.pathname;
    tokenBaseline = 0;
    hud?.resetDisplay();
  }
  hud?.ensureTopLayer();
  performScan();
}

function performScan(): void {
  if (!hud) return;
  if (!hud.isMounted(document)) {
    document.documentElement.appendChild((hud as unknown as { host: HTMLElement }).host);
    hud.ensureTopLayer();
  }

  const profile = detectPlatform(location.hostname);
  const preScanKey = `${profile.id}:${location.pathname}`;
  const override = sessionOverrides[preScanKey] ?? {};

  const scan = scanDocument(document, location.hostname, location.pathname, {
    fallbackTabId,
    overrideModel: override.model,
    overrideEffort: override.effort,
  });
  const adjustedTokens = Math.max(0, scan.currentTokens - tokenBaseline);
  const adjustedScan = { ...scan, currentTokens: adjustedTokens };

  chrome.runtime.sendMessage(
    {
      type: 'gloamward_scan',
      payload: adjustedScan,
    },
    (resp) => {
      if (chrome.runtime.lastError) {
        hud?.update(adjustedScan);
        return;
      }
      const liveTabs = (resp?.liveTabs as ActiveTabSummary[] | undefined) ?? [];
      hud?.update(adjustedScan, resp?.quota, liveTabs);
    }
  );
}

async function init(): Promise<void> {
  const stored = await chrome.storage.local.get(['enabledDomains', 'hudPosition', 'sessionOverrides']);
  const enabledDomains = (stored.enabledDomains as Record<string, boolean> | undefined) ?? {};
  const host = location.hostname;
  if (enabledDomains[host] === false) return;

  sessionOverrides = (stored.sessionOverrides as Record<string, { model?: string; effort?: EffortLevel }>) ?? {};
  const initialPos = stored.hudPosition as Partial<HudPosition> | undefined;

  hud = new GloamwardHud(
    document,
    {
      onPositionChange: (pos) => {
        chrome.storage.local.set({ hudPosition: pos });
      },
      onSessionReset: () => {
        const raw = scanDocument(document, location.hostname, location.pathname, { fallbackTabId });
        tokenBaseline = raw.currentTokens;
        performScan();
      },
      onOverrideChange: (patch) => {
        const profile = detectPlatform(location.hostname);
        const key = `${profile.id}:${location.pathname}`;
        sessionOverrides[key] = { ...(sessionOverrides[key] ?? {}), ...patch };
        chrome.storage.local.set({ sessionOverrides });
        performScan();
      },
      onFocusTab: (tabId) => {
        chrome.runtime.sendMessage({ type: 'gloamward_focus_tab', tabId });
      },
    },
    initialPos
  );

  performScan();

  const profile = detectPlatform(location.hostname);
  const target = getTranscriptContainer(document, profile.id);
  const observer = new MutationObserver(() => scheduleScan());
  observer.observe(target, {
    childList: true,
    subtree: true,
    characterData: true,
  });

  const origPushState = history.pushState.bind(history);
  history.pushState = (...args) => {
    origPushState(...args);
    handleNavigationChange();
  };
  window.addEventListener('popstate', handleNavigationChange);
}

init().catch(() => {});
