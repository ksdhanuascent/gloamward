const NATIVE_HOST_NAME = 'com.gloamward.bridge';

interface PlatformUsage {
  dayTokens: number;
  weekTokens: number;
  monthTokens: number;
}

interface LocalQuota extends PlatformUsage {
  dayLimit: number;
  weekLimit: number;
  monthLimit: number;
  mcpConnected: boolean;
}

export interface TrackedTabState {
  tabId: number;
  platform: string;
  platformLabel: string;
  model: string;
  effort: string;
  pct: number;
  isGenerating: boolean;
  updatedAt: number;
}

let nativePort: chrome.runtime.Port | null = null;
let mcpConnected = false;
const sessionLastBurn = new Map<string, number>();

function getTabStorage(): chrome.storage.StorageArea {
  return chrome.storage.session ?? chrome.storage.local;
}

async function getActiveTabs(): Promise<Record<string, TrackedTabState>> {
  const area = getTabStorage();
  const data = await area.get(['activeTabs']);
  return (data.activeTabs as Record<string, TrackedTabState> | undefined) ?? {};
}

async function setActiveTab(tabId: number, state: TrackedTabState): Promise<Record<string, TrackedTabState>> {
  const tabs = await getActiveTabs();
  tabs[String(tabId)] = state;
  await getTabStorage().set({ activeTabs: tabs });
  return tabs;
}

async function removeActiveTab(tabId: number): Promise<void> {
  const tabs = await getActiveTabs();
  if (tabs[String(tabId)]) {
    delete tabs[String(tabId)];
    await getTabStorage().set({ activeTabs: tabs });
  }
}

async function pruneStaleTabs(): Promise<void> {
  const tabs = await getActiveTabs();
  const cutoff = Date.now() - 10 * 60 * 1000;
  let changed = false;
  for (const [id, tab] of Object.entries(tabs)) {
    if (tab.updatedAt < cutoff) {
      delete tabs[id];
      changed = true;
    }
  }
  if (changed) {
    await getTabStorage().set({ activeTabs: tabs });
  }
}

async function getNotifiedThresholds(): Promise<Record<string, boolean>> {
  const data = await getTabStorage().get(['notifiedThresholds']);
  return (data.notifiedThresholds as Record<string, boolean> | undefined) ?? {};
}

async function markThresholdNotified(key: string): Promise<void> {
  const map = await getNotifiedThresholds();
  map[key] = true;
  await getTabStorage().set({ notifiedThresholds: map });
}

function createNotification(
  tabId: number | undefined,
  windowId: number | undefined,
  title: string,
  message: string,
  priority = 1
): void {
  if (!chrome.notifications?.create) return;
  const tId = typeof tabId === 'number' ? tabId : 0;
  const wId = typeof windowId === 'number' ? windowId : 0;
  const id = `gloamward:${tId}:${wId}:${Date.now()}`;
  chrome.notifications.create(id, {
    type: 'basic',
    iconUrl: chrome.runtime.getURL('icons/icon128.png'),
    title,
    message,
    priority,
  });
}

async function getQuotaState(platform = 'generic'): Promise<LocalQuota> {
  const data = await chrome.storage.local.get(['usageByPlatform', 'limits']);
  const usageByPlatform = (data.usageByPlatform as Record<string, PlatformUsage> | undefined) ?? {};
  const usage = usageByPlatform[platform] ?? { dayTokens: 0, weekTokens: 0, monthTokens: 0 };
  const limits = (data.limits as { dayLimit?: number; weekLimit?: number; monthLimit?: number }) ?? {};
  return {
    dayTokens: usage.dayTokens ?? 0,
    weekTokens: usage.weekTokens ?? 0,
    monthTokens: usage.monthTokens ?? 0,
    dayLimit: limits.dayLimit ?? 250_000,
    weekLimit: limits.weekLimit ?? 1_250_000,
    monthLimit: limits.monthLimit ?? 5_000_000,
    mcpConnected,
  };
}

function connectNativeBridge(): void {
  if (nativePort) return;
  try {
    const port = chrome.runtime.connectNative(NATIVE_HOST_NAME);
    nativePort = port;
    mcpConnected = true;

    port.onMessage.addListener(() => {
      mcpConnected = true;
    });

    port.onDisconnect.addListener(() => {
      if (chrome.runtime.lastError) {
        console.debug('[Gloamward] Native host disconnected (Standalone mode):', chrome.runtime.lastError.message);
      }
      nativePort = null;
      mcpConnected = false;
    });

    port.postMessage({ type: 'ping' });
  } catch (err) {
    console.debug('[Gloamward] Native host unavailable (Standalone mode):', err);
    nativePort = null;
    mcpConnected = false;
  }
}

chrome.runtime.onInstalled.addListener(() => {
  chrome.alarms.create('gloamward-native-keepalive', { periodInMinutes: 1 });
  connectNativeBridge();
});

chrome.alarms.onAlarm.addListener((alarm) => {
  if (alarm.name === 'gloamward-native-keepalive') {
    if (!nativePort) connectNativeBridge();
    pruneStaleTabs().catch(() => {});
  }
});

chrome.tabs.onRemoved.addListener((tabId) => {
  removeActiveTab(tabId).catch(() => {});
});

chrome.notifications?.onClicked?.addListener((notificationId) => {
  const parts = notificationId.split(':');
  if (parts[0] === 'gloamward' && parts.length >= 3) {
    const tabId = Number(parts[1]);
    const windowId = Number(parts[2]);
    if (windowId > 0) {
      chrome.windows?.update?.(windowId, { focused: true }).catch(() => {});
    }
    if (tabId > 0) {
      chrome.tabs?.update?.(tabId, { active: true }).catch(() => {});
    }
  }
  chrome.notifications.clear(notificationId).catch(() => {});
});

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (msg?.type === 'gloamward_scan' && msg.payload) {
    (async () => {
      const p = msg.payload;
      const platform: string = p.platform ?? 'generic';
      const sessionKey: string = p.sessionKey ?? `${platform}:${p.conversationId ?? 'default'}`;
      const burnTokens: number = p.effectiveBurnTokens ?? p.currentTokens ?? 0;

      const prev = sessionLastBurn.get(sessionKey) ?? 0;
      const delta = Math.max(0, burnTokens - prev);
      sessionLastBurn.set(sessionKey, burnTokens);

      const data = await chrome.storage.local.get(['usageByPlatform']);
      const usageByPlatform = (data.usageByPlatform as Record<string, PlatformUsage> | undefined) ?? {};
      const cur = usageByPlatform[platform] ?? { dayTokens: 0, weekTokens: 0, monthTokens: 0 };

      usageByPlatform[platform] = {
        dayTokens: cur.dayTokens + delta,
        weekTokens: cur.weekTokens + delta,
        monthTokens: cur.monthTokens + delta,
      };
      await chrome.storage.local.set({ usageByPlatform });

      const tabId = sender.tab?.id;
      const windowId = sender.tab?.windowId;
      let allTabs: Record<string, TrackedTabState> = {};
      let prevGenerating = false;
      const pct = Math.min(100, Math.round(((p.currentTokens ?? 0) / Math.max(1, p.contextCap ?? 128_000)) * 100));

      if (typeof tabId === 'number') {
        const existingTabs = await getActiveTabs();
        prevGenerating = existingTabs[String(tabId)]?.isGenerating ?? false;
        allTabs = await setActiveTab(tabId, {
          tabId,
          platform,
          platformLabel: p.platformLabel ?? platform,
          model: p.model ?? platform,
          effort: p.effort ?? 'medium',
          pct,
          isGenerating: Boolean(p.isGenerating),
          updatedAt: Date.now(),
        });
      } else {
        allTabs = await getActiveTabs();
      }

      const notifPrefsData = await chrome.storage.local.get(['notifications']);
      const notifPrefs = (notifPrefsData.notifications as { notifyOnComplete?: boolean; notifyOnThreshold?: boolean } | undefined) ?? {};
      const notifyOnComplete = notifPrefs.notifyOnComplete !== false;
      const notifyOnThreshold = notifPrefs.notifyOnThreshold !== false;

      // Trigger 1: Background Generation Complete (isGenerating: true -> false on inactive tab)
      if (notifyOnComplete && prevGenerating && !p.isGenerating && sender.tab?.active === false) {
        createNotification(
          tabId,
          windowId,
          `Gloamward • ${p.platformLabel ?? platform} Ready`,
          `${p.model ?? platform} finished generating (${(p.currentTokens ?? 0).toLocaleString()} tokens in thread). Click to switch tab.`,
          1
        );
      }

      const quota = await getQuotaState(platform);
      const maxQuotaPct = Math.max(
        Math.round((quota.dayTokens / Math.max(1, quota.dayLimit)) * 100),
        Math.round((quota.weekTokens / Math.max(1, quota.weekLimit)) * 100),
        Math.round((quota.monthTokens / Math.max(1, quota.monthLimit)) * 100)
      );
      const effectivePct = Math.max(pct, maxQuotaPct);

      // Trigger 2: 85% Context Bloat or Quota Threshold (deduplicated per tabId:conversationId)
      if (notifyOnThreshold && (effectivePct >= 85 || Boolean(p.rateLimitNotice))) {
        const thresholdKey = `${tabId ?? 0}:${p.conversationId ?? 'default'}`;
        const notified = await getNotifiedThresholds();
        if (!notified[thresholdKey]) {
          await markThresholdNotified(thresholdKey);
          createNotification(
            tabId,
            windowId,
            `Gloamward • 85% Limit Warning (${p.platformLabel ?? platform})`,
            `Context or quota reached ${effectivePct}% on ${p.model ?? platform}. Consider copying a handover prompt.`,
            2
          );
        }
      }

      const liveTabs = Object.values(allTabs).filter((t) => t.tabId !== tabId);

      if (nativePort) {
        try {
          nativePort.postMessage({
            type: 'usage_update',
            payload: {
              source: 'browser',
              platform,
              sessionId: sessionKey,
              model: p.model,
              effort: p.effort,
              isGenerating: Boolean(p.isGenerating),
              tabId,
              currentTokens: p.currentTokens,
              effectiveBurnTokens: burnTokens,
              tokensDelta: delta,
              contextCap: p.contextCap,
              filesCount: p.filesCount,
              audioCount: p.audioCount,
              foldersCount: p.foldersCount,
              messageCount: p.messageCount,
            },
          });
        } catch {
          nativePort = null;
          mcpConnected = false;
        }
      }

      sendResponse({ ok: true, quota, liveTabs });
    })();
    return true;
  }

  if (msg?.type === 'gloamward_focus_tab' && typeof msg.tabId === 'number') {
    chrome.tabs.update(msg.tabId, { active: true }).catch(() => {});
    return false;
  }

  if (msg?.type === 'gloamward_status') {
    if (!nativePort) connectNativeBridge();
    getQuotaState(msg.platform).then((quota) => sendResponse({ quota }));
    return true;
  }

  return false;
});

connectNativeBridge();
