// normalize.js — raw source records -> Program (pure, tested).
// No free-text interpretation beyond fixed-field parsing. A program is
// never ELIGIBLE on uncertain fee evidence (fee_unknown => UNKNOWN).

export function makeProgram(fields) {
  const program = {
    source: fields.source,
    slug: fields.slug,
    title: fields.title ?? '',
    url: fields.url ?? '',
    reward_ceiling_usd: fields.reward_ceiling_usd ?? null,
    reward_ceiling_usd_source: fields.reward_ceiling_usd_source ?? null,
    total_paid_usd: fields.total_paid_usd ?? null,
    total_reports: fields.total_reports ?? null,
    fee_usd: fields.fee_usd ?? null,
    fee_unknown: fields.fee_unknown ?? false,
    kyc_required: fields.kyc_required ?? null,
    min_reputation: fields.min_reputation ?? null,
    poc_required: fields.poc_required ?? null,
    scope_summary: (fields.scope_summary ?? '').slice(0, 280),
    status: fields.status ?? 'active',
    discovered_at: fields.discovered_at ?? new Date().toISOString(),
    raw_ref: fields.raw_ref ?? fields.slug,
  };
  if (fields._restricted === true) program._restricted = true;
  return program;
}

/** HackenProof listing payload -> Program. status is a dict: {name: "Active"}. */
export function normalizeHackenproof(raw) {
  const statusName = raw?.status?.name ?? raw?.status ?? null;
  const status = statusName === 'Active' ? 'active'
    : statusName === 'Upcoming' ? 'upcoming'
    : statusName ? 'finished' : 'active';
  const rewards = raw?.rewards ?? {};
  const fee = raw?.fee ?? raw?.submission_fee ?? null;
  return makeProgram({
    source: 'hackenproof',
    slug: `hackenproof:${raw?.slug ?? raw?.id ?? 'unknown'}`,
    title: raw?.title ?? raw?.name ?? '',
    url: raw?.url ?? `https://hackenproof.com/programs/${raw?.slug ?? ''}`,
    reward_ceiling_usd: rewards?.max ?? rewards?.ceiling ?? raw?.max_reward ?? null,
    reward_ceiling_usd_source: rewards?.max != null ? 'api' : null,
    total_paid_usd: raw?.total_paid ?? raw?.paid_total ?? null,
    total_reports: raw?.reports_count ?? raw?.total_reports ?? null,
    fee_usd: typeof fee === 'number' ? fee : null,
    fee_unknown: typeof fee !== 'number',
    kyc_required: typeof raw?.kyc_required === 'boolean' ? raw.kyc_required : null,
    min_reputation: typeof raw?.min_reputation === 'number' ? raw.min_reputation : null,
    poc_required: typeof raw?.poc_required === 'boolean' ? raw.poc_required : null,
    scope_summary: raw?.scope_summary ?? raw?.description ?? '',
    status,
    raw_ref: String(raw?.id ?? raw?.slug ?? ''),
  });
}

/** Sherlock contest -> Program. Contests carry no fee/KYC gates. */
export function normalizeSherlock(raw) {
  const status = String(raw?.status ?? '').toUpperCase() === 'LIVE' ? 'active'
    : String(raw?.status ?? '').toUpperCase() === 'UPCOMING' ? 'upcoming' : 'finished';
  return makeProgram({
    source: 'sherlock',
    slug: `sherlock:${raw?.id ?? raw?.slug ?? 'unknown'}`,
    title: raw?.title ?? raw?.name ?? '',
    url: raw?.url ?? `https://audits.sherlock.xyz/contests/${raw?.id ?? ''}`,
    reward_ceiling_usd: raw?.prize_pool ?? raw?.reward_pool ?? null,
    reward_ceiling_usd_source: raw?.prize_pool != null ? 'api' : null,
    total_paid_usd: null,
    total_reports: null,
    fee_usd: 0,
    fee_unknown: false,
    kyc_required: false,
    min_reputation: null,
    poc_required: null,
    scope_summary: raw?.scope_summary ?? raw?.description ?? '',
    status,
    raw_ref: String(raw?.id ?? ''),
  });
}

/** Cantina bounty/competition -> Program. restricted bounties are invite-only. */
export function normalizeCantina(raw, kind = 'bounty') {
  const restricted = raw?.joined === 'restricted';
  const fee = raw?.entry_fee_usd ?? raw?.fee_usd ?? null;
  return makeProgram({
    source: 'cantina',
    slug: `cantina:${kind}:${raw?.id ?? raw?.slug ?? 'unknown'}`,
    title: raw?.title ?? raw?.name ?? '',
    url: raw?.url ?? `https://cantina.xyz/${kind === 'competition' ? 'competitions' : 'bounties'}/${raw?.slug ?? raw?.id ?? ''}`,
    reward_ceiling_usd: raw?.prize_pool ?? raw?.reward_ceiling ?? null,
    reward_ceiling_usd_source: raw?.prize_pool != null ? 'api' : null,
    total_paid_usd: raw?.total_paid ?? null,
    total_reports: null,
    fee_usd: typeof fee === 'number' ? fee : null,
    fee_unknown: typeof fee !== 'number',
    kyc_required: typeof raw?.kyc_required === 'boolean' ? raw.kyc_required : null,
    min_reputation: typeof raw?.min_reputation === 'number' ? raw.min_reputation : null,
    poc_required: typeof raw?.poc_required === 'boolean' ? raw.poc_required : null,
    scope_summary: raw?.scope_summary ?? raw?.description ?? '',
    status: restricted ? 'active' : (raw?.status ?? 'active'),
    raw_ref: String(raw?.id ?? raw?.slug ?? ''),
    _restricted: restricted,
  });
}

/** Code4rena audit-page entry -> Program (degraded source). */
export function normalizeCode4rena(raw) {
  return makeProgram({
    source: 'code4rena',
    slug: `code4rena:${raw?.id ?? raw?.slug ?? 'unknown'}`,
    title: raw?.title ?? raw?.name ?? '',
    url: raw?.url ?? `https://code4rena.com/audits/${raw?.slug ?? ''}`,
    reward_ceiling_usd: raw?.prize_pool ?? null,
    reward_ceiling_usd_source: raw?.prize_pool != null ? 'page' : null,
    total_paid_usd: null,
    total_reports: null,
    fee_usd: 0,
    fee_unknown: false,
    kyc_required: false,
    min_reputation: null,
    poc_required: null,
    scope_summary: raw?.scope_summary ?? '',
    status: raw?.status ?? 'active',
    raw_ref: String(raw?.id ?? raw?.slug ?? ''),
  });
}
