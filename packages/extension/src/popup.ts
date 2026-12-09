const AI_DOMAINS = [
  { host: 'chatgpt.com', label: 'ChatGPT' },
  { host: 'claude.ai', label: 'Claude' },
  { host: 'gemini.google.com', label: 'Gemini' },
  { host: 'www.perplexity.ai', label: 'Perplexity' },
  { host: 'aistudio.google.com', label: 'Google AI Studio' },
];

async function initPopup(): Promise<void> {
  const stored = await chrome.storage.local.get(['enabledDomains', 'limits', 'notifications']);
  const enabledDomains = (stored.enabledDomains as Record<string, boolean> | undefined) ?? {};
  const limits = (stored.limits as { dayLimit?: number; weekLimit?: number; monthLimit?: number } | undefined) ?? {};
  const notifications = (stored.notifications as { notifyOnComplete?: boolean; notifyOnThreshold?: boolean } | undefined) ?? {};

  const domainsList = document.getElementById('domains-list')!;
  for (const d of AI_DOMAINS) {
    const row = document.createElement('label');
    row.className = 'row';
    row.style.cursor = 'pointer';
    const checked = enabledDomains[d.host] !== false;
    row.innerHTML = `<span>${d.label}</span><input type="checkbox" data-host="${d.host}" ${checked ? 'checked' : ''} />`;
    domainsList.appendChild(row);
  }

  (document.getElementById('limit-day') as HTMLInputElement).value = String(limits.dayLimit ?? 250_000);
  (document.getElementById('limit-week') as HTMLInputElement).value = String(limits.weekLimit ?? 1_250_000);
  (document.getElementById('limit-month') as HTMLInputElement).value = String(limits.monthLimit ?? 5_000_000);
  (document.getElementById('notify-complete') as HTMLInputElement).checked = notifications.notifyOnComplete !== false;
  (document.getElementById('notify-threshold') as HTMLInputElement).checked = notifications.notifyOnThreshold !== false;

  chrome.runtime.sendMessage({ type: 'gloamward_status' }, (resp) => {
    const el = document.getElementById('mcp-status')!;
    if (chrome.runtime.lastError || !resp?.quota) {
      el.textContent = 'Standalone';
      return;
    }
    el.textContent = resp.quota.mcpConnected ? 'Connected (Native Host)' : 'Standalone';
    el.style.color = resp.quota.mcpConnected ? '#34d399' : '#94a3b8';
  });

  const extIdEl = document.getElementById('ext-id');
  if (extIdEl) extIdEl.textContent = chrome.runtime.id;
  document.getElementById('copy-id-btn')?.addEventListener('click', async (e) => {
    const btn = e.currentTarget as HTMLButtonElement;
    await navigator.clipboard.writeText(chrome.runtime.id);
    btn.textContent = 'Copied!';
    setTimeout(() => (btn.textContent = 'Copy Extension ID'), 1500);
  });

  document.getElementById('save-btn')?.addEventListener('click', async () => {
    const nextDomains: Record<string, boolean> = {};
    domainsList.querySelectorAll('input[type="checkbox"]').forEach((cb) => {
      const input = cb as HTMLInputElement;
      const host = input.getAttribute('data-host')!;
      nextDomains[host] = input.checked;
    });

    const nextLimits = {
      dayLimit: Number((document.getElementById('limit-day') as HTMLInputElement).value) || 250_000,
      weekLimit: Number((document.getElementById('limit-week') as HTMLInputElement).value) || 1_250_000,
      monthLimit: Number((document.getElementById('limit-month') as HTMLInputElement).value) || 5_000_000,
    };

    const nextNotifications = {
      notifyOnComplete: (document.getElementById('notify-complete') as HTMLInputElement).checked,
      notifyOnThreshold: (document.getElementById('notify-threshold') as HTMLInputElement).checked,
    };

    await chrome.storage.local.set({ enabledDomains: nextDomains, limits: nextLimits, notifications: nextNotifications });
    const msg = document.getElementById('saved-msg')!;
    msg.textContent = 'Saved! Reload AI tabs to apply domain toggles.';
    setTimeout(() => (msg.textContent = ''), 2500);
  });
}

initPopup().catch(() => {});
