# Difuserlo — Chrome Web Store Submission Guide

Ready-to-paste copy, reviewer justifications, privacy disclosures, and launch checklist for submitting **Difuserlo (`Version .001`)** to the Chrome Web Store Developer Dashboard.

---

## 1. Store Listing Metadata

| Field | Value |
| :--- | :--- |
| **Extension Name** | `Difuserlo` |
| **Short Name** | `Difuserlo` |
| **Manifest Version** | `0.0.1` (`manifest_version: 3`) |
| **Display Version (`version_name`)** | `Version .001` |
| **Primary Category** | `Productivity` *(or `Developer Tools`)* |
| **Language** | `English` |
| **Author** | `daurydicaprio.com` / `daury.dev` |
| **Homepage URL** | `https://daury.dev` |
| **Support URL** | `https://daurydicaprio.com` |

---

## 2. Short Description (104 / 132 characters)

```text
Auto-blur emails, cards, tokens, and clicked elements across sites & iframes for safe tutorial recording.
```

---

## 3. Full Store Listing Description

```text
Record tutorials, live demos, and screenshots without leaking private data.

Difuserlo is a lightweight, 100% local privacy blur extension built for developers, educators, and creators. It automatically obscures sensitive information as pages load—including inside nested iframes and Shadow DOM menus such as Google account dropdowns—and lets you reveal any specific item on demand with your own keyboard modifier + click.

KEY FEATURES

• Automatic Protection on Page Load & Reload (Pages, Iframes & Shadow DOM)
Sensitive data stays blurred by default whenever you open or reload a website, including embedded widgets and cross-origin account popovers. Pause any individual site in one click whenever you need.

• Smart Local Pattern Detectors (100% On-Device)
  – Email Addresses (ON by default): Blurs emails in page text, menus, iframes, and inputs.
  – Credit & Debit Cards (ON by default): Validates card numbers with a Luhn checksum plus masked cards (e.g., •••• 4242) to avoid false positives.
  – API Keys & Tokens (ON by default): Detects Stripe, GitHub, AWS, Google, Slack, OpenAI keys, JWTs, and Bearer tokens.
  – Phone Numbers (Optional): Detects regional and international formats without flagging dates or order IDs.

• Click-to-Blur Visual Picker with Site Memory
Click any element (balances, workspace IDs, account cards, even inside iframes) to blur it permanently on that domain. Smart Memory optionally remembers its text so duplicate occurrences elsewhere on the site stay hidden too.

• Hold-Key Reveal & Custom Shortcuts
Everything stays blurred until you want to see it. Hold your chosen Peek key (Alt, Ctrl, Shift, or Cmd) and hover or click any blurred item to temporarily reveal just that item. Record custom shortcuts for Pick Element and Panic Curtain directly inside Settings so nothing clashes with your browser.

• Instant Panic Curtain
Drop a full-screen frosted blur curtain instantly with one shortcut whenever something unexpected appears on screen.

• 100% Local & Private
Zero external servers, zero analytics, zero tracking, and zero remote code. Everything runs locally and saves strictly to chrome.storage.local (with local JSON backup/restore).

Built by daurydicaprio.com · daury.dev
```

---

## 4. Single Purpose Statement

```text
Difuserlo automatically blurs user-selected elements and locally detected sensitive data (emails, payment cards, API tokens, phone numbers, and custom keywords) across web pages and embedded iframes so users can safely record tutorials and share their screen.
```

---

## 5. Permission Justifications

| Permission | Justification (Reviewer-Ready) |
| :--- | :--- |
| `https://*/*` & `http://*/*` (`host_permissions` + `content_scripts` with `all_frames: true`) | Core to the single purpose: tutorial creators open arbitrary websites (cloud dashboards, email, Google account popovers inside `ogs.google.com` iframes, payment consoles) and need sensitive fields blurred immediately at `document_start` before a screen recorder captures them. All DOM scanning runs 100% locally inside the tab; no page content is ever collected or sent externally. |
| `storage` | Saves user preferences (detectors, blur intensity, custom shortcuts, peek key, theme, paused domains), global keywords, and per-site element/word rules locally in `chrome.storage.local` (`difuserlo_state_v1`). |
| `activeTab` & `scripting` | Ensures the local content script can be activated immediately on already-open tabs right after install or reload without requiring a browser restart, and coordinates multi-frame picker/panic commands cleanly. |
| `contextMenus` | Adds the right-click "Blur with Difuserlo" menu item so users can remember any selected text on the current site or globally. |

---

## 6. Privacy Practices & Data Usage Disclosures

- **User data collected?** **No.** (Leave every data collection category unchecked.)
- **Limited Use certifications:** Check all 3 compliance checkboxes.
- **Remote code execution:** **No.** Zero external scripts, zero CDN assets, zero network requests.
- **Hosted Privacy Policy URL:** Publish a short policy at `https://daury.dev/difuserlo-privacy` stating that Difuserlo runs 100% locally in the browser using `chrome.storage.local` and never collects, transmits, or sells user data.

---

## 7. Release Assets Checklist

- [x] `assets/icons/icon16.png`, `icon32.png`, `icon48.png`, `icon128.png`
- [x] `assets/store/promo-440x280.png` (440×280 Small Promo Tile)
- [x] `dist/difuserlo-v.001.zip` (built via `./scripts/package.sh`)
- [ ] 1–5 Store Screenshots (`1280×800`) captured on `tests/demo-page.html`
- [ ] Live Privacy Policy URL on `daury.dev` or `daurydicaprio.com`
