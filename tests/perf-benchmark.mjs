import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');

const contentCss = fs.readFileSync(path.join(ROOT, 'src/content/content.css'), 'utf8');
const constantsJs = fs.readFileSync(path.join(ROOT, 'src/shared/constants.js'), 'utf8');
const storageJs = fs.readFileSync(path.join(ROOT, 'src/shared/storage.js'), 'utf8');
const detectorsJs = fs.readFileSync(path.join(ROOT, 'src/shared/detectors.js'), 'utf8');
const contentJs = fs.readFileSync(path.join(ROOT, 'src/content/content.js'), 'utf8');

const benchHtml = `<!doctype html>
<html>
<head>
  <meta charset="utf-8" />
  <title>Difuserlo Heavy DOM Performance Benchmark</title>
  <style>${contentCss}</style>
</head>
<body>
  <main id="root">
    <table><tbody id="rows"></tbody></table>
    <div id="shadow-stage"></div>
  </main>
  <script>
    // Build a heavy 250-row SaaS table (~2,500 DOM nodes)
    const tbody = document.getElementById('rows');
    const frag = document.createDocumentFragment();
    for (let i = 0; i < 250; i++) {
      const tr = document.createElement('tr');
      tr.innerHTML =
        '<td><span>Row #' + i + '</span></td>' +
        '<td><span>user' + i + '@acme-bench.io</span></td>' +
        '<td><span>' + (i % 5 === 0 ? '4532 1488 0343 6464' : 'INV-2026-' + (100000 + i)) + '</span></td>' +
        '<td><span>' + (i % 4 === 0 ? 'Av. Abraham Lincoln #' + (100 + i) + ', Apto. 2B' : 'Active region us-east-1') + '</span></td>' +
        '<td><span>' + (i % 6 === 0 ? 'SHA256:BenchHash1234567890+/AbCdEfGhIjKlMnOpQrSt' : 'Healthy 99.98%') + '</span></td>';
      frag.appendChild(tr);
    }
    tbody.appendChild(frag);

    // Mock chrome APIs with 100 global keywords
    const store = {
      difuserlo_state_v1: {
        enabled: true,
        autoBlurOnLoad: true,
        detectors: { emails: true, cards: true, tokens: true, addresses: true, phones: true },
        globalKeywords: Array.from({ length: 100 }, (_, i) => 'SecretProjectName' + i)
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
      runtime: {
        id: 'difuserlo-bench',
        onMessage: { addListener() {} },
        async sendMessage() { return { ok: true }; }
      }
    };
  </script>
  <script>${constantsJs}</script>
  <script>
    window.Difuserlo.normalizeHost = () => 'bench.acme.test';
  </script>
  <script>${storageJs}</script>
  <script>${detectorsJs}</script>
  <script>${contentJs}</script>
  <script>
    (async () => {
      // Measure real wall-clock CPU time synchronously right after initial boot (no virtual-time skew)
      const t0 = performance.now();
      const blurredCount = window.__difuserloEngine.applyState(store.difuserlo_state_v1);
      const initialScanMs = performance.now() - t0;

      // Measure 25 incremental SPA row additions (microtask MutationObserver path)
      const mutTimes = [];
      for (let j = 0; j < 25; j++) {
        const m0 = performance.now();
        const tr = document.createElement('tr');
        tr.innerHTML = '<td><span>new' + j + '@acme-bench.io</span></td><td><span>OK</span></td>';
        tbody.appendChild(tr);
        await Promise.resolve();
        mutTimes.push(performance.now() - m0);
      }
      const avgMutMs = mutTimes.reduce((a, b) => a + b, 0) / mutTimes.length;
      const maxMutMs = Math.max(...mutTimes);

      // Shadow DOM mount/unmount memory-leak test (40 components mounted then removed)
      const stage = document.getElementById('shadow-stage');
      for (let k = 0; k < 40; k++) {
        const host = document.createElement('div');
        const sr = host.attachShadow({ mode: 'open' });
        sr.innerHTML = '<span>shadow' + k + '@acme-bench.io</span>';
        stage.appendChild(host);
      }
      // Trigger full sweep to track all 40 shadow roots, then unmount and verify zero leak
      window.__difuserloEngine.applyState(store.difuserlo_state_v1);
      const peakShadowObservers = window.__difuserloEngine.getStatus().shadowObserverCount;
      stage.replaceChildren();
      window.__difuserloEngine.applyState(store.difuserlo_state_v1);
      const afterUnmountShadowObservers = window.__difuserloEngine.getStatus().shadowObserverCount;

      const out = document.createElement('pre');
      out.id = 'bench-results';
      out.textContent = JSON.stringify({
        domNodes: document.querySelectorAll('*').length,
        blurredCount,
        initialScanMs: Number(initialScanMs.toFixed(2)),
        avgMutMs: Number(avgMutMs.toFixed(2)),
        maxMutMs: Number(maxMutMs.toFixed(2)),
        peakShadowObservers,
        afterUnmountShadowObservers
      });
      document.body.appendChild(out);
    })();
  </script>
</body>
</html>`;

const benchPath = '/tmp/difuserlo-perf-bench.html';
fs.writeFileSync(benchPath, benchHtml, 'utf8');

const env = {
  ...process.env,
  HOME: '/tmp/difuserlo-e2e-home',
  XDG_CONFIG_HOME: '/tmp/difuserlo-e2e-home',
  XDG_CACHE_HOME: '/tmp/difuserlo-e2e-home'
};
fs.mkdirSync('/tmp/difuserlo-e2e-home', { recursive: true });

const dumped = execFileSync(
  'chromium',
  [
    '--headless=new',
    '--no-sandbox',
    '--disable-gpu',
    '--disable-dev-shm-usage',
    '--disable-crash-reporter',
    '--dump-dom',
    `file://${benchPath}`
  ],
  { env, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }
);

const match = dumped.match(/<pre id="bench-results">([\s\S]*?)<\/pre>/);
assert.ok(match, 'Benchmark did not produce #bench-results');
const res = JSON.parse(match[1].replace(/&quot;/g, '"').replace(/&amp;/g, '&'));

console.log('=== Difuserlo Heavy-DOM Performance Benchmark (Chromium) ===');
console.log(`  DOM nodes scanned:          ${res.domNodes}`);
console.log(`  Items blurred:              ${res.blurredCount}`);
console.log(`  Full scan (100 keywords):   ${res.initialScanMs} ms`);
console.log(`  Avg incremental SPA row:    ${res.avgMutMs} ms (max ${res.maxMutMs} ms)`);
console.log(`  Shadow observers peak:      ${res.peakShadowObservers}`);
console.log(`  Shadow observers post-free: ${res.afterUnmountShadowObservers}`);

assert.ok(res.blurredCount >= 350, `Expected >= 350 blurred items (got ${res.blurredCount})`);
assert.ok(res.initialScanMs < 150, `Full scan too slow: ${res.initialScanMs} ms`);
assert.ok(res.avgMutMs < 10, `Incremental mutation scan too slow: ${res.avgMutMs} ms`);
assert.equal(res.peakShadowObservers, 40, 'All 40 shadow roots should be tracked while mounted');
assert.equal(res.afterUnmountShadowObservers, 0, 'All 40 shadow observers must be pruned on unmount (zero leak!)');

console.log('\nPerformance & zero-leak assertions passed!');
