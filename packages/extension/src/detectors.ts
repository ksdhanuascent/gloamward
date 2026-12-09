export type PlatformId =
  | 'chatgpt'
  | 'claude'
  | 'gemini'
  | 'perplexity'
  | 'aistudio'
  | 'generic';

export type EffortLevel = 'low' | 'medium' | 'high' | 'max';

export interface PlatformProfile {
  id: PlatformId;
  label: string;
  defaultCap: number;
  messageSelectors: string[];
  attachmentSelectors: string[];
  composerSelectors: string[];
  modelSelectors: string[];
  transcriptSelectors: string[];
}

export interface ScanResult {
  platform: PlatformId;
  platformLabel: string;
  conversationId: string;
  sessionKey: string;
  model: string;
  effort: EffortLevel;
  multiplier: number;
  hiddenThinkingTokens: number;
  isGenerating: boolean;
  currentTokens: number;
  effectiveBurnTokens: number;
  contextCap: number;
  messageCount: number;
  estimatedMessagesLeft: number;
  filesCount: number;
  audioCount: number;
  foldersCount: number;
  rateLimitNotice: string | null;
}

const PROFILES: Record<PlatformId, PlatformProfile> = {
  chatgpt: {
    id: 'chatgpt',
    label: 'ChatGPT',
    defaultCap: 128_000,
    messageSelectors: ['[data-message-author-role]', 'article'],
    attachmentSelectors: ['[data-testid*="attachment"]', 'a[download]', 'button[aria-label*="file" i]', '[data-testid="composer-attachment"]'],
    composerSelectors: ['#prompt-textarea', 'textarea[data-id]', '[contenteditable="true"]'],
    modelSelectors: ['[data-testid="model-switcher-dropdown-button"]', 'button[aria-label*="Model" i]'],
    transcriptSelectors: ['main [role="presentation"]', 'main'],
  },
  claude: {
    id: 'claude',
    label: 'Claude',
    defaultCap: 200_000,
    messageSelectors: ['[data-testid="user-message"]', '[data-testid="assistant-message"]', '.font-claude-message'],
    attachmentSelectors: ['[data-testid="file-thumbnail"]', '[data-testid*="attachment"]'],
    composerSelectors: ['[contenteditable="true"]', 'textarea'],
    modelSelectors: ['[data-testid="model-selector-dropdown"]', 'button[aria-haspopup="menu"]'],
    transcriptSelectors: ['main .overflow-y-auto', 'main'],
  },
  gemini: {
    id: 'gemini',
    label: 'Gemini',
    defaultCap: 1_000_000,
    messageSelectors: ['user-query', 'model-response', '.conversation-container'],
    attachmentSelectors: ['[data-test-id*="file"]', 'mat-chip', '.file-preview'],
    composerSelectors: ['.ql-editor[contenteditable="true"]', 'rich-textarea [contenteditable="true"]', 'textarea'],
    modelSelectors: ['[data-test-id="model-selector"]', '.model-pill'],
    transcriptSelectors: ['infinite-scroller', 'main'],
  },
  perplexity: {
    id: 'perplexity',
    label: 'Perplexity',
    defaultCap: 128_000,
    messageSelectors: ['.prose', '[data-testid="answer"]'],
    attachmentSelectors: ['[data-testid*="file"]', '.attachment-chip'],
    composerSelectors: ['textarea', '[contenteditable="true"]'],
    modelSelectors: ['[data-testid="model-selector"]'],
    transcriptSelectors: ['main'],
  },
  aistudio: {
    id: 'aistudio',
    label: 'AI Studio',
    defaultCap: 1_000_000,
    messageSelectors: ['.chat-turn-container', 'ms-chat-turn'],
    attachmentSelectors: ['.drive-chip', '.file-chip'],
    composerSelectors: ['textarea', '[contenteditable="true"]'],
    modelSelectors: ['ms-model-selector', '.model-name'],
    transcriptSelectors: ['ms-autoscroll-container', 'main'],
  },
  generic: {
    id: 'generic',
    label: 'AI Web App',
    defaultCap: 128_000,
    messageSelectors: ['main article', '[role="listitem"]', '.message', '.chat-message'],
    attachmentSelectors: ['[data-attachment]', '.attachment', 'input[type="file"]'],
    composerSelectors: ['#prompt-textarea', 'textarea', '[contenteditable="true"]'],
    modelSelectors: [],
    transcriptSelectors: ['main'],
  },
};

const MODEL_CAPS: Array<{ pattern: RegExp; cap: number }> = [
  { pattern: /gpt-6\.2\s*astra|gpt-5|o3|o1/i, cap: 200_000 },
  { pattern: /gpt-6\.2\s*sol|gpt-6\.1\s*terra|gpt-4o|gpt-4-turbo/i, cap: 128_000 },
  { pattern: /gpt-6\s*luna|gpt-4\b/i, cap: 64_000 },
  { pattern: /claude.*(sonnet|opus|haiku)/i, cap: 200_000 },
  { pattern: /gemini.*(pro|flash|2\.5|2\.0)/i, cap: 1_000_000 },
];

const LIMIT_PATTERNS: Array<{ pattern: RegExp; label: string }> = [
  { pattern: /you(?:'ve| have) reached (?:your|the) (?:message |usage )?limit/i, label: 'Platform usage limit reached' },
  { pattern: /message limit reached/i, label: 'Message limit reached' },
  { pattern: /maximum file (?:size|uploads)/i, label: 'Maximum file uploads reached' },
  { pattern: /conversation is too long/i, label: 'Conversation is too long' },
  { pattern: /\b0 remaining messages\b/i, label: '0 remaining messages' },
  { pattern: /rate limit|too many requests/i, label: 'Rate limit active' },
];

export function detectPlatform(hostname: string): PlatformProfile {
  const host = hostname.toLowerCase();
  if (host.includes('chatgpt.com') || host.includes('chat.openai.com')) return PROFILES.chatgpt;
  if (host.includes('claude.ai')) return PROFILES.claude;
  if (host.includes('gemini.google.com')) return PROFILES.gemini;
  if (host.includes('perplexity.ai')) return PROFILES.perplexity;
  if (host.includes('aistudio.google.com')) return PROFILES.aistudio;
  return PROFILES.generic;
}

export function getTranscriptContainer(doc: Document, platform: PlatformId): Element {
  const profile = PROFILES[platform] ?? PROFILES.generic;
  for (const sel of profile.transcriptSelectors) {
    const el = doc.querySelector(sel);
    if (el) return el;
  }
  return doc.body ?? doc.documentElement;
}

export function extractConversationId(platform: PlatformId, pathname: string, fallbackTabId = 'tab'): string {
  const patterns: Partial<Record<PlatformId, RegExp>> = {
    chatgpt: /\/c\/([a-zA-Z0-9_-]+)/,
    claude: /\/chat\/([a-zA-Z0-9_-]+)/,
    gemini: /\/app\/([a-zA-Z0-9_-]+)/,
    perplexity: /\/search\/([a-zA-Z0-9_-]+)/,
    aistudio: /\/prompts\/([a-zA-Z0-9_-]+)/,
  };
  const rx = patterns[platform];
  if (rx) {
    const m = pathname.match(rx);
    if (m?.[1]) return m[1];
  }
  return `${fallbackTabId}:${pathname || '/'}`;
}

export function estimateBpeTokens(proseChars: number, codeChars: number): number {
  const proseTokens = proseChars > 0 ? Math.ceil(proseChars / 3.6) : 0;
  const codeTokens = codeChars > 0 ? Math.ceil(codeChars / 2.4) : 0;
  return proseTokens + codeTokens;
}

export function getModelMultiplier(model: string): number {
  const m = model.toLowerCase();
  if (m.includes('astra') || m.includes('opus') || m.includes('o3')) return 4.0;
  if (m.includes('terra') || m.includes('pro')) return 2.0;
  if (m.includes('luna') || m.includes('haiku') || m.includes('mini')) return 0.4;
  return 1.0;
}

export function getEffortMultiplier(effort: EffortLevel): number {
  switch (effort) {
    case 'low':
      return 0.7;
    case 'high':
      return 1.75;
    case 'max':
      return 2.5;
    case 'medium':
    default:
      return 1.0;
  }
}

export function computeEffectiveBurn(
  rawTokens: number,
  model: string,
  effort: EffortLevel,
  thinkingDurationSec = 0
): { multiplier: number; hiddenThinkingTokens: number; effectiveBurnTokens: number } {
  const multiplier = Number((getModelMultiplier(model) * getEffortMultiplier(effort)).toFixed(2));
  const effortTokensPerSec = effort === 'max' ? 140 : effort === 'high' ? 90 : effort === 'medium' ? 40 : 15;
  const hiddenThinkingTokens = thinkingDurationSec > 0 ? Math.round(thinkingDurationSec * effortTokensPerSec) : 0;
  const effectiveBurnTokens = Math.round((rawTokens + hiddenThinkingTokens) * multiplier);
  return { multiplier, hiddenThinkingTokens, effectiveBurnTokens };
}

function detectEffort(doc: Document): EffortLevel {
  const effortEl = doc.querySelector('[data-testid*="effort"], [aria-label*="Reasoning" i], [aria-label*="Thinking" i]');
  const text = ((effortEl?.textContent ?? '') + ' ' + (effortEl?.getAttribute('aria-label') ?? '')).toLowerCase();
  if (text.includes('max') || text.includes('xhigh')) return 'max';
  if (text.includes('high')) return 'high';
  if (text.includes('low')) return 'low';
  if (text.includes('extended thinking')) return 'high';
  return 'medium';
}

function detectStreamingAndThinking(doc: Document): { isGenerating: boolean; thinkingDurationSec: number } {
  const stopBtn = doc.querySelector(
    'button[aria-label*="Stop" i], button[data-testid="stop-button"], [data-is-streaming="true"], .result-streaming'
  );
  const bodySnippet = (doc.body?.textContent ?? '').slice(-3000);
  const isThinkingText = /\b(?:thinking|reasoning)\.\.\./i.test(bodySnippet);
  const isGenerating = Boolean(stopBtn) || isThinkingText;

  let thinkingDurationSec = 0;
  const match = bodySnippet.match(/thought for (\d+)\s*s(?:ec(?:ond)?s?)?/i);
  if (match?.[1]) {
    thinkingDurationSec = Number(match[1]) || 0;
  } else if (isThinkingText) {
    thinkingDurationSec = 5;
  }

  return { isGenerating, thinkingDurationSec };
}

function detectModelAndCap(
  doc: Document,
  profile: PlatformProfile,
  overrideModel?: string,
  overrideCap?: number
): { model: string; cap: number } {
  let detectedText = overrideModel ?? '';
  if (!detectedText) {
    for (const sel of profile.modelSelectors) {
      const el = doc.querySelector(sel);
      const txt = (el?.textContent ?? '').trim();
      if (txt) {
        detectedText = txt.slice(0, 40);
        break;
      }
    }
  }

  let cap = profile.defaultCap;
  if (detectedText) {
    for (const entry of MODEL_CAPS) {
      if (entry.pattern.test(detectedText)) {
        cap = entry.cap;
        break;
      }
    }
  }

  if (overrideCap && overrideCap >= 1000) {
    cap = overrideCap;
  }

  return { model: detectedText || profile.label, cap };
}

export function scanDocument(
  doc: Document,
  hostname: string,
  pathname = '/',
  options?: { fallbackTabId?: string; overrideCap?: number; overrideModel?: string; overrideEffort?: EffortLevel }
): ScanResult {
  const profile = detectPlatform(hostname);
  const conversationId = extractConversationId(profile.id, pathname, options?.fallbackTabId);
  const sessionKey = `${profile.id}:${conversationId}`;
  const { model, cap } = detectModelAndCap(doc, profile, options?.overrideModel, options?.overrideCap);
  const effort: EffortLevel = options?.overrideEffort ?? detectEffort(doc);

  const seen = new Set<Element>();
  let proseChars = 0;
  let codeChars = 0;
  let messageCount = 0;

  for (const selector of profile.messageSelectors) {
    const nodes = doc.querySelectorAll(selector);
    for (const node of nodes) {
      if (seen.has(node)) continue;
      seen.add(node);
      const fullText = (node.textContent ?? '').trim();
      if (!fullText) continue;

      let nodeCodeChars = 0;
      node.querySelectorAll('pre, code, table').forEach((c) => {
        nodeCodeChars += (c.textContent ?? '').trim().length;
      });
      codeChars += nodeCodeChars;
      proseChars += Math.max(0, fullText.length - nodeCodeChars);
      messageCount += 1;
    }
    if (messageCount > 0) break;
  }

  if (messageCount === 0) {
    const main = doc.querySelector('main') ?? doc.body;
    const text = (main?.textContent ?? '').trim();
    proseChars = text.length;
    messageCount = text.length > 0 ? Math.max(1, Math.floor(text.length / 600)) : 0;
  }

  let composerChars = 0;
  for (const sel of profile.composerSelectors) {
    const el = doc.querySelector(sel) as HTMLTextAreaElement | HTMLElement | null;
    if (!el) continue;
    const val = 'value' in el && typeof el.value === 'string' ? el.value : (el.textContent ?? '');
    if (val.trim().length > 0) {
      composerChars = val.trim().length;
      break;
    }
  }
  proseChars += composerChars;

  let filesCount = 0;
  let audioCount = 0;
  let foldersCount = 0;
  let imageCount = 0;
  const seenChips = new Set<Element>();

  for (const selector of profile.attachmentSelectors) {
    const chips = doc.querySelectorAll(selector);
    for (const chip of chips) {
      if (seenChips.has(chip)) continue;
      seenChips.add(chip);
      const label = ((chip.textContent ?? '') + ' ' + (chip.getAttribute('aria-label') ?? '')).toLowerCase();
      if (label.includes('audio') || label.includes('.mp3') || label.includes('.wav') || label.includes('voice')) {
        audioCount += 1;
      } else if (label.includes('folder') || label.includes('directory')) {
        foldersCount += 1;
      } else if (label.includes('.png') || label.includes('.jpg') || label.includes('.jpeg') || label.includes('.webp') || label.includes('image')) {
        imageCount += 1;
        filesCount += 1;
      } else {
        filesCount += 1;
      }
    }
  }

  const docOnlyFiles = Math.max(0, filesCount - imageCount);
  const attachmentTokens = docOnlyFiles * 1500 + imageCount * 850 + audioCount * 2000 + foldersCount * 3000;
  const turnOverhead = messageCount * 85;
  const { isGenerating, thinkingDurationSec } = detectStreamingAndThinking(doc);

  let rawTokens = estimateBpeTokens(proseChars, codeChars) + turnOverhead + attachmentTokens;
  const { multiplier, hiddenThinkingTokens, effectiveBurnTokens } = computeEffectiveBurn(
    rawTokens,
    model,
    effort,
    thinkingDurationSec
  );
  let currentTokens = rawTokens + hiddenThinkingTokens;

  const bodyText = (doc.body?.textContent ?? '').slice(0, 6000);
  let rateLimitNotice: string | null = null;
  for (const entry of LIMIT_PATTERNS) {
    if (entry.pattern.test(bodyText)) {
      rateLimitNotice = entry.label;
      break;
    }
  }

  if (rateLimitNotice) {
    currentTokens = Math.max(currentTokens, Math.ceil(cap * 0.95));
  }

  const remaining = Math.max(0, cap - currentTokens);
  const pctUsed = (currentTokens / Math.max(1, cap)) * 100;
  const avgTokensPerMsg = messageCount > 0 ? Math.max(500, Math.round(currentTokens / messageCount)) : 1200;
  const estimatedMessagesLeft = rateLimitNotice || pctUsed >= 85 ? 0 : Math.floor(remaining / avgTokensPerMsg);

  return {
    platform: profile.id,
    platformLabel: profile.label,
    conversationId,
    sessionKey,
    model,
    effort,
    multiplier,
    hiddenThinkingTokens,
    isGenerating,
    currentTokens,
    effectiveBurnTokens,
    contextCap: cap,
    messageCount,
    estimatedMessagesLeft,
    filesCount,
    audioCount,
    foldersCount,
    rateLimitNotice,
  };
}

export function buildHandoverPrompt(scan: ScanResult): string {
  return [
    `[Gloamward Context Handover — ${scan.platformLabel} (${scan.model} • ${scan.effort})]`,
    `Current context: ~${scan.currentTokens.toLocaleString()} / ${scan.contextCap.toLocaleString()} tokens (${scan.messageCount} messages, ${scan.filesCount} files, ${scan.audioCount} audio, ${scan.foldersCount} folders).`,
    `Please summarize our current goals, key decisions, constraints, and exact next steps in a concise, structured brief so I can continue seamlessly in a fresh chat.`,
  ].join('\n');
}
