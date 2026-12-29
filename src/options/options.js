/* Difuserlo — Settings Studio UI Controller (Version .001) */
(function () {
  'use strict';

  const SAMPLE_PREVIEW_TEXT = [
    'Account: Jordan Vance (Order #2026-8841)',
    'Google Menu Email: daury.demo@gmail.com',
    'Billing Address: 742 Evergreen Terrace, Suite 4B, Springfield, IL 62704',
    'Dirección: Av. Abraham Lincoln #452, Apto. 3B',
    'Card: 4532 1488 0343 6464',
    'Stripe Key: ' + ['sk', 'test', '51H8xFakeKeyExample123456'].join('_')
  ].join('\n');

  const REASON_LABELS = {
    card: 'card',
    email: 'email',
    phone: 'phone',
    token: 'token',
    address: 'address',
    keyword: 'keyword'
  };

  let state = Difuserlo.cloneDefaultState();
  let saveTimer = null;
  let previewRevealed = false;
  let peekKeyDown = false;
  let recordingTarget = null; // 'picker' | 'panic' | null
  let revealAllKeywords = false;
  const revealedKeywords = new Set();
  const revealedSiteItems = new Set();
  const openSites = new Set();
  const pendingClearSites = new Set();

  const els = {
    versionBadge: document.getElementById('version-badge'),
    footerVersion: document.getElementById('footer-version'),
    saveIndicator: document.getElementById('save-indicator'),
    saveIndicatorText: document.getElementById('save-indicator-text'),
    themeToggle: document.getElementById('theme-toggle'),
    themeToggleLabel: document.getElementById('theme-toggle-label'),

    navLinks: Array.from(document.querySelectorAll('.nav-link')),
    navDetectorsCount: document.getElementById('nav-detectors-count'),
    navKeywordsCount: document.getElementById('nav-keywords-count'),
    navSitesCount: document.getElementById('nav-sites-count'),

    detectorList: document.getElementById('detector-list'),
    previewInput: document.getElementById('preview-input'),
    previewOutput: document.getElementById('preview-output'),
    previewSummary: document.getElementById('preview-summary'),
    previewModeHint: document.getElementById('preview-mode-hint'),
    previewPeekBtn: document.getElementById('preview-peek-btn'),
    previewResetBtn: document.getElementById('preview-reset-btn'),

    autoBlurLoadToggle: document.getElementById('autoblur-load-toggle'),
    resetShortcutsBtn: document.getElementById('reset-shortcuts-btn'),
    openShortcutsBtn: document.getElementById('open-shortcuts-btn'),
    pickerDisplay: document.getElementById('shortcut-picker-display'),
    panicDisplay: document.getElementById('shortcut-panic-display'),
    recordPickerBtn: document.getElementById('record-picker-btn'),
    clearPickerBtn: document.getElementById('clear-picker-btn'),
    recordPanicBtn: document.getElementById('record-panic-btn'),
    clearPanicBtn: document.getElementById('clear-panic-btn'),
    shortcutFeedback: document.getElementById('shortcut-feedback'),
    peekKeyGroup: document.getElementById('peek-key-group'),
    peekModeGroup: document.getElementById('peek-mode-group'),
    blurLevelGroup: document.getElementById('blur-level-group'),
    rememberTextToggle: document.getElementById('remember-text-toggle'),

    keywordForm: document.getElementById('keyword-form'),
    keywordInput: document.getElementById('keyword-input'),
    keywordFeedback: document.getElementById('keyword-feedback'),
    keywordsCount: document.getElementById('keywords-count'),
    keywordsToolbar: document.getElementById('keywords-toolbar'),
    toggleAllKeywordsBtn: document.getElementById('toggle-all-keywords-btn'),
    keywordsList: document.getElementById('keywords-list'),
    clearKeywordsBtn: document.getElementById('clear-keywords-btn'),
    clearKeywordsConfirm: document.getElementById('clear-keywords-confirm'),
    clearKeywordsYes: document.getElementById('clear-keywords-yes'),
    clearKeywordsNo: document.getElementById('clear-keywords-no'),
    bulkTextarea: document.getElementById('bulk-textarea'),
    bulkAddBtn: document.getElementById('bulk-add-btn'),

    exportBtn: document.getElementById('export-btn'),
    importBtn: document.getElementById('import-btn'),
    importFileInput: document.getElementById('import-file-input'),
    backupFeedback: document.getElementById('backup-feedback'),
    pausedSitesBlock: document.getElementById('paused-sites-block'),
    pausedSitesList: document.getElementById('paused-sites-list'),
    sitesCount: document.getElementById('sites-count'),
    sitesList: document.getElementById('sites-list')
  };

  function el(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
  }

  function createEyeSvg(revealed) {
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svg.setAttribute('viewBox', '0 0 24 24');
    svg.setAttribute('width', '13');
    svg.setAttribute('height', '13');
    svg.setAttribute('fill', 'none');
    svg.setAttribute('stroke', 'currentColor');
    svg.setAttribute('stroke-width', '2');
    svg.setAttribute('stroke-linecap', 'round');
    svg.setAttribute('stroke-linejoin', 'round');
    svg.setAttribute('aria-hidden', 'true');
    if (revealed) {
      const p1 = document.createElementNS('http://www.w3.org/2000/svg', 'path');
      p1.setAttribute('d', 'M17.94 17.94A10.94 10.94 0 0 1 12 20c-7 0-11-8-11-8a21.77 21.77 0 0 1 5.06-5.94');
      const p2 = document.createElementNS('http://www.w3.org/2000/svg', 'path');
      p2.setAttribute('d', 'M9.9 4.24A9.12 9.12 0 0 1 12 4c7 0 11 8 11 8a21.8 21.8 0 0 1-2.16 3.19');
      const ln = document.createElementNS('http://www.w3.org/2000/svg', 'line');
      ln.setAttribute('x1', '1');
      ln.setAttribute('y1', '1');
      ln.setAttribute('x2', '23');
      ln.setAttribute('y2', '23');
      svg.append(p1, p2, ln);
    } else {
      const p = document.createElementNS('http://www.w3.org/2000/svg', 'path');
      p.setAttribute('d', 'M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z');
      const c = document.createElementNS('http://www.w3.org/2000/svg', 'circle');
      c.setAttribute('cx', '12');
      c.setAttribute('cy', '12');
      c.setAttribute('r', '3');
      svg.append(p, c);
    }
    return svg;
  }

  function showSavedPill(label) {
    els.saveIndicatorText.textContent = label || 'Saved';
    els.saveIndicator.hidden = false;
    clearTimeout(saveTimer);
    saveTimer = setTimeout(() => {
      els.saveIndicator.hidden = true;
    }, 1800);
  }

  function setFeedback(node, message, kind) {
    node.textContent = message || '';
    node.className = 'field-hint';
    if (kind === 'error') node.classList.add('is-error');
    if (kind === 'accent') node.classList.add('is-accent');
  }

  async function applyMutation(fn, savedLabel) {
    state = await fn();
    renderAll();
    showSavedPill(savedLabel || 'Saved');
  }

  /* --- Theme & Nav --- */
  function applyTheme(theme) {
    const active = theme === 'light' ? 'light' : 'dark';
    document.documentElement.setAttribute('data-theme', active);
    els.themeToggleLabel.textContent = active === 'dark' ? 'Light Mode' : 'Dark Mode';
  }

  function renderNavCounts() {
    const enabledDetectors = Difuserlo.DETECTOR_META.filter(
      (d) => state.detectors && state.detectors[d.key]
    ).length;
    els.navDetectorsCount.textContent = `${enabledDetectors}/${Difuserlo.DETECTOR_META.length}`;
    els.navKeywordsCount.textContent = String((state.globalKeywords || []).length);
    els.navSitesCount.textContent = String(Object.keys(state.sites || {}).length);
  }

  /* --- Smart Detectors --- */
  function renderDetectors() {
    const nodes = Difuserlo.DETECTOR_META.map((meta) => {
      const checked = Boolean(state.detectors && state.detectors[meta.key]);
      const row = el('label', checked ? 'detector-row is-active' : 'detector-row');

      const copy = el('div', 'detector-copy');
      copy.appendChild(el('span', 'detector-label', meta.label));
      copy.appendChild(el('span', 'detector-desc', meta.description));

      const sw = el('span', 'switch');
      const input = document.createElement('input');
      input.type = 'checkbox';
      input.checked = checked;
      input.addEventListener('change', () => {
        const nextVal = input.checked;
        applyMutation(() =>
          Difuserlo.storage.updateState((s) => {
            s.detectors[meta.key] = nextVal;
            return s;
          })
        );
      });
      sw.appendChild(input);
      const track = el('span', 'switch-track');
      track.setAttribute('aria-hidden', 'true');
      sw.appendChild(track);

      row.appendChild(copy);
      row.appendChild(sw);
      return row;
    });

    els.detectorList.replaceChildren(...nodes);
  }

  /* --- Live Interactive Sandbox --- */
  function renderPreview() {
    const text = els.previewInput.value || '';
    const blurInfo = Difuserlo.BLUR_LEVELS[state.blurLevel] || Difuserlo.BLUR_LEVELS.medium;
    const keyLabel = Difuserlo.formatPeekKey(state.peekKey);
    const peekable = state.peekMode === 'key-hover' || state.peekMode === 'key-select';

    els.previewOutput.style.setProperty('--preview-blur-px', `${blurInfo.px}px`);
    els.previewOutput.classList.toggle('is-revealed', previewRevealed);
    els.previewOutput.classList.toggle('is-peekable', peekable);
    els.previewOutput.classList.toggle('is-key-down', peekable && peekKeyDown);

    els.previewPeekBtn.setAttribute('aria-pressed', String(previewRevealed));
    els.previewPeekBtn.textContent = previewRevealed ? 'Blur all' : 'Reveal all';

    if (state.peekMode === 'fixed') {
      els.previewModeHint.textContent = 'Fixed (strict)';
    } else if (state.peekMode === 'key-hover') {
      els.previewModeHint.textContent = `Hold ${keyLabel} + Hover to peek`;
    } else {
      els.previewModeHint.textContent = `Hold ${keyLabel} + Click to reveal`;
    }

    const matcher = Difuserlo.detectors.createMatcher({
      detectors: state.detectors,
      globalKeywords: state.globalKeywords
    });

    const ranges = matcher.findMatches(text);
    const frag = document.createDocumentFragment();
    let cursor = 0;

    for (const r of ranges) {
      if (r.start > cursor) {
        frag.appendChild(document.createTextNode(text.slice(cursor, r.start)));
      }
      const span = el('span', 'preview-blur', text.slice(r.start, r.end));
      span.dataset.reason = r.reason || 'match';
      span.title =
        state.peekMode === 'key-select'
          ? `Matched ${REASON_LABELS[r.reason] || 'rule'} — Hold ${keyLabel} + click to reveal`
          : `Matched ${REASON_LABELS[r.reason] || 'rule'}`;
      span.addEventListener('click', () => {
        if (state.peekMode === 'key-select' && peekKeyDown) {
          span.classList.toggle('is-temp-revealed');
        }
      });
      frag.appendChild(span);
      cursor = r.end;
    }

    if (cursor < text.length) {
      frag.appendChild(document.createTextNode(text.slice(cursor)));
    }
    els.previewOutput.replaceChildren(frag);

    const counts = { card: 0, email: 0, phone: 0, token: 0, address: 0, keyword: 0 };
    for (const r of ranges) {
      if (Object.prototype.hasOwnProperty.call(counts, r.reason)) counts[r.reason] += 1;
    }

    const pills = [
      el(
        'span',
        ranges.length > 0 ? 'summary-pill has-match' : 'summary-pill',
        ranges.length === 1 ? '1 match blurred' : `${ranges.length} matches blurred`
      )
    ];
    for (const [key, plural] of [
      ['email', 'emails'],
      ['address', 'addresses'],
      ['card', 'cards'],
      ['token', 'tokens'],
      ['phone', 'phones'],
      ['keyword', 'keywords']
    ]) {
      if (counts[key] > 0) {
        pills.push(el('span', 'summary-pill', `${counts[key]} ${counts[key] === 1 ? key : plural}`));
      }
    }
    els.previewSummary.replaceChildren(...pills);
  }

  /* --- Shortcuts, Peek Key & Behavior --- */
  function stopRecording() {
    recordingTarget = null;
    document.querySelectorAll('.shortcut-row').forEach((row) => row.classList.remove('is-recording'));
    els.recordPickerBtn.textContent = 'Record';
    els.recordPanicBtn.textContent = 'Record';
    renderShortcuts();
  }

  function startRecording(target) {
    if (recordingTarget === target) {
      stopRecording();
      return;
    }
    stopRecording();
    recordingTarget = target;
    const row = document.querySelector(`[data-shortcut-row="${target}"]`);
    if (row) row.classList.add('is-recording');

    if (target === 'picker') {
      els.pickerDisplay.textContent = 'Press keys…';
      els.recordPickerBtn.textContent = 'Cancel';
    } else {
      els.panicDisplay.textContent = 'Press keys…';
      els.recordPanicBtn.textContent = 'Cancel';
    }
    setFeedback(
      els.shortcutFeedback,
      'Press a key combination (e.g. Ctrl+Shift+B or F8). Press Esc to cancel.',
      'accent'
    );
  }

  function renderShortcuts() {
    const shortcuts = state.shortcuts || Difuserlo.DEFAULT_SHORTCUTS;
    if (recordingTarget !== 'picker') {
      els.pickerDisplay.textContent = shortcuts.picker || 'Disabled';
    }
    if (recordingTarget !== 'panic') {
      els.panicDisplay.textContent = shortcuts.panic || 'Disabled';
    }
    els.autoBlurLoadToggle.checked = Boolean(state.autoBlurOnLoad);
    els.rememberTextToggle.checked = Boolean(state.rememberTextOnPick);

    // Peek modifier key pills
    const keyNodes = Difuserlo.PEEK_KEYS.map((item) => {
      const active = state.peekKey === item.value;
      const btn = el('button', active ? 'key-pill is-active' : 'key-pill', item.label);
      btn.type = 'button';
      btn.setAttribute('aria-pressed', String(active));
      btn.addEventListener('click', () => {
        applyMutation(() =>
          Difuserlo.storage.updateState((s) => {
            s.peekKey = item.value;
            return s;
          })
        );
      });
      return btn;
    });
    els.peekKeyGroup.replaceChildren(...keyNodes);

    // Reveal mode cards
    const keyLabel = Difuserlo.formatPeekKey(state.peekKey);
    const modeNodes = Object.entries(Difuserlo.PEEK_MODES).map(([key, meta]) => {
      const selected = state.peekMode === key;
      const card = el('label', selected ? 'radio-card is-selected' : 'radio-card');
      const input = document.createElement('input');
      input.type = 'radio';
      input.name = 'peekMode';
      input.value = key;
      input.checked = selected;
      input.addEventListener('change', () => {
        if (!input.checked) return;
        applyMutation(() =>
          Difuserlo.storage.updateState((s) => {
            s.peekMode = key;
            return s;
          })
        );
      });

      const title = key === 'fixed' ? 'Fixed (Strict)' : key === 'key-hover' ? `Hold ${keyLabel} + Hover` : `Hold ${keyLabel} + Click`;
      card.appendChild(input);
      card.appendChild(el('span', 'radio-title', title));
      card.appendChild(el('span', 'radio-desc', meta.description));
      return card;
    });
    els.peekModeGroup.replaceChildren(...modeNodes);

    // Blur strength cards
    const blurNodes = Object.entries(Difuserlo.BLUR_LEVELS).map(([key, info]) => {
      const selected = state.blurLevel === key;
      const card = el('label', selected ? 'radio-card is-selected' : 'radio-card');
      const input = document.createElement('input');
      input.type = 'radio';
      input.name = 'blurLevel';
      input.value = key;
      input.checked = selected;
      input.addEventListener('change', () => {
        if (!input.checked) return;
        applyMutation(() =>
          Difuserlo.storage.updateState((s) => {
            s.blurLevel = key;
            return s;
          })
        );
      });
      card.appendChild(input);
      card.appendChild(el('span', 'radio-title', `${info.label} (${info.px}px)`));
      const swatch = el('span', 'blur-swatch', 'daury@mail.dev');
      swatch.style.filter = `blur(${Math.max(1.5, Math.round(info.px / 3))}px)`;
      card.appendChild(swatch);
      return card;
    });
    els.blurLevelGroup.replaceChildren(...blurNodes);
  }

  /* --- Global Keywords (Masked by default: initial + bullets + Eye toggle) --- */
  function renderKeywords() {
    const list = state.globalKeywords || [];
    els.keywordsCount.textContent = `${list.length} saved`;
    els.keywordsToolbar.hidden = list.length === 0;
    if (list.length === 0) {
      els.clearKeywordsConfirm.hidden = true;
      els.clearKeywordsBtn.hidden = false;
      revealAllKeywords = false;
    }

    if (els.toggleAllKeywordsBtn) {
      els.toggleAllKeywordsBtn.textContent = revealAllKeywords ? 'Hide all' : 'Show all';
      els.toggleAllKeywordsBtn.setAttribute('aria-pressed', String(revealAllKeywords));
    }

    if (list.length === 0) {
      els.keywordsList.replaceChildren(
        el('div', 'empty-state', 'No global keywords yet. Add a name, company, or secret above.')
      );
      return;
    }

    const nodes = list.map((word) => {
      const key = word.toLowerCase();
      const isShown = revealAllKeywords || revealedKeywords.has(key);

      const chip = el('span', 'chip');
      chip.appendChild(
        el(
          'span',
          isShown ? '' : 'chip-text-masked',
          isShown ? word : Difuserlo.maskKeepInitial(word)
        )
      );

      const eyeBtn = el('button', isShown ? 'chip-eye is-revealed' : 'chip-eye');
      eyeBtn.type = 'button';
      eyeBtn.setAttribute('aria-label', isShown ? 'Hide keyword' : 'Reveal keyword');
      eyeBtn.title = isShown ? 'Hide' : 'Reveal';
      eyeBtn.appendChild(createEyeSvg(isShown));
      eyeBtn.addEventListener('click', () => {
        if (revealAllKeywords) {
          revealAllKeywords = false;
          revealedKeywords.clear();
          for (const w of list) {
            if (w.toLowerCase() !== key) revealedKeywords.add(w.toLowerCase());
          }
        } else if (revealedKeywords.has(key)) {
          revealedKeywords.delete(key);
        } else {
          revealedKeywords.add(key);
        }
        renderKeywords();
      });

      const rm = el('button', 'chip-remove', '×');
      rm.type = 'button';
      rm.setAttribute('aria-label', 'Remove keyword');
      rm.addEventListener('click', () => {
        revealedKeywords.delete(key);
        applyMutation(() => Difuserlo.storage.removeGlobalKeyword(word));
      });

      chip.appendChild(eyeBtn);
      chip.appendChild(rm);
      return chip;
    });
    els.keywordsList.replaceChildren(...nodes);
  }

  /* --- Sites & Paused Domains --- */
  function renderSites() {
    const paused = state.pausedSites || [];
    els.pausedSitesBlock.hidden = paused.length === 0;
    if (paused.length > 0) {
      const pausedChips = paused.map((host) => {
        const chip = el('span', 'chip');
        chip.appendChild(el('span', '', host));
        const rm = el('button', 'chip-remove', '×');
        rm.type = 'button';
        rm.title = `Resume Difuserlo on ${host}`;
        rm.addEventListener('click', () => {
          applyMutation(() => Difuserlo.storage.setSitePaused(host, false), 'Site resumed');
        });
        chip.appendChild(rm);
        return chip;
      });
      els.pausedSitesList.replaceChildren(...pausedChips);
    }

    const entries = Object.entries(state.sites || {}).sort(([a], [b]) => a.localeCompare(b));
    els.sitesCount.textContent = `${entries.length} ${entries.length === 1 ? 'site' : 'sites'}`;

    if (entries.length === 0) {
      els.sitesList.replaceChildren(
        el('div', 'empty-state', 'No saved site rules yet. Use Pick Element or right-click selected text on any site.')
      );
      return;
    }

    const cards = entries.map(([host, site]) => {
      const isOpen = openSites.has(host);
      const card = el('div', isOpen ? 'site-card is-open' : 'site-card');

      const summaryBtn = el('button', 'site-summary');
      summaryBtn.type = 'button';
      summaryBtn.setAttribute('aria-expanded', String(isOpen));

      const id = el('div', 'site-identity');
      id.appendChild(el('span', 'site-host', host));

      const parts = [];
      const elCount = Array.isArray(site.elements) ? site.elements.length : 0;
      const wordCount = Array.isArray(site.words) ? site.words.length : 0;
      if (elCount) parts.push(`${elCount} ${elCount === 1 ? 'element' : 'elements'}`);
      if (wordCount) parts.push(`${wordCount} ${wordCount === 1 ? 'word' : 'words'}`);
      if (site.blurImages) parts.push('Images blurred');
      id.appendChild(el('span', 'site-counts', parts.join(' · ') || 'No rules'));

      const chev = el('span', 'site-chevron', '▾');
      summaryBtn.appendChild(id);
      summaryBtn.appendChild(chev);
      summaryBtn.addEventListener('click', () => {
        if (openSites.has(host)) openSites.delete(host);
        else openSites.add(host);
        renderSites();
      });

      card.appendChild(summaryBtn);

      if (isOpen) {
        const details = el('div', 'site-details');

        if (elCount > 0) {
          const wrap = el('div');
          wrap.appendChild(el('h4', 'site-subhead', 'Saved Elements'));
          const list = el('div', 'site-rules-list');
          for (const rule of site.elements) {
            const itemKey = `${host}:el:${rule.id || rule.selector}`;
            const isShown = revealedSiteItems.has(itemKey);
            const rawLabel = rule.label || rule.text || rule.selector;

            const row = el('div', 'site-rule-row');
            const copy = el('div', 'site-rule-copy');
            copy.appendChild(
              el(
                'span',
                isShown ? 'site-rule-label' : 'site-rule-label chip-text-masked',
                isShown ? rawLabel : Difuserlo.maskKeepInitial(rawLabel)
              )
            );
            const selectorMeta = isShown
              ? rule.rememberText && rule.text
                ? `${rule.selector} · remembers text`
                : rule.selector
              : rule.rememberText && rule.text
              ? 'Selector hidden · remembers text'
              : 'Selector hidden';
            copy.appendChild(el('span', 'site-rule-selector', selectorMeta));

            const actions = el('div', 'site-rule-actions');
            const eyeBtn = el('button', isShown ? 'chip-eye is-revealed' : 'chip-eye');
            eyeBtn.type = 'button';
            eyeBtn.title = isShown ? 'Hide' : 'Reveal';
            eyeBtn.setAttribute('aria-label', isShown ? 'Hide rule text' : 'Reveal rule text');
            eyeBtn.appendChild(createEyeSvg(isShown));
            eyeBtn.addEventListener('click', () => {
              if (revealedSiteItems.has(itemKey)) revealedSiteItems.delete(itemKey);
              else revealedSiteItems.add(itemKey);
              renderSites();
            });

            const rm = el('button', 'btn btn-ghost btn-sm', 'Remove');
            rm.type = 'button';
            rm.addEventListener('click', () => {
              revealedSiteItems.delete(itemKey);
              applyMutation(() => Difuserlo.storage.removeSiteElementRule(host, rule.id || rule.selector));
            });

            actions.appendChild(eyeBtn);
            actions.appendChild(rm);
            row.appendChild(copy);
            row.appendChild(actions);
            list.appendChild(row);
          }
          wrap.appendChild(list);
          details.appendChild(wrap);
        }

        if (wordCount > 0) {
          const wrap = el('div');
          wrap.appendChild(el('h4', 'site-subhead', 'Remembered Site Words'));
          const chips = el('div', 'chips-list');
          chips.style.marginTop = '0';
          for (const w of site.words) {
            const itemKey = `${host}:word:${w.toLowerCase()}`;
            const isShown = revealedSiteItems.has(itemKey);

            const chip = el('span', 'chip');
            chip.appendChild(
              el(
                'span',
                isShown ? '' : 'chip-text-masked',
                isShown ? w : Difuserlo.maskKeepInitial(w)
              )
            );

            const eyeBtn = el('button', isShown ? 'chip-eye is-revealed' : 'chip-eye');
            eyeBtn.type = 'button';
            eyeBtn.title = isShown ? 'Hide' : 'Reveal';
            eyeBtn.setAttribute('aria-label', isShown ? 'Hide site word' : 'Reveal site word');
            eyeBtn.appendChild(createEyeSvg(isShown));
            eyeBtn.addEventListener('click', () => {
              if (revealedSiteItems.has(itemKey)) revealedSiteItems.delete(itemKey);
              else revealedSiteItems.add(itemKey);
              renderSites();
            });

            const rm = el('button', 'chip-remove', '×');
            rm.type = 'button';
            rm.addEventListener('click', () => {
              revealedSiteItems.delete(itemKey);
              applyMutation(() => Difuserlo.storage.removeSiteWord(host, w));
            });
            chip.appendChild(eyeBtn);
            chip.appendChild(rm);
            chips.appendChild(chip);
          }
          wrap.appendChild(chips);
          details.appendChild(wrap);
        }

        const footer = el('div', 'site-footer');
        const imgLabel = el('label', 'site-images-toggle');
        const sw = el('span', 'switch');
        const imgIn = document.createElement('input');
        imgIn.type = 'checkbox';
        imgIn.checked = Boolean(site.blurImages);
        imgIn.addEventListener('change', () => {
          applyMutation(() => Difuserlo.storage.setSiteBlurImages(host, imgIn.checked));
        });
        sw.appendChild(imgIn);
        const tr = el('span', 'switch-track');
        tr.setAttribute('aria-hidden', 'true');
        sw.appendChild(tr);
        imgLabel.appendChild(sw);
        imgLabel.appendChild(el('span', '', 'Blur images on this site'));

        const clearWrap = el('div');
        if (pendingClearSites.has(host)) {
          const cbox = el('div', 'inline-confirm');
          cbox.appendChild(el('span', 'confirm-prompt', 'Clear site?'));
          const yes = el('button', 'btn btn-danger btn-sm', 'Confirm');
          yes.type = 'button';
          yes.addEventListener('click', () => {
            pendingClearSites.delete(host);
            openSites.delete(host);
            applyMutation(() => Difuserlo.storage.clearSiteRules(host), 'Site cleared');
          });
          const no = el('button', 'btn btn-ghost btn-sm', 'Cancel');
          no.type = 'button';
          no.addEventListener('click', () => {
            pendingClearSites.delete(host);
            renderSites();
          });
          cbox.appendChild(yes);
          cbox.appendChild(no);
          clearWrap.appendChild(cbox);
        } else {
          const cbtn = el('button', 'btn-text-danger', 'Clear site');
          cbtn.type = 'button';
          cbtn.addEventListener('click', () => {
            pendingClearSites.add(host);
            renderSites();
          });
          clearWrap.appendChild(cbtn);
        }

        footer.appendChild(imgLabel);
        footer.appendChild(clearWrap);
        details.appendChild(footer);
        card.appendChild(details);
      }

      return card;
    });

    els.sitesList.replaceChildren(...cards);
  }

  function renderAll() {
    applyTheme(state.theme);
    renderNavCounts();
    renderDetectors();
    renderShortcuts();
    renderKeywords();
    renderSites();
    renderPreview();
  }

  /* --- Events --- */
  function bindEvents() {
    // Sidebar active state highlight
    els.navLinks.forEach((link) => {
      link.addEventListener('click', () => {
        els.navLinks.forEach((l) => l.classList.remove('is-active'));
        link.classList.add('is-active');
      });
    });

    els.themeToggle.addEventListener('click', () => {
      const next = state.theme === 'dark' ? 'light' : 'dark';
      applyMutation(() =>
        Difuserlo.storage.updateState((s) => {
          s.theme = next;
          return s;
        })
      );
    });

    els.autoBlurLoadToggle.addEventListener('change', () => {
      const checked = els.autoBlurLoadToggle.checked;
      applyMutation(() =>
        Difuserlo.storage.updateState((s) => {
          s.autoBlurOnLoad = checked;
          return s;
        })
      );
    });

    els.rememberTextToggle.addEventListener('change', () => {
      const checked = els.rememberTextToggle.checked;
      applyMutation(() =>
        Difuserlo.storage.updateState((s) => {
          s.rememberTextOnPick = checked;
          return s;
        })
      );
    });

    // Shortcut recorder buttons
    els.recordPickerBtn.addEventListener('click', () => startRecording('picker'));
    els.recordPanicBtn.addEventListener('click', () => startRecording('panic'));

    els.clearPickerBtn.addEventListener('click', () => {
      stopRecording();
      setFeedback(els.shortcutFeedback, 'Pick Element shortcut disabled.');
      applyMutation(() =>
        Difuserlo.storage.updateState((s) => {
          s.shortcuts.picker = '';
          return s;
        })
      );
    });

    els.clearPanicBtn.addEventListener('click', () => {
      stopRecording();
      setFeedback(els.shortcutFeedback, 'Panic Curtain shortcut disabled.');
      applyMutation(() =>
        Difuserlo.storage.updateState((s) => {
          s.shortcuts.panic = '';
          return s;
        })
      );
    });

    els.resetShortcutsBtn.addEventListener('click', () => {
      stopRecording();
      setFeedback(els.shortcutFeedback, 'Restored default shortcuts (Alt+Shift+D / Alt+Shift+P).', 'accent');
      applyMutation(() =>
        Difuserlo.storage.updateState((s) => {
          s.shortcuts = { ...Difuserlo.DEFAULT_SHORTCUTS };
          s.peekKey = 'Alt';
          s.peekMode = 'key-select';
          return s;
        })
      );
    });

    els.openShortcutsBtn.addEventListener('click', () => {
      if (chrome && chrome.tabs && chrome.tabs.create) {
        chrome.tabs.create({ url: 'chrome://extensions/shortcuts' });
      }
    });

    // Capture keystrokes for shortcut recorder AND live sandbox Peek key
    window.addEventListener('keydown', (e) => {
      if (recordingTarget) {
        e.preventDefault();
        e.stopPropagation();

        if (e.key === 'Escape') {
          setFeedback(els.shortcutFeedback, 'Recording cancelled.');
          stopRecording();
          return;
        }

        const combo = Difuserlo.eventToShortcut(e);
        if (!combo) return; // Wait until non-modifier key is pressed

        const otherKey = recordingTarget === 'picker' ? 'panic' : 'picker';
        if (state.shortcuts && state.shortcuts[otherKey] === combo) {
          setFeedback(
            els.shortcutFeedback,
            `"${combo}" is already assigned to the other action. Pick a different combo.`,
            'error'
          );
          return;
        }

        const targetToSave = recordingTarget;
        stopRecording();
        setFeedback(els.shortcutFeedback, `Saved shortcut: ${combo}`, 'accent');
        applyMutation(
          () =>
            Difuserlo.storage.updateState((s) => {
              s.shortcuts[targetToSave] = combo;
              return s;
            }),
          'Shortcut saved'
        );
        return;
      }

      if (e.key === state.peekKey && !peekKeyDown) {
        peekKeyDown = true;
        els.previewOutput.classList.add('is-key-down');
      }
    });

    window.addEventListener('keyup', (e) => {
      if (e.key === state.peekKey && peekKeyDown) {
        peekKeyDown = false;
        els.previewOutput.classList.remove('is-key-down');
      }
    });

    window.addEventListener('blur', () => {
      if (peekKeyDown) {
        peekKeyDown = false;
        els.previewOutput.classList.remove('is-key-down');
      }
    });

    // Live sandbox controls
    els.previewInput.addEventListener('input', renderPreview);
    els.previewPeekBtn.addEventListener('click', () => {
      previewRevealed = !previewRevealed;
      renderPreview();
    });
    els.previewResetBtn.addEventListener('click', () => {
      els.previewInput.value = SAMPLE_PREVIEW_TEXT;
      previewRevealed = false;
      renderPreview();
    });

    // Keywords
    els.keywordForm.addEventListener('submit', async (e) => {
      e.preventDefault();
      const parts = els.keywordInput.value
        .split(/\r?\n/)
        .map((s) => s.trim())
        .filter((s) => s.length >= 2);

      if (parts.length === 0) {
        setFeedback(els.keywordFeedback, 'Enter at least 2 characters.', 'error');
        return;
      }
      els.keywordInput.value = '';
      setFeedback(
        els.keywordFeedback,
        parts.length === 1
          ? `Added "${Difuserlo.maskKeepInitial(parts[0])}".`
          : `Added ${parts.length} keywords.`,
        'accent'
      );
      await applyMutation(() =>
        Difuserlo.storage.updateState((s) => {
          s.globalKeywords = Difuserlo.storage.dedupeStrings([...parts, ...s.globalKeywords]);
          return s;
        })
      );
    });

    els.bulkAddBtn.addEventListener('click', async () => {
      const lines = els.bulkTextarea.value
        .split(/\r?\n/)
        .map((s) => s.trim())
        .filter((s) => s.length >= 2);
      if (lines.length === 0) {
        setFeedback(els.keywordFeedback, 'Paste at least one line (2+ characters).', 'error');
        return;
      }
      els.bulkTextarea.value = '';
      await applyMutation(() =>
        Difuserlo.storage.updateState((s) => {
          s.globalKeywords = Difuserlo.storage.dedupeStrings([...lines, ...s.globalKeywords]);
          return s;
        })
      );
      setFeedback(els.keywordFeedback, `Added ${lines.length} lines.`, 'accent');
    });

    if (els.toggleAllKeywordsBtn) {
      els.toggleAllKeywordsBtn.addEventListener('click', () => {
        revealAllKeywords = !revealAllKeywords;
        if (!revealAllKeywords) revealedKeywords.clear();
        renderKeywords();
      });
    }

    els.clearKeywordsBtn.addEventListener('click', () => {
      els.clearKeywordsBtn.hidden = true;
      els.clearKeywordsConfirm.hidden = false;
    });
    els.clearKeywordsNo.addEventListener('click', () => {
      els.clearKeywordsConfirm.hidden = true;
      els.clearKeywordsBtn.hidden = false;
    });
    els.clearKeywordsYes.addEventListener('click', async () => {
      els.clearKeywordsConfirm.hidden = true;
      els.clearKeywordsBtn.hidden = false;
      setFeedback(els.keywordFeedback, 'Cleared all global keywords.');
      await applyMutation(
        () =>
          Difuserlo.storage.updateState((s) => {
            s.globalKeywords = [];
            return s;
          }),
        'Cleared'
      );
    });

    // Export / Import JSON backup
    els.exportBtn.addEventListener('click', () => {
      const blob = new Blob([JSON.stringify(state, null, 2)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = 'difuserlo-backup-v001.json';
      a.click();
      URL.revokeObjectURL(url);
      setFeedback(els.backupFeedback, 'Exported backup JSON locally.', 'accent');
    });

    els.importBtn.addEventListener('click', () => els.importFileInput.click());
    els.importFileInput.addEventListener('change', async () => {
      const file = els.importFileInput.files && els.importFileInput.files[0];
      els.importFileInput.value = '';
      if (!file) return;
      // Security: reject oversized files before parsing into local storage
      if (file.size > 512 * 1024) {
        setFeedback(els.backupFeedback, 'Backup file exceeds 512 KB safety limit.', 'error');
        return;
      }
      try {
        const text = await file.text();
        const parsed = JSON.parse(text);
        if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
          throw new Error('Invalid root object');
        }
        await applyMutation(() => Difuserlo.storage.saveState(parsed), 'Imported');
        setFeedback(els.backupFeedback, 'Imported settings & rules safely.', 'accent');
      } catch {
        setFeedback(els.backupFeedback, 'Invalid backup file. Please select a valid Difuserlo JSON export.', 'error');
      }
    });

    if (chrome && chrome.storage && chrome.storage.onChanged) {
      chrome.storage.onChanged.addListener((changes, areaName) => {
        if (areaName !== 'local' || !changes[Difuserlo.STORAGE_KEY]) return;
        state = Difuserlo.storage.mergeWithDefaults(changes[Difuserlo.STORAGE_KEY].newValue);
        renderAll();
      });
    }
  }

  async function init() {
    els.versionBadge.textContent = Difuserlo.APP.VERSION_LABEL;
    els.footerVersion.textContent = Difuserlo.APP.VERSION_LABEL;
    els.previewInput.value = SAMPLE_PREVIEW_TEXT;

    state = await Difuserlo.storage.getState();
    renderAll();
    bindEvents();

    // Support direct jump links from popup (e.g. options.html#shortcuts)
    if (window.location.hash) {
      const key = window.location.hash.slice(1);
      els.navLinks.forEach((l) => l.classList.toggle('is-active', l.dataset.nav === key));
    }
  }

  document.addEventListener('DOMContentLoaded', init);
})();
