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

  const observedShadowRoots = new WeakSet();
  const activeShadowRoots = new Set();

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

  function getElementLabel(el, extractedText) {
    if (extractedText) {
      return extractedText.length > 36 ? `${extractedText.slice(0, 35)}…` : extractedText;
    }
    const tag = el.tagName.toLowerCase();
    if (el.id) return `${tag}#${el.id}`;
    const cls = Array.from(el.classList || []).filter(isStableClassName)[0];
    return cls ? `${tag}.${cls}` : tag;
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

  function ensureShadowRootTracked(shadowRoot) {
    if (!shadowRoot) return;
    activeShadowRoots.add(shadowRoot);

    let styleEl = shadowRoot.querySelector('style[data-difuserlo-shadow-style="true"]');
    if (!styleEl) {
      styleEl = document.createElement('style');
      styleEl.setAttribute('data-difuserlo-shadow-style', 'true');
      shadowRoot.appendChild(styleEl);
    }
    styleEl.textContent = getShadowStyleText();

    if (!observedShadowRoots.has(shadowRoot)) {
      observedShadowRoots.add(shadowRoot);
      const srObserver = new MutationObserver((mutations) => {
        if (isApplying || !shouldRunBlur()) return;
        for (const m of mutations) {
          if (m.type === 'childList' && (m.addedNodes.length > 0 || m.removedNodes.length > 0)) {
            scheduleIncrementalScan();
            return;
          }
          if (m.type === 'characterData') {
            scheduleIncrementalScan();
            return;
          }
        }
      });
      srObserver.observe(shadowRoot, { childList: true, subtree: true, characterData: true });
    }
  }

  function syncAllShadowStyles() {
    const css = getShadowStyleText();
    for (const sr of activeShadowRoots) {
      if (!sr.host || !sr.host.isConnected) {
        activeShadowRoots.delete(sr);
        continue;
      }
      const styleEl = sr.querySelector('style[data-difuserlo-shadow-style="true"]');
      if (styleEl) styleEl.textContent = css;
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
        if (!opt.hasAttribute('data-difuserlo-orig-text')) {
          opt.setAttribute('data-difuserlo-orig-text', origText);
        }
        if (opt.textContent !== maskedText) {
          opt.textContent = maskedText;
        }
      } else if (opt.hasAttribute('data-difuserlo-orig-text')) {
        opt.textContent = origText;
        opt.removeAttribute('data-difuserlo-orig-text');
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
    for (const sr of activeShadowRoots) {
      if (sr.host && sr.host.isConnected) {
        clearBlursInScope(sr);
      }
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

  function applySelectorRulesInScope(scope) {
    const hosts = getActiveHosts();
    for (const h of hosts) {
      const site = currentState.sites && currentState.sites[h];
      if (!site || !Array.isArray(site.elements) || site.elements.length === 0) continue;

      for (const rule of site.elements) {
        if (!rule.selector) continue;
        const matches = safeQueryAll(rule.selector, scope);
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
    const inputs = rootNode.querySelectorAll(
      'input:not([type="hidden"]):not([type="checkbox"]):not([type="radio"]):not([type="range"]):not([type="color"]):not([type="file"]), textarea'
    );

    for (const input of inputs) {
      if (isDifuserloUI(input)) continue;
      if (input.hasAttribute('data-difuserlo-rule-id')) continue;

      const val = input.value || '';
      const placeholder = input.placeholder || '';
      const hasMatch =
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
    const selects = rootNode.querySelectorAll('select');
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
    for (const opt of rootNode.querySelectorAll('datalist option')) {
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
    }

    // 3. Compact contenteditable fields (e.g. Gmail recipient chips) when not being edited
    const editables = rootNode.querySelectorAll('[contenteditable="true"], [contenteditable=""]');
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

  /**
   * Scan special DOM surfaces that TreeWalker skips or cannot match in a single text node:
   * - mailto: / tel: links
   * - SVG <text> / <tspan> dashboard labels
   * - Sensitive strings split across multiple inline <span>s (e.g. <span>4532</span> <span>1488</span> ...)
   * - Native HTML title="..." tooltips that would leak unblurred text on hover
   */
  function scanSpecialSurfaces(rootNode) {
    if (!compiledMatcher || !compiledMatcher.hasAnyRules) return;
    if (!rootNode || typeof rootNode.querySelectorAll !== 'function') return;

    // 1. mailto: & tel: links
    if (currentState.detectors && currentState.detectors.emails) {
      for (const a of rootNode.querySelectorAll('a[href^="mailto:" i]')) {
        if (isDifuserloUI(a) || a.closest('.difuserlo-blurred-el')) continue;
        a.classList.add('difuserlo-blurred-el');
        a.setAttribute('data-difuserlo-auto', 'mailto');
      }
    }
    if (currentState.detectors && currentState.detectors.phones) {
      for (const a of rootNode.querySelectorAll('a[href^="tel:" i]')) {
        if (isDifuserloUI(a) || a.closest('.difuserlo-blurred-el')) continue;
        a.classList.add('difuserlo-blurred-el');
        a.setAttribute('data-difuserlo-auto', 'tel');
      }
    }

    // 2. SVG <text> and <tspan> elements
    for (const svgText of rootNode.querySelectorAll('svg text, svg tspan')) {
      if (isDifuserloUI(svgText) || svgText.closest('.difuserlo-blurred-el')) continue;
      const txt = (svgText.textContent || '').trim();
      if (txt.length >= 3 && compiledMatcher.findMatches(txt).length > 0) {
        svgText.classList.add('difuserlo-blurred-el');
        svgText.setAttribute('data-difuserlo-auto', 'svg-text');
      }
    }

    // 3. Split-span sensitive values (innermost-first so only the tightest split container blurs!)
    const candidates = rootNode.querySelectorAll(COMPACT_CONTAINER_SELECTOR);
    for (let i = candidates.length - 1; i >= 0; i--) {
      const el = candidates[i];
      if (isDifuserloUI(el)) continue;
      if (el.classList.contains('difuserlo-blurred-el') || el.closest('.difuserlo-blurred-el')) continue;
      if (el.children.length < 2 || el.children.length > 8) continue;
      if (el.querySelector('input, select, textarea, table, form, section, article, main, nav')) continue;
      if (el.querySelector('.difuserlo-blurred-el, .difuserlo-blur-token')) continue;

      const combined = (el.textContent || '').replace(/\s+/g, ' ').trim();
      if (combined.length < 6 || combined.length > 100) continue;

      const matches = compiledMatcher.findMatches(combined);
      if (matches.length === 0) continue;

      // Only blur the container if no single child text node alone matched (meaning it truly spans children)
      let anyChildMatchedAlone = false;
      for (const child of el.childNodes) {
        const cText = (child.textContent || '').trim();
        if (cText.length >= 2 && compiledMatcher.findMatches(cText).length > 0) {
          anyChildMatchedAlone = true;
          break;
        }
      }
      if (!anyChildMatchedAlone) {
        el.classList.add('difuserlo-blurred-el');
        el.setAttribute('data-difuserlo-auto', 'split-match');
      }
    }

    // 4. Native HTML title="..." hover tooltips that contain sensitive data
    for (const titled of rootNode.querySelectorAll('[title]')) {
      if (isDifuserloUI(titled)) continue;
      const titleVal = titled.getAttribute('title') || '';
      if (!titleVal || titleVal.length < 3) continue;
      if (compiledMatcher.findMatches(titleVal).length > 0) {
        titled.setAttribute('data-difuserlo-orig-title', titleVal);
        titled.removeAttribute('title');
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
    scanSpecialSurfaces(scope);
    scanTextNodes(scope);
  }

  function countBlurredItems() {
    let total =
      document.querySelectorAll('.difuserlo-blurred-el, span.difuserlo-blur-token').length;
    for (const sr of activeShadowRoots) {
      if (sr.host && sr.host.isConnected) {
        total += sr.querySelectorAll('.difuserlo-blurred-el, span.difuserlo-blur-token').length;
      }
    }
    return total;
  }

  function reportBadgeStatus() {
    if (!IS_TOP_FRAME) return;
    try {
      chrome.runtime
        .sendMessage({
          type: 'BG_UPDATE_BADGE',
          info: {
            panicActive,
            pickerActive,
            paused: isPausedOnCurrentSite(),
            blurCount: shouldRunBlur() ? countBlurredItems() : 0
          }
        })
        .catch(() => {});
    } catch {
      // Ignore outside extension context
    }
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

  function scheduleIncrementalScan() {
    if (scanScheduled || !shouldRunBlur()) return;
    scanScheduled = true;
    const run = () => {
      scanScheduled = false;
      if (isApplying || !shouldRunBlur() || !document.body) return;
      isApplying = true;
      try {
        syncDocumentTitleMask();
        scanScope(document.body);
        const shadows = collectShadowRoots(document.body);
        for (const sr of shadows) {
          scanScope(sr);
        }
        reportBadgeStatus();
      } finally {
        isApplying = false;
      }
    };
    if (typeof requestAnimationFrame === 'function') {
      requestAnimationFrame(() => setTimeout(run, 80));
    } else {
      setTimeout(run, 80);
    }
  }

  function startObserver() {
    if (observer || !document.documentElement) return;
    observer = new MutationObserver((mutations) => {
      if (isApplying || !shouldRunBlur()) return;
      let needsDomScan = false;
      let titleChanged = false;
      for (const m of mutations) {
        if (isDifuserloUI(m.target)) continue;
        if (
          m.target.nodeName === 'TITLE' ||
          (m.target.parentNode && m.target.parentNode.nodeName === 'TITLE')
        ) {
          titleChanged = true;
          continue;
        }
        if (m.type === 'childList' && (m.addedNodes.length > 0 || m.removedNodes.length > 0)) {
          needsDomScan = true;
        } else if (m.type === 'characterData') {
          needsDomScan = true;
        }
      }
      if (titleChanged) {
        // Mask <title> synchronously (works in 0ms even in background tabs where rAF is throttled!)
        isApplying = true;
        try {
          syncDocumentTitleMask();
        } finally {
          isApplying = false;
        }
      }
      if (needsDomScan) {
        scheduleIncrementalScan();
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
        scheduleIncrementalScan();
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
        scheduleIncrementalScan();
      }
    },
    true
  );

  document.addEventListener(
    'toggle',
    (e) => {
      if (!shouldRunBlur() || isDifuserloUI(e.target)) return;
      scheduleIncrementalScan();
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
      const preview = extractMeaningfulText(target);
      const actionLabel = alreadyBlurred ? 'Unblur: ' : 'Blur: ';
      tagEl.textContent = `${actionLabel}${getElementLabel(target, preview)}`;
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

    const toastMsg = rememberText
      ? `Blurred & remembered "${label}" on ${saveHost}`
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
    await resolveTopHost();
    try {
      currentState = await Difuserlo.storage.getState();
    } catch {
      currentState = Difuserlo.cloneDefaultState();
    }
    applyAll();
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

        case 'DIFUSERLO_REAPPLY':
          loadAndApply().then(() => {
            if (message.toast && IS_TOP_FRAME) showToast(message.toast);
            sendResponse({
              ok: true,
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

        case 'DIFUSERLO_TOGGLE_PICKER':
          if (pickerActive) stopPicker();
          else startPicker();
          sendResponse({ ok: true, pickerActive });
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

  // Boot immediately (document_start across top frame & all iframes!)
  startObserver();
  if (document.readyState === 'loading') {
    initialReadyPromise = new Promise((resolve) => {
      document.addEventListener(
        'DOMContentLoaded',
        () => {
          loadAndApply().finally(resolve);
        },
        { once: true }
      );
    });
    Difuserlo.storage
      .getState()
      .then((st) => {
        currentState = st;
        applyDocumentSettings();
      })
      .catch(() => {});
  } else {
    initialReadyPromise = loadAndApply();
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
        blurCount: shouldRunBlur() ? countBlurredItems() : 0
      };
    }
  };
})(typeof globalThis !== 'undefined' ? globalThis : window);
