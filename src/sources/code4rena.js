// sources/code4rena.js — DEGRADED source (D4).
// The platform announced a wind-down in May 2026 and moved bounty
// customers to Immunefi; the live tracker showed zero active contests
// on 27 Nov 2026. Empty result is a VALID outcome, never an error.
// A parse failure is poll_fail (degraded), never a crash.
import { fetchWithRetry } from '../http.js';
import { normalizeCode4rena } from '../normalize.js';

const AUDITS_URL = 'https://code4rena.com/audits';

export async function pollCode4rena(deps = {}) {
  const fetchText = deps.fetchText ?? (async (url) => {
    const { body } = await fetchWithRetry(url);
    return body;
  });
  let html;
  try {
    html = await fetchText(AUDITS_URL);
  } catch (err) {
    return { programs: [], error: { class: err.errorClass ?? 'network', message: err.message } };
  }
  try {
    // Best-effort extraction of live contest titles from the audits page.
    // The page is expected to list zero active contests; anything found
    // is labelled a competition, same as Sherlock.
    const programs = [];
    const seen = new Set();
    const re = /\/audits\/([a-z0-9][a-z0-9-]*)/gi;
    let m;
    while ((m = re.exec(html)) !== null && programs.length < 20) {
      const slug = m[1];
      if (seen.has(slug)) continue;
      seen.add(slug);
      // Only count entries that appear near a "live"/"active" marker.
      const window = html.slice(Math.max(0, m.index - 400), m.index + 400).toLowerCase();
      if (!window.includes('live') && !window.includes('active') && !window.includes('open')) continue;
      programs.push(normalizeCode4rena({ id: slug, slug, title: slug.replace(/-/g, ' '), url: `https://code4rena.com/audits/${slug}`, status: 'active' }));
    }
    return { programs, error: null };
  } catch (err) {
    return { programs: [], error: { class: 'parse', message: err.message } };
  }
}
