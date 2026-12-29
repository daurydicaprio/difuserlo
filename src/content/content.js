/* Difuserlo — All-Frames & Shadow-DOM Privacy Blur Engine (Version .001) */
(function (root) {
  'use strict';

  const Difuserlo = root.Difuserlo;
  if (!Difuserlo || !Difuserlo.detectors || !Difuserlo.storage) return;

  if (root.__difuserloEngine) {
    root.__difuserloEngine.refresh();
    return;
  }

  const SKIP_TAGS = new Set([
    'SCRIPT',
    'STYLE',
    'NOSCRIPT',
    'TEMPLATE',
    'HEAD',
    'TITLE',
    'META',
    'LINK',
    'IFRAME',
    'OBJECT',
    'EMBED',
    'SVG',
    'MATH',
    'TEXTAREA',
    'INPUT',
    'SELECT',
    'OPTION',
    'OPTGROUP'
  ]);

  const COMPACT_CONTAINER_SELECTOR = 'a, button, code, dd, td, th, li, p, span, div, label, strong, em, b';

  const IS_TOP_FRAME = (() => {
    try {
      return window === window.top;
    } catch {
      return false;
    }
  })();

  const HOST = Difuserlo.normalizeHost(window.location.href);
  let topHost = HOST; // Resolved via background for cross-origin iframes (e.g. ogs.google.com)

  let currentState = Difuserlo.cloneDefaultState();
  let manuallyActivated = false;
  let compiledMatcher = null;
  let observer = null;
  let scanScheduled = false;
  let isApplying = false;

  const shadowObservers = new Map(); // ShadowRoot -> MutationObserver (pruned on disconnect)
  const shadowSheets = new WeakMap(); // ShadowRoot -> CSSStyleSheet
  const pendingMutationRoots = new Set();
  let lastBadgeKey = '';
  let earlySelectorSheet = null;
  let contextAlive = true;

  /**
   * Detect when the extension has been hot-reloaded or updated while a tab stays open,
   * and gracefully disconnect observers so Chromium never logs "Extension context invalidated."
   */
  function isExtensionContextValid() {
    if (!contextAlive) return false;
    if (typeof chrome === 'undefined' || !chrome.runtime) return true; // Test harness without full runtime
    // In real Chrome extension contexts, chrome.runtime.id becomes undefined once invalidated
    if ('id' in chrome.runtime && !chrome.runtime.id) {
      teardownOnContextInvalidated();
      return false;
    }
    return true;
  }

  function teardownOnContextInvalidated() {
    if (!contextAlive) return;
    contextAlive = false;
    if (observer) {
      try {
        observer.disconnect();
      } catch {
        // Ignore
      }
      observer = null;
    }
    for (const obs of shadowObservers.values()) {
      try {
        obs.disconnect();
      } catch {
        // Ignore
      }
    }
    shadowObservers.clear();
    pendingMutationRoots.clear();
  }

  function safeSendMessage(payload) {
    if (!isExtensionContextValid()) return Promise.resolve(null);
    if (typeof chrome === 'undefined' || !chrome.runtime || !chrome.runtime.sendMessage) {
      return Promise.resolve(null);
    }
    try {
      return Promise.resolve(chrome.runtime.sendMessage(payload)).catch((err) => {
        if (err && /Extension context invalidated/i.test(String(err))) {
          teardownOnContextInvalidated();
        }
        return null;
      });
    } catch (err) {
      if (err && /Extension context invalidated/i.test(String(err))) {
        teardownOnContextInvalidated();
      }
      return Promise.resolve(null);
    }
  }

  let peekKeyHeld = false;

  let pickerActive = false;
  let hoveredTarget = null;
  let highlightEl = null;
  let tagEl = null;
  let hudEl = null;

  let panicActive = false;
  let panicEl = null;

  let toastTimer = null;
  let toastEl = null;

  let stashedOriginalDocTitle = null;
  let lastMaskedDocTitle = null;
  let earlySelectorStyleEl = null;
  let syncBudgetWindowStart = 0;
  let syncBudgetMsUsed = 0;

  // --- Utility Helpers ---

  function getActiveHosts() {
    const hosts = [];
    if (HOST) hosts.push(HOST);
    if (topHost && topHost !== HOST) hosts.push(topHost);
    return hosts;
  }

  function isPausedOnCurrentSite() {
    if (!currentState.enabled) return true;
    for (const h of getActiveHosts()) {
      if (Difuserlo.storage.isSitePaused(currentState, h)) return true;
    }
    return false;
  }

  function shouldRunBlur() {
    if (isPausedOnCurrentSite()) return false;
    return Boolean(currentState.autoBlurOnLoad || manuallyActivated);
  }

  function isDifuserloUI(node) {
    if (!node) return false;
    const el = node.nodeType === Node.ELEMENT_NODE ? node : node.parentElement;
    if (!el || typeof el.closest !== 'function') return false;
    return Boolean(el.closest('[data-difuserlo-ui="true"]'));
  }

  function isStableId(id) {
    if (!id || id.length > 64) return false;
    if (/^:r[0-9a-z]+:$/i.test(id)) return false;
    if (/^[0-9a-f]{8}-[0-9a-f]{4}-/i.test(id)) return false;
    if (/[0-9]{5,}/.test(id)) return false;
    return true;
  }

  function isStableClassName(cls) {
    if (!cls || cls.length < 2 || cls.length > 48) return false;
    if (cls.startsWith('difuserlo-')) return false;
    if (/^(?:css|sc|jsx|styled|chakra|MuiBox|tw)-[A-Za-z0-9_-]{5,}$/.test(cls)) return false;
    if (/[\[\]:/!@#%^*()+={}|\\<>?]/.test(cls)) return false;
    if (/\d{4,}/.test(cls)) return false;
    return true;
  }

  function safeQueryAll(selector, scope) {
    if (!selector) return [];
    const targetScope = scope || document;
    try {
      return Array.from(targetScope.querySelectorAll(selector));
    } catch {
      return [];
    }
  }

  /**
   * Deep elementFromPoint that pierces open Shadow DOM roots.
   */
  function deepElementFromPoint(x, y) {
    let el = document.elementFromPoint(x, y);
    let guard = 0;
    while (el && el.shadowRoot && guard < 12) {
      const inner = el.shadowRoot.elementFromPoint(x, y);
      if (!inner || inner === el) break;
      el = inner;
      guard++;
    }
    return el;
  }

  /**
   * Generate a resilient CSS selector within the element's root (Document or ShadowRoot).
   */
  function buildStableSelector(el) {
    if (!el || el.nodeType !== Node.ELEMENT_NODE) return '';
    const rootNode = typeof el.getRootNode === 'function' ? el.getRootNode() : document;
    const scope = rootNode && typeof rootNode.querySelectorAll === 'function' ? rootNode : document;

    if (isStableId(el.id)) {
      const sel = `#${CSS.escape(el.id)}`;
      if (safeQueryAll(sel, scope).length === 1) return sel;
    }

    const preferredAttrs = ['data-testid', 'data-test', 'data-cy', 'name', 'aria-label'];
    for (const attr of preferredAttrs) {
      const val = el.getAttribute(attr);
      if (val && val.length <= 80 && !val.includes('"')) {
        const sel = `${el.tagName.toLowerCase()}[${attr}="${CSS.escape(val)}"]`;
        if (safeQueryAll(sel, scope).length === 1) return sel;
      }
    }

    const parts = [];
    let current = el;
    let depth = 0;
    while (
      current &&
      current.nodeType === Node.ELEMENT_NODE &&
      current !== document.body &&
      depth < 6
    ) {
      const tag = current.tagName.toLowerCase();

      if (isStableId(current.id)) {
        parts.unshift(`#${CSS.escape(current.id)}`);
        break;
      }

      const stableClasses = Array.from(current.classList || [])
        .filter(isStableClassName)
        .slice(0, 2);

      let part = tag;
      if (stableClasses.length > 0) {
        part += stableClasses.map((c) => `.${CSS.escape(c)}`).join('');
      }

      const parent = current.parentElement;
      if (parent) {
        const sameTagSiblings = Array.from(parent.children).filter(
          (child) => child.tagName === current.tagName
        );
        if (sameTagSiblings.length > 1) {
          const idx = sameTagSiblings.indexOf(current) + 1;
          part += `:nth-of-type(${idx})`;
        }
      }

      parts.unshift(part);
      const candidate = parts.join(' > ');
      if (safeQueryAll(candidate, scope).length === 1) {
        return candidate;
      }

      current = parent;
      depth++;
    }

    return parts.join(' > ');
  }

  function extractMeaningfulText(el) {
    if (!el) return '';
    let raw = '';
    if (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA') {
      raw = el.value || '';
    } else {
      const childCount = el.querySelectorAll('*').length;
      if (childCount > 8) return '';
      raw = el.innerText || el.textContent || '';
    }
    const normalized = raw.replace(/\s+/g, ' ').trim();
    if (normalized.length < 3 || normalized.length > 100) return '';
    return normalized;
  }

  /**
   * Safe structural descriptor for on-screen hover tooltips (NEVER leaks element text or input values!).
   */
  function getSafeStructuralLabel(el) {
    if (!el || el.nodeType !== Node.ELEMENT_NODE) return 'element';
    const tag = el.tagName.toLowerCase();
    if (isStableId(el.id)) return `${tag}#${el.id}`;
    const nameAttr = el.getAttribute('name');
    if (nameAttr && nameAttr.length <= 32) return `${tag}[name="${nameAttr}"]`;
    const cls = Array.from(el.classList || []).filter(isStableClassName)[0];
    return cls ? `${tag}.${cls}` : tag;
  }

  function getElementLabel(el, extractedText) {
    if (extractedText) {
      return extractedText.length > 36 ? `${extractedText.slice(0, 35)}…` : extractedText;
    }
    return getSafeStructuralLabel(el);
  }

  // --- Shadow DOM Support ---

  function getShadowStyleText() {
    const blurDef = Difuserlo.BLUR_LEVELS[currentState.blurLevel] || Difuserlo.BLUR_LEVELS.medium;
    const peekEnabled = currentState.peekMode === 'key-hover' || currentState.peekMode === 'key-select';
    return `
      .difuserlo-blurred-el, .difuserlo-blur-token {
        filter: blur(${blurDef.px}px) !important;
        transition: filter 140ms ease !important;
        user-select: none !important;
        -webkit-user-select: none !important;
      }
      .difuserlo-blur-token { display: inline !important; border-radius: 3px !important; }
      .difuserlo-blurred-el.difuserlo-temp-revealed,
      .difuserlo-blur-token.difuserlo-temp-revealed {
        filter: none !important;
        outline: 1.5px dashed rgba(245, 166, 35, 0.72) !important;
        outline-offset: 2px !important;
        border-radius: 4px !important;
      }
      ${
        peekEnabled && peekKeyHeld
          ? `.difuserlo-blurred-el:hover, .difuserlo-blur-token:hover { filter: none !important; cursor: pointer !important; }`
          : ''
      }
    `;
  }

  function pruneDisconnectedShadowRoots() {
    for (const [sr, obs] of shadowObservers.entries()) {
      if (!sr.host || !sr.host.isConnected) {
        try {
          obs.disconnect();
        } catch {
          // Ignore
        }
        shadowObservers.delete(sr);
      }
    }
  }

  function applyShadowCss(shadowRoot, cssText) {
    // Prefer constructable CSSStyleSheet (bypasses strict page style-src CSP in Chromium)
    if (typeof CSSStyleSheet !== 'undefined' && Array.isArray(shadowRoot.adoptedStyleSheets)) {
      try {
        let sheet = shadowSheets.get(shadowRoot);
        if (!sheet) {
          sheet = new CSSStyleSheet();
          shadowSheets.set(shadowRoot, sheet);
          shadowRoot.adoptedStyleSheets = [...shadowRoot.adoptedStyleSheets, sheet];
        }
        sheet.replaceSync(cssText);
        return;
      } catch {
        // Fall back to <style>
      }
    }
    let styleEl = shadowRoot.querySelector('style[data-difuserlo-shadow-style="true"]');
    if (!styleEl) {
      styleEl = document.createElement('style');
      styleEl.setAttribute('data-difuserlo-shadow-style', 'true');
      shadowRoot.appendChild(styleEl);
    }
    styleEl.textContent = cssText;
  }

  function ensureShadowRootTracked(shadowRoot) {
    if (!shadowRoot) return;
    applyShadowCss(shadowRoot, getShadowStyleText());

    if (!shadowObservers.has(shadowRoot)) {
      const srObserver = new MutationObserver((mutations) => {
        if (isApplying || !shouldRunBlur()) return;
        for (const m of mutations) {
          if (m.type === 'childList' && (m.addedNodes.length > 0 || m.removedNodes.length > 0)) {
            queueRootForScan(shadowRoot);
            return;
          }
          if (m.type === 'characterData') {
            queueRootForScan(shadowRoot);
            return;
          }
        }
      });
      srObserver.observe(shadowRoot, { childList: true, subtree: true, characterData: true });
      shadowObservers.set(shadowRoot, srObserver);
    }
  }

  function syncAllShadowStyles() {
    pruneDisconnectedShadowRoots();
    const css = getShadowStyleText();
    for (const sr of shadowObservers.keys()) {
      applyShadowCss(sr, css);
    }
  }

  function collectShadowRoots(rootNode) {
    const found = [];
    if (!rootNode || typeof rootNode.querySelectorAll !== 'function') return found;
    const all = rootNode.querySelectorAll('*');
    for (const el of all) {
      if (el.shadowRoot) {
        ensureShadowRootTracked(el.shadowRoot);
        found.push(el.shadowRoot);
        found.push(...collectShadowRoots(el.shadowRoot));
      }
    }
    return found;
  }

  /**
   * Apply zero-specificity (:where) CSS rules for saved element selectors using constructable
   * CSSStyleSheet (bypasses strict style-src CSP, preserves Hold-Key+Hover peek, 0ms flash!).
   */
  function syncEarlySelectorStyle() {
    const rootEl = document.documentElement;
    if (!rootEl) return;

    const clearEarly = () => {
      if (earlySelectorSheet) {
        try {
          earlySelectorSheet.replaceSync('');
        } catch {
          // Ignore
        }
      }
      if (earlySelectorStyleEl) {
        earlySelectorStyleEl.remove();
        earlySelectorStyleEl = null;
      }
    };

    if (!shouldRunBlur()) {
      clearEarly();
      return;
    }

    const safeSelectors = [];
    for (const h of getActiveHosts()) {
      const site = currentState.sites && currentState.sites[h];
      if (!site || !Array.isArray(site.elements)) continue;
      for (const rule of site.elements) {
        if (
          rule &&
          typeof rule.selector === 'string' &&
          rule.selector.trim() &&
          !/[{};]|\/\*/.test(rule.selector)
        ) {
          safeSelectors.push(rule.selector.trim());
        }
      }
    }

    if (safeSelectors.length === 0) {
      clearEarly();
      return;
    }

    // :where(...) has 0 specificity so Hold-Key+Hover peek in content.css always overrides cleanly!
    const cssText = `:where(${safeSelectors.join(', ')}):not(.difuserlo-temp-revealed) {\n  filter: blur(var(--difuserlo-blur, 11px)) !important;\n  user-select: none !important;\n}`;

    if (typeof CSSStyleSheet !== 'undefined' && Array.isArray(document.adoptedStyleSheets)) {
      try {
        if (!earlySelectorSheet) {
          earlySelectorSheet = new CSSStyleSheet();
          document.adoptedStyleSheets = [...document.adoptedStyleSheets, earlySelectorSheet];
        }
        earlySelectorSheet.replaceSync(cssText);
        return;
      } catch {
        // Fall back to <style>
      }
    }

    if (earlySelectorStyleEl && !earlySelectorStyleEl.isConnected) {
      earlySelectorStyleEl = null;
    }
    if (!earlySelectorStyleEl) {
      earlySelectorStyleEl = document.createElement('style');
      earlySelectorStyleEl.id = 'difuserlo-early-selectors';
      earlySelectorStyleEl.setAttribute('data-difuserlo-ui', 'true');
      (document.head || rootEl).appendChild(earlySelectorStyleEl);
    }
    earlySelectorStyleEl.textContent = cssText;
  }

  // --- Core Styling & Teardown ---

  function applyDocumentSettings() {
    const rootEl = document.documentElement;
    if (!rootEl) return;

    const blurDef = Difuserlo.BLUR_LEVELS[currentState.blurLevel] || Difuserlo.BLUR_LEVELS.medium;
    rootEl.style.setProperty('--difuserlo-blur', `${blurDef.px}px`);

    const peekEnabled =
      currentState.peekMode === 'key-hover' || currentState.peekMode === 'key-select';
    rootEl.classList.toggle('difuserlo-peek-enabled', peekEnabled);
    rootEl.classList.toggle('difuserlo-peek-key-held', peekEnabled && peekKeyHeld);

    const anyBlurImages = getActiveHosts().some(
      (h) => currentState.sites && currentState.sites[h] && currentState.sites[h].blurImages
    );
    rootEl.classList.toggle('difuserlo-blur-images', Boolean(shouldRunBlur() && anyBlurImages));

    syncEarlySelectorStyle();
    syncAllShadowStyles();
  }

  function maskSensitiveString(str) {
    if (!compiledMatcher || !str || typeof str !== 'string') return null;
    const matches = compiledMatcher.findMatches(str);
    if (matches.length === 0) return null;

    let out = '';
    let cursor = 0;
    for (const r of matches) {
      if (r.start > cursor) out += str.slice(cursor, r.start);
      const len = Math.min(16, Math.max(6, r.end - r.start));
      out += '•'.repeat(len);
      cursor = r.end;
    }
    if (cursor < str.length) out += str.slice(cursor);
    return out;
  }

  function restoreSelectOptions(selectEl) {
    if (!selectEl || !selectEl.options) return;
    for (const opt of selectEl.options) {
      if (opt.hasAttribute('data-difuserlo-orig-text')) {
        opt.textContent = opt.getAttribute('data-difuserlo-orig-text') || '';
        opt.removeAttribute('data-difuserlo-orig-text');
      }
      if (opt.hasAttribute('data-difuserlo-synth-val')) {
        opt.removeAttribute('value');
        opt.removeAttribute('data-difuserlo-synth-val');
      }
      if (opt.hasAttribute('data-difuserlo-orig-label')) {
        opt.setAttribute('label', opt.getAttribute('data-difuserlo-orig-label') || '');
        opt.removeAttribute('data-difuserlo-orig-label');
      }
    }
  }

  function maskSelectOptions(selectEl) {
    if (!selectEl || !selectEl.options || !compiledMatcher) return;
    if (selectEl.classList.contains('difuserlo-temp-revealed')) {
      restoreSelectOptions(selectEl);
      return;
    }
    for (const opt of selectEl.options) {
      const origText = opt.hasAttribute('data-difuserlo-orig-text')
        ? opt.getAttribute('data-difuserlo-orig-text')
        : opt.textContent || '';
      const maskedText = maskSensitiveString(origText);
      if (maskedText !== null) {
        // Preserve implicit value on <option> elements lacking an explicit value="" attribute
        if (!opt.hasAttribute('value')) {
          opt.setAttribute('value', origText);
          opt.setAttribute('data-difuserlo-synth-val', '1');
        }
        if (!opt.hasAttribute('data-difuserlo-orig-text')) {
          opt.setAttribute('data-difuserlo-orig-text', origText);
        }
        if (opt.textContent !== maskedText) {
          opt.textContent = maskedText;
        }
      } else if (opt.hasAttribute('data-difuserlo-orig-text')) {
        opt.textContent = origText;
        opt.removeAttribute('data-difuserlo-orig-text');
        if (opt.hasAttribute('data-difuserlo-synth-val')) {
          opt.removeAttribute('value');
          opt.removeAttribute('data-difuserlo-synth-val');
        }
      }

      if (opt.hasAttribute('label') || opt.hasAttribute('data-difuserlo-orig-label')) {
        const origLabel = opt.hasAttribute('data-difuserlo-orig-label')
          ? opt.getAttribute('data-difuserlo-orig-label')
          : opt.getAttribute('label') || '';
        const maskedLabel = maskSensitiveString(origLabel);
        if (maskedLabel !== null) {
          if (!opt.hasAttribute('data-difuserlo-orig-label')) {
            opt.setAttribute('data-difuserlo-orig-label', origLabel);
          }
          if (opt.getAttribute('label') !== maskedLabel) {
            opt.setAttribute('label', maskedLabel);
          }
        } else if (opt.hasAttribute('data-difuserlo-orig-label')) {
          opt.setAttribute('label', origLabel);
          opt.removeAttribute('data-difuserlo-orig-label');
        }
      }
    }
  }

  function syncDocumentTitleMask() {
    if (!IS_TOP_FRAME) return;
    if (!shouldRunBlur() || !compiledMatcher || !compiledMatcher.hasAnyRules) {
      if (stashedOriginalDocTitle !== null && document.title === lastMaskedDocTitle) {
        document.title = stashedOriginalDocTitle;
      }
      stashedOriginalDocTitle = null;
      lastMaskedDocTitle = null;
      return;
    }

    const currentTitle = document.title || '';
    // If site updated title dynamically (e.g. Gmail navigation), capture the fresh unmasked title
    if (stashedOriginalDocTitle === null || currentTitle !== lastMaskedDocTitle) {
      stashedOriginalDocTitle = currentTitle;
    }

    const masked = maskSensitiveString(stashedOriginalDocTitle);
    if (masked !== null) {
      lastMaskedDocTitle = masked;
      if (document.title !== masked) {
        document.title = masked;
      }
    } else {
      if (document.title !== stashedOriginalDocTitle) {
        document.title = stashedOriginalDocTitle;
      }
      lastMaskedDocTitle = null;
    }
  }

  function clearBlursInScope(scope) {
    if (!scope || typeof scope.querySelectorAll !== 'function') return;

    // 1. Restore any stashed sensitive title tooltips
    const stashedTitles = scope.querySelectorAll('[data-difuserlo-orig-title]');
    for (const el of stashedTitles) {
      el.setAttribute('title', el.getAttribute('data-difuserlo-orig-title') || '');
      el.removeAttribute('data-difuserlo-orig-title');
    }

    // 2. Restore masked <select> and <datalist> <option> labels/values
    for (const sel of scope.querySelectorAll('select')) {
      restoreSelectOptions(sel);
    }
    for (const opt of scope.querySelectorAll('datalist option')) {
      if (opt.hasAttribute('data-difuserlo-orig-val')) {
        opt.setAttribute('value', opt.getAttribute('data-difuserlo-orig-val') || '');
        opt.removeAttribute('data-difuserlo-orig-val');
      }
      if (opt.hasAttribute('data-difuserlo-orig-text')) {
        opt.textContent = opt.getAttribute('data-difuserlo-orig-text') || '';
        opt.removeAttribute('data-difuserlo-orig-text');
      }
      if (opt.hasAttribute('data-difuserlo-orig-label')) {
        opt.setAttribute('label', opt.getAttribute('data-difuserlo-orig-label') || '');
        opt.removeAttribute('data-difuserlo-orig-label');
      }
    }

    // 3. Remove element-level blur markers
    const blurredEls = scope.querySelectorAll('.difuserlo-blurred-el');
    for (const el of blurredEls) {
      el.classList.remove('difuserlo-blurred-el', 'difuserlo-temp-revealed');
      el.removeAttribute('data-difuserlo-rule-id');
      el.removeAttribute('data-difuserlo-auto');
    }

    // 4. Unwrap inline token spans cleanly back to original text nodes
    const tokenSpans = scope.querySelectorAll('span.difuserlo-blur-token');
    const touchedParents = new Set();
    for (const span of tokenSpans) {
      const parent = span.parentNode;
      if (!parent) continue;
      const textNode = document.createTextNode(span.textContent || '');
      parent.replaceChild(textNode, span);
      touchedParents.add(parent);
    }
    for (const parent of touchedParents) {
      try {
        parent.normalize();
      } catch {
        // Ignore disconnected nodes
      }
    }
  }

  function clearAllBlurs() {
    clearBlursInScope(document);
    pruneDisconnectedShadowRoots();
    for (const sr of shadowObservers.keys()) {
      clearBlursInScope(sr);
    }
  }

  function buildActiveMatcher() {
    const siteWords = [];
    for (const h of getActiveHosts()) {
      const site = currentState.sites && currentState.sites[h];
      if (!site) continue;
      if (Array.isArray(site.words)) {
        siteWords.push(...site.words);
      }
      if (Array.isArray(site.elements)) {
        for (const elRule of site.elements) {
          if (elRule.rememberText && elRule.text) {
            siteWords.push(elRule.text);
          }
        }
      }
    }

    return Difuserlo.detectors.createMatcher({
      detectors: currentState.detectors,
      globalKeywords: currentState.globalKeywords,
      siteWords
    });
  }

  // --- DOM Scanning & Blurring ---

  function queryIncludingSelf(rootNode, selector) {
    const list = safeQueryAll(selector, rootNode);
    if (
      rootNode &&
      rootNode.nodeType === Node.ELEMENT_NODE &&
      typeof rootNode.matches === 'function'
    ) {
      try {
        if (rootNode.matches(selector)) list.unshift(rootNode);
      } catch {
        // Ignore invalid selector
      }
    }
    return list;
  }

  function applySelectorRulesInScope(scope) {
    const hosts = getActiveHosts();
    for (const h of hosts) {
      const site = currentState.sites && currentState.sites[h];
      if (!site || !Array.isArray(site.elements) || site.elements.length === 0) continue;

      for (const rule of site.elements) {
        if (!rule.selector) continue;
        const matches = queryIncludingSelf(scope, rule.selector);
        for (const el of matches) {
          if (isDifuserloUI(el)) continue;
          el.classList.add('difuserlo-blurred-el');
          el.setAttribute('data-difuserlo-rule-id', rule.id || rule.selector);
        }
      }
    }
  }

  function scanInputs(rootNode) {
    if (!compiledMatcher || !compiledMatcher.hasAnyRules) return;
    if (!rootNode || typeof rootNode.querySelectorAll !== 'function') return;

    // 1. Standard inputs, textarea, and button/submit inputs with sensitive values
    const inputs = queryIncludingSelf(
      rootNode,
      'input:not([type="hidden"]):not([type="checkbox"]):not([type="radio"]):not([type="range"]):not([type="color"]):not([type="file"]), textarea'
    );

    for (const input of inputs) {
      if (isDifuserloUI(input)) continue;
      if (input.hasAttribute('data-difuserlo-rule-id')) continue;

      const val = input.value || '';
      const placeholder = input.placeholder || '';
      const isAddrField =
        Boolean(currentState.detectors && currentState.detectors.addresses) &&
        val.trim().length >= 3 &&
        Difuserlo.detectors.isAddressInputElement(input);
      const hasMatch =
        isAddrField ||
        (val && compiledMatcher.findMatches(val).length > 0) ||
        (placeholder && compiledMatcher.findMatches(placeholder).length > 0);

      if (hasMatch) {
        input.classList.add('difuserlo-blurred-el');
        input.setAttribute('data-difuserlo-auto', 'input');
      } else if (input.getAttribute('data-difuserlo-auto') === 'input') {
        input.classList.remove('difuserlo-blurred-el');
        input.removeAttribute('data-difuserlo-auto');
      }
    }

    // 2. <select> dropdowns:
    //    - Mask every sensitive <option>'s visible text (keeps option.value intact!) so even the OS-native
    //      expanded dropdown popup NEVER exposes emails/cards/tokens!
    //    - Blur the closed <select> box when its currently selected option is sensitive.
    const selects = queryIncludingSelf(rootNode, 'select');
    for (const sel of selects) {
      if (isDifuserloUI(sel)) continue;

      const selectedOpt =
        sel.selectedIndex >= 0 && sel.options ? sel.options[sel.selectedIndex] : null;
      const selectedOrigText = selectedOpt
        ? selectedOpt.hasAttribute('data-difuserlo-orig-text')
          ? selectedOpt.getAttribute('data-difuserlo-orig-text') || ''
          : selectedOpt.text || selectedOpt.label || ''
        : '';
      const selectedVal = (selectedOpt && selectedOpt.value) || sel.value || '';

      const selectedIsSensitive =
        (selectedOrigText && compiledMatcher.findMatches(selectedOrigText).length > 0) ||
        (selectedVal && compiledMatcher.findMatches(selectedVal).length > 0);

      maskSelectOptions(sel);

      if (sel.hasAttribute('data-difuserlo-rule-id')) continue;

      if (selectedIsSensitive) {
        sel.classList.add('difuserlo-blurred-el');
        sel.setAttribute('data-difuserlo-auto', 'select');
      } else if (sel.getAttribute('data-difuserlo-auto') === 'select') {
        sel.classList.remove('difuserlo-blurred-el');
        sel.removeAttribute('data-difuserlo-auto');
      }
    }

    // 2b. <datalist> options (native browser autocomplete popup ignores CSS blur too)
    for (const opt of queryIncludingSelf(rootNode, 'datalist option')) {
      if (isDifuserloUI(opt)) continue;
      const origVal = opt.hasAttribute('data-difuserlo-orig-val')
        ? opt.getAttribute('data-difuserlo-orig-val')
        : opt.getAttribute('value') || '';
      const maskedVal = maskSensitiveString(origVal);
      if (maskedVal !== null) {
        if (!opt.hasAttribute('data-difuserlo-orig-val')) {
          opt.setAttribute('data-difuserlo-orig-val', origVal);
        }
        if (opt.getAttribute('value') !== maskedVal) {
          opt.setAttribute('value', maskedVal);
        }
      }
      const origText = opt.hasAttribute('data-difuserlo-orig-text')
        ? opt.getAttribute('data-difuserlo-orig-text')
        : opt.textContent || '';
      const maskedText = maskSensitiveString(origText);
      if (maskedText !== null) {
        if (!opt.hasAttribute('data-difuserlo-orig-text')) {
          opt.setAttribute('data-difuserlo-orig-text', origText);
        }
        if (opt.textContent !== maskedText) {
          opt.textContent = maskedText;
        }
      }
      if (opt.hasAttribute('label') || opt.hasAttribute('data-difuserlo-orig-label')) {
        const origLabel = opt.hasAttribute('data-difuserlo-orig-label')
          ? opt.getAttribute('data-difuserlo-orig-label')
          : opt.getAttribute('label') || '';
        const maskedLabel = maskSensitiveString(origLabel);
        if (maskedLabel !== null) {
          if (!opt.hasAttribute('data-difuserlo-orig-label')) {
            opt.setAttribute('data-difuserlo-orig-label', origLabel);
          }
          if (opt.getAttribute('label') !== maskedLabel) {
            opt.setAttribute('label', maskedLabel);
          }
        }
      }
    }

    // 3. Compact contenteditable fields (e.g. Gmail recipient chips) when not being edited
    const editables = queryIncludingSelf(rootNode, '[contenteditable="true"], [contenteditable=""]');
    for (const ed of editables) {
      if (isDifuserloUI(ed)) continue;
      if (ed.hasAttribute('data-difuserlo-rule-id')) continue;
      if (document.activeElement === ed) continue;

      const text = (ed.textContent || '').trim();
      if (text.length >= 3 && text.length <= 140 && compiledMatcher.findMatches(text).length > 0) {
        ed.classList.add('difuserlo-blurred-el');
        ed.setAttribute('data-difuserlo-auto', 'editable');
      } else if (ed.getAttribute('data-difuserlo-auto') === 'editable') {
        ed.classList.remove('difuserlo-blurred-el');
        ed.removeAttribute('data-difuserlo-auto');
      }
    }
  }

  function scanPreTextSurfaces(rootNode) {
    if (!compiledMatcher || !compiledMatcher.hasAnyRules) return;
    if (!rootNode || typeof rootNode.querySelectorAll !== 'function') return;

    // 1. mailto: & tel: links
    if (currentState.detectors && currentState.detectors.emails) {
      for (const a of queryIncludingSelf(rootNode, 'a[href^="mailto:" i]')) {
        if (isDifuserloUI(a) || a.closest('.difuserlo-blurred-el')) continue;
        a.classList.add('difuserlo-blurred-el');
        a.setAttribute('data-difuserlo-auto', 'mailto');
      }
    }
    if (currentState.detectors && currentState.detectors.phones) {
      for (const a of queryIncludingSelf(rootNode, 'a[href^="tel:" i]')) {
        if (isDifuserloUI(a) || a.closest('.difuserlo-blurred-el')) continue;
        a.classList.add('difuserlo-blurred-el');
        a.setAttribute('data-difuserlo-auto', 'tel');
      }
    }

    // 2. SVG <text> and <tspan> elements
    for (const svgText of queryIncludingSelf(rootNode, 'svg text, svg tspan')) {
      if (isDifuserloUI(svgText) || svgText.closest('.difuserlo-blurred-el')) continue;
      const txt = (svgText.textContent || '').trim();
      if (txt.length >= 3 && compiledMatcher.findMatches(txt).length > 0) {
        svgText.classList.add('difuserlo-blurred-el');
        svgText.setAttribute('data-difuserlo-auto', 'svg-text');
      }
    }

    // 3. Native HTML title="..." hover tooltips that contain sensitive data
    for (const titled of queryIncludingSelf(rootNode, '[title]')) {
      if (isDifuserloUI(titled)) continue;
      const titleVal = titled.getAttribute('title') || '';
      if (!titleVal || titleVal.length < 3) continue;
      if (compiledMatcher.findMatches(titleVal).length > 0) {
        titled.setAttribute('data-difuserlo-orig-title', titleVal);
        titled.removeAttribute('title');
      }
    }
  }

  /**
   * Runs AFTER scanTextNodes so already-blurred single-node tokens are skipped in O(1).
   * Catches sensitive values split across sibling inline elements (e.g. <span>4532</span> <span>1488</span> ...).
   */
  function scanSplitContainers(rootNode) {
    if (!compiledMatcher || !compiledMatcher.hasAnyRules) return;
    if (!rootNode || typeof rootNode.querySelectorAll !== 'function') return;

    const candidates = queryIncludingSelf(rootNode, COMPACT_CONTAINER_SELECTOR);
    for (let i = candidates.length - 1; i >= 0; i--) {
      const el = candidates[i];
      // O(1) structural guard first — discards ~85% of elements without ancestor walks or regexes!
      if (el.childElementCount < 2 || el.childElementCount > 8) continue;
      if (el.classList.contains('difuserlo-blurred-el')) continue;
      if (isDifuserloUI(el) || el.closest('.difuserlo-blurred-el')) continue;
      if (el.querySelector('.difuserlo-blurred-el, .difuserlo-blur-token')) continue;
      if (el.querySelector('input, select, textarea, table, form, section, article, main, nav')) continue;

      const combined = (el.textContent || '').replace(/\s+/g, ' ').trim();
      if (combined.length < 6 || combined.length > 100) continue;

      if (compiledMatcher.findMatches(combined).length > 0) {
        el.classList.add('difuserlo-blurred-el');
        el.setAttribute('data-difuserlo-auto', 'split-match');
      }
    }
  }

  function scanTextNodes(rootNode) {
    if (!compiledMatcher || !compiledMatcher.hasAnyRules) return;
    if (!rootNode) return;

    const walker = document.createTreeWalker(rootNode, NodeFilter.SHOW_TEXT, {
      acceptNode(node) {
        if (!node.nodeValue || node.nodeValue.trim().length < 2) {
          return NodeFilter.FILTER_REJECT;
        }
        const parent = node.parentElement;
        if (!parent) return NodeFilter.FILTER_REJECT;
        if (SKIP_TAGS.has(parent.tagName)) return NodeFilter.FILTER_REJECT;
        if (parent.isContentEditable) return NodeFilter.FILTER_REJECT;
        if (isDifuserloUI(parent)) return NodeFilter.FILTER_REJECT;
        if (
          parent.classList.contains('difuserlo-blur-token') ||
          parent.closest('.difuserlo-blurred-el')
        ) {
          return NodeFilter.FILTER_REJECT;
        }
        return NodeFilter.FILTER_ACCEPT;
      }
    });

    const nodesToProcess = [];
    let current;
    while ((current = walker.nextNode())) {
      nodesToProcess.push(current);
    }

    for (const textNode of nodesToProcess) {
      const text = textNode.nodeValue;
      const parent = textNode.parentElement;
      if (!parent || !text) continue;
      if (parent.closest('.difuserlo-blurred-el')) continue;

      const matches = compiledMatcher.findMatches(text);
      if (matches.length === 0) continue;

      const isSingleTextChild =
        parent.childNodes.length === 1 &&
        matches.length === 1 &&
        text.slice(matches[0].start, matches[0].end).trim() === text.trim();

      if (isSingleTextChild && parent !== document.body && parent !== document.documentElement) {
        parent.classList.add('difuserlo-blurred-el');
        parent.setAttribute('data-difuserlo-auto', matches[0].reason || 'match');
        continue;
      }

      const frag = document.createDocumentFragment();
      let cursor = 0;
      for (const range of matches) {
        if (range.start > cursor) {
          frag.appendChild(document.createTextNode(text.slice(cursor, range.start)));
        }
        const span = document.createElement('span');
        span.className = 'difuserlo-blur-token';
        span.setAttribute('data-difuserlo-reason', range.reason || 'match');
        span.textContent = text.slice(range.start, range.end);
        frag.appendChild(span);
        cursor = range.end;
      }
      if (cursor < text.length) {
        frag.appendChild(document.createTextNode(text.slice(cursor)));
      }
      parent.replaceChild(frag, textNode);
    }
  }

  function scanScope(scope) {
    applySelectorRulesInScope(scope);
    scanInputs(scope);
    scanPreTextSurfaces(scope);
    scanTextNodes(scope);
    scanSplitContainers(scope);
  }

  function countBlurredItems() {
    pruneDisconnectedShadowRoots();
    let total =
      document.querySelectorAll('.difuserlo-blurred-el, span.difuserlo-blur-token').length;
    for (const sr of shadowObservers.keys()) {
      total += sr.querySelectorAll('.difuserlo-blurred-el, span.difuserlo-blur-token').length;
    }
    return total;
  }

  function reportBadgeStatus(force) {
    if (!IS_TOP_FRAME || !isExtensionContextValid()) return;
    const paused = isPausedOnCurrentSite();
    const blurCount = shouldRunBlur() ? countBlurredItems() : 0;
    const key = `${panicActive ? 1 : 0}|${pickerActive ? 1 : 0}|${paused ? 1 : 0}|${blurCount}`;
    if (!force && key === lastBadgeKey) return;
    lastBadgeKey = key;
    safeSendMessage({
      type: 'BG_UPDATE_BADGE',
      info: {
        panicActive,
        pickerActive,
        paused,
        blurCount
      }
    });
  }

  function applyAll() {
    if (isApplying) return;
    isApplying = true;
    try {
      applyDocumentSettings();
      clearAllBlurs();

      if (!shouldRunBlur()) {
        syncDocumentTitleMask();
        reportBadgeStatus();
        return;
      }

      compiledMatcher = buildActiveMatcher();
      syncDocumentTitleMask();

      if (document.body) {
        scanScope(document.body);
        const shadows = collectShadowRoots(document.body);
        for (const sr of shadows) {
          scanScope(sr);
        }
      }

      reportBadgeStatus();
    } finally {
      isApplying = false;
    }
  }

  function flushPendingRoots(roots) {
    if (isApplying || !shouldRunBlur() || !document.body) return;
    isApplying = true;
    try {
      syncDocumentTitleMask();

      // Collapse nested descendants so we never scan the same subtree twice
      const filtered = roots.filter((node) => {
        if (!node) return false;
        if (node !== document.body && node.nodeType === Node.ELEMENT_NODE && !node.isConnected) {
          return false;
        }
        for (const other of roots) {
          if (other !== node && other && typeof other.contains === 'function' && other.contains(node)) {
            return false;
          }
        }
        return true;
      });

      for (const rootTarget of filtered) {
        scanScope(rootTarget);
        const shadows = collectShadowRoots(rootTarget);
        for (const sr of shadows) {
          scanScope(sr);
        }
      }
      pruneDisconnectedShadowRoots();
      reportBadgeStatus();
    } finally {
      isApplying = false;
    }
  }

  function queueRootForScan(node) {
    if (!node || !shouldRunBlur()) return;
    const el =
      node.nodeType === Node.ELEMENT_NODE || node.nodeType === Node.DOCUMENT_FRAGMENT_NODE
        ? node
        : node.parentElement;
    if (!el || isDifuserloUI(el)) return;
    if (pendingMutationRoots.size >= 40) {
      pendingMutationRoots.clear();
      if (document.body) pendingMutationRoots.add(document.body);
    } else {
      pendingMutationRoots.add(el);
    }
    scheduleIncrementalScan();
  }

  function scheduleIncrementalScan() {
    if (scanScheduled || !shouldRunBlur()) return;
    scanScheduled = true;
    const run = () => {
      scanScheduled = false;
      const batch =
        pendingMutationRoots.size > 0
          ? Array.from(pendingMutationRoots)
          : document.body
          ? [document.body]
          : [];
      pendingMutationRoots.clear();
      if (batch.length > 0) flushPendingRoots(batch);
    };
    if (typeof requestAnimationFrame === 'function') {
      requestAnimationFrame(run);
    } else {
      setTimeout(run, 16);
    }
  }

  function startObserver() {
    if (observer || !document.documentElement || !contextAlive) return;
    observer = new MutationObserver((mutations) => {
      if (!isExtensionContextValid() || isApplying || !shouldRunBlur()) return;
      let titleChanged = false;
      const syncBatch = [];

      for (const m of mutations) {
        if (isDifuserloUI(m.target)) continue;
        if (
          m.target.nodeName === 'TITLE' ||
          (m.target.parentNode && m.target.parentNode.nodeName === 'TITLE')
        ) {
          titleChanged = true;
          continue;
        }
        if (m.type === 'childList') {
          if (m.addedNodes.length > 0) {
            if (m.target === document.body && m.addedNodes.length <= 16) {
              // Avoid full-page scan when React/Radix/Gmail mounts a portal directly on <body>
              for (const added of m.addedNodes) {
                if (added.nodeType === Node.ELEMENT_NODE && !isDifuserloUI(added)) {
                  syncBatch.push(added);
                }
              }
            } else if (m.target) {
              syncBatch.push(m.target);
            }
          }
        } else if (m.type === 'characterData' && m.target && m.target.parentElement) {
          syncBatch.push(m.target.parentElement);
        }
      }

      if (titleChanged) {
        isApplying = true;
        try {
          syncDocumentTitleMask();
        } finally {
          isApplying = false;
        }
      }

      if (syncBatch.length === 0) return;

      // Zero-flash optimization: MutationObserver runs as a microtask BEFORE browser paint!
      // If our matcher is ready and we're within an 8ms sync budget per 60ms window, blur
      // newly streamed / SPA-rendered nodes BEFORE their very first frame is painted!
      const now = typeof performance !== 'undefined' ? performance.now() : Date.now();
      if (now - syncBudgetWindowStart > 60) {
        syncBudgetWindowStart = now;
        syncBudgetMsUsed = 0;
      }

      if (compiledMatcher && document.body && syncBatch.length <= 24 && syncBudgetMsUsed < 8) {
        const unique = Array.from(new Set(syncBatch));
        const t0 = typeof performance !== 'undefined' ? performance.now() : Date.now();
        flushPendingRoots(unique);
        const t1 = typeof performance !== 'undefined' ? performance.now() : Date.now();
        syncBudgetMsUsed += Math.max(0.5, t1 - t0);
      } else {
        for (const node of syncBatch) {
          queueRootForScan(node);
        }
      }
    });

    observer.observe(document.documentElement, {
      childList: true,
      subtree: true,
      characterData: true
    });
  }

  // --- Custom In-App Shortcuts + Peek Key + Click-to-Reveal ---

  function isEditableElement(el) {
    if (!el) return false;
    const tag = el.tagName;
    return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || Boolean(el.isContentEditable);
  }

  function setPeekKeyState(held) {
    if (peekKeyHeld === held) return;
    peekKeyHeld = held;
    const peekEnabled =
      currentState.peekMode === 'key-hover' || currentState.peekMode === 'key-select';
    document.documentElement.classList.toggle('difuserlo-peek-key-held', peekEnabled && peekKeyHeld);
    syncAllShadowStyles();
  }

  window.addEventListener(
    'keydown',
    (e) => {
      // 1. Track configured Peek modifier key (Alt / Control / Shift / Meta)
      if (e.key === currentState.peekKey) {
        setPeekKeyState(true);
      }

      // 2. Escape exits picker across all frames
      if (e.key === 'Escape' && pickerActive) {
        e.preventDefault();
        e.stopPropagation();
        if (typeof chrome !== 'undefined' && chrome.runtime && chrome.runtime.sendMessage) {
          chrome.runtime.sendMessage({ type: 'BG_STOP_PICKER_TAB' }).catch(() => stopPicker());
        } else {
          stopPicker();
        }
        return;
      }

      // 3. Customizable in-app shortcuts (work cleanly in Helium Browser even if browser shortcuts clash)
      const shortcuts = currentState.shortcuts || Difuserlo.DEFAULT_SHORTCUTS;
      if (shortcuts.panic && Difuserlo.matchesShortcut(e, shortcuts.panic)) {
        e.preventDefault();
        e.stopPropagation();
        if (IS_TOP_FRAME) {
          // Instant 0ms Panic Curtain on top frame (never waits on sleeping service worker!)
          setPanic(!panicActive);
        } else if (typeof chrome !== 'undefined' && chrome.runtime && chrome.runtime.sendMessage) {
          chrome.runtime.sendMessage({ type: 'BG_TOGGLE_PANIC_TAB' }).catch(() => {});
        }
        return;
      }

      if (
        shortcuts.picker &&
        !isEditableElement(e.target) &&
        Difuserlo.matchesShortcut(e, shortcuts.picker)
      ) {
        e.preventDefault();
        e.stopPropagation();
        if (typeof chrome !== 'undefined' && chrome.runtime && chrome.runtime.sendMessage) {
          chrome.runtime.sendMessage({ type: 'BG_TOGGLE_PICKER_TAB' }).catch(() => {
            if (pickerActive) stopPicker();
            else startPicker();
          });
        } else {
          if (pickerActive) stopPicker();
          else startPicker();
        }
      }
    },
    true
  );

  window.addEventListener(
    'keyup',
    (e) => {
      if (e.key === currentState.peekKey) {
        setPeekKeyState(false);
      }
    },
    true
  );

  window.addEventListener('blur', () => {
    setPeekKeyState(false);
  });

  // Hold Peek Key + Click blurred item -> toggle temporary reveal (in key-select mode)
  document.addEventListener(
    'click',
    (e) => {
      if (pickerActive) return;
      if (currentState.peekMode !== 'key-select') return;
      if (!peekKeyHeld) return;
      if (isDifuserloUI(e.target)) return;

      const path = typeof e.composedPath === 'function' ? e.composedPath() : [e.target];
      const blurredNode = path.find(
        (node) =>
          node &&
          node.nodeType === Node.ELEMENT_NODE &&
          (node.classList.contains('difuserlo-blurred-el') ||
            node.classList.contains('difuserlo-blur-token'))
      );

      if (!blurredNode) return;

      e.preventDefault();
      e.stopPropagation();
      e.stopImmediatePropagation();

      const revealed = blurredNode.classList.toggle('difuserlo-temp-revealed');
      if (blurredNode.tagName === 'SELECT') {
        if (revealed) restoreSelectOptions(blurredNode);
        else maskSelectOptions(blurredNode);
      }
      notifyToast(
        revealed
          ? `Temporarily revealed (${Difuserlo.formatPeekKey(currentState.peekKey)}+Click again to re-blur)`
          : 'Re-blurred item'
      );
    },
    true
  );

  // Live input, select change, and details/popover toggle rescanning
  document.addEventListener(
    'input',
    (e) => {
      if (!shouldRunBlur() || isDifuserloUI(e.target)) return;
      if (e.target && (e.target.tagName === 'INPUT' || e.target.tagName === 'TEXTAREA')) {
        queueRootForScan(e.target.parentElement || e.target);
      }
    },
    true
  );

  document.addEventListener(
    'change',
    (e) => {
      if (!shouldRunBlur() || isDifuserloUI(e.target)) return;
      if (
        e.target &&
        (e.target.tagName === 'SELECT' ||
          e.target.tagName === 'INPUT' ||
          e.target.tagName === 'TEXTAREA')
      ) {
        queueRootForScan(e.target.parentElement || e.target);
      }
    },
    true
  );

  document.addEventListener(
    'toggle',
    (e) => {
      if (!shouldRunBlur() || isDifuserloUI(e.target)) return;
      queueRootForScan(e.target);
    },
    true
  );

  // Instant Chrome/Helium autofill hook (fires at 0ms when browser autofills an input!)
  document.addEventListener(
    'animationstart',
    (e) => {
      if (e.animationName !== 'difuserlo-autofill-start') return;
      if (!shouldRunBlur() || !compiledMatcher || !e.target) return;
      isApplying = true;
      try {
        scanInputs(e.target.parentElement || document.body);
      } finally {
        isApplying = false;
      }
    },
    true
  );

  // --- Toast Feedback (always shown in top frame so iframes never clip toasts) ---

  function notifyToast(message, undoHost, undoRuleId) {
    if (IS_TOP_FRAME) {
      showToast(message, undoHost, undoRuleId);
      return;
    }
    try {
      chrome.runtime
        .sendMessage({
          type: 'BG_SHOW_TOAST_TOP',
          message,
          undoHost: undoHost || '',
          undoRuleId: undoRuleId || ''
        })
        .catch(() => {});
    } catch {
      // Ignore outside extension context
    }
  }

  function showToast(message, undoHost, undoRuleId) {
    if (!document.body || !IS_TOP_FRAME) return;
    if (toastTimer) {
      clearTimeout(toastTimer);
      toastTimer = null;
    }
    if (toastEl) {
      toastEl.remove();
      toastEl = null;
    }

    toastEl = document.createElement('div');
    toastEl.id = 'difuserlo-toast';
    toastEl.setAttribute('data-difuserlo-ui', 'true');

    const msgSpan = document.createElement('span');
    msgSpan.textContent = message;
    toastEl.appendChild(msgSpan);

    if (undoHost && undoRuleId) {
      const undoBtn = document.createElement('button');
      undoBtn.type = 'button';
      undoBtn.textContent = 'Undo';
      undoBtn.addEventListener('click', async (e) => {
        e.stopPropagation();
        currentState = await Difuserlo.storage.removeSiteElementRule(undoHost, undoRuleId);
        applyAll();
        if (toastEl) toastEl.remove();
        toastEl = null;
      });
      toastEl.appendChild(undoBtn);
    }

    document.body.appendChild(toastEl);
    requestAnimationFrame(() => {
      if (toastEl) toastEl.classList.add('difuserlo-toast-show');
    });

    toastTimer = setTimeout(() => {
      if (toastEl) {
        toastEl.classList.remove('difuserlo-toast-show');
        setTimeout(() => {
          if (toastEl) toastEl.remove();
          toastEl = null;
        }, 180);
      }
    }, 3200);
  }

  // --- Visual Element Picker (works seamlessly in top frame, iframes & Shadow DOM!) ---

  function ensurePickerOverlays() {
    if (!document.body) return;
    if (!highlightEl) {
      highlightEl = document.createElement('div');
      highlightEl.id = 'difuserlo-picker-highlight';
      highlightEl.setAttribute('data-difuserlo-ui', 'true');
      document.body.appendChild(highlightEl);
    }
    if (!tagEl) {
      tagEl = document.createElement('div');
      tagEl.id = 'difuserlo-picker-tag';
      tagEl.setAttribute('data-difuserlo-ui', 'true');
      document.body.appendChild(tagEl);
    }
    if (IS_TOP_FRAME && !hudEl) {
      hudEl = document.createElement('div');
      hudEl.id = 'difuserlo-picker-hud';
      hudEl.setAttribute('data-difuserlo-ui', 'true');

      const dot = document.createElement('span');
      dot.className = 'difuserlo-dot';

      const text = document.createElement('span');
      text.textContent = 'Difuserlo Picker — Click any element to blur (or unblur)';

      const doneBtn = document.createElement('button');
      doneBtn.type = 'button';
      doneBtn.textContent = 'Done (Esc)';
      doneBtn.addEventListener('click', (e) => {
        e.preventDefault();
        e.stopPropagation();
        if (typeof chrome !== 'undefined' && chrome.runtime && chrome.runtime.sendMessage) {
          chrome.runtime.sendMessage({ type: 'BG_STOP_PICKER_TAB' }).catch(() => stopPicker());
        } else {
          stopPicker();
        }
      });

      hudEl.appendChild(dot);
      hudEl.appendChild(text);
      hudEl.appendChild(doneBtn);
      document.body.appendChild(hudEl);
    }
  }

  function hideHighlight() {
    if (highlightEl) highlightEl.style.display = 'none';
    if (tagEl) tagEl.style.display = 'none';
    hoveredTarget = null;
  }

  function updatePickerHighlight(target) {
    // Skip hovering the <iframe> tag itself in the parent frame so the child iframe handles its own inner elements cleanly!
    if (
      !target ||
      target === document.body ||
      target === document.documentElement ||
      target.tagName === 'IFRAME' ||
      isDifuserloUI(target)
    ) {
      hideHighlight();
      return;
    }

    hoveredTarget = target;
    const rect = target.getBoundingClientRect();
    if (rect.width === 0 || rect.height === 0) return;

    const alreadyBlurred = Boolean(target.closest('.difuserlo-blurred-el[data-difuserlo-rule-id]'));

    if (highlightEl) {
      highlightEl.classList.toggle('difuserlo-highlight-remove', alreadyBlurred);
      highlightEl.style.display = 'block';
      highlightEl.style.top = `${Math.max(0, rect.top - 2)}px`;
      highlightEl.style.left = `${Math.max(0, rect.left - 2)}px`;
      highlightEl.style.width = `${rect.width + 4}px`;
      highlightEl.style.height = `${rect.height + 4}px`;
    }

    if (tagEl) {
      // PRIVACY: NEVER show raw element text or input values in the floating picker tooltip!
      const isAnyBlurred = Boolean(
        target.classList.contains('difuserlo-blurred-el') ||
          target.classList.contains('difuserlo-blur-token') ||
          target.closest('.difuserlo-blurred-el')
      );
      const actionLabel = alreadyBlurred ? 'Unblur: ' : isAnyBlurred ? 'Blurred: ' : 'Blur: ';
      tagEl.textContent = `${actionLabel}${getSafeStructuralLabel(target)}`;
      tagEl.style.display = 'block';
      const topPos = rect.top > 32 ? rect.top - 28 : rect.bottom + 6;
      tagEl.style.top = `${Math.min(window.innerHeight - 30, Math.max(6, topPos))}px`;
      tagEl.style.left = `${Math.min(window.innerWidth - 200, Math.max(6, rect.left))}px`;
    }
  }

  function onPickerMouseMove(e) {
    if (!pickerActive) return;
    const el = deepElementFromPoint(e.clientX, e.clientY);
    updatePickerHighlight(el);
  }

  function onPickerMouseLeave() {
    if (!pickerActive) return;
    hideHighlight();
  }

  async function onPickerClick(e) {
    if (!pickerActive) return;
    if (isDifuserloUI(e.target)) return;

    const pathTarget = typeof e.composedPath === 'function' ? e.composedPath()[0] : null;
    const target = hoveredTarget || pathTarget || e.target;
    if (!target || target === document.body || target === document.documentElement || target.tagName === 'IFRAME') {
      return;
    }

    e.preventDefault();
    e.stopPropagation();
    e.stopImmediatePropagation();

    const saveHost = HOST || topHost;
    if (!saveHost) return;

    // Clicking an already saved element unblurs it
    const existingEl = target.closest('.difuserlo-blurred-el[data-difuserlo-rule-id]');
    if (existingEl) {
      const ruleId = existingEl.getAttribute('data-difuserlo-rule-id');
      currentState = await Difuserlo.storage.removeSiteElementRule(saveHost, ruleId);
      if (topHost && topHost !== saveHost) {
        currentState = await Difuserlo.storage.removeSiteElementRule(topHost, ruleId);
      }
      applyAll();
      notifyToast('Removed blur rule from this site');
      return;
    }

    const selector = buildStableSelector(target);
    if (!selector) return;

    const extractedText = extractMeaningfulText(target);
    const rememberText = Boolean(currentState.rememberTextOnPick && extractedText);
    const label = getElementLabel(target, extractedText);

    const ruleId = `el_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
    currentState = await Difuserlo.storage.addSiteElementRule(saveHost, {
      id: ruleId,
      selector,
      text: extractedText,
      rememberText,
      label
    });

    // If picked inside an iframe (e.g. Google account menu), also remember text on the top site!
    if (rememberText && topHost && topHost !== saveHost) {
      currentState = await Difuserlo.storage.addSiteWord(topHost, extractedText);
    }

    if (!currentState.enabled) {
      currentState = await Difuserlo.storage.updateState((s) => {
        s.enabled = true;
        return s;
      });
    }
    manuallyActivated = true;

    applyAll();

    const safeMasked = Difuserlo.maskKeepInitial(extractedText || label);
    const toastMsg = rememberText
      ? `Blurred & remembered "${safeMasked}" on ${saveHost}`
      : `Blurred element on ${saveHost}`;

    notifyToast(toastMsg, saveHost, ruleId);
  }

  function startPicker() {
    if (pickerActive) return;
    if (IS_TOP_FRAME && panicActive) setPanic(false);
    pickerActive = true;
    manuallyActivated = true;
    document.documentElement.classList.add('difuserlo-picker-active');
    ensurePickerOverlays();
    document.addEventListener('mousemove', onPickerMouseMove, true);
    document.addEventListener('mouseleave', onPickerMouseLeave, true);
    document.addEventListener('click', onPickerClick, true);
    reportBadgeStatus();
  }

  function stopPicker() {
    if (!pickerActive) return;
    pickerActive = false;
    hoveredTarget = null;
    document.documentElement.classList.remove('difuserlo-picker-active');
    document.removeEventListener('mousemove', onPickerMouseMove, true);
    document.removeEventListener('mouseleave', onPickerMouseLeave, true);
    document.removeEventListener('click', onPickerClick, true);
    if (highlightEl) {
      highlightEl.remove();
      highlightEl = null;
    }
    if (tagEl) {
      tagEl.remove();
      tagEl = null;
    }
    if (hudEl) {
      hudEl.remove();
      hudEl = null;
    }
    reportBadgeStatus();
  }

  // --- Instant Panic Curtain (top frame only) ---

  function setPanic(nextActive) {
    if (!IS_TOP_FRAME) return;
    panicActive = Boolean(nextActive);
    if (panicActive) {
      if (pickerActive) stopPicker();
      if (!panicEl && document.body) {
        panicEl = document.createElement('div');
        panicEl.id = 'difuserlo-panic-curtain';
        panicEl.setAttribute('data-difuserlo-ui', 'true');

        const card = document.createElement('div');
        card.className = 'difuserlo-panic-card';

        const title = document.createElement('div');
        title.className = 'difuserlo-panic-title';
        title.textContent = 'Difuserlo Panic Curtain';

        const shortcutLabel =
          (currentState.shortcuts && currentState.shortcuts.panic) || 'Alt+Shift+P';
        const sub = document.createElement('div');
        sub.className = 'difuserlo-panic-sub';
        sub.textContent = `Screen hidden for recording. Press ${shortcutLabel} or click below to return.`;

        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'difuserlo-panic-btn';
        btn.textContent = 'Reveal Page';
        btn.addEventListener('click', () => setPanic(false));

        card.appendChild(title);
        card.appendChild(sub);
        card.appendChild(btn);
        panicEl.appendChild(card);
        document.body.appendChild(panicEl);
      }
    } else if (panicEl) {
      panicEl.remove();
      panicEl = null;
    }
    reportBadgeStatus();
  }

  // --- Storage & Runtime Messaging ---

  async function resolveTopHost() {
    if (IS_TOP_FRAME) {
      topHost = HOST;
      return;
    }
    try {
      if (chrome && chrome.runtime && chrome.runtime.sendMessage) {
        const res = await chrome.runtime.sendMessage({ type: 'BG_GET_TAB_CONTEXT' });
        if (res && res.topHost) {
          topHost = res.topHost;
        }
      }
    } catch {
      // Keep iframe's own HOST
    }
  }

  async function loadAndApply() {
    try {
      currentState = await Difuserlo.storage.getState();
    } catch {
      currentState = Difuserlo.cloneDefaultState();
    }
    applyAll();

    // For iframes (e.g. ogs.google.com), resolve parent tab host in parallel without blocking initial blur!
    if (!IS_TOP_FRAME) {
      const prevTop = topHost;
      await resolveTopHost();
      if (topHost && topHost !== prevTop) {
        applyAll();
      }
    }
  }

  if (typeof chrome !== 'undefined' && chrome.storage && chrome.storage.onChanged) {
    chrome.storage.onChanged.addListener((changes, area) => {
      if (area === 'local' && changes[Difuserlo.STORAGE_KEY]) {
        currentState = Difuserlo.storage.mergeWithDefaults(changes[Difuserlo.STORAGE_KEY].newValue);
        applyAll();
      }
    });
  }

  let initialReadyPromise = Promise.resolve();

  if (typeof chrome !== 'undefined' && chrome.runtime && chrome.runtime.onMessage) {
    chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
      if (!message || typeof message.type !== 'string') return false;

      switch (message.type) {
        case 'DIFUSERLO_PING':
          if (message.forceActivate) {
            manuallyActivated = true;
          }
          initialReadyPromise.then(() => {
            if (message.forceActivate) applyAll();
            sendResponse({
              ok: true,
              host: HOST,
              topHost,
              isTopFrame: IS_TOP_FRAME,
              pickerActive,
              panicActive,
              paused: isPausedOnCurrentSite(),
              blurCount: shouldRunBlur() ? countBlurredItems() : 0
            });
          });
          return true;

        case 'DIFUSERLO_TOAST':
          if (IS_TOP_FRAME && message.message) {
            showToast(message.message, message.undoHost, message.undoRuleId);
          }
          sendResponse({ ok: true });
          return false;

        case 'DIFUSERLO_START_PICKER':
          startPicker();
          sendResponse({ ok: true, pickerActive });
          return false;

        case 'DIFUSERLO_STOP_PICKER':
          stopPicker();
          sendResponse({ ok: true, pickerActive });
          return false;

        case 'DIFUSERLO_TOGGLE_PANIC':
          if (IS_TOP_FRAME) setPanic(!panicActive);
          sendResponse({ ok: true, panicActive });
          return false;

        default:
          return false;
      }
    });
  }

  // Zero-Flash Boot: load state, inject early selector CSS, and build compiledMatcher IMMEDIATELY
  // at document_start — NEVER wait 2-3s for DOMContentLoaded!
  startObserver();
  initialReadyPromise = loadAndApply();

  if (document.readyState === 'loading') {
    document.addEventListener(
      'DOMContentLoaded',
      () => {
        // Lightweight pass once HTML finishes streaming (catches any nodes parsed before storage resolved)
        if (shouldRunBlur() && compiledMatcher && document.body) {
          flushPendingRoots([document.body]);
        } else {
          loadAndApply();
        }
        // Two cheap input/select-only passes for password managers that silently set .value post-load
        setTimeout(() => {
          if (shouldRunBlur() && compiledMatcher && document.body) {
            isApplying = true;
            try {
              scanInputs(document.body);
            } finally {
              isApplying = false;
            }
          }
        }, 200);
        setTimeout(() => {
          if (shouldRunBlur() && compiledMatcher && document.body) {
            isApplying = true;
            try {
              scanInputs(document.body);
            } finally {
              isApplying = false;
            }
          }
        }, 800);
      },
      { once: true }
    );
  }

  // Public handle for idempotency & automated tests
  root.__difuserloEngine = {
    refresh: loadAndApply,
    applyState(stateObj) {
      currentState = Difuserlo.storage.mergeWithDefaults(stateObj);
      applyAll();
      return countBlurredItems();
    },
    startPicker,
    stopPicker,
    setPanic,
    setPeekKeyHeld: setPeekKeyState,
    buildStableSelector,
    extractMeaningfulText,
    getStatus() {
      return {
        host: HOST,
        topHost,
        pickerActive,
        panicActive,
        paused: isPausedOnCurrentSite(),
        blurCount: shouldRunBlur() ? countBlurredItems() : 0,
        shadowObserverCount: shadowObservers.size
      };
    }
  };
})(typeof globalThis !== 'undefined' ? globalThis : window);
