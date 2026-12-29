<div align="center">
  <img src="assets/icons/icon128.png" alt="Difuserlo Retro Lamp Icon" width="96" height="96" />

  <h1>Difuserlo <code>Version .001</code></h1>

  <p>
    <strong>Zero-flash, 100% local privacy blur extension for tutorials, live demos, and screen recording.</strong><br />
    Works on Chrome, Chromium, Helium Browser, Brave, and Arc.
  </p>

  <p>
    <strong>Created &amp; Directed by</strong> <a href="https://daurydicaprio.com">Daury DiCaprio</a> (<a href="https://daury.dev">daury.dev</a>)<br />
    <strong>Engineered with</strong> <strong>Antigravity</strong> (Google DeepMind) · Powered by <strong>Gemini</strong> &amp; <strong>Nano Banana</strong> (brand icon &amp; store artwork)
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

## Highlights

- **Zero-Flash Pre-Paint Protection (Default ON)**: Starts at `document_start`, applies saved element selectors via CSP-safe `adoptedStyleSheets`, and blurs newly streamed or SPA-rendered content synchronously before paint—across pages, **nested `<iframe>`s** (such as Google account menus), and **Shadow DOM**.
- **Smart Local Detectors (100% On-Device)**:
  - **Emails**: Plain text, inline paragraphs, `<input>`/`<textarea>`, `mailto:`, `<svg><text>`, **expanded `<select>` & `<datalist>` dropdowns**, native `title` tooltips, and browser tab titles (`document.title`).
  - **Credit & Debit Cards**: Luhn-validated numbers, masked cards (`•••• 4242`), and cards split across multiple `<span>` tags.
  - **API Keys, DB URLs & SSH/GPG**: Stripe, GitHub, GitLab, AWS, Google, OpenAI, Resend, SendGrid, Groq, webhook secrets (`whsec_`), database URLs with credentials (`postgres://`, `mongodb+srv://`, `redis://`), JWTs, Bearer tokens, SSH `SHA256`/`MD5` fingerprints, SSH public keys, PEM blocks, and GPG fingerprints.
  - **Street & Postal Addresses**: English & Spanish street addresses (`Av.`, `Calle`, `Urb.`, `Residencial`, `St`, `Ave`, `Suite`, `P.O. Box`), postal/ZIP lines, and billing address inputs (`autocomplete="street-address"`).
  - **Phone Numbers** *(Optional 1-click toggle)*: Regional & international formats without flagging ISO dates or invoice IDs.
- **Accent-Agnostic Global Keywords**: Keywords match regardless of Spanish/Latin diacritics (`José` ↔ `Jose`, `María` ↔ `Maria`, `Dirección` ↔ `Direccion`), while keeping `ñ` distinct from `n`.
- **Privacy-Safe Extension UI**: Saved keywords, site memory rules, and picker hover tooltips never leak raw secrets on stream—every saved word shows only its initial (`d••••`) with an inline eye (`👁`) toggle.
- **Click-to-Blur Visual Picker + Site Memory**: Click any element (even inside iframes) to blur it persistently on that domain and optionally remember its text site-wide.
- **Hold-Key Reveal & Custom Shortcuts**: Everything stays hidden by default; hold your chosen Peek key (`Alt`, `Ctrl`, `Shift`, or `Cmd`) + hover or click to reveal a single item temporarily. Record custom shortcuts for **Pick Element** and **Panic Curtain** directly in Settings so nothing clashes with Helium Browser or your OS.
- **100% Local**: Zero servers, zero telemetry, zero dependencies. Includes local JSON Export/Import backup.

---

## Install & Reload Locally

1. Clone or download this repository.
2. Open `chrome://extensions` (or `helium://extensions`) in your browser.
3. Enable **Developer mode**.
4. Click **Load unpacked** and select the cloned `difuserlo/` folder.
5. **After pulling updates**: You do **not** need to uninstall or restart your browser—just click the **Reload (`↻`)** button on the Difuserlo card and refresh your open tabs (`F5`).

---

## Tip: Recording Logins with Bitwarden (or Password Managers)

Password managers like **Bitwarden** render their inline autofill dropdown inside an isolated `closed Shadow DOM` + `chrome-extension://` iframe that no other extension can legally read or blur (a Chromium security boundary).

For completely leak-free logins while recording:
1. In **Bitwarden → Settings → Autofill → Show autofill menu on form fields**, set it to **Off** *(or "When autofill icon is selected")*.
2. On any login page, press **`Ctrl + Shift + L`** (`Cmd + Shift + L` on macOS): Bitwarden fills your credentials silently without opening any dropdown, and Difuserlo blurs the email field instantaneously (`0ms`).

---

## Package for Chrome Web Store

```bash
./scripts/package.sh
```

Generates `dist/difuserlo-v.001.zip` containing only `manifest.json`, `src/`, and `assets/icons/`. See [CHROME_WEB_STORE.md](CHROME_WEB_STORE.md) for store copy, permission justifications, and privacy disclosures.

## Run Tests

```bash
node tests/detectors.test.mjs
node tests/e2e-chromium.mjs
```

---

## License

Copyright © 2026 **Daury DiCaprio** ([daurydicaprio.com](https://daurydicaprio.com) · [daury.dev](https://daury.dev)).

Licensed under the **GNU General Public License v3.0 (GPL-3.0)** — see [LICENSE](LICENSE) for full terms.

- You are free to use, study, share, and modify Difuserlo.
- You **must preserve attribution/copyright notices** and **release any distributed modifications or derivative works under the same GPL-3.0 open-source license**.
