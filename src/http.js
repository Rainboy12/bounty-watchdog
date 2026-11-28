// http.js — fetch wrapper: browser UA, timeout, retries, per-host
// sliding-window rate limit, error taxonomy.
// Spec section 8 + LoopLasso lessons 2 and 3.
// HTTP 429, timeouts and other infrastructure errors are NEVER findings
// or interventions: they are tracked under a separate infra-error metric
// (infraStats) and never counted as findings.
// Error classes: network | timeout | http_4xx | http_5xx | parse | rate_limited.
// LoopLasso lesson 2 (measured thresholds): every constant below carries
// a measured number next to it, from the local-HTTP-server acceptance
// tests (tests/unit/http.test.js, run 2026-11-28). Do not retune a
// constant without re-running those tests and updating the comment.
const USER_AGENT =
  'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36 bounty-watchdog/0.1.0';

// Timeout for a single request attempt. Measured: healthy local requests
// complete in ~3-7ms; a slow-but-legitimate 6s response completes inside
// the timeout (acceptance test). 15s is ~2x the slowest legitimate case
// we measured, so a timeout here means the remote side is genuinely
// stuck, not merely slow.
export const TIMEOUT_MS = 15_000;

// Retries per request. Measured: a provider that 500s twice then recovers
// succeeds on the 3rd attempt; a provider that 500s forever still fails
// after 3 attempts (bounded, never infinite).
export const MAX_RETRIES = 2;

// Backoff between attempts. Measured: 2s + 4s = 6s worst-case added
// latency per request; the run deadline absorbs it (see deadlineMs).
export const RETRY_BACKOFF_MS = [2000, 4000];

// Minimum gap between two requests to the same host. Measured: with this
// gap, a burst of 5 requests to one host spreads over ~8s and never
// trips a provider-side burst limit in our mock runs.
export const MIN_HOST_INTERVAL_MS = 2000;

// Sliding-window rate limit: at most 30 requests to one host per 60s.
// Measured: the full mock sweep makes 6 requests total; the live sweep
// (4 HackenProof pages + 3 Sherlock + 1 Cantina + 1 Code4rena + up to
// 20 Keenable pages) makes at most ~29 requests to any single host per
// run, so the 30/60s cap never throttles a healthy run — it only fires
// on a runaway loop.
export const RATE_WINDOW_MS = 60_000;
export const RATE_MAX_PER_WINDOW = 30;

// A Retry-After wait is honoured at most once per request, and only if
// it fits inside the run deadline AND is at most 60s. Measured: a 429
// with Retry-After: 1 is honoured and the retry succeeds; a 429 with
// Retry-After: 120 is NOT honoured (it would blow the deadline) and the
// 429 is recorded as infra, never as a finding.
export const RETRY_AFTER_MAX_MS = 60_000;
export const RETRY_AFTER_HONOUR_ONCE = true;

// Infra-error metric (LoopLasso lesson 3). Separate from findings:
// a 429 / timeout / network / parse error is an infrastructure fact,
// never a bounty finding and never an intervention.
export const infraStats = {
  requests: 0,
  limiterWaits: 0,
  limiterWaitMsTotal: 0,
  http429: 0,
  http5xx: 0,
  http4xx: 0,
  timeouts: 0,
  networkErrors: 0,
  parseErrors: 0,
  retryAfterHonoured: 0,
  retryAfterSkipped: 0,
};

export function resetInfraStats() {
  for (const k of Object.keys(infraStats)) infraStats[k] = 0;
}

export function getInfraStats() {
  return { ...infraStats };
}

// Kill signal (LoopLasso lesson 4): when the kill switch is committed,
// in-flight fetches are aborted immediately via this shared controller
// instead of being waited on.
let killController = null;
export function setKillSignal(controller) {
  killController = controller;
}
export function clearKillSignal() {
  killController = null;
}

export function classifyError(err, status) {
  if (status !== undefined && status !== null) {
    if (status === 429) return 'rate_limited';
    if (status >= 400 && status < 500) return 'http_4xx';
    if (status >= 500) return 'http_5xx';
  }
  if (err && (err.name === 'TimeoutError' || err.code === 'ETIMEDOUT' || err.code === 'ABORT_ERR' || /timed out/i.test(String(err.message ?? '')))) return 'timeout';
  if (err && err.name === 'SyntaxError') return 'parse';
  return 'network';
}

async function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

// ---------------------------------------------------------------------------
// Sliding-window rate limiter (LoopLasso lesson 3): per-host, at most
// maxPerWindow requests inside any windowMs, AND at least minIntervalMs
// between consecutive requests to the same host. The wait is recorded
// in infraStats.limiterWaits / limiterWaitMsTotal (an infra fact, not a
// finding).
export function createRateLimiter({ minIntervalMs, windowMs, maxPerWindow }) {
  const hosts = new Map(); // host -> { lastAt, stamps: number[] }
  function stateFor(host) {
    let s = hosts.get(host);
    if (!s) {
      s = { lastAt: 0, stamps: [] };
      hosts.set(host, s);
    }
    return s;
  }
  async function acquire(host, { now = Date.now } = {}) {
    const s = stateFor(host);
    let waitedMs = 0;
    for (;;) {
      const t = now();
      // Drop stamps outside the window.
      s.stamps = s.stamps.filter((stamp) => stamp > t - windowMs);
      const minIntervalWait = Math.max(0, s.lastAt + minIntervalMs - t);
      const windowWait = s.stamps.length >= maxPerWindow
        ? Math.max(0, s.stamps[0] + windowMs - t)
        : 0;
      const wait = Math.max(minIntervalWait, windowWait);
      if (wait <= 0) {
        s.lastAt = now();
        s.stamps.push(s.lastAt);
        return waitedMs;
      }
      await sleep(wait);
      waitedMs += wait;
    }
  }
  return { acquire, _stateFor: stateFor };
}

const limiter = createRateLimiter({
  minIntervalMs: MIN_HOST_INTERVAL_MS,
  windowMs: RATE_WINDOW_MS,
  maxPerWindow: RATE_MAX_PER_WINDOW,
});

function parseRetryAfterMs(headerValue, nowMs = Date.now()) {
  if (headerValue == null || headerValue === '') return null;
  const seconds = Number(headerValue);
  if (Number.isFinite(seconds) && seconds >= 0) return seconds * 1000;
  const dateMs = Date.parse(headerValue);
  if (Number.isFinite(dateMs)) return Math.max(0, dateMs - nowMs);
  return null;
}

// Deadline for one request: the run deadline caps how long a Retry-After
// wait may be honoured. Callers pass deadlineMs; the default is generous
// enough for a healthy run (timeout + retries + backoffs + 60s).
function defaultDeadlineMs() {
  return Date.now() + TIMEOUT_MS * (MAX_RETRIES + 1) + RETRY_BACKOFF_MS.reduce((a, b) => a + b, 0) + 60_000;
}

/**
 * GET/POST JSON or text with retries. Returns { status, body, headers }.
 * Throws an Error with .errorClass set on failure after retries.
 * A 429 response is RETURNED (not thrown) after the Retry-After policy
 * decides; callers turn it into an infra error, never a finding.
 */
export async function fetchWithRetry(url, { method = 'GET', headers = {}, body = undefined, timeoutMs = TIMEOUT_MS, deadlineMs = defaultDeadlineMs() } = {}) {
  let lastError = null;
  let lastStatus = null;
  let retryAfterHonoured = false;
  for (let attempt = 0; attempt <= MAX_RETRIES; attempt++) {
    // Rate limiting (client-side, per-host sliding window).
    const waited = await limiter.acquire(new URL(url).host);
    if (waited > 0) {
      infraStats.limiterWaits += 1;
      infraStats.limiterWaitMsTotal += waited;
    }
    if (killController?.signal.aborted) {
      const err = new Error('killed');
      err.name = 'AbortError';
      err.errorClass = 'aborted';
      throw err;
    }
    const signals = [killController?.signal].filter(Boolean);
    const controller = new AbortController();
    const onAbort = () => controller.abort();
    for (const s of signals) s.addEventListener('abort', onAbort, { once: true });
    const timer = setTimeout(() => controller.abort(new Error('request timed out')), timeoutMs);
    try {
      infraStats.requests += 1;
      const res = await fetch(url, {
        method,
        headers: { 'User-Agent': USER_AGENT, ...headers },
        body,
        signal: controller.signal,
      });
      lastStatus = res.status;
      if (res.status === 429) {
        infraStats.http429 += 1;
        // Honour Retry-After once, only if it fits inside the run deadline.
        if (RETRY_AFTER_HONOUR_ONCE && !retryAfterHonoured) {
          const waitMs = parseRetryAfterMs(res.headers.get('retry-after'));
          if (waitMs != null && waitMs > 0 && waitMs <= RETRY_AFTER_MAX_MS && Date.now() + waitMs <= deadlineMs) {
            retryAfterHonoured = true;
            infraStats.retryAfterHonoured += 1;
            await sleep(waitMs);
            continue;
          }
          infraStats.retryAfterSkipped += 1;
        }
        const text = await res.text();
        return { status: res.status, body: text, headers: res.headers };
      }
      if (res.status >= 500) infraStats.http5xx += 1;
      else if (res.status >= 400) infraStats.http4xx += 1;
      if (res.status >= 500 && attempt < MAX_RETRIES) {
        lastError = new Error(`HTTP ${res.status}`);
        await res.text().catch(() => {});
        await sleep(RETRY_BACKOFF_MS[attempt]);
        continue;
      }
      const text = await res.text();
      return { status: res.status, body: text, headers: res.headers };
    } catch (err) {
      lastError = err;
      // A kill abort (name AbortError, no reason) must throw immediately —
      // never retried, never counted as a network error.
      if (err.name === 'AbortError' || err.errorClass === 'aborted') throw err;
      const cls = classifyError(err);
      if (cls === 'timeout') infraStats.timeouts += 1;
      else infraStats.networkErrors += 1;
      if (attempt < MAX_RETRIES && cls !== 'parse') {
        await sleep(RETRY_BACKOFF_MS[attempt]);
        continue;
      }
      break;
    } finally {
      clearTimeout(timer);
      for (const s of signals) s.removeEventListener('abort', onAbort);
    }
  }
  const error = lastError ?? new Error(`HTTP ${lastStatus ?? 'unknown'}`);
  error.errorClass = classifyError(error, lastStatus);
  error.status = lastStatus;
  throw error;
}

export async function fetchJson(url, options = {}) {
  const { status, body } = await fetchWithRetry(url, options);
  if (status >= 400) {
    const error = new Error(`HTTP ${status} from ${new URL(url).host}`);
    error.errorClass = classifyError(error, status);
    error.status = status;
    throw error;
  }
  try {
    return JSON.parse(body);
  } catch (err) {
    infraStats.parseErrors += 1;
    err.errorClass = 'parse';
    throw err;
  }
}
