<div align="center">
  <img src="assets/icons/icon128.png" alt="Difuserlo Retro Lamp Icon" width="96" height="96" />

  <h1>Difuserlo <code>Version .001</code></h1>

  <p>
    <strong>Zero-flash, 100% local privacy blur extension for live tutorials, VPS walkthroughs, and screen recording.</strong><br />
    Built for Chrome, Chromium, Helium Browser, Brave, and Arc.
  </p>

  <p>
    <strong>Created &amp; Directed by</strong> <a href="https://daurydicaprio.com">Daury DiCaprio</a> (<a href="https://daury.dev">daury.dev</a>)<br />
    <strong>Engineered with</strong> <strong>Antigravity</strong> (Google DeepMind) · Powered by <strong>Gemini</strong> &amp; <strong>Nano Banana</strong> (retro lamp icon &amp; store artwork)
  </p>

  <p>
    <a href="LICENSE"><img src="https://img.shields.io/badge/License-GPLv3-f5a623?style=flat-square" alt="License: GPL v3" /></a>
    <img src="https://img.shields.io/badge/Manifest-V3-26221e?style=flat-square" alt="Manifest V3" />
    <img src="https://img.shields.io/badge/Privacy-100%25%20Local-34d399?style=flat-square" alt="100% Local" />
    <img src="https://img.shields.io/badge/Version-.001%20Forever-f5a623?style=flat-square" alt="Version .001" />
  </p>

  <img src="assets/store/promo-440x280.png" alt="Difuserlo Preview Banner" width="440" />
</div>

---

## Why I Built Difuserlo

I record tutorials and live sessions where I test **VPS & cloud providers** (Vultr, Kamatera, DigitalOcean, Oracle, GitHub, etc.) and walk through **online stores like Amazon, eBay, and billing dashboards** using **OBS** and **Deckboard**.

Recording live is fast—until an email address, shipping address, credit card, or SSH key flashes on screen and forces you to re-record or spend hours manually blurring frames in post-production. I built **Difuserlo** to stay light, silent, and automatic so I can record live with peace of mind and save editing time.

---

## Highlights

- **Zero-Flash Pre-Paint Protection (Default ON)**: Starts at `document_start`, injects saved element selectors via CSP-safe `adoptedStyleSheets`, and blurs newly streamed or SPA-rendered DOM nodes synchronously before Chromium paints—across pages, **nested `<iframe>`s** (such as Google account menus), and **Shadow DOM**.
- **5 Smart Local Detectors (100% On-Device)**:
  - **Emails**: Plain text, inline paragraphs, `<input>`/`<textarea>`, `mailto:`, `<svg><text>`, **expanded `<select>` & `<datalist>` dropdowns**, native `title` tooltips, and browser tab titles (`document.title`).
  - **Credit & Debit Cards**: Luhn-validated card numbers, masked cards (`•••• 4242`), and cards split across multiple `<span>` elements.
  - **API Keys, DB URLs & SSH/GPG**: Stripe, GitHub, GitLab, AWS, Google, OpenAI, Resend, SendGrid, Groq, webhook secrets (`whsec_`), database URLs with passwords (`postgres://`, `mongodb+srv://`, `redis://`), JWTs, Bearer tokens, SSH `SHA256`/`MD5` fingerprints, SSH public keys, PEM blocks, and GPG fingerprints.
  - **Street & Postal Addresses**: English & Spanish street addresses (`Av.`, `Calle`, `Urb.`, `Residencial`, `St`, `Ave`, `Suite`, `P.O. Box`), postal/ZIP lines, and billing form inputs (`autocomplete="street-address"`).
  - **Phone Numbers** *(Optional 1-click toggle)*: International & regional formats without flagging ISO dates or invoice IDs.
- **Accent-Agnostic Global Keywords**: Keywords match regardless of Spanish/Latin diacritics (`José` ↔ `Jose`, `María` ↔ `Maria`, `Dirección` ↔ `Direccion`), while keeping `ñ` distinct from `n`.
- **Privacy-Safe Extension UI**: Saved keywords, site memory rules, selectors, and picker hover tooltips never leak raw secrets while recording—each saved item displays only its initial (`d••••`) with an inline eye (`👁`) button to inspect when needed.
- **Click-to-Blur Visual Picker + Site Memory**: Click any field or menu item (even inside iframes) to blur it persistently on that site and optionally remember its text site-wide.
- **Hold-Key Reveal & Custom Shortcuts**: Everything stays blurred by default. Hold your Peek key (`Alt`, `Ctrl`, `Shift`, or `Cmd`) + hover or click to reveal a single item temporarily. Record custom shortcuts for **Pick Element** and **Panic Curtain** directly in Settings so nothing clashes with Helium Browser, OBS, or your OS.
- **Lightweight & Audited**: Zero dependencies, zero telemetry, ~80 KB packaged zip, ~22 ms full scan across ~2,900 DOM nodes (`0.48 ms` per incremental SPA update), and automatic observer cleanup for zero memory leaks.

---

## Install & Reload Locally

1. Clone or download this repository.
2. Open `chrome://extensions` (or `helium://extensions`) in your browser.
3. Enable **Developer mode**.
4. Click **Load unpacked** and select the cloned `difuserlo/` folder.
5. **After pulling updates**: You do **not** need to uninstall or restart your browser—click **Reload (`↻`)** on the Difuserlo card and refresh your open tabs (`F5`).

---

## Live Recording Tips (OBS, Deckboard & Bitwarden)

Practical tips discovered while testing Difuserlo on real cloud/store workflows:

- **Bitwarden / Password Manager Login Popups**: Password managers like Bitwarden render their inline autofill dropdown inside an isolated `closed Shadow DOM` + `chrome-extension://` iframe that no other extension can legally read or blur (a Chromium security boundary).
  - **Cleanest fix**: In **Bitwarden → Settings → Autofill → Show autofill menu on form fields**, set it to **Off** *(or "When autofill icon is selected")*.
  - On any login screen, press **`Ctrl + Shift + L`** (`Cmd + Shift + L` on macOS): Bitwarden fills your credentials silently without opening any dropdown, and Difuserlo blurs the email field at `0ms`.
- **One-Tap Emergency Blur with Deckboard + OBS**: In Difuserlo **Settings → Shortcuts & Reveal**, assign **Panic Curtain** to an unused key like `F8` or `Ctrl+Shift+P` and bind that shortcut to a **Deckboard** macro button. If an unexpected notification or invoice appears mid-stream, one tap drops a full-viewport frosted blur curtain instantly.
- **Expanded `<select>` Dropdowns**: Because OS-native `<select>` popups ignore CSS `filter: blur()`, Difuserlo automatically masks sensitive `<option>` text with `••••••••` while keeping `option.value` intact so forms still submit normally. Hold your Peek key + click the `<select>` if you need to read the options temporarily.
- **Dedicated Recording Profile**: Keeping a clean browser profile (e.g. in Helium Browser) with Difuserlo always ON and Bitwarden's inline menu OFF lets you jump into live tutorials in seconds without changing settings back and forth.

---

## Development, Tests & Packaging

```bash
# Unit tests (Luhn, detectors, Spanish tildes, ReDoS guard, storage sanitization)
node tests/detectors.test.mjs

# End-to-end headless Chromium tests (DOM, Shadow DOM, selects, shortcuts, Popup & Options UI)
node tests/e2e-chromium.mjs

# Heavy-DOM performance & Shadow DOM memory-leak benchmark (~2,900 nodes, 100 keywords)
node tests/perf-benchmark.mjs

# Package Chrome Web Store release zip (dist/difuserlo-v.001.zip)
./scripts/package.sh
```

- **AI Agent & Developer Architecture Guide**: See [AGENTS.md](AGENTS.md) for a concise map of the codebase, state schema, messaging protocol, and architectural invariants.
- **Chrome Web Store Submission Guide**: See [CHROME_WEB_STORE.md](CHROME_WEB_STORE.md) for listing copy, permission justifications, and privacy disclosures.

---

## License

Copyright © 2026 **Daury DiCaprio** ([daurydicaprio.com](https://daurydicaprio.com) · [daury.dev](https://daury.dev)).

Licensed under the **GNU General Public License v3.0 (GPL-3.0)** — see [LICENSE](LICENSE) for full terms.

- You are free to use, study, share, and modify Difuserlo.
- You **must preserve attribution/copyright notices** and **release any distributed modifications or derivative works under the same GPL-3.0 open-source license**.
