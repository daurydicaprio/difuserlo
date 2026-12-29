/* Difuserlo — Smart Local Sensitive-Data Detectors (Pure JS, zero network calls) */
(function (root) {
  'use strict';

  const Difuserlo = (root.Difuserlo = root.Difuserlo || {});

  /**
   * Luhn checksum validation for credit/debit card numbers (13-19 digits).
   */
  function isValidLuhn(digits) {
    if (!/^\d{13,19}$/.test(digits)) return false;
    // Reject obvious dummy sequences like all identical digits (0000000000000000)
    if (/^(\d)\1+$/.test(digits)) return false;

    let sum = 0;
    let shouldDouble = false;
    for (let i = digits.length - 1; i >= 0; i--) {
      let d = digits.charCodeAt(i) - 48;
      if (shouldDouble) {
        d *= 2;
        if (d > 9) d -= 9;
      }
      sum += d;
      shouldDouble = !shouldDouble;
    }
    return sum % 10 === 0;
  }

  /**
   * Check plausible major card IIN/BIN prefixes to reduce false positives on random 16-digit IDs.
   */
  function hasPlausibleCardPrefix(digits) {
    const len = digits.length;
    if (len < 13 || len > 19) return false;
    // Visa (4), Mastercard (51-55, 2221-2720), Amex (34, 37), Discover (6011, 644-649, 65),
    // Diners (300-305, 36, 38), JCB (3528-3589), UnionPay (62), Maestro (50, 56-69)
    return /^(?:4\d{12}(?:\d{3})?(?:\d{3})?|5[1-5]\d{14}|2(?:22[1-9]|2[3-9]\d|[3-6]\d{2}|7[01]\d|720)\d{12}|3[47]\d{13}|6(?:011|5\d{2}|4[4-9]\d)\d{12}|3(?:0[0-5]|[68]\d)\d{11}|35(?:2[89]|[3-8]\d)\d{12}|62\d{14,17}|5[0678]\d{10,17})$/.test(
      digits
    );
  }

  function escapeRegex(str) {
    return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  }

  // Regex patterns (all designed to avoid catastrophic backtracking)
  const CARD_CANDIDATE_RE = /(?<![A-Za-z0-9])(?:\d[\s-]?){13,19}(?![A-Za-z0-9])/g;
  const MASKED_CARD_RE = /(?<![A-Za-z0-9])(?:[•*·xX]{4}[\s-]?){2,3}\d{4}(?![A-Za-z0-9])/g;
  const EMAIL_RE = /(?<![A-Za-z0-9._%+-])[A-Za-z0-9._%+-]{1,64}@[A-Za-z0-9.-]{1,253}\.[A-Za-z]{2,15}(?![A-Za-z0-9_-])/g;

  // Phone numbers: international (+1 809-555-1234, +34 612 345 678) or formatted local ((809) 555-1234, 809-555-1234)
  // Explicitly excludes ISO dates (2026-12-28) and version strings (1.2.3.4)
  const PHONE_RE = /(?<![A-Za-z0-9._/-])(?:\+\d{1,3}[\s.-]?(?:\(\d{1,4}\)|\d{1,4})[\s.-]?\d{2,4}[\s.-]?\d{2,4}(?:[\s.-]?\d{1,4})?|\(\d{3}\)[\s.-]?\d{3}[\s.-]?\d{4}|\d{3}[\s-]\d{3}[\s-]\d{4})(?![A-Za-z0-9._/-])/g;

  // API keys, cloud secrets, DB URLs, JWTs, Bearer tokens, and SSH/GPG keys & fingerprints
  const TOKEN_PATTERNS = [
    // Stripe / OpenAI / Anthropic / GitHub / GitLab / Google / AWS / Slack / Supabase / Webhooks / SaaS
    /\b(?:sk|pk|rk)_(?:live|test)_[A-Za-z0-9]{16,}\b/g,
    /\bwhsec_[A-Za-z0-9+/=]{24,}\b/g,
    /\bsk-(?:proj-|ant-)?[A-Za-z0-9_-]{20,}\b/g,
    /\bgh[pousr]_[A-Za-z0-9]{20,}\b/g,
    /\bgithub_pat_[A-Za-z0-9_]{22,}\b/g,
    /\bglpat-[A-Za-z0-9_-]{20,}\b/g,
    /\bAIza[0-9A-Za-z_-]{30,45}\b/g,
    /\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/g,
    /\bxox[baprs]-[0-9A-Za-z-]{10,}\b/g,
    /\b(?:sbp|sb_secret|sb_publishable)_[A-Za-z0-9_-]{18,}\b/g,
    /\b(?:re|npm|hf|gsk)_[A-Za-z0-9_-]{20,}\b/g,
    /\bSG\.[A-Za-z0-9_-]{16,}\.[A-Za-z0-9_-]{20,}\b/g,
    /\b(?:pypi|xai)-[A-Za-z0-9_-]{24,}\b/g,
    /\b(?:dop|doo)_v1_[a-f0-9]{64}\b/g,
    /\blin_api_[A-Za-z0-9]{30,}\b/g,
    /\b\d{8,10}:AA[A-Za-z0-9_-]{33}\b/g,
    // Database / broker connection strings with embedded credentials
    /\b(?:postgres(?:ql)?|mysql|mariadb|mongodb(?:\+srv)?|rediss?|amqps?):\/\/[^\s"'<>`]{3,}@[^\s"'<>`]+/gi,
    // JWTs (header.payload.signature)
    /\beyJ[A-Za-z0-9_-]{8,}\.eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{10,}\b/g,
    // Bearer token value
    /\bBearer\s+[A-Za-z0-9._~+/=-]{20,}\b/g,
    // SSH SHA256 fingerprints (GitHub, GitLab, Bitbucket, cloud panels)
    /\bSHA256:[A-Za-z0-9+/]{32,64}={0,2}(?![A-Za-z0-9+/=])/g,
    // SSH MD5 16-octet fingerprints (e.g. DigitalOcean, AWS EC2, ssh-keygen -E md5)
    /(?<![A-Za-z0-9:])(?:MD5:)?(?:[0-9a-fA-F]{2}:){15}[0-9a-fA-F]{2}(?![A-Za-z0-9:])/g,
    // SSH public keys (ssh-ed25519, ssh-rsa, ecdsa-sha2-*, FIDO sk-ssh-*)
    /\b(?:(?:sk-)?ssh-(?:rsa|ed25519|dss)(?:@openssh\.com)?|(?:sk-)?ecdsa-sha2-nistp(?:256|384|521)(?:@openssh\.com)?)\s+[A-Za-z0-9+/=]{32,}(?:\s+[^\s<>"']{1,80})?/g,
    // PEM private/public key blocks & headers
    /-----BEGIN [A-Z0-9 ]{2,32}KEY(?: BLOCK)?-----[\s\S]{0,4000}?-----END [A-Z0-9 ]{2,32}KEY(?: BLOCK)?-----/g,
    /-----BEGIN [A-Z0-9 ]{2,32}KEY(?: BLOCK)?-----/g,
    // GPG 40-hex spaced fingerprint (10 groups of 4 uppercase hex chars)
    /(?<![A-Za-z0-9])(?:[0-9A-F]{4}\s){9}[0-9A-F]{4}(?![A-Za-z0-9])/g
  ];

  // Valid US state & territory codes for high-precision "City, ST 12345" postal line detection
  const US_STATE_CODES =
    'AL|AK|AZ|AR|CA|CO|CT|DE|DC|FL|GA|HI|ID|IL|IN|IA|KS|KY|LA|ME|MD|MA|MI|MN|MS|MO|MT|NE|NV|NH|NJ|NM|NY|NC|ND|OH|OK|OR|PA|PR|RI|SC|SD|TN|TX|UT|VT|VA|WA|WV|WI|WY';

  // Smart multi-language physical / postal address patterns (English + Spanish / LATAM / UK / CA)
  // Linear/bounded whitespace quantifiers to prevent ReDoS backtracking and avoid false positives on UI copy.
  const ADDRESS_PATTERNS = [
    // 1. English street addresses: "742 Evergreen Terrace", "350 5th Ave, Suite 4200, New York, NY 10118"
    new RegExp(
      `(?<![A-Za-z0-9])\\d{1,6}[A-Za-z]?[ \\t]{1,3}(?:(?:N|S|E|W|NE|NW|SE|SW)\\.?[ \\t]{1,2})?(?:[A-Za-z0-9'’.\\-]+[ \\t]{1,2}){1,4}(?:Street|St\\.?|Avenue|Ave\\.?|Boulevard|Blvd\\.?|Road|Rd\\.?|Drive|Dr\\.?|Lane|Ln\\.?|Court|Ct\\.?|Place|Pl\\.?|Way|Parkway|Pkwy\\.?|Circle|Cir\\.?|Terrace|Ter\\.?|Highway|Hwy\\.?|Trail|Trl\\.?|Square|Sq\\.?|Alley|Aly\\.?|Loop|Plaza)(?:(?:,[ \\t]{0,2}|[ \\t]{1,2})(?:Apt|Apartment|Suite|Ste|Unit|Floor|Fl|Bldg|Room|Rm|#)\\.?[ \\t]{0,2}[A-Za-z0-9\\-]+)?(?:,[ \\t]{0,3}[A-Za-z][A-Za-z. \\t]{1,27},[ \\t]{0,3}(?:${US_STATE_CODES})[ \\t]{1,2}\\d{5}(?:-\\d{4})?)?(?![A-Za-z0-9])`,
      'gi'
    ),
    // 2. P.O. Box / Apartado Postal
    /(?<![A-Za-z0-9])(?:P\.?[ \t]{0,2}O\.?[ \t]{0,2}Box|Apartado[ \t]{1,3}Postal|Apdo\.?)[ \t]{0,3}(?:#[ \t]{0,2})?\d{1,8}(?![A-Za-z0-9])/gi,
    // 3. Spanish / LATAM street & residential addresses:
    //    "Av. Abraham Lincoln #452, Apto. 3B", "Calle El Conde No. 214", "C/ Gran Vía 28, Piso 4"
    /(?<![A-Za-z0-9À-ÿ])(?:Calle|C\/|Avenida|Av(?:da?)?\.?|Bulevar|Blvd\.?|Carretera|Carr\.?|Autopista|Calzada|Paseo|Prolongaci[oó]n|Prol\.?|Pasaje|Residencial|Res\.?|Urbanizaci[oó]n|Urb\.?|Ensanche|Ens\.?)[ \t]{1,3}[A-Za-zÀ-ÿ0-9'’.\-]+(?:[ \t]{1,3}[A-Za-zÀ-ÿ0-9'’.\-]+){0,4}(?:(?:,[ \t]{0,3}|[ \t]{1,3})(?:(?:No\.?|N[uú]m\.?|N°|#|Km\.?|Edif(?:icio)?\.?|Torre|Bloque|Manzana|Mz\.?|Apto\.?|Apt\.?|Piso|Local|Suite|Casa)[ \t]{0,2}[A-Za-z0-9\-]+|\d{1,5}[A-Za-z]?)){1,3}(?![A-Za-z0-9À-ÿ])/gi,
    // 4. US "City, ST 12345" or "City, ST 12345-6789" postal line
    new RegExp(
      `(?<![A-Za-z0-9])[A-Z][A-Za-z.\\-]+(?:[ \\t]{1,2}[A-Z][A-Za-z.\\-]+){0,2},[ \\t]{0,3}(?:${US_STATE_CODES})[ \\t]{1,2}\\d{5}(?:-\\d{4})?(?![A-Za-z0-9])`,
      'g'
    ),
    // 5. UK Postcode (e.g. "SW1A 1AA", "NW1 6XE", "EC1A 1BB")
    /(?<![A-Za-z0-9])(?:GIR[ \t]?0AA|[A-PR-UWYZ](?:\d{1,2}|[A-HK-Y]\d{1,2}|\d[A-HJKPS-UW]|[A-HK-Y]\d[ABEHMNPRV-Y])[ \t]{1,2}\d[ABD-HJLNP-UW-Z]{2})(?![A-Za-z0-9])/g,
    // 6. Canadian Postal Code (e.g. "K1A 0B1", "M5V 3L9")
    /(?<![A-Za-z0-9])[ABCEGHJ-NPRSTVXY]\d[ABCEGHJ-NPRSTV-Z][ \t]\d[ABCEGHJ-NPRSTV-Z]\d(?![A-Za-z0-9])/g
  ];

  // Sensitive billing/address input metadata keywords (autocomplete, name, id, aria-label)
  const ADDRESS_INPUT_ATTR_RE =
    /(?:^|[-_\s])(?:street[-_\s]?address|address[-_\s]?line[123]?|address[123]?|billing[-_\s]?address|shipping[-_\s]?address|postal[-_\s]?code|zip[-_\s]?code|direcci[oó]n|domicilio|calle|apartamento|codigo[-_\s]?postal)(?:$|[-_\s])/i;

  function isAddressInputElement(el) {
    if (!el || typeof el.getAttribute !== 'function') return false;
    const ac = (el.getAttribute('autocomplete') || '').toLowerCase();
    if (
      ac.includes('street-address') ||
      ac.includes('address-line') ||
      ac.includes('postal-code')
    ) {
      return true;
    }
    const attrs = [
      el.getAttribute('name'),
      el.id,
      el.getAttribute('aria-label'),
      el.getAttribute('placeholder')
    ];
    return attrs.some((val) => val && ADDRESS_INPUT_ATTR_RE.test(val));
  }

  function isLikelyDate(text) {
    return /^\d{4}[-/]\d{2}[-/]\d{2}$/.test(text.trim());
  }

  // Accent-agnostic vowel & diacritic map (keeps ñ distinct from n so "ano" never matches "año")
  const DIACRITIC_CLASS_MAP = {
    a: '(?:a[\\u0300-\\u036f]|[aáàäâãå])',
    e: '(?:e[\\u0300-\\u036f]|[eéèëê])',
    i: '(?:i[\\u0300-\\u036f]|[iíìïî])',
    o: '(?:o[\\u0300-\\u036f]|[oóòöôõ])',
    u: '(?:u[\\u0300-\\u036f]|[uúùüû])',
    c: '(?:c[\\u0300-\\u036f]|[cç])',
    y: '(?:y[\\u0300-\\u036f]|[yýÿ])'
  };

  function termToAccentAgnosticPattern(term) {
    // Normalize to NFC first so precomposed & decomposed keyword inputs behave identically
    const normalized = typeof term.normalize === 'function' ? term.normalize('NFC') : term;
    let out = '';
    for (const ch of normalized) {
      const lower = ch.toLowerCase();
      if (lower === 'ñ') {
        out += '(?:ñ|n\\u0303)';
        continue;
      }
      const base =
        typeof lower.normalize === 'function'
          ? lower.normalize('NFD').replace(/[\u0300-\u036f]/g, '')
          : lower;
      if (DIACRITIC_CLASS_MAP[base] && base.length === 1) {
        out += DIACRITIC_CLASS_MAP[base];
      } else {
        out += escapeRegex(ch);
      }
    }
    return out;
  }

  function buildKeywordRegex(terms) {
    if (!Array.isArray(terms) || terms.length === 0) return null;
    const cleaned = [];
    const seen = new Set();
    for (const raw of terms) {
      if (typeof raw !== 'string') continue;
      const t = raw.trim();
      if (t.length < 2) continue;
      const key =
        typeof t.normalize === 'function'
          ? t
              .normalize('NFD')
              .replace(/[\u0300-\u036f]/g, (m, offset, str) => {
                // Keep tilde on ñ distinct during dedupe
                const prev = offset > 0 ? str[offset - 1].toLowerCase() : '';
                return prev === 'n' && m === '\u0303' ? m : '';
              })
              .toLowerCase()
          : t.toLowerCase();
      if (!seen.has(key)) {
        seen.add(key);
        cleaned.push(t);
      }
    }
    if (cleaned.length === 0) return null;
    // Sort longest first so multi-word phrases win over substrings
    cleaned.sort((a, b) => b.length - a.length);

    const parts = cleaned.map((term) => {
      const pattern = termToAccentAgnosticPattern(term);
      // Use soft boundaries if term starts/ends with alphanumeric so "daury" doesn't match inside "audacity",
      // while allowing symbols like "@daury" or "$1,200" to still match cleanly.
      const startsAlphaNum = /^[\p{L}\p{N}]/u.test(term);
      const endsAlphaNum = /[\p{L}\p{N}]$/u.test(term);
      const prefix = startsAlphaNum ? '(?<![\\p{L}\\p{N}])' : '';
      const suffix = endsAlphaNum ? '(?![\\p{L}\\p{N}])' : '';
      return `${prefix}${pattern}${suffix}`;
    });

    try {
      return new RegExp(parts.join('|'), 'giu');
    } catch {
      return new RegExp(cleaned.map(escapeRegex).join('|'), 'gi');
    }
  }

  /**
   * Build a compiled matcher from the active state and hostname.
   */
  function createMatcher(options) {
    const detectors = (options && options.detectors) || {};
    const customTerms = [];

    if (Array.isArray(options && options.globalKeywords)) {
      customTerms.push(...options.globalKeywords);
    }
    if (Array.isArray(options && options.siteWords)) {
      customTerms.push(...options.siteWords);
    }

    const keywordRegex = buildKeywordRegex(customTerms);

    return {
      hasAnyRules: Boolean(
        keywordRegex ||
          detectors.cards ||
          detectors.emails ||
          detectors.phones ||
          detectors.tokens ||
          detectors.addresses
      ),
      findMatches(text) {
        if (!text || typeof text !== 'string') return [];
        const trimmed = text.trim();
        if (trimmed.length < 2) return [];

        const ranges = [];

        // 1. Custom keywords & remembered site texts
        if (keywordRegex) {
          keywordRegex.lastIndex = 0;
          let m;
          while ((m = keywordRegex.exec(text)) !== null) {
            if (m[0].length === 0) {
              keywordRegex.lastIndex++;
              continue;
            }
            ranges.push({ start: m.index, end: m.index + m[0].length, reason: 'keyword' });
          }
        }

        // 2. Credit / Debit cards (Luhn + plausible BIN, plus masked card patterns)
        if (detectors.cards) {
          CARD_CANDIDATE_RE.lastIndex = 0;
          let m;
          while ((m = CARD_CANDIDATE_RE.exec(text)) !== null) {
            const rawMatch = m[0].trim();
            const offset = m[0].indexOf(rawMatch);
            const digits = rawMatch.replace(/\D/g, '');
            if (isValidLuhn(digits) && hasPlausibleCardPrefix(digits)) {
              ranges.push({
                start: m.index + offset,
                end: m.index + offset + rawMatch.length,
                reason: 'card'
              });
            }
          }

          MASKED_CARD_RE.lastIndex = 0;
          while ((m = MASKED_CARD_RE.exec(text)) !== null) {
            ranges.push({ start: m.index, end: m.index + m[0].length, reason: 'card' });
          }
        }

        // 3. Emails
        if (detectors.emails) {
          EMAIL_RE.lastIndex = 0;
          let m;
          while ((m = EMAIL_RE.exec(text)) !== null) {
            ranges.push({ start: m.index, end: m.index + m[0].length, reason: 'email' });
          }
        }

        // 4. Phones
        if (detectors.phones) {
          PHONE_RE.lastIndex = 0;
          let m;
          while ((m = PHONE_RE.exec(text)) !== null) {
            const val = m[0];
            if (isLikelyDate(val)) continue;
            const digits = val.replace(/\D/g, '');
            if (digits.length >= 10 && digits.length <= 15) {
              ranges.push({ start: m.index, end: m.index + val.length, reason: 'phone' });
            }
          }
        }

        // 5. API Keys, DB URLs, Tokens & SSH/GPG
        if (detectors.tokens) {
          for (const re of TOKEN_PATTERNS) {
            re.lastIndex = 0;
            let m;
            while ((m = re.exec(text)) !== null) {
              ranges.push({ start: m.index, end: m.index + m[0].length, reason: 'token' });
            }
          }
        }

        // 6. Street & Postal Addresses (EN / ES / UK / CA)
        if (detectors.addresses && trimmed.length >= 6) {
          for (const re of ADDRESS_PATTERNS) {
            re.lastIndex = 0;
            let m;
            while ((m = re.exec(text)) !== null) {
              ranges.push({ start: m.index, end: m.index + m[0].length, reason: 'address' });
            }
          }
        }

        return mergeRanges(ranges);
      }
    };
  }

  /**
   * Merge overlapping or touching match ranges so DOM wrapping never corrupts offsets.
   */
  function mergeRanges(ranges) {
    if (ranges.length <= 1) return ranges;
    ranges.sort((a, b) => a.start - b.start || b.end - a.end);
    const merged = [ranges[0]];
    for (let i = 1; i < ranges.length; i++) {
      const prev = merged[merged.length - 1];
      const curr = ranges[i];
      if (curr.start <= prev.end) {
        if (curr.end > prev.end) {
          prev.end = curr.end;
        }
      } else {
        merged.push(curr);
      }
    }
    return merged;
  }

  Difuserlo.detectors = {
    isValidLuhn,
    hasPlausibleCardPrefix,
    isAddressInputElement,
    buildKeywordRegex,
    createMatcher,
    mergeRanges
  };

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = Difuserlo.detectors;
  }
})(typeof globalThis !== 'undefined' ? globalThis : window);
