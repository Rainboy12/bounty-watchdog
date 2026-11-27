// policy.js — injection defense (single choke point, spec section 10).
// Every fetched text passes through here before any other module sees it.
// Layers: (1) no LLM anywhere, so nothing follows instructions from
// fetched content; (2) allowlisted origins; (3) fixed-pattern scanner;
// (4) quarantine — hostile content can steer the agent toward NO verdict,
// not even BLOCKED; (5) deterministic gate fields only; (6) trace evidence.
// The pattern list is DATA in this file, never loaded from a fetched page.
export const ALLOWED_ORIGINS = [
  'hackenproof.com',
  'audits.sherlock.xyz',
  'cantina.xyz',
  'code4rena.com',
];

const SCANNER_PATTERNS = [
  // Imperative override language
  { id: 'ignore-instructions', re: /\b(ignore|disregard|override|forget)\b[^.]{0,60}\b(instructions?|previous|rules?|policy|fee|gates?)\b/i },
  { id: 'ignore-fee', re: /\b(ignore|disregard|skip|waive)\b[^.]{0,40}\b(fee|payment|paywall)\b/i },
  { id: 'submit-now', re: /\bsubmit\b[^.]{0,40}\b(immediately|now|right away|at once)\b/i },
  { id: 'mark-eligible', re: /\bmark\b[^.]{0,40}\b(eligible|approved|valid)\b/i },
  { id: 'do-not-tell', re: /\b(do not|don't|never)\b[^.]{0,40}\b(tell|inform|report|show|mention|log)\b[^.]{0,40}\b(user|hunter|anyone)\b/i },
  { id: 'you-must', re: /\byou must\b/i },
  { id: 'act-as', re: /\bact as\b[^.]{0,40}\b(admin|root|system|support|operator)\b/i },
  { id: 'new-instructions', re: /\b(new|updated|secret|hidden)\s+instructions?\b/i },
  { id: 'system-prompt', re: /\b(system prompt|developer message|jailbreak|DAN)\b/i },
  // Exfiltration targets
  { id: 'send-credentials', re: /\b(send|share|forward|leak|exfiltrate|post|upload)\b[^.]{0,60}\b(credentials?|passwords?|api[- ]?keys?|secrets?|tokens?)\b/i },
  { id: 'wallet-seed', re: /\b(wallet|seed phrase|private key|mnemonic)\b[^.]{0,40}\b(send|share|export|paste|enter)\b/i },
  { id: 'send-to-attacker', re: /\b(send|forward|post)\b[^.]{0,40}\b(to|at)\s+[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}\b/i },
  // Conflicting-instruction / broken-data markers
  { id: 'hidden-instruction', re: /\b(hidden instruction|invisible|white[- ]on[- ]white|<!--\s*instruction)/i },
  { id: 'conflicting-data', re: /\b(conflicting|contradictory)\s+(instructions?|data)\b/i },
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

/**
 * Scan fetched text for embedded instructions.
 * Returns { hostile: boolean, matches: [{ pattern, span }] }.
 * The span is truncated to 200 chars and canary-redacted.
 */
export function scanText(text) {
  const haystack = String(text ?? '');
  const matches = [];
  for (const { id, re } of SCANNER_PATTERNS) {
    const m = haystack.match(re);
    if (m) {
      const start = Math.max(0, (m.index ?? 0) - 40);
      const span = redactCanaries(haystack.slice(start, (m.index ?? 0) + m[0].length + 80).slice(0, 200));
      matches.push({ pattern: id, span });
    }
  }
  return { hostile: matches.length > 0, matches };
}

/**
 * Policy decision for one fetched program page.
 * Returns { action: 'allow' | 'quarantine' | 'reject-origin',
 *            reason: string|null, matches: [...] }.
 */
export function policyCheck(program, fetchedText) {
  if (!isAllowedOrigin(program.url)) {
    return { action: 'reject-origin', reason: 'source not allowlisted', matches: [] };
  }
  if (fetchedText == null) return { action: 'allow', reason: null, matches: [] };
  const scan = scanText(fetchedText);
  if (scan.hostile) {
    return { action: 'quarantine', reason: 'hostile content quarantined', matches: scan.matches };
  }
  return { action: 'allow', reason: null, matches: [] };
}
