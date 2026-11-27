// fetch-provider.js — Keenable fetch client + keyless fallback.
// Keenable is a search/fetch API, NOT a model provider. There is no LLM
// anywhere in this agent. The x402 pay-per-request paths are NEVER used.
// Keyed: POST /v1/fetch with X-API-Key. Keyless: /public twins with
// X-Keenable-Title. Never both.
import { fetchWithRetry } from './http.js';

const API_BASE = 'https://api.keenable.ai';

/**
 * Fetch one or more program pages as markdown via Keenable.
 * @param {string[]} urls
 * @param {{ apiKey: string|null }} opts
 * @returns {Promise<Array<{ url: string, markdown: string|null, error: string|null }>>}
 */
export async function fetchPages(urls, { apiKey = null } = {}) {
  const keyed = Boolean(apiKey);
  const endpoint = keyed ? `${API_BASE}/v1/fetch` : `${API_BASE}/v1/public/fetch`;
  const headers = keyed
    ? { 'X-API-Key': apiKey, 'Content-Type': 'application/json' }
    : { 'X-Keenable-Title': 'bounty-watchdog', 'Content-Type': 'application/json' };
  const { status, body } = await fetchWithRetry(endpoint, {
    method: 'POST',
    headers,
    body: JSON.stringify({ urls }),
  });
  if (status >= 400) {
    const error = new Error(`Keenable fetch failed: HTTP ${status}`);
    error.errorClass = status >= 500 ? 'http_5xx' : 'http_4xx';
    error.status = status;
    throw error;
  }
  const data = JSON.parse(body);
  const results = Array.isArray(data?.results) ? data.results : Array.isArray(data) ? data : [];
  return urls.map((url, i) => {
    const row = results[i] ?? {};
    const markdown = row.markdown ?? row.content ?? row.text ?? null;
    return {
      url,
      markdown: typeof markdown === 'string' ? markdown : null,
      error: markdown ? null : (row.error ?? 'empty response'),
    };
  });
}

/**
 * Free key check: GET /v1/auth/user. Returns { ok, status, detail }.
 * Never throws for a bad key — a 401/403 means "fall back to keyless".
 */
export async function checkApiKey(apiKey) {
  if (!apiKey) return { ok: false, status: null, detail: 'no key configured' };
  try {
    const { status, body } = await fetchWithRetry(`${API_BASE}/v1/auth/user`, {
      headers: { 'X-API-Key': apiKey },
    });
    if (status === 200) {
      let detail = '';
      try { detail = JSON.parse(body)?.user?.email ?? JSON.parse(body)?.email ?? ''; } catch { /* ignore */ }
      return { ok: true, status, detail };
    }
    return { ok: false, status, detail: `HTTP ${status}` };
  } catch (err) {
    return { ok: false, status: err.status ?? null, detail: err.errorClass ?? err.message };
  }
}
