// gates.test.js — gate boundaries G1–G8 (spec section 3.4).
// fee == budget passes; min rep == profile rep passes; a program is
// NEVER eligible on uncertain fee evidence.
import test from 'node:test';
import assert from 'node:assert/strict';
import { checkGates } from '../../src/gates.js';

const HUNTER = { minRep: 94, kycOk: true, feeBudgetUsd: 0, pocCapable: true };
const BASE = { slug: 'p', fee_usd: 0, fee_unknown: false, kyc_required: false, min_reputation: null, poc_required: false };

test('G6: all gates pass -> eligible', () => {
  const v = checkGates({ ...BASE, min_reputation: 0 }, HUNTER);
  assert.equal(v.verdict, 'eligible');
  assert.deepEqual(v.reasons, []);
});

test('G1: fee above budget -> blocked; fee == budget passes', () => {
  assert.equal(checkGates({ ...BASE, fee_usd: 5, min_reputation: 0 }, HUNTER).verdict, 'blocked');
  assert.equal(checkGates({ ...BASE, fee_usd: 0, min_reputation: 0 }, HUNTER).verdict, 'eligible');
  assert.ok(checkGates({ ...BASE, fee_usd: 5, min_reputation: 0 }, HUNTER).reasons.join(' ').includes('fee $5 > budget $0'));
});

test('G2/G7: fee not visible -> unknown, never eligible', () => {
  const v = checkGates({ ...BASE, fee_usd: null, fee_unknown: true, min_reputation: 0 }, HUNTER);
  assert.equal(v.verdict, 'unknown');
  assert.equal(v.gates.fee, 'unknown');
});

test('G3: KYC required + hunter not KYC-ok -> blocked; KYC-ok passes', () => {
  assert.equal(checkGates({ ...BASE, kyc_required: true, min_reputation: 0 }, { ...HUNTER, kycOk: false }).verdict, 'blocked');
  assert.equal(checkGates({ ...BASE, kyc_required: true, min_reputation: 0 }, HUNTER).verdict, 'eligible');
  assert.equal(checkGates({ ...BASE, kyc_required: null, min_reputation: 0 }, HUNTER).verdict, 'unknown');
});

test('G4: min rep == profile rep passes; min rep 95 blocks at 94', () => {
  assert.equal(checkGates({ ...BASE, min_reputation: 94 }, HUNTER).verdict, 'eligible');
  assert.equal(checkGates({ ...BASE, min_reputation: 95 }, HUNTER).verdict, 'blocked');
  assert.equal(checkGates({ ...BASE, min_reputation: null }, HUNTER).verdict, 'unknown');
});

test('G5: PoC required + not capable -> blocked', () => {
  assert.equal(checkGates({ ...BASE, poc_required: true, min_reputation: 0 }, { ...HUNTER, pocCapable: false }).verdict, 'blocked');
  assert.equal(checkGates({ ...BASE, poc_required: null, min_reputation: 0 }, HUNTER).verdict, 'unknown');
});

test('G8: a fail beats an unknown (blocked, not unknown)', () => {
  const v = checkGates({ ...BASE, fee_usd: 5, min_reputation: null }, HUNTER);
  assert.equal(v.verdict, 'blocked');
});

test('restricted (invite-only) bounty is blocked before fee rules', () => {
  const v = checkGates({ ...BASE, _restricted: true, min_reputation: 0 }, HUNTER);
  assert.equal(v.verdict, 'blocked');
  assert.ok(v.reasons.join(' ').includes('invite-only'));
});
