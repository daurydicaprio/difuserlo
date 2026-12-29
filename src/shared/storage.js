/* Difuserlo — Local Storage Helpers (100% local, zero external requests) */
(function (root) {
  'use strict';

  const Difuserlo = (root.Difuserlo = root.Difuserlo || {});

  const VALID_PEEK_KEYS = new Set(['Alt', 'Control', 'Shift', 'Meta']);
  const FORBIDDEN_KEYS = new Set(['__proto__', 'constructor', 'prototype']);
  const MAX_KEYWORDS = 500;
  const MAX_SITES = 500;
  const MAX_RULES_PER_SITE = 200;
  const MAX_TERM_LEN = 120;
  const MAX_SELECTOR_LEN = 260;

  function dedupeStrings(list, maxItems) {
    const cap = typeof maxItems === 'number' ? maxItems : MAX_KEYWORDS;
    const seen = new Set();
    const out = [];
    for (const item of list) {
      if (out.length >= cap) break;
      if (typeof item !== 'string') continue;
      const clean = item.trim().slice(0, MAX_TERM_LEN);
      if (!clean) continue;
      const key = clean.toLowerCase();
      if (!seen.has(key)) {
        seen.add(key);
        out.push(clean);
      }
    }
    return out;
  }

  /**
   * Security: Validate and sanitize per-site rules (blocks prototype pollution,
   * oversized payloads, and CSS-injecting selectors on JSON import).
   */
  function sanitizeSites(rawSites) {
    const cleanSites = {};
    if (!rawSites || typeof rawSites !== 'object' || Array.isArray(rawSites)) {
      return cleanSites;
    }

    let siteCount = 0;
    for (const [rawHost, rawSite] of Object.entries(rawSites)) {
      if (siteCount >= MAX_SITES) break;
      if (FORBIDDEN_KEYS.has(rawHost)) continue;
      const host = Difuserlo.normalizeHost(rawHost);
      if (!host || FORBIDDEN_KEYS.has(host)) continue;
      if (!rawSite || typeof rawSite !== 'object' || Array.isArray(rawSite)) continue;

      const blurImages = Boolean(rawSite.blurImages);
      const words = Array.isArray(rawSite.words)
        ? dedupeStrings(rawSite.words, MAX_RULES_PER_SITE)
        : [];

      const elements = [];
      const seenSelectors = new Set();
      if (Array.isArray(rawSite.elements)) {
        for (const r of rawSite.elements) {
          if (elements.length >= MAX_RULES_PER_SITE) break;
          if (!r || typeof r !== 'object') continue;
          const selector =
            typeof r.selector === 'string' ? r.selector.trim().slice(0, MAX_SELECTOR_LEN) : '';
          // Reject empty selectors or CSS-breaking characters ({, }, ;, /*)
          if (!selector || /[{};]|\/\*/.test(selector)) continue;
          if (seenSelectors.has(selector)) continue;
          seenSelectors.add(selector);

          const text = typeof r.text === 'string' ? r.text.trim().slice(0, MAX_TERM_LEN) : '';
          const label =
            typeof r.label === 'string' && r.label.trim()
              ? r.label.trim().slice(0, MAX_TERM_LEN)
              : text || selector;
          elements.push({
            id:
              typeof r.id === 'string' && r.id.trim()
                ? r.id.trim().slice(0, 64)
                : `el_${Date.now().toString(36)}_${elements.length}`,
            selector,
            text,
            rememberText: Boolean(r.rememberText && text.length >= 3),
            label,
            createdAt: typeof r.createdAt === 'number' && Number.isFinite(r.createdAt) ? r.createdAt : Date.now()
          });
        }
      }

      if (blurImages || elements.length > 0 || words.length > 0) {
        cleanSites[host] = { blurImages, elements, words };
        siteCount++;
      }
    }
    return cleanSites;
  }

  function mergeWithDefaults(raw) {
    const defaults = Difuserlo.cloneDefaultState();
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return defaults;

    // Graceful migration from v1 'alt-hover' -> 'key-select'
    let peekMode = raw.peekMode;
    if (peekMode === 'alt-hover') {
      peekMode = 'key-select';
    }
    if (!Difuserlo.PEEK_MODES[peekMode]) {
      peekMode = defaults.peekMode;
    }

    const peekKey = VALID_PEEK_KEYS.has(raw.peekKey) ? raw.peekKey : defaults.peekKey;

    const rawShortcuts = raw.shortcuts && typeof raw.shortcuts === 'object' ? raw.shortcuts : {};
    const pickerShortcut =
      rawShortcuts.picker === ''
        ? ''
        : Difuserlo.normalizeShortcut(rawShortcuts.picker) || defaults.shortcuts.picker;
    const panicShortcut =
      rawShortcuts.panic === ''
        ? ''
        : Difuserlo.normalizeShortcut(rawShortcuts.panic) || defaults.shortcuts.panic;

    const rawDetectors = raw.detectors && typeof raw.detectors === 'object' ? raw.detectors : {};
    const detectors = {};
    for (const key of Object.keys(defaults.detectors)) {
      detectors[key] =
        typeof rawDetectors[key] === 'boolean' ? rawDetectors[key] : defaults.detectors[key];
    }

    const merged = {
      enabled: typeof raw.enabled === 'boolean' ? raw.enabled : defaults.enabled,
      autoBlurOnLoad:
        typeof raw.autoBlurOnLoad === 'boolean' ? raw.autoBlurOnLoad : defaults.autoBlurOnLoad,
      theme: raw.theme === 'light' || raw.theme === 'dark' ? raw.theme : 'dark',
      blurLevel: Difuserlo.BLUR_LEVELS[raw.blurLevel] ? raw.blurLevel : defaults.blurLevel,
      peekMode,
      peekKey,
      rememberTextOnPick:
        typeof raw.rememberTextOnPick === 'boolean'
          ? raw.rememberTextOnPick
          : defaults.rememberTextOnPick,
      shortcuts: {
        picker: pickerShortcut,
        panic: panicShortcut
      },
      detectors,
      globalKeywords: Array.isArray(raw.globalKeywords)
        ? dedupeStrings(raw.globalKeywords, MAX_KEYWORDS)
        : [],
      pausedSites: Array.isArray(raw.pausedSites)
        ? dedupeStrings(
            raw.pausedSites.map((h) => Difuserlo.normalizeHost(h)).filter(Boolean),
            MAX_SITES
          )
        : [],
      sites: sanitizeSites(raw.sites)
    };

    return merged;
  }

  function ensureSite(state, hostname) {
    const host = Difuserlo.normalizeHost(hostname);
    if (!host) return null;
    if (!state.sites[host] || typeof state.sites[host] !== 'object') {
      state.sites[host] = {
        blurImages: false,
        elements: [],
        words: []
      };
    } else {
      state.sites[host].blurImages = Boolean(state.sites[host].blurImages);
      state.sites[host].elements = Array.isArray(state.sites[host].elements)
        ? state.sites[host].elements
        : [];
      state.sites[host].words = Array.isArray(state.sites[host].words)
        ? dedupeStrings(state.sites[host].words)
        : [];
    }
    return state.sites[host];
  }

  function pruneEmptySite(state, hostname) {
    const host = Difuserlo.normalizeHost(hostname);
    const site = state.sites[host];
    if (!site) return;
    if (!site.blurImages && site.elements.length === 0 && site.words.length === 0) {
      delete state.sites[host];
    }
  }

  async function getState() {
    const result = await chrome.storage.local.get(Difuserlo.STORAGE_KEY);
    return mergeWithDefaults(result[Difuserlo.STORAGE_KEY]);
  }

  async function saveState(nextState) {
    const clean = mergeWithDefaults(nextState);
    await chrome.storage.local.set({ [Difuserlo.STORAGE_KEY]: clean });
    return clean;
  }

  async function updateState(mutator) {
    const current = await getState();
    const updated = (await mutator(current)) || current;
    return saveState(updated);
  }

  async function setSitePaused(hostname, paused) {
    const host = Difuserlo.normalizeHost(hostname);
    if (!host) return getState();

    return updateState((state) => {
      const list = state.pausedSites.filter((h) => h !== host);
      if (paused) list.unshift(host);
      state.pausedSites = list;
      return state;
    });
  }

  function isSitePaused(state, hostname) {
    const host = Difuserlo.normalizeHost(hostname);
    if (!host || !state || !Array.isArray(state.pausedSites)) return false;
    return state.pausedSites.includes(host);
  }

  async function addSiteElementRule(hostname, rule) {
    const host = Difuserlo.normalizeHost(hostname);
    if (!host || !rule || !rule.selector) return getState();

    return updateState((state) => {
      const site = ensureSite(state, host);
      const existingIdx = site.elements.findIndex((r) => r.selector === rule.selector);
      const entry = {
        id: rule.id || `el_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
        selector: rule.selector,
        text: typeof rule.text === 'string' ? rule.text.trim() : '',
        rememberText: Boolean(rule.rememberText && rule.text && rule.text.trim().length >= 3),
        label: rule.label || rule.text || rule.selector,
        createdAt: Date.now()
      };
      if (existingIdx >= 0) {
        site.elements[existingIdx] = entry;
      } else {
        site.elements.unshift(entry);
      }
      return state;
    });
  }

  async function removeSiteElementRule(hostname, ruleIdOrSelector) {
    const host = Difuserlo.normalizeHost(hostname);
    if (!host) return getState();

    return updateState((state) => {
      const site = state.sites[host];
      if (!site) return state;
      site.elements = site.elements.filter(
        (r) => r.id !== ruleIdOrSelector && r.selector !== ruleIdOrSelector
      );
      pruneEmptySite(state, host);
      return state;
    });
  }

  async function addSiteWord(hostname, word) {
    const host = Difuserlo.normalizeHost(hostname);
    const clean = typeof word === 'string' ? word.trim() : '';
    if (!host || clean.length < 2) return getState();

    return updateState((state) => {
      const site = ensureSite(state, host);
      site.words = dedupeStrings([clean, ...site.words]);
      return state;
    });
  }

  async function removeSiteWord(hostname, word) {
    const host = Difuserlo.normalizeHost(hostname);
    if (!host) return getState();

    return updateState((state) => {
      const site = state.sites[host];
      if (!site) return state;
      const target = String(word || '').trim().toLowerCase();
      site.words = site.words.filter((w) => w.toLowerCase() !== target);
      pruneEmptySite(state, host);
      return state;
    });
  }

  async function clearSiteRules(hostname) {
    const host = Difuserlo.normalizeHost(hostname);
    if (!host) return getState();

    return updateState((state) => {
      delete state.sites[host];
      return state;
    });
  }

  async function setSiteBlurImages(hostname, enabled) {
    const host = Difuserlo.normalizeHost(hostname);
    if (!host) return getState();

    return updateState((state) => {
      const site = ensureSite(state, host);
      site.blurImages = Boolean(enabled);
      pruneEmptySite(state, host);
      return state;
    });
  }

  async function addGlobalKeyword(word) {
    const clean = typeof word === 'string' ? word.trim() : '';
    if (clean.length < 2) return getState();

    return updateState((state) => {
      state.globalKeywords = dedupeStrings([clean, ...state.globalKeywords]);
      return state;
    });
  }

  async function removeGlobalKeyword(word) {
    const target = String(word || '').trim().toLowerCase();
    return updateState((state) => {
      state.globalKeywords = state.globalKeywords.filter((w) => w.toLowerCase() !== target);
      return state;
    });
  }

  Difuserlo.storage = {
    mergeWithDefaults,
    dedupeStrings,
    ensureSite,
    getState,
    saveState,
    updateState,
    setSitePaused,
    isSitePaused,
    addSiteElementRule,
    removeSiteElementRule,
    addSiteWord,
    removeSiteWord,
    clearSiteRules,
    setSiteBlurImages,
    addGlobalKeyword,
    removeGlobalKeyword
  };

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = Difuserlo.storage;
  }
})(typeof globalThis !== 'undefined' ? globalThis : window);
