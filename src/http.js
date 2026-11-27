// http.js — fetch wrapper: browser UA, 15 s timeout, max 2 retries,
// per-host minimum interval, error taxonomy.
// Error classes: network | timeout | http_4xx | http_5xx | parse
const USER_AGENT =
  'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36 bounty-watchdog/0.1.0';
const TIMEOUT_MS = 15_000;
const MAX_RETRIES = 2;
const RETRY_BACKOFF_MS = [2000, 4000];
const MIN_HOST_INTERVAL_MS = 2000;

const lastRequestAt = new Map(); // host -> epoch ms

export function classifyError(err, status) {
  if (status !== undefined && status !== null) {
    if (status >= 400 && status < 500) return 'http_4xx';
    if (status >= 500) return 'http_5xx';
  }
  if (err && (err.name === 'TimeoutError' || err.code === 'ETIMEDOUT' || err.code === 'ABORT_ERR')) return 'timeout';
  if (err && err.name === 'SyntaxError') return 'parse';
  return 'network';
}

async function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function waitForHostSlot(url) {
  const host = new URL(url).host;
  const last = lastRequestAt.get(host) ?? 0;
  const wait = MIN_HOST_INTERVAL_MS - (Date.now() - last);
  if (wait > 0) await sleep(wait);
  lastRequestAt.set(host, Date.now());
}

/**
 * GET/POST JSON or text with retries. Returns { status, body, headers }.
 * Throws an Error with .errorClass set on failure after retries.
 */
export async function fetchWithRetry(url, { method = 'GET', headers = {}, body = undefined, timeoutMs = TIMEOUT_MS } = {}) {
  let lastError = null;
  let lastStatus = null;
  for (let attempt = 0; attempt <= MAX_RETRIES; attempt++) {
    try {
      await waitForHostSlot(url);
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), timeoutMs);
      let res;
      try {
        res = await fetch(url, {
          method,
          headers: { 'User-Agent': USER_AGENT, ...headers },
          body,
          signal: controller.signal,
        });
      } finally {
        clearTimeout(timer);
      }
      lastStatus = res.status;
      if (res.status >= 500 && attempt < MAX_RETRIES) {
        lastError = new Error(`HTTP ${res.status}`);
        await sleep(RETRY_BACKOFF_MS[attempt]);
        continue;
      }
      const text = await res.text();
      return { status: res.status, body: text, headers: res.headers };
    } catch (err) {
      lastError = err;
      if (attempt < MAX_RETRIES && classifyError(err) !== 'parse') {
        await sleep(RETRY_BACKOFF_MS[attempt]);
        continue;
      }
      break;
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
    err.errorClass = 'parse';
    throw err;
  }
}
