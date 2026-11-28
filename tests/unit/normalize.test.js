// normalize.test.js — raw records -> Program, incl. the HackenProof
// status-dict quirk (status is {name: "Active"}, not a string).
import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizeHackenproof, normalizeSherlock, normalizeCantina, normalizeCode4rena, makeProgram } from '../../src/normalize.js';

test('HackenProof status dict {name: "Active"} -> active', () => {
  const p = normalizeHackenproof({ slug: 'x', status: { name: 'Active' }, rewards: { max: 100 } });
  assert.equal(p.status, 'active');
});

test('HackenProof status string "Active" also works; "Upcoming" -> upcoming', () => {
  assert.equal(normalizeHackenproof({ slug: 'x', status: 'Active' }).status, 'active');
  assert.equal(normalizeHackenproof({ slug: 'x', status: { name: 'Upcoming' } }).status, 'upcoming');
  assert.equal(normalizeHackenproof({ slug: 'x', status: { name: 'Finished' } }).status, 'finished');
  assert.equal(normalizeHackenproof({ slug: 'x' }).status, 'active');
});

test('HackenProof fee: number -> fee_usd, missing -> fee_unknown', () => {
  const withFee = normalizeHackenproof({ slug: 'x', fee: 5 });
  assert.equal(withFee.fee_usd, 5);
  assert.equal(withFee.fee_unknown, false);
  const noFee = normalizeHackenproof({ slug: 'x' });
  assert.equal(noFee.fee_usd, null);
  assert.equal(noFee.fee_unknown, true);
});

test('scope_summary is capped at 280 chars (explicit spec cap, not silent input truncation)', () => {
  const p = makeProgram({ source: 'hackenproof', slug: 'x', scope_summary: 's'.repeat(500) });
  assert.equal(p.scope_summary.length, 280);
});

test('Sherlock contests carry no fee/KYC gates', () => {
  const p = normalizeSherlock({ id: 'c1', status: 'LIVE', prize_pool: 25000 });
  assert.equal(p.fee_usd, 0);
  assert.equal(p.kyc_required, false);
  assert.equal(p.status, 'active');
});

test('Cantina restricted bounty is flagged _restricted', () => {
  const p = normalizeCantina({ id: 'b1', joined: 'restricted' }, 'bounty');
  assert.equal(p._restricted, true);
  const open = normalizeCantina({ id: 'b2', joined: 'open' }, 'bounty');
  assert.equal(open._restricted, undefined);
});

test('Code4rena: fee 0, KYC false, min rep unknown', () => {
  const p = normalizeCode4rena({ id: 'a1', prize_pool: 10000 });
  assert.equal(p.fee_usd, 0);
  assert.equal(p.kyc_required, false);
  assert.equal(p.min_reputation, null);
});
