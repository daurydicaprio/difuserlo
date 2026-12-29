import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const Difuserlo = require('../src/shared/constants.js');
const storage = require('../src/shared/storage.js');
const detectors = require('../src/shared/detectors.js');

let passed = 0;
function test(name, fn) {
  fn();
  passed++;
  console.log(`  ✓ ${name}`);
}

console.log('Running Difuserlo (Version .001) unit tests...');

// 1. Constants & URL normalization
test('normalizeHost extracts clean lowercase hostname', () => {
  assert.equal(Difuserlo.normalizeHost('https://Dashboard.Stripe.com/test/payments'), 'dashboard.stripe.com');
  assert.equal(Difuserlo.normalizeHost('http://localhost:3000/admin'), 'localhost');
  assert.equal(Difuserlo.normalizeHost('chrome://extensions'), '');
  assert.equal(Difuserlo.normalizeHost('about:blank'), '');
});

test('isSupportedUrl accepts only http/https', () => {
  assert.equal(Difuserlo.isSupportedUrl('https://daury.dev'), true);
  assert.equal(Difuserlo.isSupportedUrl('http://localhost:5173'), true);
  assert.equal(Difuserlo.isSupportedUrl('chrome://settings'), false);
  assert.equal(Difuserlo.isSupportedUrl('chrome-extension://abc/popup.html'), false);
});

// 2. Luhn card validation
test('validates real-format test Luhn cards and rejects invalid ones', () => {
  assert.equal(detectors.isValidLuhn('4532148803436464'), true); // Valid Visa Luhn
  assert.equal(detectors.isValidLuhn('4242424242424242'), true); // Stripe test Visa
  assert.equal(detectors.isValidLuhn('4111111111111111'), true); // Standard test Visa
  assert.equal(detectors.isValidLuhn('5555555555554444'), true); // Stripe test MC
  assert.equal(detectors.isValidLuhn('1234567890123456'), false); // Fails Luhn
  assert.equal(detectors.isValidLuhn('0000000000000000'), false); // All zeros rejected
  assert.equal(detectors.isValidLuhn('4242'), false); // Too short
});

test('card detector matches formatted Luhn cards and masked cards without false positives', () => {
  const matcher = detectors.createMatcher({ detectors: { cards: true } });

  const text1 = 'Card: 4532 1488 0343 6464 and backup •••• •••• •••• 4242 (Order #9988776655443322)';
  const matches = matcher.findMatches(text1).map((m) => text1.slice(m.start, m.end));
  assert.deepEqual(matches, ['4532 1488 0343 6464', '•••• •••• •••• 4242']);

  // Invalid Luhn / normal invoice numbers must NOT match
  const safeText = 'Invoice 1234567890123456 on 2026-12-28 total $1,250.00';
  assert.equal(matcher.findMatches(safeText).length, 0);
});

// 3. Emails
test('email detector matches emails cleanly inside sentences', () => {
  const matcher = detectors.createMatcher({ detectors: { emails: true } });
  const text = 'Contact jordan.vance@acme-demo.io or billing+dev@daury.dev today.';
  const matches = matcher.findMatches(text).map((m) => text.slice(m.start, m.end));
  assert.deepEqual(matches, ['jordan.vance@acme-demo.io', 'billing+dev@daury.dev']);
});

// 4. Phones (zero false positives on ISO dates or versions)
test('phone detector matches phone formats and ignores dates/versions', () => {
  const matcher = detectors.createMatcher({ detectors: { phones: true } });
  const text = 'Call +1 (809) 555-0192 or 809-555-9876 on 2026-12-28 (v1.2.3.4)';
  const matches = matcher.findMatches(text).map((m) => text.slice(m.start, m.end));
  assert.deepEqual(matches, ['+1 (809) 555-0192', '809-555-9876']);
});

// 5. API Keys & Tokens
test('token detector catches Stripe, GitHub, AWS, Google, JWT, and Bearer tokens', () => {
  const matcher = detectors.createMatcher({ detectors: { tokens: true } });
  const samples = [
    ['sk', 'live', '51H8xDemoKeyForTestingOnly9988'].join('_'),
    'sk_test_51H8xDemoKeyForTestingOnly9988',
    'ghp_DemoToken1234567890abcdefghij',
    'AKIAIOSFODNN7EXAMPLE',
    'AIzaSyDummyKeyForTesting1234567890abcdef',
    'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.dozjgNryP4J3jVmNHl0w5N_XgL0n3I9PlFUP0THsR8U',
    'Bearer superSecretTokenValue1234567890'
  ];
  for (const s of samples) {
    const res = matcher.findMatches(`Value: ${s}`);
    assert.equal(res.length, 1, `Expected 1 token match for ${s}`);
    assert.equal(`Value: ${s}`.slice(res[0].start, res[0].end), s);
  }
});

// 5b. SSH & GPG keys and fingerprints (GitHub SSH keys page, cloud VPS panels, etc.)
test('token detector catches SSH SHA256/MD5 fingerprints, SSH public keys, and GPG fingerprints without MAC false positives', () => {
  const matcher = detectors.createMatcher({ detectors: { tokens: true } });
  const sshSamples = [
    'SHA256:DemoHashAlpha1234567890+/AbCdEfGhIjKlMnOpQrS',
    'SHA256:SyntheticKeyBeta987654321+ZyXwVuTsRqPoNmLkJi',
    'MD5:12:34:56:78:9a:bc:de:f0:12:34:56:78:9a:bc:de:f0',
    'aa:bb:cc:dd:ee:ff:00:11:22:33:44:55:66:77:88:99',
    'ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIDemoSyntheticPublicKeyOnlyForTesting00 user@laptop',
    '4AEE 18F8 3AFD EB23 1234 5678 9ABC DEF0 1234 5678'
  ];
  for (const s of sshSamples) {
    const res = matcher.findMatches(`Key: ${s}`);
    assert.equal(res.length, 1, `Expected 1 SSH/GPG match for ${s}`);
    assert.equal(`Key: ${s}`.slice(res[0].start, res[0].end), s);
  }
  // Normal 6-octet MAC address & timestamps must NOT false-positive
  assert.equal(matcher.findMatches('MAC: aa:bb:cc:dd:ee:ff at 18:42:51').length, 0);
});

// 5c. DB connection strings with passwords & additional cloud/SaaS secrets
test('token detector catches DB connection strings, webhook secrets, and cloud tokens', () => {
  const matcher = detectors.createMatcher({ detectors: { tokens: true } });
  const samples = [
    'postgres://admin:SuperSecret99@db.acme-demo.internal:5432/prod',
    'mongodb+srv://appuser:MyPass123@cluster0.demo.mongodb.net/main',
    'redis://:redisSecretPass@cache.internal:6379/0',
    'whsec_DemoWebhookSigningSecret1234567890abcd',
    'glpat-DemoGitLabToken1234567890',
    're_DemoResendApiKey1234567890abcd',
    'gsk_DemoGroqApiKey1234567890abcdef'
  ];
  for (const s of samples) {
    const res = matcher.findMatches(`Env: ${s}`);
    assert.equal(res.length, 1, `Expected 1 secret match for ${s}`);
    assert.equal(`Env: ${s}`.slice(res[0].start, res[0].end), s);
  }
  // Normal HTTPS URL without credentials must NOT match
  assert.equal(matcher.findMatches('Visit https://daury.dev/docs today').length, 0);
});

// 5d. Smart Physical & Postal Addresses (EN / ES / UK / CA) + zero false positives on UI copy
test('address detector catches EN/ES street addresses, P.O. Box, and postal lines without false positives', () => {
  const matcher = detectors.createMatcher({ detectors: { addresses: true } });
  const samples = [
    '742 Evergreen Terrace, Suite 4B, Springfield, IL 62704',
    '350 5th Ave, New York, NY 10118',
    'Av. Abraham Lincoln #452, Apto. 3B',
    'Calle El Conde No. 214',
    'P.O. Box 4821',
    'Mountain View, CA 94043',
    'SW1A 1AA',
    'K1A 0B1'
  ];
  for (const s of samples) {
    const res = matcher.findMatches(`Ship to: ${s}`);
    assert.ok(res.length >= 1, `Expected address match for "${s}"`);
  }
  const safeCopy = [
    'Open, global, secure, full-stack cloud infrastructure with transparent pricing.',
    'Enterprise AI Infrastructure — Deploy in seconds.',
    'Reserve AMD Helios and AMD Instinct MI455X GPUs on Vultr now.',
    'Order #2026-8841 updated on 2026-12-28 for $48,920.50.'
  ];
  for (const line of safeCopy) {
    assert.equal(matcher.findMatches(line).length, 0, `False positive on safe copy: "${line}"`);
  }
});

// 5e. maskKeepInitial privacy helper & ReDoS performance guard
test('maskKeepInitial preserves only the first character and masks the rest', () => {
  assert.equal(Difuserlo.maskKeepInitial('daury'), 'd••••');
  assert.equal(Difuserlo.maskKeepInitial('d@daurydicaprio.com'), 'd••••••••••');
  assert.equal(Difuserlo.maskKeepInitial('a'), 'a•••');
  assert.equal(Difuserlo.maskKeepInitial(''), '••••');
});

test('all detectors stay linear-time on pathological whitespace / long inputs (< 25ms)', () => {
  const matcher = detectors.createMatcher({
    detectors: { emails: true, cards: true, tokens: true, addresses: true, phones: true },
    globalKeywords: ['Daury', 'Acme']
  });
  const inputs = [
    'Calle A' + ' '.repeat(2000) + 'No 1' + ' '.repeat(2000) + '!',
    'P.O. Box' + ' '.repeat(2000) + '!',
    '1234 ' + 'a '.repeat(2000) + 'end',
    '-----BEGIN RSA PRIVATE KEY-----' + 'A'.repeat(10000)
  ];
  const t0 = performance.now();
  for (const s of inputs) matcher.findMatches(s);
  const elapsed = performance.now() - t0;
  assert.ok(elapsed < 25, `Detectors took too long on stress inputs: ${elapsed.toFixed(2)}ms`);
});

// 6. Custom keywords & remembered site texts (case-insensitive, accent-agnostic, Unicode boundaries, overlap merging)
test('custom keywords match case-insensitively and accent-agnostically (Spanish tildes) while keeping ñ distinct', () => {
  const matcher = detectors.createMatcher({
    detectors: { emails: true },
    globalKeywords: ['Jordan Vance', 'Daury', 'Jose', 'María', 'Dirección', 'ano'],
    siteWords: ['ws_prod_daury_991']
  });
  const text =
    'Owner: jordan vance | workspace ws_prod_daury_991 | hello daury | audacity is safe | José Pérez & Maria en Direccion este año';
  const matches = matcher.findMatches(text).map((m) => text.slice(m.start, m.end));
  assert.deepEqual(matches, [
    'jordan vance',
    'ws_prod_daury_991',
    'daury',
    'José',
    'Maria',
    'Direccion'
  ]);
  // Also test NFD decomposed accent (e.g. macOS/PDF "Jose\u0301")
  const nfdText = 'Usuario: Jose\u0301';
  const nfdMatches = matcher.findMatches(nfdText).map((m) => nfdText.slice(m.start, m.end));
  assert.deepEqual(nfdMatches, ['Jose\u0301']);
});

// 7. Storage merge defaults & migrations
test('mergeWithDefaults enforces dark theme, autoBlurOnLoad, and migrates alt-hover cleanly', () => {
  const clean = storage.mergeWithDefaults({
    theme: 'invalid',
    blurLevel: 'extreme',
    peekMode: 'alt-hover',
    globalKeywords: [' Daury ', 'daury', '', 'Acme']
  });
  assert.equal(clean.theme, 'dark');
  assert.equal(clean.autoBlurOnLoad, true);
  assert.equal(clean.blurLevel, 'medium');
  assert.equal(clean.peekMode, 'key-select');
  assert.equal(clean.peekKey, 'Alt');
  assert.deepEqual(clean.shortcuts, { picker: 'Alt+Shift+D', panic: 'Alt+Shift+P' });
  assert.deepEqual(clean.globalKeywords, ['Daury', 'Acme']);
  assert.equal(clean.detectors.emails, true);
  assert.equal(clean.detectors.cards, true);
  assert.equal(clean.detectors.tokens, true);
});

// 7b. Security: storage sanitization blocks prototype pollution, CSS-injecting selectors, and oversized inputs
test('mergeWithDefaults sanitizes imported JSON against prototype pollution and CSS injection', () => {
  const malicious = JSON.parse(
    '{"__proto__":{"polluted":true},"sites":{"__proto__":{"blurImages":true},"example.com":{"blurImages":false,"elements":[{"selector":"body { display:none }"},{"selector":"#ok-id","text":"secret","rememberText":true}]}}}'
  );
  const clean = storage.mergeWithDefaults(malicious);
  assert.equal(({}).polluted, undefined);
  assert.equal(Object.prototype.hasOwnProperty.call(clean.sites, '__proto__'), false);
  assert.equal(clean.sites['example.com'].elements.length, 1);
  assert.equal(clean.sites['example.com'].elements[0].selector, '#ok-id');
});

// 8. Custom layout-safe shortcut helpers
test('shortcut helpers normalize and match KeyboardEvent codes across layouts', () => {
  assert.equal(Difuserlo.normalizeShortcut('shift + ctrl + b'), 'Ctrl+Shift+B');
  assert.equal(Difuserlo.normalizeShortcut('f8'), 'F8');
  assert.equal(Difuserlo.normalizeShortcut('plain'), '');
  assert.equal(
    Difuserlo.eventToShortcut({ ctrlKey: true, shiftKey: true, altKey: false, metaKey: false, code: 'KeyB', key: 'B' }),
    'Ctrl+Shift+B'
  );
  // Spanish/macOS layout where Alt+Shift+D produces a special character in e.key, code still matches!
  assert.equal(
    Difuserlo.matchesShortcut(
      { ctrlKey: false, shiftKey: true, altKey: true, metaKey: false, code: 'KeyD', key: 'Î' },
      'Alt+Shift+D'
    ),
    true
  );
});

console.log(`\nAll ${passed} unit tests passed!`);
