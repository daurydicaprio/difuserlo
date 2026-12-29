import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');

function readPngDimensions(filePath) {
  const buf = fs.readFileSync(filePath);
  // PNG signature + IHDR width/height at offsets 16..24
  assert.equal(buf.toString('hex', 0, 8), '89504e470d0a1a0a', `${filePath} must be a valid PNG`);
  return { width: buf.readUInt32BE(16), height: buf.readUInt32BE(20) };
}

function runChromiumDom(htmlPath) {
  const env = {
    ...process.env,
    HOME: '/tmp/difuserlo-e2e-home',
    XDG_CONFIG_HOME: '/tmp/difuserlo-e2e-home',
    XDG_CACHE_HOME: '/tmp/difuserlo-e2e-home'
  };
  fs.mkdirSync('/tmp/difuserlo-e2e-home', { recursive: true });
  return execFileSync(
    'chromium',
    [
      '--headless=new',
      '--no-sandbox',
      '--disable-gpu',
      '--disable-dev-shm-usage',
      '--disable-crash-reporter',
      '--virtual-time-budget=4000',
      '--dump-dom',
      `file://${htmlPath}`
    ],
    { env, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }
  );
}

console.log('=== 1. Manifest, CSP & Asset Verification ===');

const manifest = JSON.parse(fs.readFileSync(path.join(ROOT, 'manifest.json'), 'utf8'));
assert.equal(manifest.manifest_version, 3);
assert.equal(manifest.name, 'Difuserlo');
assert.equal(manifest.version, '0.0.1');
assert.equal(manifest.version_name, 'Version .001');
assert.ok(
  manifest.description.length <= 132,
  `Manifest description must be <= 132 chars (got ${manifest.description.length})`
);
assert.deepEqual(manifest.permissions, ['storage', 'activeTab', 'scripting', 'contextMenus']);
assert.deepEqual(manifest.host_permissions, ['https://*/*', 'http://*/*']);
assert.equal(manifest.content_scripts[0].all_frames, true);
assert.equal(manifest.content_scripts[0].run_at, 'document_start');
console.log(`  ✓ manifest.json valid (description ${manifest.description.length}/132 chars, Version .001, all_frames=true)`);

// Check all icon dimensions + store promo tile
for (const size of [16, 32, 48, 128]) {
  const rel = manifest.icons[String(size)];
  const abs = path.join(ROOT, rel);
  assert.ok(fs.existsSync(abs), `Missing icon ${rel}`);
  const dim = readPngDimensions(abs);
  assert.deepEqual(dim, { width: size, height: size }, `Icon ${rel} dimension mismatch`);
}
const promoDim = readPngDimensions(path.join(ROOT, 'assets/store/promo-440x280.png'));
assert.deepEqual(promoDim, { width: 440, height: 280 }, 'Promo tile must be 440x280');
console.log('  ✓ All PNG icons (16/32/48/128) and promo-440x280.png verified');

// Check every referenced HTML & JS file exists + zero inline event handlers in extension HTML
for (const htmlRel of ['src/popup/popup.html', 'src/options/options.html']) {
  const html = fs.readFileSync(path.join(ROOT, htmlRel), 'utf8');
  assert.equal(/\bon[a-z]+\s*=/i.test(html), false, `${htmlRel} must have zero inline JS handlers`);
}
for (const jsRel of [
  'src/shared/constants.js',
  'src/shared/storage.js',
  'src/shared/detectors.js',
  'src/background/service-worker.js',
  'src/content/content.js',
  'src/popup/popup.js',
  'src/options/options.js'
]) {
  execFileSync('node', ['--check', path.join(ROOT, jsRel)]);
}
console.log('  ✓ All 7 JS modules pass syntax check & HTML files are strict MV3 CSP compliant');

console.log('\n=== 2. Real Headless Chromium E2E: Content Engine on demo-page.html ===');

const demoHtml = fs.readFileSync(path.join(ROOT, 'tests/demo-page.html'), 'utf8');
const contentCss = fs.readFileSync(path.join(ROOT, 'src/content/content.css'), 'utf8');
const constantsJs = fs.readFileSync(path.join(ROOT, 'src/shared/constants.js'), 'utf8');
const storageJs = fs.readFileSync(path.join(ROOT, 'src/shared/storage.js'), 'utf8');
const detectorsJs = fs.readFileSync(path.join(ROOT, 'src/shared/detectors.js'), 'utf8');
const contentJs = fs.readFileSync(path.join(ROOT, 'src/content/content.js'), 'utf8');

const harnessHtml = demoHtml.replace(
  '</body>',
  `
  <style>${contentCss}</style>
  <script>
    // Mock chrome APIs faithfully with in-memory storage & fake https hostname
    (function() {
      const store = {
        difuserlo_state_v1: {
          enabled: true,
          autoBlurOnLoad: true,
          theme: 'dark',
          globalKeywords: ['SecretCompany'],
          sites: {
            'dashboard.stripe.com': {
              blurImages: false,
              elements: [],
              words: ['daury']
            }
          }
        }
      };
      const listeners = [];
      window.chrome = {
        storage: {
          local: {
            async get(key) { return { [key]: store[key] }; },
            async set(obj) {
              for (const [k, v] of Object.entries(obj)) {
                const oldValue = store[k];
                store[k] = JSON.parse(JSON.stringify(v));
                listeners.forEach(fn => fn({ [k]: { oldValue, newValue: store[k] } }, 'local'));
              }
            }
          },
          onChanged: { addListener(fn) { listeners.push(fn); } }
        },
        runtime: {
          onMessage: { addListener() {} },
          async sendMessage() { return { ok: true }; }
        }
      };
    })();
  </script>
  <script>${constantsJs}</script>
  <script>
    // Override normalizeHost for file:// harness so site-memory tests run under demo.acme.test
    const origNorm = window.Difuserlo.normalizeHost;
    window.Difuserlo.normalizeHost = (u) => u && u.startsWith('file://') ? 'demo.acme.test' : origNorm(u);
  </script>
  <script>${storageJs}</script>
  <script>${detectorsJs}</script>
  <script>${contentJs}</script>
  <script>
    (async () => {
      const results = { checks: [], errors: [] };
      const check = (name, cond, detail) => {
        if (!cond) results.errors.push(name + (detail ? ': ' + detail : ''));
        else results.checks.push(name);
      };

      const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
      await sleep(150);

      try {
        // 1. Default detectors (cards, emails, tokens ON; phones OFF)
        const blurredTexts = () =>
          Array.from(document.querySelectorAll('.difuserlo-blurred-el, .difuserlo-blur-token'))
            .map((el) => (el.tagName === 'INPUT' ? el.value : el.textContent).trim());

        const initBlurred = blurredTexts();
        check('Valid Luhn Visa card blurred', initBlurred.some((t) => t.includes('4532 1488 0343 6464')));
        check('Masked card blurred', initBlurred.some((t) => t.includes('4242')));
        check('Email blurred (standalone & inline)', initBlurred.filter((t) => t.includes('jordan.vance@acme-demo.io')).length >= 2);
        check('Stripe & GitHub tokens blurred',
          initBlurred.some((t) => t.includes('sk_test_51H8xDemoKeyForTestingOnly9988')) &&
          initBlurred.some((t) => t.includes('ghp_DemoToken1234567890abcdefghij'))
        );
        check('SSH SHA256 fingerprint and ssh-ed25519 public key blurred automatically',
          document.getElementById('ssh-fingerprint').classList.contains('difuserlo-blurred-el') &&
          document.getElementById('ssh-pubkey').classList.contains('difuserlo-blurred-el')
        );

        const apiInput = document.getElementById('api-key-input');
        const emailInput = document.getElementById('email-input');
        check('Input fields blurred via class without mutating values',
          apiInput.classList.contains('difuserlo-blurred-el') &&
          apiInput.value === 'sk_test_InputFieldSecretKey12345678' &&
          emailInput.classList.contains('difuserlo-blurred-el') &&
          emailInput.value === 'billing@acme-demo.io'
        );

        // Zero false positives
        check('Invalid Luhn 1234567890123456 NOT blurred', !initBlurred.some((t) => t.includes('1234567890123456')));
        check('Invoice ID INV-2026-90481234 NOT blurred', !initBlurred.some((t) => t.includes('INV-2026-90481234')));
        check('ISO date 2026-12-28 NOT blurred', !initBlurred.some((t) => t.includes('2026-12-28')));

        // 1b. Shadow DOM email auto-blurring (Google-style account popover)
        const shadowHost = document.getElementById('shadow-account-host');
        const shadowEmailEl = shadowHost && shadowHost.shadowRoot && shadowHost.shadowRoot.getElementById('shadow-email');
        check('Shadow DOM email auto-blurred with adoptedStyleSheets or injected style',
          Boolean(shadowEmailEl) &&
          shadowEmailEl.classList.contains('difuserlo-blurred-el') &&
          ((shadowHost.shadowRoot.adoptedStyleSheets && shadowHost.shadowRoot.adoptedStyleSheets.length > 0) ||
            Boolean(shadowHost.shadowRoot.querySelector('style[data-difuserlo-shadow-style="true"]')))
        );

        // 1b2. <select> dropdown (closed blur + expanded <option> text masking + untouched option.value!)
        const primarySelect = document.getElementById('primary-email-select');
        const backupSelect = document.getElementById('backup-email-select');
        check('<select> with selected email is blurred & its expanded <option> text is masked without mutating value',
          primarySelect.classList.contains('difuserlo-blurred-el') &&
          !primarySelect.options[0].textContent.includes('@') &&
          primarySelect.options[0].textContent.includes('•') &&
          primarySelect.options[0].value === 'primary@acme-demo.io'
        );
        check('<select> with non-sensitive selected option stays readable while hidden email <option> inside is STILL masked',
          !backupSelect.classList.contains('difuserlo-blurred-el') &&
          backupSelect.options[0].textContent === 'Allow all verified emails' &&
          !backupSelect.options[1].textContent.includes('@') &&
          backupSelect.options[1].value === 'backup@acme-demo.io'
        );
        backupSelect.selectedIndex = 1; // Switch to backup@acme-demo.io
        backupSelect.dispatchEvent(new Event('change', { bubbles: true }));
        await sleep(160);
        check('<select> blurs immediately when user changes selection to an email',
          backupSelect.classList.contains('difuserlo-blurred-el')
        );

        // 1b2b. <datalist> options masked & DB URL blurred & document.title masked
        const dlOptEmail = document.getElementById('dl-opt-email');
        const dlOptSafe = document.getElementById('dl-opt-safe');
        check('<datalist> email option is masked while non-sensitive option stays intact',
          !dlOptEmail.getAttribute('value').includes('@') &&
          dlOptSafe.getAttribute('value') === 'Team Alias'
        );
        check('Database connection string with password blurred automatically',
          document.getElementById('db-conn-url').classList.contains('difuserlo-blurred-el')
        );
        check('English & Spanish street addresses and street-address input blurred automatically',
          document.getElementById('addr-en').classList.contains('difuserlo-blurred-el') &&
          document.getElementById('addr-es').classList.contains('difuserlo-blurred-el') &&
          document.getElementById('addr-input').classList.contains('difuserlo-blurred-el') &&
          document.getElementById('addr-input').value === 'Los Cacicazgos'
        );

        const origTitle = document.title;
        document.title = 'Inbox (3) - primary@acme-demo.io - Mail';
        await sleep(180);
        check('Browser tab document.title masks sensitive email automatically',
          !document.title.includes('primary@acme-demo.io') &&
          document.title.includes('Inbox (3)') &&
          document.title.includes('•')
        );

        // 1b3. Split-span card, split-span email, sensitive title tooltip, mailto link, SVG <text>
        const splitCard = document.getElementById('split-card');
        const splitEmail = document.getElementById('split-email-tooltip');
        const mailtoLink = document.getElementById('mailto-link');
        const svgEmail = document.getElementById('svg-email-text');
        check('Split-span card (4 spans) blurred as tightest container',
          splitCard.classList.contains('difuserlo-blurred-el') &&
          !splitCard.parentElement.classList.contains('difuserlo-blurred-el')
        );
        check('Split-span email blurred & sensitive title tooltip stashed',
          splitEmail.classList.contains('difuserlo-blurred-el') &&
          !splitEmail.hasAttribute('title') &&
          splitEmail.getAttribute('data-difuserlo-orig-title') === 'primary@acme-demo.io'
        );
        check('mailto: link blurred automatically',
          mailtoLink.classList.contains('difuserlo-blurred-el')
        );
        check('SVG <text> containing email blurred automatically',
          svgEmail.classList.contains('difuserlo-blurred-el')
        );

        // 1c. Hold Peek Key + Click temporarily reveals a single blurred item, and toggles back
        window.__difuserloEngine.setPeekKeyHeld(true);
        const ownerEmailEl = document.getElementById('owner-email');
        ownerEmailEl.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
        check('Hold Peek Key + Click temporarily reveals clicked item',
          ownerEmailEl.classList.contains('difuserlo-temp-revealed')
        );
        ownerEmailEl.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
        check('Second Hold Peek Key + Click re-blurs the item',
          !ownerEmailEl.classList.contains('difuserlo-temp-revealed')
        );
        window.__difuserloEngine.setPeekKeyHeld(false);

        // 1d. Custom shortcut triggers Panic Curtain (F8) without browser command clash
        await window.Difuserlo.storage.updateState((s) => {
          s.shortcuts.panic = 'F8';
          return s;
        });
        await sleep(50);
        window.dispatchEvent(new KeyboardEvent('keydown', { key: 'F8', code: 'F8', bubbles: true, cancelable: true }));
        check('Custom F8 shortcut activates Panic Curtain directly in page',
          Boolean(document.getElementById('difuserlo-panic-curtain'))
        );
        window.dispatchEvent(new KeyboardEvent('keydown', { key: 'F8', code: 'F8', bubbles: true, cancelable: true }));
        check('Custom F8 shortcut closes Panic Curtain cleanly',
          !document.getElementById('difuserlo-panic-curtain')
        );

        // 2. Enable phone detector + global keyword "Jordan Vance"
        await window.Difuserlo.storage.updateState((s) => {
          s.detectors.phones = true;
          s.globalKeywords = ['Jordan Vance'];
          return s;
        });
        await sleep(80);
        const withPhoneAndKw = blurredTexts();
        check('Phone number +1 (809) 555-0192 blurred when phone detector enabled',
          withPhoneAndKw.some((t) => t.includes('+1 (809) 555-0192'))
        );
        check('ISO date 2026-12-28 STILL not blurred with phone detector ON',
          !withPhoneAndKw.some((t) => t.includes('2026-12-28'))
        );
        check('Global keyword Jordan Vance blurred across multiple occurrences',
          withPhoneAndKw.filter((t) => t.includes('Jordan Vance')).length >= 3
        );

        // 3. Visual Picker + Privacy Hover Check + Persistent Site-Wide Text Memory
        window.__difuserloEngine.startPicker();
        check('Picker HUD rendered and marked as Difuserlo UI',
          Boolean(document.getElementById('difuserlo-picker-hud')) &&
          document.getElementById('difuserlo-picker-hud').getAttribute('data-difuserlo-ui') === 'true'
        );

        // Hover over an already-blurred email input and confirm #difuserlo-picker-tag NEVER leaks the raw email!
        const emailRect = emailInput.getBoundingClientRect();
        document.dispatchEvent(
          new MouseEvent('mousemove', {
            bubbles: true,
            clientX: emailRect.left + 8,
            clientY: emailRect.top + 8
          })
        );
        const pickerTagText = (document.getElementById('difuserlo-picker-tag') || {}).textContent || '';
        check('Picker hover tooltip NEVER leaks raw email value from blurred input',
          !pickerTagText.includes('billing@acme-demo.io') &&
          !pickerTagText.includes('@')
        );

        const wsTargets = document.querySelectorAll('[data-testid="secret-workspace-id"]');
        check('Demo page has 2 workspace ID occurrences', wsTargets.length === 2);
        wsTargets[0].dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
        await sleep(120);

        const afterPick = blurredTexts();
        check('Picker blurred clicked element AND remembered text across second occurrence on site',
          afterPick.filter((t) => t.includes('ws_prod_daury_991')).length >= 2
        );
        window.__difuserloEngine.stopPicker();
        check('Picker HUD cleaned up on exit', !document.getElementById('difuserlo-picker-hud'));

        // 4. SPA MutationObserver test (dynamic row appended)
        document.getElementById('add-dynamic-row').click();
        await sleep(250);
        const afterDynamic = blurredTexts();
        check('MutationObserver auto-blurred newly appended dynamic row',
          afterDynamic.filter((t) => t.includes('ws_prod_daury_991')).length >= 3
        );

        // 5. Blur Images toggle
        await window.Difuserlo.storage.setSiteBlurImages('demo.acme.test', true);
        await sleep(60);
        check('Blur Images applies difuserlo-blur-images class to html',
          document.documentElement.classList.contains('difuserlo-blur-images')
        );

        // 6. Panic Curtain
        window.__difuserloEngine.setPanic(true);
        check('Panic Curtain mounts cleanly', Boolean(document.getElementById('difuserlo-panic-curtain')));
        window.__difuserloEngine.setPanic(false);
        check('Panic Curtain removes cleanly', !document.getElementById('difuserlo-panic-curtain'));

        // 6b. Per-site Pause cleanly unblurs only that domain, and Resume restores it
        await window.Difuserlo.storage.setSitePaused('demo.acme.test', true);
        await sleep(60);
        check('Per-site Pause clears blurs on that site',
          document.querySelectorAll('.difuserlo-blurred-el, .difuserlo-blur-token').length === 0
        );
        await window.Difuserlo.storage.setSitePaused('demo.acme.test', false);
        await sleep(80);
        check('Resuming paused site immediately restores blurs',
          document.querySelectorAll('.difuserlo-blurred-el, .difuserlo-blur-token').length > 0
        );

        // 7. Master Pause restores clean DOM, tooltips, select/datalist options, and document.title
        await window.Difuserlo.storage.updateState((s) => { s.enabled = false; return s; });
        await sleep(80);
        check('Master Pause clears all blurs and restores tooltips, <select>/<datalist> options, and document.title',
          document.querySelectorAll('.difuserlo-blurred-el, .difuserlo-blur-token').length === 0 &&
          !document.documentElement.classList.contains('difuserlo-blur-images') &&
          splitEmail.getAttribute('title') === 'primary@acme-demo.io' &&
          !splitEmail.hasAttribute('data-difuserlo-orig-title') &&
          primarySelect.options[0].textContent === 'primary@acme-demo.io' &&
          dlOptEmail.getAttribute('value') === 'hidden.datalist@acme-demo.io' &&
          document.title === 'Inbox (3) - primary@acme-demo.io - Mail'
        );
        document.title = origTitle;
      } catch (err) {
        results.errors.push('UNCAUGHT: ' + (err && err.stack ? err.stack : String(err)));
      }

      const out = document.createElement('pre');
      out.id = 'e2e-results';
      out.textContent = JSON.stringify(results);
      document.body.appendChild(out);
    })();
  </script>
</body>`
);

const harnessPath = '/tmp/difuserlo-e2e-harness.html';
fs.writeFileSync(harnessPath, harnessHtml, 'utf8');
const dumped = runChromiumDom(harnessPath);
const match = dumped.match(/<pre id="e2e-results">([\s\S]*?)<\/pre>/);
assert.ok(match, 'E2E harness did not produce #e2e-results in Chromium DOM');
const decoded = match[1]
  .replace(/&quot;/g, '"')
  .replace(/&amp;/g, '&')
  .replace(/&lt;/g, '<')
  .replace(/&gt;/g, '>');
const e2e = JSON.parse(decoded);

for (const c of e2e.checks) {
  console.log(`  ✓ ${c}`);
}
if (e2e.errors.length > 0) {
  console.error('\nFAILURES:');
  for (const err of e2e.errors) console.error(`  ✗ ${err}`);
  process.exit(1);
}

console.log('\n=== 3. Real Headless Chromium Render Check: Popup & Options UI ===');

for (const page of [
  { name: 'Popup UI', rel: 'src/popup/popup.html', assertLivePreview: false },
  { name: 'Options UI', rel: 'src/options/options.html', assertLivePreview: true }
]) {
  const absDir = path.dirname(path.join(ROOT, page.rel));
  const rawHtml = fs.readFileSync(path.join(ROOT, page.rel), 'utf8');
  const mockScript = `
  <base href="file://${absDir}/" />
  <script>
    window.__uiErrors = [];
    window.addEventListener('error', (e) => window.__uiErrors.push(e.message));
    window.addEventListener('unhandledrejection', (e) => window.__uiErrors.push(String(e.reason)));
    (function() {
      const store = {
        difuserlo_state_v1: {
          enabled: true,
          autoBlurOnLoad: true,
          theme: 'dark',
          globalKeywords: ['SecretCompany'],
          sites: {
            'dashboard.stripe.com': {
              blurImages: false,
              elements: [],
              words: ['daury']
            }
          }
        }
      };
      window.chrome = {
        storage: {
          local: {
            async get(k) { return { [k]: store[k] }; },
            async set(o) { Object.assign(store, o); }
          },
          onChanged: { addListener() {} }
        },
        tabs: {
          async query() { return [{ id: 1, url: 'https://dashboard.stripe.com/payments' }]; },
          async sendMessage() { return { ok: true, blurCount: 5, panicActive: false }; },
          create() {}
        },
        permissions: {
          async getAll() { return { origins: [] }; },
          async contains() { return false; },
          onAdded: { addListener() {} },
          onRemoved: { addListener() {} }
        },
        commands: {
          async getAll() {
            return [
              { name: 'toggle-picker', shortcut: 'Alt+Shift+D' },
              { name: 'toggle-panic', shortcut: 'Alt+Shift+P' }
            ];
          }
        },
        runtime: {
          openOptionsPage() {},
          async sendMessage() { return { ok: true, status: { blurCount: 5, panicActive: false } }; }
        }
      };
    })();
  </script>`;
  const testHtml = rawHtml
    .replace('<head>', `<head>${mockScript}`)
    .replace(
      '</body>',
      `<script>
        setTimeout(() => {
          const out = document.createElement('pre');
          out.id = 'ui-check';
          out.textContent = JSON.stringify({
            theme: document.documentElement.getAttribute('data-theme'),
            text: document.body.innerText,
            scrollHeight: document.body.scrollHeight,
            previewBlurs: document.querySelectorAll('.preview-blur').length,
            errors: window.__uiErrors
          });
          document.body.appendChild(out);
        }, 300);
      </script></body>`
    );

  const tmpPage = `/tmp/difuserlo-ui-${page.name.toLowerCase().replace(/\s+/g, '-')}.html`;
  fs.writeFileSync(tmpPage, testHtml, 'utf8');
  const uiDump = runChromiumDom(tmpPage);
  const uiMatch = uiDump.match(/<pre id="ui-check">([\s\S]*?)<\/pre>/);
  assert.ok(uiMatch, `${page.name} did not produce #ui-check`);
  const uiData = JSON.parse(
    uiMatch[1]
      .replace(/&quot;/g, '"')
      .replace(/&amp;/g, '&')
      .replace(/&lt;/g, '<')
      .replace(/&gt;/g, '>')
  );
  assert.deepEqual(uiData.errors, [], `${page.name} had JS errors: ${uiData.errors.join('; ')}`);
  assert.equal(uiData.theme, 'dark', `${page.name} must default to dark theme`);
  assert.ok(uiData.text.includes('Version .001'), `${page.name} must show Version .001`);
  assert.ok(uiData.text.includes('daurydicaprio.com'), `${page.name} must credit daurydicaprio.com`);
  assert.ok(uiData.text.includes('daury.dev'), `${page.name} must credit daury.dev`);
  if (page.name === 'Popup UI') {
    assert.ok(uiData.text.includes('d••••'), 'Popup Site Memory must mask saved word with initial + bullets');
    assert.ok(!uiData.text.includes('TXT\ndaury') && !/\bdaury\b/.test(uiData.text.replace(/daury\.dev|daurydicaprio\.com/g, '')), 'Popup must NOT expose raw saved word by default');
    assert.ok(uiData.scrollHeight <= 595, `Popup height (${uiData.scrollHeight}px) must fit cleanly within 600px without clipping`);
  }
  if (page.assertLivePreview) {
    assert.ok(uiData.text.includes('S••••••••••'), 'Options Global Keywords must mask saved keyword with initial + bullets');
    assert.ok(!uiData.text.includes('SecretCompany'), 'Options must NOT expose raw saved global keyword by default');
    assert.ok(
      uiData.previewBlurs >= 5,
      `Options Live Detector Preview should blur >=5 sample tokens incl. addresses (got ${uiData.previewBlurs})`
    );
  }
  console.log(
    `  ✓ ${page.name} rendered cleanly in Chromium (dark mode, Version .001, masked secrets, 0 errors${
      page.name === 'Popup UI' ? `, height=${uiData.scrollHeight}px` : ''
    }${page.assertLivePreview ? `, ${uiData.previewBlurs} live preview blurs` : ''})`
  );
}

console.log('\nAll E2E Chromium tests passed cleanly!');
