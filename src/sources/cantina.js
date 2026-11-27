// sources/cantina.js — bounties + competitions APIs.
// Quirk (verified 2026-11-26/27): every live bounty returned
// joined: restricted — treated as BLOCKED ("invite-only"), never eligible.
import { fetchJson } from '../http.js';
import { normalizeCantina } from '../normalize.js';

const BOUNTIES_URL = 'https://cantina.xyz/api/v0/bounties';
const COMPETITIONS_URL = 'https://cantina.xyz/api/v0/competitions';

export async function pollCantina(deps = {}) {
  const fetch = deps.fetchJson ?? fetchJson;
  const programs = [];
  for (const [url, kind] of [[BOUNTIES_URL, 'bounty'], [COMPETITIONS_URL, 'competition']]) {
    let data;
    try {
      data = await fetch(url);
    } catch (err) {
      return { programs, error: { class: err.errorClass ?? 'network', message: err.message, endpoint: kind } };
    }
    const list = Array.isArray(data) ? data : data?.bounties ?? data?.competitions ?? data?.data ?? [];
    for (const raw of list) {
      programs.push(normalizeCantina(raw, kind));
    }
  }
  return { programs, error: null };
}
