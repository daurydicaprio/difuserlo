/* Difuserlo — Popup Studio UI Controller (Version .001) */
(function () {
  'use strict';

  const Difuserlo = window.Difuserlo;
  if (!Difuserlo || !Difuserlo.storage) return;

  const appEl = document.getElementById('app');
  const themeToggleBtn = document.getElementById('theme-toggle-btn');
  const settingsBtn = document.getElementById('settings-btn');
  const masterToggle = document.getElementById('master-toggle');
  const protectionLabel = document.getElementById('protection-label');

  const siteHostEl = document.getElementById('site-host');
  const blurCountBadge = document.getElementById('blur-count-badge');
  const sitePauseBtn = document.getElementById('site-pause-btn');
  const siteUnsupportedMsg = document.getElementById('site-unsupported-msg');

  const pickBtn = document.getElementById('pick-btn');
  const pickShortcutLabel = document.getElementById('pick-shortcut-label');
  const panicBtn = document.getElementById('panic-btn');
  const panicBtnLabel = document.getElementById('panic-btn-label');
  const panicBtnDesc = document.getElementById('panic-btn-desc');
  const panicShortcutLabel = document.getElementById('panic-shortcut-label');

  const detectorPillsEl = document.getElementById('detector-pills');

  const autoBlurLoadToggle = document.getElementById('autoblur-load-toggle');
  const blurImagesToggle = document.getElementById('blur-images-toggle');
  const blurLevelBtns = Array.from(document.querySelectorAll('[data-blur-level]'));
  const peekModeBtns = Array.from(document.querySelectorAll('[data-peek-mode]'));
  const peekKeyHint = document.getElementById('peek-key-hint');
  const customizeShortcutsBtn = document.getElementById('customize-shortcuts-btn');

  const rulesToggleBtn = document.getElementById('rules-toggle-btn');
  const rulesBody = document.getElementById('rules-body');
  const rulesCountBadge = document.getElementById('rules-count-badge');
  const clearRulesBtn = document.getElementById('clear-rules-btn');
  const quickAddForm = document.getElementById('quick-add-form');
  const quickWordInput = document.getElementById('quick-word-input');
  const quickAddBtn = document.getElementById('quick-add-btn');
  const quickAddError = document.getElementById('quick-add-error');
  const rulesList = document.getElementById('rules-list');
  const rulesEmpty = document.getElementById('rules-empty');

  const footerOptionsBtn = document.getElementById('footer-options-btn');

  let state = Difuserlo.cloneDefaultState();
  let activeTab = null;
  let activeHost = '';
  let isSupportedPage = false;
  let panicActive = false;
  let blurCount = 0;

  function isRestrictedHost(hostname, pathname) {
    const h = String(hostname || '').toLowerCase();
    if (h === 'chromewebstore.google.com' || h === 'microsoftedge.microsoft.com') return true;
    if (h === 'chrome.google.com' && String(pathname || '').startsWith('/webstore')) return true;
    return false;
  }

  function parseTabUrl(urlStr) {
    if (!urlStr || !Difuserlo.isSupportedUrl(urlStr)) {
      return { supported: false, host: '' };
    }
    try {
      const parsed = new URL(urlStr);
      if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
        return { supported: false, host: '' };
      }
      if (isRestrictedHost(parsed.hostname, parsed.pathname)) {
        return { supported: false, host: parsed.hostname.toLowerCase() };
      }
      return { supported: true, host: parsed.hostname.toLowerCase() };
    } catch {
      return { supported: false, host: '' };
    }
  }

  function openOptions(hash) {
    if (hash && chrome.runtime && chrome.runtime.getURL && chrome.tabs && chrome.tabs.create) {
      chrome.tabs.create({ url: `${chrome.runtime.getURL('src/options/options.html')}${hash}` });
      return;
    }
    if (chrome.runtime && chrome.runtime.openOptionsPage) {
      chrome.runtime.openOptionsPage();
    }
  }

  async function ensureInjectedOnActiveTab() {
    if (!activeTab || !activeTab.id || !isSupportedPage) return { ok: false };
    try {
      const res = await chrome.runtime.sendMessage({
        type: 'BG_ENSURE_INJECTED',
        tabId: activeTab.id
      });
      if (res && res.ok && res.status) {
        if (typeof res.status.blurCount === 'number') blurCount = res.status.blurCount;
        if (typeof res.status.panicActive === 'boolean') panicActive = res.status.panicActive;
      }
      return res || { ok: false };
    } catch {
      return { ok: false };
    }
  }

  async function sendTabReapply() {
    if (!activeTab || !activeTab.id || !isSupportedPage) return;
    try {
      const res = await chrome.tabs.sendMessage(
        activeTab.id,
        { type: 'DIFUSERLO_REAPPLY' },
        { frameId: 0 }
      );
      if (res && typeof res.blurCount === 'number') {
        blurCount = res.blurCount;
      }
    } catch {
      // Ignore if tab hasn't finished loading
    }
  }

  function broadcastReapply() {
    chrome.runtime.sendMessage({ type: 'BG_BROADCAST_REAPPLY' }).catch(() => {});
  }

  // --- Render ---

  function applyTheme(theme) {
    const clean = theme === 'light' ? 'light' : 'dark';
    document.documentElement.setAttribute('data-theme', clean);
    themeToggleBtn.title = clean === 'dark' ? 'Switch to light mode' : 'Switch to dark mode';
  }

  function renderStatusHeader() {
    const sitePaused = isSupportedPage && Difuserlo.storage.isSitePaused(state, activeHost);
    masterToggle.checked = Boolean(state.enabled);
    appEl.classList.toggle('is-disabled', !state.enabled);
    appEl.classList.toggle('is-site-paused', sitePaused);
    appEl.classList.toggle('is-panic', panicActive);

    if (panicActive) {
      protectionLabel.textContent = 'Panic curtain active';
    } else if (!state.enabled) {
      protectionLabel.textContent = 'Global blur paused';
    } else if (sitePaused) {
      protectionLabel.textContent = 'Paused on this site';
    } else if (state.autoBlurOnLoad) {
      protectionLabel.textContent = 'Auto-protecting on load';
    } else {
      protectionLabel.textContent = 'Manual mode active';
    }
  }

  function renderSiteStrip() {
    if (!isSupportedPage) {
      siteHostEl.textContent = activeHost || 'Internal page';
      blurCountBadge.textContent = 'Unavailable';
      blurCountBadge.classList.remove('has-items');
      sitePauseBtn.classList.add('hidden');
      siteUnsupportedMsg.classList.remove('hidden');
      return;
    }

    const sitePaused = Difuserlo.storage.isSitePaused(state, activeHost);
    siteHostEl.textContent = activeHost;
    siteHostEl.title = activeHost;
    siteUnsupportedMsg.classList.add('hidden');
    sitePauseBtn.classList.remove('hidden');

    const activeCount = state.enabled && !sitePaused ? blurCount : 0;
    blurCountBadge.textContent = `${activeCount} hidden`;
    blurCountBadge.classList.toggle('has-items', activeCount > 0);

    sitePauseBtn.textContent = sitePaused ? 'Resume site' : 'Pause site';
    sitePauseBtn.classList.toggle('is-paused', sitePaused);
  }

  function renderActions() {
    pickBtn.disabled = !isSupportedPage;
    panicBtn.disabled = !isSupportedPage;

    const shortcuts = state.shortcuts || Difuserlo.DEFAULT_SHORTCUTS;
    pickShortcutLabel.textContent = shortcuts.picker || 'Not set';
    panicShortcutLabel.textContent = shortcuts.panic || 'Not set';

    panicBtn.classList.toggle('is-active', panicActive);
    panicBtn.setAttribute('aria-pressed', String(panicActive));
    panicBtnLabel.textContent = panicActive ? 'Reveal Page' : 'Panic Curtain';
    panicBtnDesc.textContent = panicActive ? 'Screen currently hidden' : 'Hide entire screen';
  }

  function renderDetectors() {
    const frag = document.createDocumentFragment();
    for (const meta of Difuserlo.DETECTOR_META) {
      const isOn = Boolean(state.detectors && state.detectors[meta.key]);
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = isOn ? 'detector-pill is-on' : 'detector-pill';
      btn.setAttribute('aria-pressed', String(isOn));
      btn.title = meta.description;

      const dot = document.createElement('span');
      dot.className = 'pill-dot';
      dot.setAttribute('aria-hidden', 'true');

      const label = document.createElement('span');
      label.textContent = meta.shortLabel || meta.label;

      btn.appendChild(dot);
      btn.appendChild(label);
      btn.addEventListener('click', async () => {
        const nextVal = !Boolean(state.detectors && state.detectors[meta.key]);
        state = await Difuserlo.storage.updateState((s) => {
          s.detectors[meta.key] = nextVal;
          return s;
        });
        renderDetectors();
        await sendTabReapply();
        broadcastReapply();
        renderSiteStrip();
      });
      frag.appendChild(btn);
    }
    detectorPillsEl.replaceChildren(frag);
  }

  function renderControls() {
    autoBlurLoadToggle.checked = Boolean(state.autoBlurOnLoad);

    const site = activeHost && state.sites ? state.sites[activeHost] : null;
    blurImagesToggle.checked = Boolean(site && site.blurImages);
    blurImagesToggle.disabled = !isSupportedPage;

    for (const btn of blurLevelBtns) {
      const active = btn.dataset.blurLevel === state.blurLevel;
      btn.classList.toggle('is-active', active);
      btn.setAttribute('aria-pressed', String(active));
    }

    for (const btn of peekModeBtns) {
      const active = btn.dataset.peekMode === state.peekMode;
      btn.classList.toggle('is-active', active);
      btn.setAttribute('aria-pressed', String(active));
    }

    const keyLabel = Difuserlo.formatPeekKey(state.peekKey);
    peekKeyHint.textContent =
      state.peekMode === 'fixed' ? 'Reveal off' : `Hold ${keyLabel}`;
  }

  function renderSiteRules() {
    quickWordInput.disabled = !isSupportedPage;
    quickAddBtn.disabled = !isSupportedPage;

    const site = activeHost && state.sites ? state.sites[activeHost] : null;
    const elements = site && Array.isArray(site.elements) ? site.elements : [];
    const words = site && Array.isArray(site.words) ? site.words : [];
    const total = elements.length + words.length;

    rulesCountBadge.textContent = String(total);
    clearRulesBtn.classList.toggle('hidden', !isSupportedPage || total === 0);
    rulesList.innerHTML = '';

    if (!isSupportedPage) {
      rulesEmpty.textContent = 'Open a website to manage rules for that domain.';
      rulesEmpty.classList.remove('hidden');
      return;
    }

    if (total === 0) {
      rulesEmpty.textContent = 'Click Pick Element or right-click selected text to save rules for this domain.';
      rulesEmpty.classList.remove('hidden');
      return;
    }

    rulesEmpty.classList.add('hidden');
    const frag = document.createDocumentFragment();

    for (const rule of elements) {
      const li = document.createElement('li');
      li.className = 'rule-item';

      const main = document.createElement('div');
      main.className = 'rule-main';

      const kind = document.createElement('span');
      kind.className = 'rule-kind is-element';
      kind.textContent = 'EL';

      const label = document.createElement('span');
      label.className = 'rule-label';
      const displayLabel = rule.label || rule.text || rule.selector;
      label.textContent = displayLabel;
      label.title = rule.selector;

      const rm = document.createElement('button');
      rm.type = 'button';
      rm.className = 'rule-remove-btn';
      rm.textContent = '×';
      rm.setAttribute('aria-label', `Remove ${displayLabel}`);
      rm.addEventListener('click', async () => {
        state = await Difuserlo.storage.removeSiteElementRule(activeHost, rule.id || rule.selector);
        renderSiteRules();
        await sendTabReapply();
        renderSiteStrip();
      });

      main.appendChild(kind);
      main.appendChild(label);
      li.appendChild(main);
      li.appendChild(rm);
      frag.appendChild(li);
    }

    for (const word of words) {
      const li = document.createElement('li');
      li.className = 'rule-item';

      const main = document.createElement('div');
      main.className = 'rule-main';

      const kind = document.createElement('span');
      kind.className = 'rule-kind is-word';
      kind.textContent = 'TXT';

      const label = document.createElement('span');
      label.className = 'rule-label';
      label.textContent = word;

      const rm = document.createElement('button');
      rm.type = 'button';
      rm.className = 'rule-remove-btn';
      rm.textContent = '×';
      rm.setAttribute('aria-label', `Remove ${word}`);
      rm.addEventListener('click', async () => {
        state = await Difuserlo.storage.removeSiteWord(activeHost, word);
        renderSiteRules();
        await sendTabReapply();
        renderSiteStrip();
      });

      main.appendChild(kind);
      main.appendChild(label);
      li.appendChild(main);
      li.appendChild(rm);
      frag.appendChild(li);
    }

    rulesList.appendChild(frag);
  }

  function renderAll() {
    applyTheme(state.theme);
    renderStatusHeader();
    renderSiteStrip();
    renderActions();
    renderDetectors();
    renderControls();
    renderSiteRules();
  }

  function showQuickError(msg) {
    if (!msg) {
      quickAddError.textContent = '';
      quickAddError.classList.add('hidden');
      return;
    }
    if (rulesBody.classList.contains('hidden')) {
      rulesToggleBtn.setAttribute('aria-expanded', 'true');
      rulesBody.classList.remove('hidden');
    }
    quickAddError.textContent = msg;
    quickAddError.classList.remove('hidden');
  }

  // --- Events ---

  themeToggleBtn.addEventListener('click', async () => {
    const next = state.theme === 'dark' ? 'light' : 'dark';
    applyTheme(next);
    state = await Difuserlo.storage.updateState((s) => {
      s.theme = next;
      return s;
    });
  });

  settingsBtn.addEventListener('click', () => openOptions());
  footerOptionsBtn.addEventListener('click', () => openOptions());
  customizeShortcutsBtn.addEventListener('click', () => openOptions('#shortcuts'));

  masterToggle.addEventListener('change', async () => {
    const next = masterToggle.checked;
    state = await Difuserlo.storage.updateState((s) => {
      s.enabled = next;
      return s;
    });
    renderStatusHeader();
    await sendTabReapply();
    broadcastReapply();
    renderSiteStrip();
  });

  sitePauseBtn.addEventListener('click', async () => {
    if (!isSupportedPage || !activeHost) return;
    const currentlyPaused = Difuserlo.storage.isSitePaused(state, activeHost);
    state = await Difuserlo.storage.setSitePaused(activeHost, !currentlyPaused);
    renderStatusHeader();
    renderSiteStrip();
    await sendTabReapply();
    broadcastReapply();
    renderSiteStrip();
  });

  pickBtn.addEventListener('click', async () => {
    if (!isSupportedPage || !activeTab || !activeTab.id) return;
    const res = await chrome.runtime
      .sendMessage({ type: 'BG_TOGGLE_PICKER_TAB', tabId: activeTab.id })
      .catch(() => null);
    if (!res || !res.ok) {
      showQuickError('Could not activate picker. Try reloading this tab.');
      return;
    }
    window.close();
  });

  panicBtn.addEventListener('click', async () => {
    if (!isSupportedPage || !activeTab || !activeTab.id) return;
    const res = await chrome.runtime
      .sendMessage({ type: 'BG_TOGGLE_PANIC_TAB', tabId: activeTab.id })
      .catch(() => null);
    if (!res || !res.ok) {
      showQuickError('Could not toggle Panic Curtain. Try reloading this tab.');
      return;
    }
    panicActive = Boolean(res.panicActive);
    renderStatusHeader();
    renderActions();
  });

  autoBlurLoadToggle.addEventListener('change', async () => {
    const next = autoBlurLoadToggle.checked;
    state = await Difuserlo.storage.updateState((s) => {
      s.autoBlurOnLoad = next;
      return s;
    });
    renderStatusHeader();
    await sendTabReapply();
    broadcastReapply();
    renderSiteStrip();
  });

  blurImagesToggle.addEventListener('change', async () => {
    if (!isSupportedPage || !activeHost) return;
    state = await Difuserlo.storage.setSiteBlurImages(activeHost, blurImagesToggle.checked);
    await sendTabReapply();
    broadcastReapply();
    renderSiteStrip();
  });

  for (const btn of blurLevelBtns) {
    btn.addEventListener('click', async () => {
      const next = btn.dataset.blurLevel;
      if (!next || state.blurLevel === next) return;
      state = await Difuserlo.storage.updateState((s) => {
        s.blurLevel = next;
        return s;
      });
      renderControls();
      await sendTabReapply();
      broadcastReapply();
    });
  }

  for (const btn of peekModeBtns) {
    btn.addEventListener('click', async () => {
      const next = btn.dataset.peekMode;
      if (!next || state.peekMode === next) return;
      state = await Difuserlo.storage.updateState((s) => {
        s.peekMode = next;
        return s;
      });
      renderControls();
      await sendTabReapply();
      broadcastReapply();
    });
  }

  rulesToggleBtn.addEventListener('click', () => {
    const expanded = rulesToggleBtn.getAttribute('aria-expanded') === 'true';
    rulesToggleBtn.setAttribute('aria-expanded', String(!expanded));
    rulesBody.classList.toggle('hidden', expanded);
  });

  quickWordInput.addEventListener('input', () => showQuickError(''));

  quickAddForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (!isSupportedPage || !activeHost) return;
    const raw = quickWordInput.value.trim();
    if (raw.length < 2) {
      showQuickError('Enter at least 2 characters.');
      quickWordInput.focus();
      return;
    }
    showQuickError('');
    state = await Difuserlo.storage.addSiteWord(activeHost, raw);
    quickWordInput.value = '';
    renderSiteRules();
    await ensureInjectedOnActiveTab();
    await sendTabReapply();
    renderSiteStrip();
  });

  clearRulesBtn.addEventListener('click', async () => {
    if (!activeHost) return;
    state = await Difuserlo.storage.clearSiteRules(activeHost);
    renderControls();
    renderSiteRules();
    await sendTabReapply();
    renderSiteStrip();
  });

  // --- Init ---

  async function init() {
    try {
      state = await Difuserlo.storage.getState();
    } catch {
      state = Difuserlo.cloneDefaultState();
    }
    applyTheme(state.theme);

    try {
      const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
      activeTab = tab || null;
      const parsed = parseTabUrl(activeTab && activeTab.url ? activeTab.url : '');
      isSupportedPage = parsed.supported;
      activeHost = parsed.host;
    } catch {
      isSupportedPage = false;
    }

    renderAll();

    if (isSupportedPage) {
      await ensureInjectedOnActiveTab();
      renderStatusHeader();
      renderSiteStrip();
      renderActions();
    }
  }

  init();
})();
