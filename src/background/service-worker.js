/* Difuserlo — Manifest V3 Background Service Worker (Version .001) */
'use strict';

importScripts('../shared/constants.js', '../shared/storage.js');

const CONTENT_CSS_FILES = ['src/content/content.css'];
const CONTENT_JS_FILES = [
  'src/shared/constants.js',
  'src/shared/storage.js',
  'src/shared/detectors.js',
  'src/content/content.js'
];

const MENU_PARENT_ID = 'difuserlo-root';
const MENU_SITE_ID = 'difuserlo-blur-site';
const MENU_GLOBAL_ID = 'difuserlo-blur-global';

/**
 * Create/refresh context menus for blurring selected text.
 */
async function setupContextMenus() {
  try {
    await chrome.contextMenus.removeAll();
  } catch {
    // Ignore
  }
  const ignoreErr = () => {
    void chrome.runtime.lastError;
  };
  chrome.contextMenus.create(
    {
      id: MENU_PARENT_ID,
      title: 'Blur with Difuserlo',
      contexts: ['selection']
    },
    ignoreErr
  );
  chrome.contextMenus.create(
    {
      id: MENU_SITE_ID,
      parentId: MENU_PARENT_ID,
      title: 'Remember on this site',
      contexts: ['selection']
    },
    ignoreErr
  );
  chrome.contextMenus.create(
    {
      id: MENU_GLOBAL_ID,
      parentId: MENU_PARENT_ID,
      title: 'Remember globally (all sites)',
      contexts: ['selection']
    },
    ignoreErr
  );
}

/**
 * Ensure Difuserlo content CSS + JS are injected in ALL frames of a tab
 * (needed for tabs that were already open before the extension was installed/reloaded).
 */
async function ensureInjected(tabId) {
  if (!tabId) return { ok: false, reason: 'no-tab' };

  let tab;
  try {
    tab = await chrome.tabs.get(tabId);
    if (!tab || !Difuserlo.isSupportedUrl(tab.url)) {
      return { ok: false, reason: 'unsupported-url' };
    }
  } catch {
    return { ok: false, reason: 'tab-unavailable' };
  }

  // Ping top frame first
  try {
    const ping = await chrome.tabs.sendMessage(tabId, { type: 'DIFUSERLO_PING' }, { frameId: 0 });
    if (ping && ping.ok) {
      return { ok: true, alreadyInjected: true, status: ping };
    }
  } catch {
    // Not injected yet — inject into all frames
  }

  try {
    await chrome.scripting.insertCSS({
      target: { tabId, allFrames: true },
      files: CONTENT_CSS_FILES
    });
    await chrome.scripting.executeScript({
      target: { tabId, allFrames: true },
      files: CONTENT_JS_FILES
    });

    const status = await chrome.tabs
      .sendMessage(tabId, { type: 'DIFUSERLO_PING', forceActivate: true }, { frameId: 0 })
      .catch(() => ({ ok: true }));
    return { ok: true, alreadyInjected: false, status };
  } catch (err) {
    return { ok: false, reason: 'injection-failed', error: String(err) };
  }
}

/**
 * Send a command message to ALL frames of a tab (or only frameId 0 when topOnly=true).
 */
async function sendToTabFrames(tabId, message, topOnly) {
  if (!tabId) return null;
  try {
    if (topOnly) {
      return await chrome.tabs.sendMessage(tabId, message, { frameId: 0 });
    }
    return await chrome.tabs.sendMessage(tabId, message);
  } catch {
    return null;
  }
}

/**
 * Notify all open HTTP/HTTPS tabs (all frames) that state changed.
 */
async function notifyTabsStateChanged() {
  try {
    const tabs = await chrome.tabs.query({});
    await Promise.allSettled(
      tabs
        .filter((t) => t.id && Difuserlo.isSupportedUrl(t.url))
        .map((t) => chrome.tabs.sendMessage(t.id, { type: 'DIFUSERLO_REAPPLY' }))
    );
  } catch {
    // Ignore tabs without content script
  }
}

/**
 * Update toolbar badge for a specific tab.
 */
async function updateTabBadge(tabId, info) {
  if (!tabId) return;
  try {
    if (info && info.panicActive) {
      await chrome.action.setBadgeText({ tabId, text: '!' });
      await chrome.action.setBadgeBackgroundColor({ tabId, color: '#EF4444' });
      return;
    }
    if (info && info.pickerActive) {
      await chrome.action.setBadgeText({ tabId, text: 'PICK' });
      await chrome.action.setBadgeBackgroundColor({ tabId, color: '#F5A623' });
      return;
    }
    if (info && info.paused) {
      await chrome.action.setBadgeText({ tabId, text: 'OFF' });
      await chrome.action.setBadgeBackgroundColor({ tabId, color: '#524B44' });
      return;
    }
    const count = info && typeof info.blurCount === 'number' ? info.blurCount : 0;
    if (count > 0) {
      await chrome.action.setBadgeText({ tabId, text: count > 99 ? '99+' : String(count) });
      await chrome.action.setBadgeBackgroundColor({ tabId, color: '#D98A1B' });
    } else {
      await chrome.action.setBadgeText({ tabId, text: '' });
    }
  } catch {
    // Tab might have closed
  }
}

// --- Lifecycle Listeners ---

chrome.runtime.onInstalled.addListener(async () => {
  await Difuserlo.storage.getState();
  await setupContextMenus();
});

chrome.runtime.onStartup.addListener(async () => {
  await setupContextMenus();
});

// --- Context Menu Handler ---

chrome.contextMenus.onClicked.addListener(async (info, tab) => {
  if (!tab || !tab.id || !info.selectionText) return;
  const text = info.selectionText.trim();
  if (text.length < 2) return;

  const host = Difuserlo.normalizeHost(info.frameUrl || tab.url || '');
  const topHost = Difuserlo.normalizeHost(tab.url || '');

  if (info.menuItemId === MENU_SITE_ID) {
    if (host) await Difuserlo.storage.addSiteWord(host, text);
    if (topHost && topHost !== host) await Difuserlo.storage.addSiteWord(topHost, text);
  } else if (info.menuItemId === MENU_GLOBAL_ID) {
    await Difuserlo.storage.addGlobalKeyword(text);
  } else {
    return;
  }

  const injected = await ensureInjected(tab.id);
  if (injected.ok) {
    const maskedPreview = Difuserlo.maskKeepInitial(text);
    await sendToTabFrames(
      tab.id,
      {
        type: 'DIFUSERLO_TOAST',
        message:
          info.menuItemId === MENU_GLOBAL_ID
            ? `Blurred globally: "${maskedPreview}"`
            : `Blurred on ${topHost || host}: "${maskedPreview}"`
      },
      true
    );
  }
});

// --- Browser Keyboard Commands (backup alongside customizable in-app shortcuts) ---

chrome.commands.onCommand.addListener(async (command) => {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (!tab || !tab.id || !Difuserlo.isSupportedUrl(tab.url)) return;

  const injected = await ensureInjected(tab.id);
  if (!injected.ok) return;

  if (command === 'toggle-picker') {
    await togglePickerAcrossTab(tab.id);
  } else if (command === 'toggle-panic') {
    await sendToTabFrames(tab.id, { type: 'DIFUSERLO_TOGGLE_PANIC' }, true);
  }
});

async function togglePickerAcrossTab(tabId) {
  const ping = await sendToTabFrames(tabId, { type: 'DIFUSERLO_PING' }, true);
  const nextActive = !(ping && ping.pickerActive);
  await sendToTabFrames(
    tabId,
    { type: nextActive ? 'DIFUSERLO_START_PICKER' : 'DIFUSERLO_STOP_PICKER' },
    false
  );
  return nextActive;
}

// --- Message Bus (Popup / Options / Content across all frames) ---

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (!message || typeof message.type !== 'string') return false;

  (async () => {
    const senderTabId = sender.tab && sender.tab.id;

    switch (message.type) {
      case 'BG_ENSURE_INJECTED': {
        const res = await ensureInjected(message.tabId);
        sendResponse(res);
        break;
      }
      case 'BG_BROADCAST_REAPPLY': {
        await notifyTabsStateChanged();
        sendResponse({ ok: true });
        break;
      }
      case 'BG_TOGGLE_PICKER_TAB': {
        const tabId = message.tabId || senderTabId;
        if (!tabId) {
          sendResponse({ ok: false });
          break;
        }
        await ensureInjected(tabId);
        const pickerActive = await togglePickerAcrossTab(tabId);
        sendResponse({ ok: true, pickerActive });
        break;
      }
      case 'BG_STOP_PICKER_TAB': {
        const tabId = message.tabId || senderTabId;
        if (tabId) {
          await sendToTabFrames(tabId, { type: 'DIFUSERLO_STOP_PICKER' }, false);
        }
        sendResponse({ ok: true });
        break;
      }
      case 'BG_TOGGLE_PANIC_TAB': {
        const tabId = message.tabId || senderTabId;
        if (!tabId) {
          sendResponse({ ok: false });
          break;
        }
        await ensureInjected(tabId);
        const res = await sendToTabFrames(tabId, { type: 'DIFUSERLO_TOGGLE_PANIC' }, true);
        sendResponse({ ok: true, panicActive: Boolean(res && res.panicActive) });
        break;
      }
      case 'BG_SHOW_TOAST_TOP': {
        const tabId = message.tabId || senderTabId;
        if (tabId && message.message) {
          await sendToTabFrames(
            tabId,
            {
              type: 'DIFUSERLO_TOAST',
              message: message.message,
              undoHost: message.undoHost || '',
              undoRuleId: message.undoRuleId || ''
            },
            true
          );
        }
        sendResponse({ ok: true });
        break;
      }
      case 'BG_GET_TAB_CONTEXT': {
        // Lets cross-origin iframes (e.g. ogs.google.com) know the parent tab's hostname
        // so pausing a site or syncing remembered text works seamlessly!
        const topHost = sender.tab && sender.tab.url ? Difuserlo.normalizeHost(sender.tab.url) : '';
        sendResponse({ ok: true, topHost });
        break;
      }
      case 'BG_UPDATE_BADGE': {
        const tabId = message.tabId || senderTabId;
        await updateTabBadge(tabId, message.info);
        sendResponse({ ok: true });
        break;
      }
      default:
        sendResponse({ ok: false, reason: 'unknown-message' });
    }
  })();

  return true;
});
