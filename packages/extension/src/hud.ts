import { buildHandoverPrompt, type EffortLevel, type ScanResult } from './detectors';

export type QuotaPeriod = 'day' | 'week' | 'month';

export interface HudQuotaState {
  dayTokens: number;
  weekTokens: number;
  monthTokens: number;
  dayLimit: number;
  weekLimit: number;
  monthLimit: number;
  mcpConnected: boolean;
}

export interface HudPosition {
  left: number;
  top: number;
}

export interface ActiveTabSummary {
  tabId: number;
  platformLabel: string;
  model: string;
  effort: EffortLevel;
  pct: number;
  isGenerating: boolean;
}

export interface HudCallbacks {
  onPositionChange: (pos: HudPosition) => void;
  onSessionReset: () => void;
  onCapOverride?: (cap: number) => void;
  onOverrideChange?: (override: { model?: string; effort?: EffortLevel }) => void;
  onFocusTab?: (tabId: number) => void;
}

const HOST_ID = 'gloamward-top-layer-host';
const RING_CIRCUMFERENCE = 2 * Math.PI * 18;
const VIEWPORT_MARGIN = 12;

function formatCompactTokens(n: number): string {
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`;
  if (n >= 1_000) return `${(n / 1_000).toFixed(1)}k`;
  return String(n);
}

function getStatusColor(pct: number): string {
  if (pct >= 85) return '#ef4444'; // crimson
  if (pct >= 60) return '#f59e0b'; // amber
  return '#10b981'; // emerald
}

export class GloamwardHud {
  private doc: Document;
  private host: HTMLElement;
  private shadow: ShadowRoot;
  private triggerBtn!: HTMLButtonElement;
  private panelEl!: HTMLDivElement;
  private topbarEl!: HTMLDivElement;
  private ringProgress!: SVGCircleElement;
  private expanded = false;
  private activePeriod: QuotaPeriod = 'day';
  private lastScan: ScanResult | null = null;
  private lastQuota: HudQuotaState = {
    dayTokens: 0,
    weekTokens: 0,
    monthTokens: 0,
    dayLimit: 250_000,
    weekLimit: 1_250_000,
    monthLimit: 5_000_000,
    mcpConnected: false,
  };
  private position: HudPosition;
  private callbacks: HudCallbacks;

  constructor(doc: Document, callbacks: HudCallbacks, initialPos?: Partial<HudPosition>) {
    this.doc = doc;
    this.callbacks = callbacks;
    const winW = doc.defaultView?.innerWidth ?? 1280;
    const winH = doc.defaultView?.innerHeight ?? 800;
    this.position = {
      left: typeof initialPos?.left === 'number' ? initialPos.left : Math.max(VIEWPORT_MARGIN, winW - 62),
      top: typeof initialPos?.top === 'number' ? initialPos.top : Math.max(VIEWPORT_MARGIN, winH - 138),
    };

    const existing = doc.getElementById(HOST_ID);
    if (existing) existing.remove();

    this.host = doc.createElement('div');
    this.host.id = HOST_ID;
    this.host.setAttribute('popover', 'manual');
    this.host.style.cssText = [
      'position: fixed',
      'inset: 0',
      'width: 100vw',
      'height: 100vh',
      'margin: 0',
      'padding: 0',
      'border: none',
      'background: transparent',
      'overflow: visible',
      'z-index: 2147483647',
      'pointer-events: none',
    ].join(';');

    this.shadow = this.host.attachShadow({ mode: 'closed' });
    this.renderBase();

    doc.documentElement.appendChild(this.host);
    this.ensureTopLayer();
    this.clampPosition();
  }

  public ensureTopLayer(): void {
    try {
      const el = this.host as HTMLElement & { showPopover?: () => void; matches?: (s: string) => boolean };
      if (typeof el.showPopover === 'function') {
        if (!el.matches || !el.matches(':popover-open')) {
          el.showPopover();
        }
      }
    } catch {
      // Fallback for environments without Popover API
    }
  }

  public isMounted(doc: Document): boolean {
    return doc.documentElement.contains(this.host);
  }

  public destroy(): void {
    this.host.remove();
  }

  public getPosition(): HudPosition {
    return { ...this.position };
  }

  public clampPosition(): void {
    const winW = this.doc.defaultView?.innerWidth ?? 1280;
    const winH = this.doc.defaultView?.innerHeight ?? 800;
    const activeEl = this.expanded ? this.panelEl : this.triggerBtn;
    const rect = activeEl.getBoundingClientRect();
    const width = rect.width > 0 ? rect.width : this.expanded ? 321 : 42;
    const height = rect.height > 0 ? rect.height : this.expanded ? 208 : 42;

    const maxLeft = Math.max(VIEWPORT_MARGIN, winW - width - VIEWPORT_MARGIN);
    const maxTop = Math.max(VIEWPORT_MARGIN, winH - height - VIEWPORT_MARGIN);

    this.position.left = Math.min(Math.max(VIEWPORT_MARGIN, this.position.left), maxLeft);
    this.position.top = Math.min(Math.max(VIEWPORT_MARGIN, this.position.top), maxTop);
    this.applyPosition();
  }

  public setExpanded(expanded: boolean): void {
    this.expanded = expanded;
    this.triggerBtn.style.display = expanded ? 'none' : 'flex';
    this.panelEl.style.display = expanded ? 'grid' : 'none';
    this.clampPosition();
  }

  public isExpanded(): boolean {
    return this.expanded;
  }

  public resetDisplay(): void {
    const tokensEl = this.shadow.getElementById('gw-tokens');
    if (tokensEl) tokensEl.textContent = '0 / 128k tokens';
    const pctEl = this.shadow.getElementById('gw-pct');
    if (pctEl) {
      pctEl.textContent = '0%';
      pctEl.style.color = '#10b981';
    }
    const bloatFill = this.shadow.getElementById('gw-bloat-fill');
    if (bloatFill) {
      bloatFill.style.width = '0%';
      bloatFill.style.background = '#10b981';
    }
    const msgsLeftEl = this.shadow.getElementById('gw-msgs-left');
    if (msgsLeftEl) {
      msgsLeftEl.textContent = '~0 msgs left';
      msgsLeftEl.style.color = '#94a3b8';
    }
  }

  public update(scan: ScanResult, quota?: Partial<HudQuotaState>, liveTabs?: ActiveTabSummary[]): void {
    this.lastScan = scan;
    if (quota) {
      this.lastQuota = { ...this.lastQuota, ...quota };
    }

    const pct = Math.min(100, Math.round((scan.currentTokens / Math.max(1, scan.contextCap)) * 100));
    const color = getStatusColor(pct);
    const offset = RING_CIRCUMFERENCE - (pct / 100) * RING_CIRCUMFERENCE;

    this.ringProgress.style.strokeDashoffset = String(offset);
    this.ringProgress.style.stroke = color;

    const platformEl = this.shadow.getElementById('gw-platform');
    if (platformEl) platformEl.textContent = scan.model || scan.platformLabel;

    const effortEl = this.shadow.getElementById('gw-effort');
    if (effortEl) {
      const label = scan.effort === 'medium' ? 'Med' : scan.effort.charAt(0).toUpperCase() + scan.effort.slice(1);
      effortEl.textContent = `${label} ${scan.multiplier}x`;
    }

    const tokensEl = this.shadow.getElementById('gw-tokens');
    if (tokensEl) {
      tokensEl.textContent = `${formatCompactTokens(scan.currentTokens)} / ${formatCompactTokens(scan.contextCap)} tokens`;
    }

    const pctEl = this.shadow.getElementById('gw-pct');
    if (pctEl) {
      pctEl.textContent = `${pct}%`;
      pctEl.style.color = color;
    }

    const bloatFill = this.shadow.getElementById('gw-bloat-fill');
    if (bloatFill) {
      bloatFill.style.width = `${pct}%`;
      bloatFill.style.background = color;
    }

    const msgsLeftEl = this.shadow.getElementById('gw-msgs-left');
    if (msgsLeftEl) {
      if (scan.rateLimitNotice) {
        msgsLeftEl.textContent = scan.rateLimitNotice;
        msgsLeftEl.style.color = '#ef4444';
      } else {
        msgsLeftEl.textContent = `~${scan.estimatedMessagesLeft} msgs left`;
        msgsLeftEl.style.color = pct >= 85 ? '#ef4444' : '#94a3b8';
      }
    }

    const filesEl = this.shadow.getElementById('gw-files');
    if (filesEl) filesEl.textContent = `${scan.filesCount}F`;
    const audioEl = this.shadow.getElementById('gw-audio');
    if (audioEl) audioEl.textContent = `${scan.audioCount}A`;
    const foldersEl = this.shadow.getElementById('gw-folders');
    if (foldersEl) foldersEl.textContent = `${scan.foldersCount}D`;

    this.renderQuotaBar();

    const mcpEl = this.shadow.getElementById('gw-mcp-status');
    if (mcpEl) {
      mcpEl.textContent = this.lastQuota.mcpConnected ? 'MCP: Connected' : 'Standalone';
      mcpEl.style.color = this.lastQuota.mcpConnected ? '#34d399' : '#94a3b8';
    }

    const tabsStrip = this.shadow.getElementById('gw-live-tabs');
    if (tabsStrip && liveTabs) {
      if (liveTabs.length === 0) {
        tabsStrip.innerHTML = '<span style="color:#64748b;">No other active AI tabs</span>';
      } else {
        tabsStrip.innerHTML = '';
        for (const t of liveTabs.slice(0, 3)) {
          const pill = this.doc.createElement('button');
          pill.className = 'gw-tab-pill';
          const status = t.isGenerating ? '⚡Gen' : 'Idle';
          pill.textContent = `${t.model} • ${t.effort}: ${t.pct}% ${status}`;
          pill.title = `Switch to ${t.platformLabel} tab`;
          pill.addEventListener('click', () => this.callbacks.onFocusTab?.(t.tabId));
          tabsStrip.appendChild(pill);
        }
      }
    }
  }

  private renderQuotaBar(): void {
    const q = this.lastQuota;
    const used =
      this.activePeriod === 'day' ? q.dayTokens : this.activePeriod === 'week' ? q.weekTokens : q.monthTokens;
    const limit =
      this.activePeriod === 'day' ? q.dayLimit : this.activePeriod === 'week' ? q.weekLimit : q.monthLimit;
    const pct = Math.min(100, Math.round((used / Math.max(1, limit)) * 100));

    const quotaText = this.shadow.getElementById('gw-quota-text');
    if (quotaText) {
      quotaText.textContent = `${formatCompactTokens(used)} / ${formatCompactTokens(limit)}`;
    }
    const quotaFill = this.shadow.getElementById('gw-quota-fill');
    if (quotaFill) {
      quotaFill.style.width = `${pct}%`;
      quotaFill.style.background = getStatusColor(pct);
    }
  }

  private applyPosition(): void {
    this.triggerBtn.style.left = `${this.position.left}px`;
    this.triggerBtn.style.top = `${this.position.top}px`;
    this.panelEl.style.left = `${this.position.left}px`;
    this.panelEl.style.top = `${this.position.top}px`;
  }

  private renderBase(): void {
    const style = this.doc.createElement('style');
    style.textContent = `
      * { box-sizing: border-box; font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; }
      .gw-interactive { pointer-events: auto; }
      .gw-trigger {
        position: fixed;
        width: 42px;
        height: 42px;
        border-radius: 9999px;
        border: 1px solid rgba(255, 255, 255, 0.22);
        background: rgba(15, 18, 28, 0.72);
        backdrop-filter: blur(16px) saturate(160%);
        -webkit-backdrop-filter: blur(16px) saturate(160%);
        box-shadow: 0 8px 24px rgba(0, 0, 0, 0.35);
        display: flex;
        align-items: center;
        justify-content: center;
        cursor: grab;
        padding: 0;
        color: #f8fafc;
        transition: transform 0.18s ease, box-shadow 0.18s ease;
      }
      .gw-trigger:hover { transform: scale(1.06); }
      .gw-trigger svg.gw-ring {
        position: absolute;
        inset: -3px;
        width: 46px;
        height: 46px;
        transform: rotate(-90deg);
        pointer-events: none;
      }
      .gw-panel {
        position: fixed;
        width: 85mm;
        height: 55mm;
        max-width: calc(100vw - 24px);
        max-height: calc(100vh - 24px);
        border-radius: 14px;
        border: 1px solid rgba(255, 255, 255, 0.22);
        background: rgba(13, 16, 26, 0.86);
        backdrop-filter: blur(18px) saturate(165%);
        -webkit-backdrop-filter: blur(18px) saturate(165%);
        box-shadow: 0 16px 40px rgba(0, 0, 0, 0.48);
        color: #f1f5f9;
        padding: 8px 10px;
        display: none;
        grid-template-rows: auto 1fr auto auto;
        gap: 6px;
        overflow: hidden;
      }
      .gw-topbar { display: flex; align-items: center; justify-content: space-between; font-size: 11px; cursor: grab; user-select: none; }
      .gw-brand { display: flex; align-items: center; gap: 5px; font-weight: 700; letter-spacing: 0.2px; }
      .gw-pill { background: rgba(255,255,255,0.12); padding: 2px 6px; border-radius: 999px; font-size: 10px; max-width: 96px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
      .gw-local { display: flex; align-items: center; gap: 4px; font-size: 10px; color: #94a3b8; }
      .gw-dot { width: 6px; height: 6px; border-radius: 50%; background: #10b981; }
      .gw-close-btn {
        background: rgba(255,255,255,0.1); border: 1px solid rgba(255,255,255,0.16); color: #f8fafc;
        width: 24px; height: 24px; border-radius: 6px; cursor: pointer; font-size: 15px; line-height: 1;
        display: flex; align-items: center; justify-content: center;
      }
      .gw-close-btn:hover { background: rgba(255,255,255,0.22); }
      .gw-section { background: rgba(255,255,255,0.05); border: 1px solid rgba(255,255,255,0.08); border-radius: 8px; padding: 6px 8px; }
      .gw-row { display: flex; align-items: center; justify-content: space-between; font-size: 11px; }
      .gw-bar { height: 5px; border-radius: 999px; background: rgba(255,255,255,0.12); overflow: hidden; margin: 4px 0; }
      .gw-fill { height: 100%; width: 0%; background: #10b981; transition: width 0.25s ease, background 0.25s ease; }
      .gw-btn {
        background: rgba(56, 189, 248, 0.18); border: 1px solid rgba(56, 189, 248, 0.35);
        color: #e0f2fe; border-radius: 6px; padding: 2px 7px; font-size: 10px; cursor: pointer;
      }
      .gw-seg { display: flex; gap: 2px; background: rgba(0,0,0,0.25); border-radius: 6px; padding: 2px; }
      .gw-seg button {
        background: transparent; border: none; color: #94a3b8; font-size: 9px;
        padding: 2px 5px; border-radius: 4px; cursor: pointer;
      }
      .gw-seg button.active { background: rgba(255,255,255,0.16); color: #f8fafc; }
      .gw-footer { display: flex; align-items: center; justify-content: space-between; font-size: 10px; color: #94a3b8; }
      .gw-reset { background: transparent; border: 1px solid rgba(255,255,255,0.18); color: #cbd5e1; border-radius: 5px; padding: 1px 6px; font-size: 9px; cursor: pointer; }
      .gw-pill-btn { background: rgba(255,255,255,0.12); border: 1px solid rgba(255,255,255,0.16); color: #f8fafc; padding: 2px 6px; border-radius: 999px; font-size: 9px; cursor: pointer; }
      .gw-pill-btn:hover { background: rgba(255,255,255,0.22); }
      .gw-tabs-strip { display: flex; gap: 4px; overflow-x: auto; font-size: 9px; align-items: center; scrollbar-width: none; }
      .gw-tab-pill { background: rgba(255,255,255,0.08); border: 1px solid rgba(255,255,255,0.14); color: #cbd5e1; border-radius: 6px; padding: 1px 5px; font-size: 9px; cursor: pointer; white-space: nowrap; }
      .gw-tab-pill:hover { background: rgba(56, 189, 248, 0.2); color: #f8fafc; }
    `;

    this.triggerBtn = this.doc.createElement('button');
    this.triggerBtn.className = 'gw-interactive gw-trigger';
    this.triggerBtn.title = 'Gloamward — Watch context before it disappears';
    this.triggerBtn.innerHTML = `
      <svg class="gw-ring" viewBox="0 0 44 44">
        <circle cx="22" cy="22" r="18" fill="none" stroke="rgba(255,255,255,0.14)" stroke-width="2.5"></circle>
        <circle id="gw-ring-progress" cx="22" cy="22" r="18" fill="none" stroke="#10b981" stroke-width="2.5"
          stroke-dasharray="${RING_CIRCUMFERENCE}" stroke-dashoffset="${RING_CIRCUMFERENCE}" stroke-linecap="round"></circle>
      </svg>
      <span style="font-weight:700;font-size:13px;letter-spacing:-0.5px;">G</span>
    `;

    this.panelEl = this.doc.createElement('div');
    this.panelEl.className = 'gw-interactive gw-panel';
    this.panelEl.tabIndex = -1;
    this.panelEl.innerHTML = `
      <div id="gw-topbar" class="gw-topbar">
        <div class="gw-brand">
          <span>Gloamward</span>
          <button id="gw-platform" class="gw-pill-btn" title="Click to cycle Model override">AI Web</button>
          <button id="gw-effort" class="gw-pill-btn" title="Click to cycle Effort (Low/Med/High/Max)">Med 1x</button>
        </div>
        <div style="display:flex;align-items:center;gap:6px;">
          <span class="gw-local"><span class="gw-dot"></span>Local Only</span>
          <button id="gw-close-btn" class="gw-close-btn" aria-label="Close panel to icon" title="Close panel to icon">×</button>
        </div>
      </div>

      <div class="gw-section" style="display:flex;flex-direction:column;justify-content:center;">
        <div class="gw-row">
          <span id="gw-tokens" style="font-weight:600;">0 / 128k tokens</span>
          <span id="gw-pct" style="font-weight:700;">0%</span>
        </div>
        <div class="gw-bar"><div id="gw-bloat-fill" class="gw-fill"></div></div>
        <div class="gw-row" style="margin-top:2px;">
          <span id="gw-msgs-left" style="font-size:10px;color:#94a3b8;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;max-width:130px;">~0 msgs left</span>
          <button id="gw-copy-handover" class="gw-btn">Copy Handover Prompt</button>
        </div>
      </div>

      <div class="gw-section">
        <div class="gw-row" style="margin-bottom:4px;">
          <div style="display:flex;gap:6px;font-size:10px;color:#cbd5e1;">
            <span id="gw-files">0F</span>
            <span id="gw-audio">0A</span>
            <span id="gw-folders">0D</span>
          </div>
          <div class="gw-seg">
            <button data-period="day" class="active">Day</button>
            <button data-period="week">Week</button>
            <button data-period="month">Month</button>
          </div>
        </div>
        <div class="gw-bar" style="margin:2px 0;"><div id="gw-quota-fill" class="gw-fill"></div></div>
        <div class="gw-row" style="font-size:10px;color:#94a3b8;">
          <span>Quota</span>
          <span id="gw-quota-text">0 / 250k</span>
        </div>
      </div>

      <div class="gw-footer">
        <span id="gw-mcp-status">Standalone</span>
        <div id="gw-live-tabs" class="gw-tabs-strip"></div>
        <button id="gw-reset-btn" class="gw-reset">Reset</button>
      </div>
    `;

    this.shadow.append(style, this.triggerBtn, this.panelEl);
    this.topbarEl = this.shadow.getElementById('gw-topbar') as HTMLDivElement;
    this.ringProgress = this.shadow.getElementById('gw-ring-progress') as unknown as SVGCircleElement;
    this.applyPosition();
    this.bindEvents();
  }

  private attachDrag(handle: HTMLElement, onClickWithoutDrag?: () => void): void {
    let dragging = false;
    let moved = false;
    let startX = 0;
    let startY = 0;
    let startLeft = this.position.left;
    let startTop = this.position.top;

    handle.addEventListener('pointerdown', (e) => {
      if ((e.target as HTMLElement)?.closest('button') && handle !== this.triggerBtn) return;
      dragging = true;
      moved = false;
      startX = e.clientX;
      startY = e.clientY;
      startLeft = this.position.left;
      startTop = this.position.top;
      handle.setPointerCapture?.(e.pointerId);
    });

    handle.addEventListener('pointermove', (e) => {
      if (!dragging) return;
      const dx = e.clientX - startX;
      const dy = e.clientY - startY;
      if (Math.hypot(dx, dy) > 5) moved = true;
      this.position.left = startLeft + dx;
      this.position.top = startTop + dy;
      this.applyPosition();
    });

    handle.addEventListener('pointerup', (e) => {
      if (!dragging) return;
      dragging = false;
      handle.releasePointerCapture?.(e.pointerId);
      if (moved) {
        this.clampPosition();
        this.callbacks.onPositionChange({ ...this.position });
      } else if (onClickWithoutDrag) {
        onClickWithoutDrag();
      }
    });
  }

  private bindEvents(): void {
    this.attachDrag(this.triggerBtn, () => this.setExpanded(true));
    this.attachDrag(this.topbarEl);

    this.shadow.getElementById('gw-close-btn')?.addEventListener('click', () => {
      this.setExpanded(false);
    });

    this.panelEl.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && this.expanded) {
        this.setExpanded(false);
      }
    });

    this.doc.defaultView?.addEventListener('resize', () => {
      this.clampPosition();
    });

    this.shadow.getElementById('gw-copy-handover')?.addEventListener('click', async (e) => {
      const btn = e.currentTarget as HTMLButtonElement;
      if (!this.lastScan) return;
      const prompt = buildHandoverPrompt(this.lastScan);
      try {
        await navigator.clipboard.writeText(prompt);
        btn.textContent = 'Copied!';
        setTimeout(() => {
          btn.textContent = 'Copy Handover Prompt';
        }, 1500);
      } catch {
        btn.textContent = 'Copy Failed';
      }
    });

    this.shadow.querySelectorAll('.gw-seg button').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.shadow.querySelectorAll('.gw-seg button').forEach((b) => b.classList.remove('active'));
        btn.classList.add('active');
        this.activePeriod = (btn.getAttribute('data-period') as QuotaPeriod) ?? 'day';
        this.renderQuotaBar();
      });
    });

    this.shadow.getElementById('gw-reset-btn')?.addEventListener('click', () => {
      this.callbacks.onSessionReset();
    });

    const EFFORTS: EffortLevel[] = ['low', 'medium', 'high', 'max'];
    this.shadow.getElementById('gw-effort')?.addEventListener('click', () => {
      const current = this.lastScan?.effort ?? 'medium';
      const next = EFFORTS[(EFFORTS.indexOf(current) + 1) % EFFORTS.length];
      this.callbacks.onOverrideChange?.({ effort: next });
    });

    const MODELS = ['GPT-6.2 Astra', 'GPT-6.2 Sol', 'Claude Opus', 'Claude Sonnet', 'Gemini Pro', 'Gemini Flash'];
    this.shadow.getElementById('gw-platform')?.addEventListener('click', () => {
      const current = this.lastScan?.model ?? '';
      const idx = MODELS.findIndex((m) => m.toLowerCase() === current.toLowerCase());
      const next = MODELS[(idx + 1) % MODELS.length];
      this.callbacks.onOverrideChange?.({ model: next });
    });
  }
}
