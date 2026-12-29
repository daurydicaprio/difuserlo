# AGENTS.md — Difuserlo Engineering & AI Agent Guide

Fast, self-contained technical map of **Difuserlo (`Version .001`)** so AI coding agents and human contributors can understand, modify, and verify the extension safely without guesswork.

---

## 1. Product Identity & Non-Negotiable Rules

- **Name**: `Difuserlo`
- **Version joke (DO NOT CHANGE)**: UI and `manifest.json` `"version_name"` must **always** display `Version .001`. Keep `"version"` in valid Chrome numeric format (e.g. `"0.0.1"`, or `"0.0.2"` only if uploading a new package to Chrome Web Store) while keeping `"version_name": "Version .001"`.
- **Language & Theme**: 100% **English** UI; **Dark Mode by default** (`data-theme="dark"`), with Light Mode parity.
- **Privacy Guarantee**: **100% local (`chrome.storage.local`)**. Zero external network requests, zero telemetry, zero remote code, zero CDN fonts/scripts.
- **Author & License**: Daury DiCaprio (`daurydicaprio.com`, `daury.dev`), licensed under **GNU GPL v3.0**.

---

## 2. Tech Stack & Runtime Versions

| Layer | Technology | Notes |
| :--- | :--- | :--- |
| Extension platform | **Chrome Manifest V3** | Works on Chrome, Chromium, Helium Browser, Brave, Arc |
| Runtime code | **Vanilla ES2022 JS + CSS3** | Zero build step, zero npm runtime dependencies, ~80 KB zip |
| Content script module style | **IIFE attaching to `globalThis.Difuserlo`** | Compatible with classic MV3 content scripts + `importScripts` + Node `require()` |
| Automated tests | **Node.js (v26+) + Headless Chromium (148+)** | Unit tests, full Chromium E2E tests, and heavy-DOM perf benchmark |
| Asset generation | **Python 3 + Pillow (`PIL`)** | Resizes master artwork into squircle PNGs (`16/32/48/128`) + `440x280` promo |
| Packaging | **Bash + `zip`** | Produces `dist/difuserlo-v.001.zip` (excluded from git) |

---

## 3. Repository Map

```text
difuserlo/
├── manifest.json                   # MV3 manifest: host_permissions, all_frames document_start, CSP, commands
├── src/
│   ├── shared/
│   │   ├── constants.js            # APP metadata, DEFAULT_STATE, DETECTOR_META, shortcut helpers, maskKeepInitial()
│   │   ├── storage.js              # chrome.storage.local wrapper + strict schema/prototype/CSS sanitization
│   │   └── detectors.js            # Pure JS matchers: Luhn cards, emails, phones, keys/DB/SSH/GPG, EN/ES addresses, accent-agnostic keywords
│   ├── background/
│   │   └── service-worker.js       # Context menus, commands, multi-frame picker/panic coordination, badge updates
│   ├── content/
│   │   ├── content.css             # Scoped .difuserlo-* blur/peek/picker/panic/toast styles + :-webkit-autofill hook
│   │   └── content.js              # Zero-flash all-frames + Shadow DOM blur engine, Visual Picker, Panic Curtain, shortcuts
│   ├── popup/
│   │   ├── popup.html              # Compact 380px popup (must stay <= 595px tall — zero scrollbar!)
│   │   ├── popup.css               # Retro-lamp obsidian dark / warm ivory light styles
│   │   └── popup.js                # Site status, 1-click detectors, controls, masked Site Memory + eye toggles
│   └── options/
│       ├── options.html            # 2-column Studio Settings page
│       ├── options.css             # Matching dark/light studio theme
│       └── options.js              # Live sandbox, shortcut recorder, masked keywords/sites + eye toggles, JSON backup
├── assets/
│   ├── icons/                      # icon16.png, icon32.png, icon48.png, icon128.png
│   └── store/                      # icon-master.png, promo-master.png, promo-440x280.png
├── scripts/
│   ├── build-assets.py             # Rebuilds PNG icons + 440x280 store tile from assets/store/*-master.png
│   └── package.sh                  # Builds dist/difuserlo-v.001.zip (manifest.json + src + assets/icons)
├── tests/
│   ├── demo-page.html              # Offline synthetic SaaS/Cloud dashboard covering every edge case
│   ├── detectors.test.mjs          # Unit tests (detectors, Spanish accents, ReDoS guard, storage security)
│   ├── e2e-chromium.mjs            # Full headless Chromium E2E test suite (DOM + Popup + Options)
│   └── perf-benchmark.mjs          # ~2,900-node heavy-DOM benchmark & Shadow DOM memory-leak verification
├── AGENTS.md                       # This document
├── CHROME_WEB_STORE.md             # Store listing copy, permission justifications, privacy policy template
├── README.md                       # User & creator documentation
└── LICENSE                         # GNU GPL v3.0
```

---

## 4. Storage Schema (`difuserlo_state_v1` in `chrome.storage.local`)

Single key managed exclusively via `Difuserlo.storage`:

```json
{
  "enabled": true,
  "autoBlurOnLoad": true,
  "theme": "dark",
  "blurLevel": "medium",
  "peekMode": "key-select",
  "peekKey": "Alt",
  "rememberTextOnPick": true,
  "shortcuts": { "picker": "Alt+Shift+D", "panic": "Alt+Shift+P" },
  "detectors": {
    "emails": true,
    "cards": true,
    "tokens": true,
    "addresses": true,
    "phones": false
  },
  "globalKeywords": ["string"],
  "pausedSites": ["hostname"],
  "sites": {
    "example.com": {
      "blurImages": false,
      "elements": [
        {
          "id": "el_...",
          "selector": "#account-balance",
          "text": "$48,920.50",
          "rememberText": true,
          "label": "$48,920.50",
          "createdAt": 1700000000000
        }
      ],
      "words": ["string"]
    }
  }
}
```

**Security invariants in `storage.js` (`mergeWithDefaults` / `sanitizeSites`)**:
- Rejects `__proto__`, `constructor`, `prototype` keys (prototype-pollution safe).
- Strips any CSS selector containing `{`, `}`, `;`, or `/*` (prevents CSS injection via JSON import).
- Enforces bounds: `MAX_KEYWORDS = 500`, `MAX_SITES = 500`, `MAX_RULES_PER_SITE = 200`, `MAX_TERM_LEN = 120`, `MAX_SELECTOR_LEN = 260`.
- `options.js` rejects JSON import files > `512 KB`.

---

## 5. Messaging & Reactivity Protocol

- **Single source of truth for state changes**: Popup, Options, and Content scripts write via `Difuserlo.storage.*`. Every open tab/frame reacts **once** via `chrome.storage.onChanged` (do **not** add redundant broadcast reapply messages after storage writes).
- **Background RPC (`chrome.runtime.sendMessage`)**:
  - `BG_ENSURE_INJECTED` `{ tabId }` → ensures `content.css` + JS are injected into all frames of an already-open tab.
  - `BG_TOGGLE_PICKER_TAB` / `BG_STOP_PICKER_TAB` → broadcasts `DIFUSERLO_START_PICKER` / `DIFUSERLO_STOP_PICKER` to all frames of the active tab.
  - `BG_TOGGLE_PANIC_TAB` → toggles `DIFUSERLO_TOGGLE_PANIC` on `frameId: 0` (top frame).
  - `BG_SHOW_TOAST_TOP` → displays a non-PII toast in `frameId: 0` when triggered from an iframe.
  - `BG_GET_TAB_CONTEXT` → returns `{ topHost }` to cross-origin iframes (e.g. `ogs.google.com`).
  - `BG_UPDATE_BADGE` → updates per-tab toolbar badge (deduplicated in `content.js` via `lastBadgeKey`).
- **Tab messages (`chrome.tabs.sendMessage`)**:
  - `DIFUSERLO_PING` (awaits `initialReadyPromise` before replying with accurate `blurCount`)
  - `DIFUSERLO_START_PICKER`, `DIFUSERLO_STOP_PICKER`, `DIFUSERLO_TOGGLE_PANIC`, `DIFUSERLO_TOAST`

---

## 6. Critical Architectural Invariants (Read Before Editing!)

1. **Zero-Flash Boot (`content.js`)**:
   - `loadAndApply()` runs immediately at `document_start` (never gated on `DOMContentLoaded`).
   - Saved selectors are injected via zero-specificity `:where(...)` inside a constructable `CSSStyleSheet` (`document.adoptedStyleSheets`, bypassing strict `style-src` CSP while letting `Hold-Key + Hover` peek override cleanly).
   - `MutationObserver` runs small mutation batches (`<= 24` targets) **synchronously inside the microtask before paint**, capped by an `8ms` sync budget per `60ms` window (larger bursts defer to `requestAnimationFrame`).
   - `:-webkit-autofill` CSS animation (`difuserlo-autofill-start`) triggers `animationstart` at `0ms` when Chrome/Helium autofills an input.
2. **Never Leak Secrets in Difuserlo's Own UI**:
   - Zero raw secrets in `#difuserlo-picker-tag` (structural selector only), toasts (`maskKeepInitial`), Popup Site Memory, Options Global Keywords, or Options Site Selectors (gated behind per-item eye toggle).
   - Zero `innerHTML` anywhere in `src/` (use `textContent`, `createElement`, `replaceChildren`).
3. **Form & SPA Safety**:
   - Never mutate `<input>.value` or `<textarea>.value` (blur via CSS class only).
   - When masking `<select> <option>` text for OS-native dropdown popups, preserve implicit `value` via `data-difuserlo-synth-val` if `<option>` lacked a `value` attribute, and restore everything cleanly on pause or `Hold-Key + Click` reveal.
   - Mask `<title>` synchronously inside `MutationObserver` (works even in throttled background tabs).
4. **Regex & Memory Safety**:
   - All regexes in `detectors.js` must stay linear-time (bound whitespace with `[ \t]{1,3}`, never stack unbounded `\s*` quantifiers).
   - Accent-agnostic keywords keep `ñ` distinct from `n` and place combining-mark branches (`e[\u0300-\u036f]`) before base classes so NFD text matches cleanly.
   - Always prune disconnected `ShadowRoot` observers via `pruneDisconnectedShadowRoots()` and gracefully tear down via `isExtensionContextValid()` if the extension reloads while a tab stays open.
5. **No Real PII in Repo / Tests**:
   - Keep `tests/` 100% synthetic (no real user emails, hashes, or literal `sk_live_` strings that trigger GitHub Push Protection).

---

## 7. Verification Checklist Before Committing

```bash
node tests/detectors.test.mjs   # Must pass 100% (incl. ReDoS + storage sanitization)
node tests/e2e-chromium.mjs     # Must pass 100% (incl. Popup height <= 595px & 0 UI errors)
node tests/perf-benchmark.mjs   # Full scan < 150ms, avg mutation < 10ms, 0 leaked shadow observers
./scripts/package.sh            # Rebuild dist/difuserlo-v.001.zip
```
