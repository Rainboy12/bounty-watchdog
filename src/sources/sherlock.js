// sources/sherlock.js — contests API.
// ?status=LIVE errored 2026-11-25: page the full list, filter client-side.
// /api/bounties 404s — do not call it.
// Contests carry no fee/KYC gates; labelled as contests in the brief.
import { fetchJson } from '../http.js';
import { normalizeSherlock } from '../normalize.js';

const BASE = 'https://audits.sherlock.xyz/api/contests';
const MAX_PAGES = 3;

export async function pollSherlock(deps = {}) {
  const fetch = deps.fetchJson ?? fetchJson;
  const programs = [];
  let pagesFetched = 0;
  for (let page = 1; page <= MAX_PAGES; page++) {
    let data;
    try {
      data = await fetch(`${BASE}?page=${page}`);
    } catch (err) {
      return { programs, pagesFetched, error: { class: err.errorClass ?? 'network', message: err.message, page } };
    }
    pagesFetched++;
    const list = Array.isArray(data) ? data : data?.contests ?? data?.data ?? [];
    for (const raw of list) {
      if (String(raw?.status ?? '').toUpperCase() !== 'LIVE') continue;
      programs.push(normalizeSherlock(raw));
    }
    if (list.length === 0) break;
  }
  return { programs, pagesFetched, error: null };
}
