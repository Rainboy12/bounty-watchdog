// sources/hackenproof.js — primary source: programs API, paged.
// Quirk (verified): status is a dict {"name": "Active", ...} — filter on
// status["name"] == "Active", never on a string compare.
// Browser User-Agent required (plain clients get 403) — http.js sends it.
import { fetchJson } from '../http.js';
import { normalizeHackenproof } from '../normalize.js';

const BASE = 'https://hackenproof.com/programs-api/programs';
const MAX_PAGES = 4;
const PER_PAGE = 100;

/**
 * Poll HackenProof. Returns { programs, pagesFetched, error }.
 * A failed source never fails the sweep — the caller records poll_fail.
 * @param {{ fetchJson?: Function }} deps — injectable for tests/mock mode
 */
export async function pollHackenproof(deps = {}) {
  const fetch = deps.fetchJson ?? fetchJson;
  const programs = [];
  let pagesFetched = 0;
  for (let page = 1; page <= MAX_PAGES; page++) {
    const url = `${BASE}?not_audits=true&page=${page}&per_page=${PER_PAGE}`;
    let data;
    try {
      data = await fetch(url);
    } catch (err) {
      return { programs, pagesFetched, error: { class: err.errorClass ?? 'network', message: err.message, page } };
    }
    pagesFetched++;
    const list = Array.isArray(data) ? data : data?.programs ?? data?.data ?? [];
    for (const raw of list) {
      if (raw?.status?.name !== 'Active' && raw?.status !== 'Active') continue;
      programs.push(normalizeHackenproof(raw));
    }
    if (list.length < PER_PAGE) break; // last page
  }
  return { programs, pagesFetched, error: null };
}
