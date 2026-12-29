/* Difuserlo — Shared Constants, Defaults & Shortcut Helpers (Version .001) */
(function (root) {
  'use strict';

  const Difuserlo = (root.Difuserlo = root.Difuserlo || {});

  Difuserlo.APP = Object.freeze({
    NAME: 'Difuserlo',
    VERSION_LABEL: 'Version .001',
    AUTHOR_LINKS: [
      { label: 'daurydicaprio.com', url: 'https://daurydicaprio.com' },
      { label: 'daury.dev', url: 'https://daury.dev' }
    ]
  });

  Difuserlo.STORAGE_KEY = 'difuserlo_state_v1';

  Difuserlo.BLUR_LEVELS = Object.freeze({
    light: { label: 'Light', px: 6 },
    medium: { label: 'Medium', px: 11 },
    strong: { label: 'Strong', px: 18 }
  });

  Difuserlo.PEEK_MODES = Object.freeze({
    fixed: {
      label: 'Fixed',
      shortLabel: 'Fixed',
      description: 'Never reveals on hover or click. Safest for livestreams.'
    },
    'key-hover': {
      label: 'Hold Key + Hover',
      shortLabel: 'Key + Hover',
      description: 'Hold your Peek key and hover over a blurred item to glance underneath.'
    },
    'key-select': {
      label: 'Hold Key + Click',
      shortLabel: 'Key + Click',
      description: 'Hold your Peek key and click any blurred item to toggle reveal (hover also peeks).'
    }
  });

  Difuserlo.PEEK_KEYS = Object.freeze([
    { value: 'Alt', label: 'Alt' },
    { value: 'Control', label: 'Ctrl' },
    { value: 'Shift', label: 'Shift' },
    { value: 'Meta', label: 'Cmd / Super' }
  ]);

  Difuserlo.DEFAULT_SHORTCUTS = Object.freeze({
    picker: 'Alt+Shift+D',
    panic: 'Alt+Shift+P'
  });

  Difuserlo.DETECTOR_META = Object.freeze([
    {
      key: 'emails',
      shortLabel: 'Emails',
      label: 'Email Addresses',
      description: 'Automatically blurs email addresses in text, menus, selects, iframes, and inputs.'
    },
    {
      key: 'cards',
      shortLabel: 'Cards',
      label: 'Credit & Debit Cards',
      description: 'Validates card numbers via Luhn checksum plus masked cards (e.g. •••• 4242) to avoid false positives.'
    },
    {
      key: 'tokens',
      shortLabel: 'Keys',
      label: 'API Keys, DB URLs & SSH/GPG',
      description: 'Detects Stripe/GitHub/GitLab/AWS/OpenAI/webhook tokens, database URLs with passwords, JWTs, SSH fingerprints & keys, and GPG fingerprints.'
    },
    {
      key: 'addresses',
      shortLabel: 'Address',
      label: 'Street & Postal Addresses',
      description: 'Smart local detection for English & Spanish street addresses, apartments, postal/ZIP lines, and billing address fields.'
    },
    {
      key: 'phones',
      shortLabel: 'Phones',
      label: 'Phone Numbers',
      description: 'Detects international and regional phone formats without touching dates or plain numbers.'
    }
  ]);

  Difuserlo.DEFAULT_STATE = Object.freeze({
    enabled: true,
    autoBlurOnLoad: true, // Auto-hide sensitive data on page load & reload by default
    theme: 'dark', // Dark mode by default
    blurLevel: 'medium', // 'light' | 'medium' | 'strong'
    peekMode: 'key-select', // 'fixed' | 'key-hover' | 'key-select'
    peekKey: 'Alt', // 'Alt' | 'Control' | 'Shift' | 'Meta'
    rememberTextOnPick: true, // Smart memory: element + text
    shortcuts: {
      picker: 'Alt+Shift+D',
      panic: 'Alt+Shift+P'
    },
    globalKeywords: [], // string[]
    detectors: {
      emails: true,
      cards: true,
      tokens: true,
      addresses: true,
      phones: false
    },
    pausedSites: [], // string[] hostnames temporarily paused
    sites: {}
  });

  Difuserlo.cloneDefaultState = function cloneDefaultState() {
    return JSON.parse(JSON.stringify(Difuserlo.DEFAULT_STATE));
  };

  Difuserlo.normalizeHost = function normalizeHost(urlOrHost) {
    if (!urlOrHost || typeof urlOrHost !== 'string') return '';
    const trimmed = urlOrHost.trim();
    if (!trimmed) return '';
    try {
      if (trimmed.includes('://')) {
        const parsed = new URL(trimmed);
        if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
          return '';
        }
        return parsed.hostname.toLowerCase();
      }
      if (/^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(trimmed)) {
        return '';
      }
      return trimmed.toLowerCase().split('/')[0].split(':')[0];
    } catch {
      return '';
    }
  };

  Difuserlo.isSupportedUrl = function isSupportedUrl(url) {
    if (!url || typeof url !== 'string') return false;
    return /^https?:\/\//i.test(url);
  };

  // --- Layout-safe Keyboard Shortcut Helpers (works across Chromium / Helium Browser / Linux / macOS) ---

  const MODIFIER_KEYS = new Set(['Control', 'Shift', 'Alt', 'Meta', 'AltGraph']);

  function codeToKeyLabel(code, fallbackKey) {
    if (typeof code === 'string' && code) {
      if (/^Key([A-Z])$/.test(code)) return code.slice(3);
      if (/^Digit([0-9])$/.test(code)) return code.slice(5);
      if (/^F([1-9]|1[0-2])$/.test(code)) return code;
      const map = {
        Space: 'Space',
        Backquote: '`',
        Minus: '-',
        Equal: '=',
        BracketLeft: '[',
        BracketRight: ']',
        Backslash: '\\',
        Semicolon: ';',
        Quote: "'",
        Comma: ',',
        Period: '.',
        Slash: '/'
      };
      if (map[code]) return map[code];
    }
    if (typeof fallbackKey === 'string' && fallbackKey.length === 1) {
      return fallbackKey.toUpperCase();
    }
    return fallbackKey || '';
  }

  /**
   * Convert a KeyboardEvent into a canonical shortcut string like "Ctrl+Shift+X" or "Alt+Shift+D".
   * Returns '' if only a modifier key was pressed or if invalid.
   */
  Difuserlo.eventToShortcut = function eventToShortcut(e) {
    if (!e || MODIFIER_KEYS.has(e.key)) return '';
    const keyLabel = codeToKeyLabel(e.code, e.key);
    if (!keyLabel || keyLabel === 'Escape' || keyLabel === 'Tab' || keyLabel === 'Enter') {
      return '';
    }

    const parts = [];
    if (e.ctrlKey) parts.push('Ctrl');
    if (e.altKey) parts.push('Alt');
    if (e.shiftKey) parts.push('Shift');
    if (e.metaKey) parts.push('Meta');

    // Allow standalone function keys (F1-F12), otherwise require at least one modifier
    const isFunctionKey = /^F([1-9]|1[0-2])$/.test(keyLabel);
    if (parts.length === 0 && !isFunctionKey) return '';

    parts.push(keyLabel);
    return parts.join('+');
  };

  /**
   * Normalize any user-supplied shortcut string into canonical modifier order: Ctrl+Alt+Shift+Meta+Key.
   */
  Difuserlo.normalizeShortcut = function normalizeShortcut(str) {
    if (typeof str !== 'string') return '';
    const rawParts = str
      .split('+')
      .map((s) => s.trim())
      .filter(Boolean);
    if (rawParts.length === 0) return '';

    let ctrl = false;
    let alt = false;
    let shift = false;
    let meta = false;
    let mainKey = '';

    for (const part of rawParts) {
      const lower = part.toLowerCase();
      if (lower === 'ctrl' || lower === 'control') ctrl = true;
      else if (lower === 'alt' || lower === 'option') alt = true;
      else if (lower === 'shift') shift = true;
      else if (lower === 'meta' || lower === 'cmd' || lower === 'command' || lower === 'super') {
        meta = true;
      } else {
        mainKey = part.length === 1 ? part.toUpperCase() : part;
      }
    }

    if (!mainKey) return '';
    const isFunctionKey = /^F([1-9]|1[0-2])$/i.test(mainKey);
    if (isFunctionKey) mainKey = mainKey.toUpperCase();
    if (!ctrl && !alt && !shift && !meta && !isFunctionKey) return '';

    const out = [];
    if (ctrl) out.push('Ctrl');
    if (alt) out.push('Alt');
    if (shift) out.push('Shift');
    if (meta) out.push('Meta');
    out.push(mainKey);
    return out.join('+');
  };

  /**
   * Check whether a KeyboardEvent matches a configured shortcut string.
   */
  Difuserlo.matchesShortcut = function matchesShortcut(e, shortcutStr) {
    const normalized = Difuserlo.normalizeShortcut(shortcutStr);
    if (!normalized) return false;
    const pressed = Difuserlo.eventToShortcut(e);
    return Boolean(pressed && pressed === normalized);
  };

  Difuserlo.formatPeekKey = function formatPeekKey(key) {
    const found = Difuserlo.PEEK_KEYS.find((k) => k.value === key);
    return found ? found.label : 'Alt';
  };

  /**
   * Mask a sensitive string keeping ONLY its first visible character (e.g. "daury" -> "d••••").
   * Keeps saved keywords/rules recognizable without exposing them while screen recording.
   */
  Difuserlo.maskKeepInitial = function maskKeepInitial(value) {
    const clean = typeof value === 'string' ? value.trim() : '';
    if (!clean) return '••••';
    const chars = Array.from(clean);
    if (chars.length <= 1) return `${chars[0]}•••`;
    const dotCount = Math.min(10, Math.max(4, chars.length - 1));
    return `${chars[0]}${'•'.repeat(dotCount)}`;
  };

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = Difuserlo;
  }
})(typeof globalThis !== 'undefined' ? globalThis : window);
