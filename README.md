# Difuserlo (`Version .001`)

Lightweight, 100% local privacy blur extension for Chrome, Chromium, Helium Browser, Brave, and Arc — built for recording tutorials and sharing your screen safely.

Created by **[daurydicaprio.com](https://daurydicaprio.com)** · **[daury.dev](https://daury.dev)**

---

## Highlights

- **Auto-Blur on Page Load & Reload (Default ON)**: Automatically hides emails, Luhn-validated payment cards, masked cards, API keys/tokens, and saved rules across websites, **nested `<iframe>`s** (including Google's account dropdown menu), and **Shadow DOM**.
- **Click-to-Blur Visual Picker**: Hover and click any element or menu item to blur it persistently on that site (with optional Smart Memory to also blur duplicate occurrences of its text).
- **Hold Key + Click / Hover to Reveal**: Sensitive data stays hidden until you hold your configured Peek key (`Alt`, `Ctrl`, `Shift`, or `Cmd`) and hover or click a single blurred item to temporarily reveal it.
- **Custom In-App Shortcuts**: Record your own key combos for **Pick Element** (`Alt+Shift+D`) and **Panic Curtain** (`Alt+Shift+P`) right inside Settings so nothing collides with Helium Browser or OS shortcuts.
- **1-Click Controls**: Toggle detectors directly from the popup, pause Difuserlo on any individual site, blur all images on a tab, or drop an instant full-screen **Panic Curtain**.
- **100% Local**: Zero telemetry, zero external servers, zero dependencies. Includes local JSON Export/Import backup.

---

## Install & Reload Locally

1. Clone or download this repository.
2. Open `chrome://extensions` in your browser (Chrome, Chromium, Helium Browser, Brave, etc.).
3. Enable **Developer mode**.
4. Click **Load unpacked** and select the cloned `difuserlo/` folder.
5. **After updates**: You do **not** need to remove the extension or restart your browser — just click the **Reload (↻)** button on the Difuserlo card in `chrome://extensions` and refresh your open tabs (`F5`).

## Package for Chrome Web Store

```bash
./scripts/package.sh
```

Generates `dist/difuserlo-v.001.zip` containing only `manifest.json`, `src/`, and `assets/icons/`.

## Run Tests

```bash
node tests/detectors.test.mjs
node tests/e2e-chromium.mjs
```

## License

Copyright © 2026 **Daury** ([daurydicaprio.com](https://daurydicaprio.com) · [daury.dev](https://daury.dev)).

This project is licensed under the **GNU General Public License v3.0 (GPL-3.0)** — see [LICENSE](LICENSE) for details.

- You are free to use, study, share, and modify Difuserlo.
- You **must preserve attribution/copyright notices** and **release any distributed modifications or derivative works under the same GPL-3.0 open-source license**.

