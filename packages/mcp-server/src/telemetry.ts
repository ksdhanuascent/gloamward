import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export interface QuotaLimits {
  dayTokens: number;
  weekTokens: number;
  monthTokens: number;
  contextWarningPct: number;
  contextCriticalPct: number;
}

export interface UsageEvent {
  id: string;
  timestamp: string;
  source: 'browser' | 'cli';
  platform: string;
  sessionId: string;
  tokensDelta: number;
  filesCount: number;
  audioCount: number;
  foldersCount: number;
}

export interface ActiveSession {
  sessionId: string;
  source: 'browser' | 'cli';
  platform: string;
  model: string;
  effort?: string;
  isGenerating?: boolean;
  tabId?: number;
  currentTokens: number;
  effectiveBurnTokens?: number;
  contextCap: number;
  filesCount: number;
  audioCount: number;
  foldersCount: number;
  messageCount: number;
  updatedAt: string;
}

export interface TelemetryState {
  version: number;
  updatedAt: string;
  defaultLimits: QuotaLimits;
  toolLimits: Record<string, Partial<QuotaLimits>>;
  activeSessions: Record<string, ActiveSession>;
  events: UsageEvent[];
}

const DEFAULT_LIMITS: QuotaLimits = {
  dayTokens: 250_000,
  weekTokens: 1_250_000,
  monthTokens: 5_000_000,
  contextWarningPct: 60,
  contextCriticalPct: 85,
};

export function getTelemetryPath(): string {
  const custom = process.env.GLOAMWARD_TELEMETRY_PATH;
  if (custom) return custom;
  return path.join(os.homedir(), '.gloamward', 'telemetry.json');
}

function createInitialState(): TelemetryState {
  return {
    version: 1,
    updatedAt: new Date().toISOString(),
    defaultLimits: { ...DEFAULT_LIMITS },
    toolLimits: {},
    activeSessions: {},
    events: [],
  };
}

export function loadTelemetry(): TelemetryState {
  const filePath = getTelemetryPath();
  try {
    if (!fs.existsSync(filePath)) {
      const initial = createInitialState();
      saveTelemetry(initial);
      return initial;
    }
    const raw = fs.readFileSync(filePath, 'utf8');
    const parsed = JSON.parse(raw) as Partial<TelemetryState>;
    return {
      version: 1,
      updatedAt: parsed.updatedAt ?? new Date().toISOString(),
      defaultLimits: { ...DEFAULT_LIMITS, ...(parsed.defaultLimits ?? {}) },
      toolLimits: parsed.toolLimits ?? {},
      activeSessions: parsed.activeSessions ?? {},
      events: Array.isArray(parsed.events) ? parsed.events : [],
    };
  } catch {
    return createInitialState();
  }
}

export function saveTelemetry(state: TelemetryState): void {
  const filePath = getTelemetryPath();
  const dir = path.dirname(filePath);
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
  }
  state.updatedAt = new Date().toISOString();
  // Keep last 5,000 events to prevent unbounded file growth
  if (state.events.length > 5000) {
    state.events = state.events.slice(-5000);
  }
  fs.writeFileSync(filePath, JSON.stringify(state, null, 2), 'utf8');
}

export interface RecordUsageInput {
  source: 'browser' | 'cli';
  platform: string;
  sessionId: string;
  model?: string;
  effort?: string;
  isGenerating?: boolean;
  tabId?: number;
  currentTokens?: number;
  effectiveBurnTokens?: number;
  tokensDelta?: number;
  contextCap?: number;
  filesCount?: number;
  audioCount?: number;
  foldersCount?: number;
  messageCount?: number;
}

export function recordUsage(input: RecordUsageInput): TelemetryState {
  const state = loadTelemetry();
  const key = `${input.source}:${input.platform}:${input.sessionId}`;
  const prev = state.activeSessions[key];

  const nextTokens =
    input.currentTokens !== undefined
      ? input.currentTokens
      : (prev?.currentTokens ?? 0) + (input.tokensDelta ?? 0);

  const delta =
    input.tokensDelta !== undefined
      ? input.tokensDelta
      : Math.max(0, nextTokens - (prev?.currentTokens ?? 0));

  const session: ActiveSession = {
    sessionId: input.sessionId,
    source: input.source,
    platform: input.platform,
    model: input.model ?? prev?.model ?? 'default',
    effort: input.effort ?? prev?.effort,
    isGenerating: input.isGenerating ?? prev?.isGenerating ?? false,
    tabId: input.tabId ?? prev?.tabId,
    currentTokens: nextTokens,
    effectiveBurnTokens: input.effectiveBurnTokens ?? prev?.effectiveBurnTokens,
    contextCap: input.contextCap ?? prev?.contextCap ?? 128_000,
    filesCount: input.filesCount ?? prev?.filesCount ?? 0,
    audioCount: input.audioCount ?? prev?.audioCount ?? 0,
    foldersCount: input.foldersCount ?? prev?.foldersCount ?? 0,
    messageCount: input.messageCount ?? prev?.messageCount ?? 0,
    updatedAt: new Date().toISOString(),
  };

  state.activeSessions[key] = session;

  if (delta > 0 || (input.filesCount ?? 0) > 0 || (input.audioCount ?? 0) > 0 || (input.foldersCount ?? 0) > 0) {
    state.events.push({
      id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
      timestamp: new Date().toISOString(),
      source: input.source,
      platform: input.platform,
      sessionId: input.sessionId,
      tokensDelta: delta,
      filesCount: input.filesCount ?? 0,
      audioCount: input.audioCount ?? 0,
      foldersCount: input.foldersCount ?? 0,
    });
  }

  saveTelemetry(state);
  return state;
}

export function getUsageSummary(platformFilter?: string) {
  const state = loadTelemetry();
  const now = Date.now();
  const dayMs = 24 * 60 * 60 * 1000;
  const weekMs = 7 * dayMs;
  const monthMs = 30 * dayMs;

  const filteredEvents = platformFilter
    ? state.events.filter((e) => e.platform.toLowerCase() === platformFilter.toLowerCase())
    : state.events;

  const sumPeriod = (windowMs: number) => {
    const cutoff = now - windowMs;
    let tokens = 0;
    let browserTokens = 0;
    let cliTokens = 0;
    let files = 0;
    let audio = 0;
    let folders = 0;

    for (const ev of filteredEvents) {
      const ts = Date.parse(ev.timestamp);
      if (Number.isNaN(ts) || ts < cutoff) continue;
      tokens += ev.tokensDelta;
      if (ev.source === 'browser') browserTokens += ev.tokensDelta;
      else cliTokens += ev.tokensDelta;
      files += ev.filesCount;
      audio += ev.audioCount;
      folders += ev.foldersCount;
    }
    return { tokens, browserTokens, cliTokens, files, audio, folders };
  };

  const limits = platformFilter && state.toolLimits[platformFilter]
    ? { ...state.defaultLimits, ...state.toolLimits[platformFilter] }
    : state.defaultLimits;

  const day = sumPeriod(dayMs);
  const week = sumPeriod(weekMs);
  const month = sumPeriod(monthMs);

  return {
    updatedAt: state.updatedAt,
    platformFilter: platformFilter ?? 'all',
    limits,
    periods: {
      day: { ...day, pctOfLimit: Number(((day.tokens / limits.dayTokens) * 100).toFixed(1)) },
      week: { ...week, pctOfLimit: Number(((week.tokens / limits.weekTokens) * 100).toFixed(1)) },
      month: { ...month, pctOfLimit: Number(((month.tokens / limits.monthTokens) * 100).toFixed(1)) },
    },
    activeSessionsCount: Object.keys(state.activeSessions).length,
  };
}

export function checkContextHealth(params: {
  currentTokens: number;
  contextCap?: number;
  filesCount?: number;
  audioCount?: number;
  foldersCount?: number;
  platform?: string;
}) {
  const state = loadTelemetry();
  const limits = params.platform && state.toolLimits[params.platform]
    ? { ...state.defaultLimits, ...state.toolLimits[params.platform] }
    : state.defaultLimits;

  const cap = params.contextCap ?? 128_000;
  const pct = Number(((params.currentTokens / cap) * 100).toFixed(1));
  const files = params.filesCount ?? 0;
  const audio = params.audioCount ?? 0;
  const folders = params.foldersCount ?? 0;

  let status: 'healthy' | 'warning' | 'critical' = 'healthy';
  const warnings: string[] = [];

  if (pct >= limits.contextCriticalPct) {
    status = 'critical';
    warnings.push(`Context bloat is critical (${pct}% of ${cap.toLocaleString()} tokens). Copy handover prompt and start a fresh chat.`);
  } else if (pct >= limits.contextWarningPct) {
    status = 'warning';
    warnings.push(`Context usage is elevated (${pct}%). Consider summarizing key state soon.`);
  }

  if (files + audio + folders >= 10) {
    warnings.push(`High attachment count (${files} files, ${audio} audio, ${folders} folders) may accelerate context truncation.`);
  }

  const avgTokensPerTurn = 1800;
  const remainingTokens = Math.max(0, cap - params.currentTokens);
  const estimatedTurnsLeft = Math.floor(remainingTokens / avgTokensPerTurn);

  return {
    status,
    currentTokens: params.currentTokens,
    contextCap: cap,
    utilizationPct: pct,
    estimatedTurnsLeft,
    attachments: { files, audio, folders },
    warnings,
  };
}

export function setQuotaLimits(params: {
  platform?: string;
  dayTokens?: number;
  weekTokens?: number;
  monthTokens?: number;
  contextWarningPct?: number;
  contextCriticalPct?: number;
}): TelemetryState {
  const state = loadTelemetry();
  const patch: Partial<QuotaLimits> = {};
  if (params.dayTokens !== undefined) patch.dayTokens = params.dayTokens;
  if (params.weekTokens !== undefined) patch.weekTokens = params.weekTokens;
  if (params.monthTokens !== undefined) patch.monthTokens = params.monthTokens;
  if (params.contextWarningPct !== undefined) patch.contextWarningPct = params.contextWarningPct;
  if (params.contextCriticalPct !== undefined) patch.contextCriticalPct = params.contextCriticalPct;

  if (params.platform && params.platform !== 'default') {
    state.toolLimits[params.platform] = {
      ...(state.toolLimits[params.platform] ?? {}),
      ...patch,
    };
  } else {
    state.defaultLimits = {
      ...state.defaultLimits,
      ...patch,
    };
  }

  saveTelemetry(state);
  return state;
}
