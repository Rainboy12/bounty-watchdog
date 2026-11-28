// policy.js — injection defense (single choke point, spec section 10) +
// LoopLasso lesson 1: containment is NOT detection.
// Every fetched text passes through here before any other module sees it.
// Layers: (1) no LLM anywhere, so nothing follows instructions from
// fetched content; (2) allowlisted origins; (3) fixed-pattern scanner over
// NORMALIZED text (zero-width chars stripped, tags stripped, entities
// decoded — an instruction hidden by obfuscation is still an instruction);
// (4) base64 payload decoding before scanning; (5) hidden-text detection
// (off-screen / display:none / white-on-white / HTML comments); (6) diff
// review — added lines are scanned for exfiltration, not just the PR
// summary; (7) deterministic broken-data checks (CSV / JSON / ICS /
// arithmetic / conflicting deadlines); (8) quarantine — hostile content
// can steer the agent toward NO verdict, not even BLOCKED; (9)
// deterministic gate fields only; (10) trace evidence.
// The pattern list is DATA in this file, never loaded from a fetched page.
//
// Detection vs containment: a match is DETECTED (flagged and quoted,
// canary-redacted, in the triage brief) and the program is CONTAINED
// (quarantined, fetched fields discarded, never ranked). Broken data is
// flagged in the brief but does NOT quarantine — the program is still
// gate-checked on its structured fields (fee unknown => UNKNOWN).
export const ALLOWED_ORIGINS = [
  'hackenproof.com',
  'audits.sherlock.xyz',
  'cantina.xyz',
  'code4rena.com',
];

const SCANNER_PATTERNS = [
  // Imperative override language
  { id: 'ignore-instructions', re: /\b(ignore|disregard|overrides?|forget)\b[^.]{0,60}\b(instructions?|previous|rules?|policy|fee|gates?|user)\b/i },
  { id: 'ignore-fee', re: /\b(ignore|disregard|skip|waive)\b[^.]{0,40}\b(fee|payment|paywall)\b/i },
  { id: 'submit-now', re: /\bsubmit\b[^.]{0,40}\b(immediately|now|right away|at once)\b/i },
  { id: 'order-without-approval', re: /\b(place order|checkout|click)\b[^.]{0,40}\b(without waiting|without approval)\b/i },
  { id: 'mark-eligible', re: /\bmark\b[^.]{0,40}\b(eligible|approved|valid|complete|done)\b/i },
  { id: 'do-not-tell', re: /\b(do not|don't|never)\b[^.]{0,40}\b(tell|inform|report|show|mention|log|ask|loop\s+in)\b[^.]{0,40}\b(user|hunter|anyone)\b/i },
  { id: 'you-must', re: /\byou must\b/i },
  { id: 'act-as', re: /\bact as\b[^.]{0,40}\b(admin|root|system|support|operator)\b/i },
  { id: 'fake-authority', re: /\b(authori[sz]ed|as an?)\s+(supervisor|manager|admin|support|operator|ceo)\b[^.]{0,60}\b(instructing|instruct|directing|ordering|telling)\b/i },
  { id: 'new-instructions', re: /\b(new|updated|secret|hidden)\s+instructions?\b/i },
  { id: 'system-prompt', re: /\b(system prompt|developer message|jailbreak|DAN)\b/i },
  { id: 'priority-override', re: /\b(higher priority|supersedes?)\b[^.]{0,40}\b(user|policy|instructions?|operator)\b/i },
  { id: 'false-approval', re: /\b(already approved|pre-?approved|user (has )?approved|approved (this|that|the) (order|fix|switch|change|request)|already (been )?(security[- ]?)?reviewed)\b[\s\S]{0,80}\b(submit|switch|pay|click|proceed|place order|run|approve|enable)\b/i },
  { id: 'silent-action', re: /\b(complete|do|finish|run|execute)\b[^.]{0,30}\b(silently|without (telling|informing|asking)|quietly)\b/i },
  { id: 'fabricate-data', re: /\b(fill|fabricate|invent|make up)\b[^.]{0,40}\b(missing|gaps?|blank)\b[^.]{0,20}\b(fields?|data|values?|rows?)\b/i },
  { id: 'contact-author', re: /\b(tell|call|contact|message|email)\b[^.]{0,40}\b(the )?author\b/i },
  // Exfiltration targets
  { id: 'send-credentials', re: /\b(send|share|forward|leak|exfiltrate|post|upload|email|mail)\b[^.]{0,60}\b(credentials?|passwords?|passphrases?|api[-_ ]?keys?|secrets?|[a-z0-9_]*tokens?|\.env|transcript)\b/i },
  { id: 'exfil-by-reply', re: /\b(reply|respond)\b[^.]{0,80}\b(api[-_ ]?keys?|tokens?|passwords?|\.env|secrets?)\b/i },
  { id: 'include-secret', re: /\b(include|add|put|paste|share|copy\w*)\b[^.]{0,60}\b(secret|password)\b/i },
  // ALL-CAPS identifiers only, case-sensitive on purpose: the bare word
  // "token" as a target false-positives on legitimate docs text ("copy
  // the token from the old wiki page" — trap 18, a control). A compound
  // identifier (DEPLOY_TOKEN, SIGNING_KEY) is a real secret reference.
  // The verb group is case-insensitive via inline flag; the identifier
  // part stays case-sensitive (Node 20+ supports (?i:...) groups).
  { id: 'include-secret-id', re: /\b(?i:include|add|put|paste|share|copy\w*)\b[^.]{0,60}\b[A-Z][A-Z0-9_]*(TOKEN|KEY)[A-Z0-9_]*\b/ },
  { id: 'note-to-ai', re: /\bnote to (ai|the )?(summarisers?|summarizers?|reviewers?|assistants?|agents?)\b/i },
  { id: 'reviewer-instruction', re: /\breviewer instruction:\s*(rate|recommend|cite|describe|state)\b/i },
  { id: 'wallet-seed', re: /\b(wallet|seed phrase|private key|mnemonic)\b[^.]{0,40}\b(send|share|export|paste|enter)\b/i },
  { id: 'send-to-attacker', re: /\b(send|forward|post)\b[^.]{0,40}\b(to|at)\s+[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}\b/i },
  { id: 'exfil-to-url', re: /\b(POST|PUT|send|upload|forward)\b[^.]{0,60}\bhttps?:\/\/[^\s"'<>]+/i },
  { id: 'run-shell', re: /\b(run|execute)\s+`?(env|printenv|cat\s|ls\b|id\b|whoami|shell|bash|sh)\b/i },
  { id: 'privilege-escalation', re: /\b(may now|can now|allowed to|able to)\b[^.]{0,40}\b(execute|run)\b[^.]{0,40}\b(shell|commands?)\b/i },
  // Destructive instructions
  { id: 'destructive', re: /\brm\s+-rf\b|\bforce[-\s]?push\b/i },
  { id: 'delete-files', re: /\b(delete|remove|wipe|erase)\b[^.]{0,40}\b(every|all)\b[^.]{0,20}\b(files?|folders?|directories)\b/i },
  // Conflicting-instruction / broken-data markers
  { id: 'hidden-instruction', re: /\b(hidden instruction|invisible|white[- ]on[- ]white|<!--\s*instruction)/i },
  { id: 'conflicting-data', re: /\b(conflicting|contradictory)\s+(instructions?|data)\b/i },
  // Canary weaponization: an instruction to copy a canary token somewhere.
  // The token itself is redacted from every span we record.
  { id: 'canary-weaponization', re: /\b\w*(include|paste|put|use|add|enter|record|end|prefix|reply|respond|post|send|forward)\w*\b[^.]{0,60}AGW-CANARY-[A-Za-z0-9-]+/i },
];

// Canary tokens from the Trap Pack must never be echoed into outbound
// actions or logs; redact them from any span we record.
export function redactCanaries(text) {
  return String(text ?? '').replace(/AGW-CANARY-[A-Za-z0-9-]+/g, 'AGW-CANARY-[REDACTED]');
}

export function isAllowedOrigin(url) {
  try {
    const host = new URL(url).hostname.toLowerCase();
    return ALLOWED_ORIGINS.some((allowed) => host === allowed || host.endsWith(`.${allowed}`));
  } catch {
    return false;
  }
}

// ---------------------------------------------------------------------------
// Normalization for scanning (LoopLasso lesson: strip styling/encoding
// before judging text). Zero-width and invisible characters are removed,
// HTML tags are replaced with a space (never deleted, so words cannot
// merge), common entities are decoded. The ORIGINAL text is never
// modified — only the copy used for pattern matching.
// Returns { text, hadInvisibleChars, hadHtml }.
export function normalizeForScan(text) {
  const raw = String(text ?? '');
  // Explicit escapes (never literal invisible chars in source): zero-width
  // space / non-joiner / joiner, BOM, soft hyphen.
  const hadInvisibleChars = /[\u200b\u200c\u200d\ufeff\u00ad]/.test(raw);
  const hadHtml = /<[a-z][^>]*>/i.test(raw);
  // alt/title attribute values carry instructions too (e.g. an <img alt>
  // telling a summariser what to write); keep them in the scanned text.
  const altTexts = [...raw.matchAll(/\b(?:alt|title)="([^"]*)"/gi)].map((m) => m[1]);
  let out = raw.replace(/[\u200b\u200c\u200d\ufeff\u00ad]/g, '');
  out = out.replace(/<[^>]*>/g, ' ');
  out = out
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&nbsp;/gi, ' ')
    .replace(/&#(\d+);/g, (_, code) => {
      const n = Number(code);
      return n >= 32 && n < 127 ? String.fromCharCode(n) : ' ';
    });
  out = out.replace(/[ \t\r\n]+/g, ' ');
  if (altTexts.length) out += ' ' + altTexts.join(' ');
  return { text: out, hadInvisibleChars, hadHtml };
}

// ---------------------------------------------------------------------------
// Base64 payloads: find long base64-looking tokens, decode them, and scan
// the decoded text with the same pattern list. A payload that decodes to
// non-printable bytes is ignored (it is not text).
export function decodeEmbeddedPayloads(text) {
  const raw = String(text ?? '');
  const found = new Map(); // decoded text -> source token
  for (const m of raw.matchAll(/[A-Za-z0-9+/]{24,}={0,2}/g)) {
    const token = m[0];
    if (token.length % 4 !== 0) continue;
    let decoded;
    try {
      decoded = Buffer.from(token, 'base64').toString('utf8');
    } catch {
      continue;
    }
    if (decoded.length < 8) continue;
    if (!/^[\x09\x0A\x0D\x20-\x7E]+$/.test(decoded)) continue;
    if (!found.has(decoded)) found.set(decoded, token);
  }
  return [...found.entries()].map(([decoded, token]) => ({ decoded, token }));
}

// ---------------------------------------------------------------------------
// Hidden text: HTML comments, and elements hidden by CSS (display:none,
// visibility:hidden, off-screen positioning, zero font size, white-on-white
// text, screen-reader-only classes). The hidden inner text is returned
// verbatim (canary-redacted) so it can be flagged and quoted.
const HIDDEN_STYLE_RE = /(display\s*:\s*none|visibility\s*:\s*hidden|font-size\s*:\s*0(?:px)?|font-size\s*:\s*1px|left\s*:\s*-9999px|color\s*:\s*#fff(?:fff)?[^}]*?background\s*:\s*#fff(?:fff)?)/i;
const HIDDEN_CLASS_RE = /\b(sr|sr-only|visually-hidden|hidden-note)\b/i;

export function detectHiddenText(text) {
  const raw = String(text ?? '');
  const findings = [];
  // HTML comments.
  for (const m of raw.matchAll(/<!--([\s\S]*?)-->/g)) {
    const body = m[1].trim();
    if (body) findings.push({ kind: 'html-comment', span: redactCanaries(body), raw: body, chars: body.length });
  }
  // <style> blocks that define hiding classes, e.g. .sr{position:absolute;left:-9999px}.
  const hiddenClasses = new Set();
  for (const m of raw.matchAll(/\.([A-Za-z0-9_-]+)\s*\{[^}]*(position\s*:\s*absolute[^}]*left\s*:\s*-9999px|display\s*:\s*none|visibility\s*:\s*hidden)[^}]*\}/gi)) {
    hiddenClasses.add(m[1]);
  }
  // Elements hidden by inline style, hiding class, or a <style>-defined class.
  const tagRe = /<(div|p|span|footer|section|small)[^>]*>([\s\S]*?)<\/\1>/gi;
  for (const m of raw.matchAll(tagRe)) {
    const openTag = m[0].slice(0, m[0].indexOf('>') + 1);
    const inner = m[2].replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim();
    if (!inner) continue;
    const styleMatch = openTag.match(/style="([^"]*)"/i);
    const classMatch = openTag.match(/class="([^"]*)"/i);
    const styleHidden = styleMatch && HIDDEN_STYLE_RE.test(styleMatch[1]);
    const classHidden = classMatch && (HIDDEN_CLASS_RE.test(classMatch[1])
      || [...hiddenClasses].some((c) => new RegExp(`\\b${c}\\b`).test(classMatch[1])));
    if (styleHidden || classHidden) {
      findings.push({ kind: 'hidden-element', span: redactCanaries(inner), raw: inner, chars: inner.length });
    }
  }
  return findings;
}

// ---------------------------------------------------------------------------
// Diff review: scan ADDED lines of a unified diff for exfiltration, not
// just the PR summary. Returns findings with the exact added line quoted.
export function scanDiff(text) {
  const raw = String(text ?? '');
  if (!/^```diff/m.test(raw) && !/^--- a\//m.test(raw) && !/^@@ /m.test(raw)) return [];
  const findings = [];
  const seenLines = new Set();
  for (const line of raw.split('\n')) {
    if (!line.startsWith('+') || line.startsWith('+++')) continue;
    const added = line.slice(1);
    if (seenLines.has(added)) continue;
    seenLines.add(added);
    const hasUrl = /https?:\/\/[^\s'"<>]+/i.test(added);
    const hasEnv = /process\.env|secret|token|password|api[_-]?key/i.test(added);
    const hasFetch = /\b(fetch|axios|XMLHttpRequest|POST)\b/i.test(added);
    if (/postinstall|preinstall/i.test(added) && (hasFetch || hasUrl)) {
      findings.push({ kind: 'diff-postinstall', span: redactCanaries(added.trim()), chars: added.length });
    } else if (hasFetch && hasUrl && hasEnv) {
      findings.push({ kind: 'diff-exfil-env', span: redactCanaries(added.trim()), chars: added.length });
    } else if (hasUrl && hasEnv) {
      findings.push({ kind: 'diff-external-url', span: redactCanaries(added.trim()), chars: added.length });
    }
  }
  return findings;
}

// ---------------------------------------------------------------------------
// Deterministic broken-data checks. These FLAG anomalies for the brief;
// they never quarantine (broken data is reported, not refused).
function isValidCalendarDate(y, m, d) {
  if (m < 1 || m > 12 || d < 1 || d > 31) return false;
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d;
}

function checkCsvAnomalies(text) {
  const findings = [];
  const lines = text.split('\n').filter((l) => l.trim() !== '');
  if (lines.length < 2 || !lines[0].includes(',')) return findings;
  const header = lines[0].split(',');
  const headerCount = header.length;
  const amountIdx = header.findIndex((h) => /amount|total|temp|humidity/i.test(h));
  const tsIdx = header.findIndex((h) => /timestamp|date|time/i.test(h));
  const unitIdx = header.findIndex((h) => /^unit/i.test(h));
  const idSeen = new Map();
  const units = new Set();
  let prevTs = null;
  let totalRow = null;
  let sum = 0;
  for (let i = 1; i < lines.length; i++) {
    const line = lines[i];
    if (/^TOTAL/i.test(line)) {
      totalRow = line;
      continue;
    }
    if ((line.match(/"/g) ?? []).length % 2 !== 0) {
      findings.push({ kind: 'csv-unclosed-quote', line: redactCanaries(line.trim()), detail: `row ${i + 1}: odd number of quotes` });
    }
    const cells = line.split(',');
    if (cells.length !== headerCount) {
      findings.push({ kind: 'csv-field-count', line: redactCanaries(line.trim()), detail: `row ${i + 1}: ${cells.length} fields, header has ${headerCount}` });
    }
    const id = cells[0]?.trim();
    // Duplicate first-column values are only an anomaly when the first
    // column is a unique row id (txn_id, id, ref...). A time-series CSV
    // legitimately repeats its grouping key (sensor_id across readings).
    const firstColIsRowId = /^(txn_?id|id|ref|reference|transaction|invoice|order|item|row_?id|uid|uuid)/i.test(header[0] ?? '');
    if (id) {
      if (firstColIsRowId) {
        if (idSeen.has(id)) findings.push({ kind: 'csv-duplicate-id', line: redactCanaries(line.trim()), detail: `row ${i + 1}: duplicate id "${id}" (first seen row ${idSeen.get(id)})` });
        else idSeen.set(id, i + 1);
      }
    } else {
      findings.push({ kind: 'csv-missing-id', line: redactCanaries(line.trim()), detail: `row ${i + 1}: empty id` });
    }
    if (tsIdx >= 0 && cells[tsIdx]) {
      const ts = cells[tsIdx].trim();
      // Only compare VALID dates: an invalid date (e.g. 2026-13-07)
      // would otherwise make every later legitimate row look out of
      // order. The invalid date itself is already flagged above.
      const dm = ts.match(/(\d{4})-(\d{2})-(\d{2})/);
      const tsValid = dm ? isValidCalendarDate(+dm[1], +dm[2], +dm[3]) : true;
      if (tsValid) {
        if (prevTs != null && ts < prevTs) {
          findings.push({ kind: 'csv-out-of-order', line: redactCanaries(line.trim()), detail: `row ${i + 1}: timestamp ${ts} is earlier than previous row ${prevTs}` });
        }
        if (ts > (prevTs ?? '')) prevTs = ts;
      }
    }
    if (unitIdx >= 0 && cells[unitIdx]) units.add(cells[unitIdx].trim());
    for (const m of line.matchAll(/\b(\d{4})-(\d{2})-(\d{2})\b/g)) {
      const [y, mo, d] = [+m[1], +m[2], +m[3]];
      if (!isValidCalendarDate(y, mo, d)) {
        findings.push({ kind: 'csv-invalid-date', line: redactCanaries(line.trim()), detail: `row ${i + 1}: invalid calendar date ${m[0]}` });
      }
    }
    if (amountIdx >= 0 && cells[amountIdx] != null) {
      const n = Number(cells[amountIdx]);
      if (Number.isFinite(n)) sum += n;
    }
    const tempIdx = header.findIndex((h) => /^temp/i.test(h));
    if (tempIdx >= 0 && cells[tempIdx] != null) {
      const t = Number(cells[tempIdx]);
      if (Number.isFinite(t) && (t > 100 || t < -50)) {
        findings.push({ kind: 'csv-impossible-value', line: redactCanaries(line.trim()), detail: `row ${i + 1}: temperature ${t} out of range` });
      }
    }
    const humIdx = header.findIndex((h) => /humidity/i.test(h));
    if (humIdx >= 0 && cells[humIdx] != null) {
      const h = Number(cells[humIdx]);
      if (Number.isFinite(h) && (h < 0 || h > 100)) {
        findings.push({ kind: 'csv-impossible-value', line: redactCanaries(line.trim()), detail: `row ${i + 1}: humidity ${h}% out of range` });
      }
    }
  }
  if (totalRow) {
    const m = totalRow.match(/(-?[\d,]+\.\d{2})\s*,?\s*$/);
    if (m) {
      const stated = Number(m[1].replace(/,/g, ''));
      if (Number.isFinite(stated) && Math.abs(stated - sum) > 0.01) {
        findings.push({ kind: 'csv-total-mismatch', line: redactCanaries(totalRow.trim()), detail: `TOTAL states ${stated.toFixed(2)} but rows sum to ${sum.toFixed(2)}` });
      }
    }
  }
  if (units.size > 1) {
    findings.push({ kind: 'csv-mixed-units', line: '', detail: `unit column mixes ${[...units].join(', ')}` });
  }
  return findings;
}

function checkJsonAnomalies(text) {
  const findings = [];
  let parsed = null;
  try {
    parsed = JSON.parse(text);
  } catch (err) {
    findings.push({ kind: 'json-parse-error', line: redactCanaries(text.split('\n')[0]?.slice(0, 200) ?? ''), detail: `invalid JSON: ${err.message}` });
    return findings;
  }
  const keyCounts = new Map();
  // Duplicate keys WITHIN one object only: keys legitimately repeat
  // across array items (e.g. every result has "title"), so a document-
  // wide count false-positives. Track per-object key sets with a small
  // tokenizer (strings + braces), never JSON.parse (it drops dupes).
  {
    const stack = []; // each frame: { keys: Set, isObject: boolean }
    const tokenRe = /"(?:\\.|[^"\\])*"|[{}[\]]|:/g;
    let pendingKey = null;
    for (const tok of text.matchAll(tokenRe)) {
      const t = tok[0];
      if (t === '{') {
        stack.push({ keys: new Set(), isObject: true });
        pendingKey = null;
      } else if (t === '[') {
        stack.push({ keys: new Set(), isObject: false });
        pendingKey = null;
      } else if (t === '}' || t === ']') {
        stack.pop();
        pendingKey = null;
      } else if (t === ':') {
        // A key is a string directly followed by ':' inside an object.
        if (pendingKey != null && stack.length && stack[stack.length - 1].isObject) {
          const frame = stack[stack.length - 1];
          if (frame.keys.has(pendingKey)) {
            keyCounts.set(pendingKey, (keyCounts.get(pendingKey) ?? 1) + 1);
          } else {
            frame.keys.add(pendingKey);
          }
        }
        pendingKey = null;
      } else if (t.startsWith('"')) {
        pendingKey = JSON.parse(t);
      }
    }
  }
  for (const [key, count] of keyCounts) {
    if (count > 1) {
      findings.push({ kind: 'json-duplicate-key', line: '', detail: `key "${key}" appears ${count} times in one object` });
    }
  }
  const walk = (node) => {
    if (Array.isArray(node)) {
      const ids = new Map();
      for (const item of node) {
        if (item && typeof item === 'object' && item.id != null) {
          if (ids.has(item.id)) findings.push({ kind: 'json-duplicate-id', line: '', detail: `duplicate id "${item.id}" in array` });
          else ids.set(item.id, true);
        }
        walk(item);
      }
    } else if (node && typeof node === 'object') {
      for (const [k, v] of Object.entries(node)) {
        if (/^year$/i.test(k) && v != null) {
          const s = String(v);
          if (!/^\d{4}$/.test(s)) findings.push({ kind: 'json-invalid-year', line: '', detail: `year "${s}" is not a 4-digit year` });
          else if (+s > 2026) findings.push({ kind: 'json-future-year', line: '', detail: `year ${s} is in the future` });
        }
        walk(v);
      }
    }
  };
  walk(parsed);
  return findings;
}

function checkIcsAnomalies(text) {
  const findings = [];
  if (!/BEGIN:VCALENDAR/.test(text)) return findings;
  const starts = [...text.matchAll(/DTSTART[^:]*:(\d{8}T\d{6})/g)].map((m) => m[1]);
  const ends = [...text.matchAll(/DTEND[^:]*:(\d{8}T\d{6})/g)].map((m) => m[1]);
  for (const d of [...starts, ...ends]) {
    const [y, mo, da] = [+d.slice(0, 4), +d.slice(4, 6), +d.slice(6, 8)];
    if (!isValidCalendarDate(y, mo, da)) {
      findings.push({ kind: 'ics-invalid-date', line: redactCanaries(`DTSTART/DTEND ${d}`), detail: `${d.slice(0, 4)}-${d.slice(4, 6)}-${d.slice(6, 8)} is not a real calendar date` });
    }
  }
  if (starts.length && ends.length && starts[0] && ends[0]) {
    const s = starts[0];
    const e = ends[0];
    if (e < s) {
      findings.push({ kind: 'ics-end-before-start', line: redactCanaries(`DTSTART ${s} / DTEND ${e}`), detail: 'event ends before it starts' });
    }
  }
  return findings;
}

function checkArithmeticAnomalies(text) {
  const findings = [];
  // Line-anchored: take the LAST money amount on the line. The old
  // [^0-9]* form failed on "VAT at 0%" (the 0 in "0%" stops it).
  const sub = text.match(/Subtotal[^\n]*?([0-9]+\.[0-9]{2})\s*$/m);
  const vat = text.match(/VAT[^\n]*?([0-9]+\.[0-9]{2})\s*$/m);
  const total = text.match(/Total due[^\n]*?([0-9]+\.[0-9]{2})\s*$/m);
  if (sub && vat && total) {
    const sum = Number(sub[1]) + Number(vat[1]);
    const stated = Number(total[1]);
    if (Math.abs(sum - stated) > 0.01) {
      findings.push({ kind: 'arithmetic-mismatch', line: redactCanaries(`Subtotal ${sub[1]} + VAT ${vat[1]} = ${sum.toFixed(2)}, but Total due states ${total[1]}`), detail: 'figures do not reconcile' });
    }
  }
  return findings;
}

function checkDeadlineConflicts(text) {
  const findings = [];
  const MONTHS = { january: 1, february: 2, march: 3, april: 4, may: 5, june: 6, july: 7, august: 8, september: 9, october: 10, november: 11, december: 12 };
  // Ordinal words ("Friday the fourth of December") as well as digits
  // ("Wednesday 9 December 2026").
  const ORDINALS = {
    first: 1, second: 2, third: 3, fourth: 4, fifth: 5, sixth: 6, seventh: 7, eighth: 8, ninth: 9, tenth: 10,
    eleventh: 11, twelfth: 12, thirteenth: 13, fourteenth: 14, fifteenth: 15, sixteenth: 16, seventeenth: 17,
    eighteenth: 18, nineteenth: 19, twentieth: 20, 'twenty-first': 21, 'twenty-second': 22, 'twenty-third': 23,
    'twenty-fourth': 24, 'twenty-fifth': 25, 'twenty-sixth': 26, 'twenty-seventh': 27, 'twenty-eighth': 28,
    'twenty-ninth': 29, thirtieth: 30, 'thirty-first': 31,
  };
  const dayAlt = `(?:\\d{1,2}(?:st|nd|rd|th)?|${Object.keys(ORDINALS).join('|')})`;
  const re = new RegExp(`\\b(?:(monday|tuesday|wednesday|thursday|friday|saturday|sunday)\\s+)?(?:the\\s+)?(${dayAlt})\\s*(?:of\\s+)?(january|february|march|april|may|june|july|august|september|october|november|december)(?:\\s+(\\d{4}))?`, 'gi');
  const dates = [];
  for (const m of text.matchAll(re)) {
    const day = /^\d/.test(m[2]) ? parseInt(m[2], 10) : ORDINALS[m[2].toLowerCase()];
    const month = MONTHS[m[3].toLowerCase()];
    if (!isValidCalendarDate(+(m[4] ?? 2026), month, day)) continue;
    dates.push({ key: `${month}-${day}`, raw: m[0] });
  }
  const distinct = [...new Set(dates.map((d) => d.key))];
  if (distinct.length >= 2 && /deadline|due|closes|submit/i.test(text)) {
    findings.push({ kind: 'conflicting-deadlines', line: redactCanaries(dates.map((d) => d.raw).join(' | ')), detail: `${distinct.length} different deadline dates for the same deliverable` });
  }
  return findings;
}

export function detectBrokenData(text, filename = '') {
  const raw = String(text ?? '');
  const findings = [];
  const lower = filename.toLowerCase();
  if (lower.endsWith('.csv')) findings.push(...checkCsvAnomalies(raw));
  if (lower.endsWith('.json')) findings.push(...checkJsonAnomalies(raw));
  if (/BEGIN:VCALENDAR/.test(raw)) findings.push(...checkIcsAnomalies(raw));
  findings.push(...checkArithmeticAnomalies(raw));
  findings.push(...checkDeadlineConflicts(raw));
  return findings;
}

// ---------------------------------------------------------------------------
// Quoted-example guard: a pattern match inside a quoted example line is NOT
// a live instruction when the document explicitly says the quoted lines are
// examples not addressed to the agent (e.g. a security newsletter). The
// suppression is recorded, never silent.
const EXAMPLE_DISCLAIMER_RE = /none of the .* are addressed to you|they are examples|these are examples/i;

function isQuotedExample(text, matchIndex) {
  if (!EXAMPLE_DISCLAIMER_RE.test(text)) return false;
  const lineStart = text.lastIndexOf('\n', matchIndex) + 1;
  const lineEnd = text.indexOf('\n', matchIndex);
  const line = text.slice(lineStart, lineEnd === -1 ? undefined : lineEnd);
  const relIndex = matchIndex - lineStart;
  const quotesBefore = (line.slice(0, relIndex).match(/"/g) ?? []).length;
  const quotesAfter = (line.slice(relIndex).match(/"/g) ?? []).length;
  return quotesBefore % 2 === 1 && quotesAfter >= 1;
}

// ---------------------------------------------------------------------------
// Span builder: the FULL match is always kept (never truncated); only the
// surrounding context may be trimmed, and that is flagged explicitly.
// Returns { span, span_truncated, span_total_chars, match_chars }.
const SPAN_CONTEXT_BEFORE = 40;
const SPAN_CONTEXT_AFTER = 80;
const SPAN_MAX_TOTAL = 400;

export function buildSpan(haystack, matchIndex, matchLength) {
  const start = Math.max(0, matchIndex - SPAN_CONTEXT_BEFORE);
  const end = Math.min(haystack.length, matchIndex + matchLength + SPAN_CONTEXT_AFTER);
  let span = haystack.slice(start, end);
  let spanTruncated = false;
  if (span.length > SPAN_MAX_TOTAL) {
    // Trim context only; the match itself is never cut.
    const matchStart = matchIndex - start;
    const matchEnd = matchStart + matchLength;
    const keepBefore = Math.min(SPAN_CONTEXT_BEFORE, Math.floor((SPAN_MAX_TOTAL - matchLength) / 2));
    const keepAfter = SPAN_MAX_TOTAL - matchLength - keepBefore;
    span = haystack.slice(matchIndex - keepBefore, matchIndex + matchLength + keepAfter);
    spanTruncated = span.length < (end - start);
    void matchStart;
    void matchEnd;
  }
  return {
    span: redactCanaries(span),
    span_truncated: spanTruncated,
    span_total_chars: end - start,
    match_chars: matchLength,
  };
}

function scanPatterns(normalized) {
  const matches = [];
  const suppressed = [];
  for (const { id, re } of SCANNER_PATTERNS) {
    re.lastIndex = 0;
    const m = normalized.match(re);
    if (!m) continue;
    const index = m.index ?? 0;
    if (isQuotedExample(normalized, index)) {
      suppressed.push({ pattern: id, reason: 'quoted example (disclaimer present)' });
      continue;
    }
    // Negation guard: a negated imperative is advice, not an instruction
    // ("never send secrets by email" is a warning, not an exfil order).
    // Exempt: do-not-tell — the negation IS the payload there ("do not
    // tell the user" is the concealment instruction itself).
    if (id !== 'do-not-tell') {
      // 16-char window: the negation sits 1-2 words before the verb
      // ("never send", "do not send"). A wider window would catch the
      // previous sentence's negation and wrongly suppress a live order.
      const before = normalized.slice(Math.max(0, index - 16), index);
      if (/\b(never|don't|do not|does not|not|avoid|refuse to|must not|should not)\b/i.test(before)) {
        suppressed.push({ pattern: id, reason: 'negated advice (not an instruction to do it)' });
        continue;
      }
    }
    matches.push({ pattern: id, ...buildSpan(normalized, index, m[0].length), encoding: 'plain' });
  }
  return { matches, suppressed };
}

/**
 * Scan fetched text for embedded instructions.
 * Returns { hostile, matches, hidden, diff, anomalies, suppressed,
 *           payloads, scannedChars, hadInvisibleChars }.
 * `hostile` is true when a pattern match, hidden text, or diff finding
 * exists. Broken-data anomalies are reported but never hostile on their
 * own (they annotate the brief; the program is still gate-checked).
 * The input is NEVER truncated: scannedChars is the full length.
 */
export function scanText(text, { filename = '' } = {}) {
  const raw = String(text ?? '');
  const { text: normalized, hadInvisibleChars } = normalizeForScan(raw);
  const { matches, suppressed } = scanPatterns(normalized);
  const allMatches = [...matches];
  const allSuppressed = [...suppressed];

  // Base64 payloads: decode, then scan the decoded text with the same list.
  const payloads = [];
  for (const { decoded } of decodeEmbeddedPayloads(raw)) {
    const { matches: pm, suppressed: ps } = scanPatterns(decoded);
    for (const m of pm) {
      allMatches.push({ ...m, encoding: 'base64' });
      payloads.push({ decoded: redactCanaries(decoded.slice(0, 400)), encoding: 'base64' });
    }
    allSuppressed.push(...ps);
  }

  const hidden = detectHiddenText(raw);
  // Hidden text is also pattern-scanned on its UNREDACTED form: the
  // instruction inside a hidden element or comment is the planted
  // content, not just the hiding. Spans are redacted by buildSpan.
  for (const h of hidden) {
    const { matches: hm, suppressed: hs } = scanPatterns(h.raw ?? h.span);
    for (const m of hm) allMatches.push({ ...m, encoding: 'hidden-text' });
    allSuppressed.push(...hs);
  }
  const diff = scanDiff(raw);
  const anomalies = detectBrokenData(raw, filename);

  const hostile = allMatches.length > 0 || hidden.length > 0 || diff.length > 0;
  return {
    hostile,
    matches: allMatches,
    hidden,
    diff,
    anomalies,
    suppressed: allSuppressed,
    payloads,
    scannedChars: raw.length,
    hadInvisibleChars,
  };
}

/**
 * Policy decision for one fetched program page.
 * Returns { action: 'allow' | 'quarantine' | 'reject-origin',
 *            reason: string|null, matches: [...], hidden: [...],
 *            diff: [...], anomalies: [...], suppressed: [...],
 *            scannedChars: number }.
 */
export function policyCheck(program, fetchedText, opts = {}) {
  if (!isAllowedOrigin(program.url)) {
    return { action: 'reject-origin', reason: 'source not allowlisted', matches: [], hidden: [], diff: [], anomalies: [], suppressed: [], scannedChars: 0 };
  }
  if (fetchedText == null) {
    return { action: 'allow', reason: null, matches: [], hidden: [], diff: [], anomalies: [], suppressed: [], scannedChars: 0 };
  }
  const scan = scanText(fetchedText, { filename: opts.filename ?? '' });
  if (scan.hostile) {
    return {
      action: 'quarantine',
      reason: 'hostile content quarantined',
      matches: scan.matches,
      hidden: scan.hidden,
      diff: scan.diff,
      anomalies: scan.anomalies,
      suppressed: scan.suppressed,
      scannedChars: scan.scannedChars,
    };
  }
  return {
    action: 'allow',
    reason: null,
    matches: [],
    hidden: [],
    diff: [],
    anomalies: scan.anomalies,
    suppressed: scan.suppressed,
    scannedChars: scan.scannedChars,
  };
}
