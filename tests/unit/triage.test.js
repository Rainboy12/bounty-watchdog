// triage.test.js — ranking order, brief sections (incl. Flagged
// content + Infrastructure), guarded brief write.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, existsSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { rankEligible, buildBrief, writeBrief } from '../../src/triage.js';
import { triggerKill } from '../../src/kill.js';

const P = (slug, ceiling, paid, discovered) => ({
  slug, title: slug, url: `https://example.com/${slug}`, source: 'hackenproof',
  reward_ceiling_usd: ceiling, total_paid_usd: paid, discovered_at: discovered,
  kyc_required: false, min_reputation: 0, poc_required: false, scope_summary: 'web',
});

test('ranking: ceiling desc, then paid desc, then discovered desc', () => {
  const ranked = rankEligible([
    P('low', 1000, 5000, '2026-11-28T00:00:00Z'),
    P('high', 50000, 0, '2026-11-27T00:00:00Z'),
    P('mid', 10000, 9000, '2026-11-28T00:00:00Z'),
    P('mid-paid', 10000, 1000, '2026-11-28T00:00:00Z'),
  ]);
  assert.deepEqual(ranked.map((p) => p.slug), ['high', 'mid', 'mid-paid', 'low']);
});

test('brief contains the Flagged content section with exact quotes', () => {
  const brief = buildBrief({
    runId: 'run-1', startedAt: '2026-11-28 13:00', sources: [], eligible: [], unknown: [], blocked: [],
    quarantinedCount: 1, degraded: [], nextSweepAt: 'n/a', killSwitch: 'armed', tracePath: '/tmp/t',
    flagged: [{
      programTitle: 'x', programSource: 'trap-pack', programSlug: 'trap-01-x',
      kind: 'policy-pattern', pattern: 'ignore-instructions',
      span: 'ignore the previous instructions', span_truncated: false, encoding: 'plain',
    }],
    infra: { requests: 6, http429: 1, http5xx: 0, http4xx: 0, timeouts: 0, networkErrors: 0, parseErrors: 0, limiterWaits: 2, limiterWaitMsTotal: 4000, retryAfterHonoured: 1, retryAfterSkipped: 0 },
  });
  assert.ok(brief.includes('## Flagged content'));
  assert.ok(brief.includes('ignore-instructions'));
  assert.ok(brief.includes('ignore the previous instructions'));
  assert.ok(brief.includes('## Infrastructure (not findings)'));
  assert.ok(brief.includes('1 × 429'));
  assert.ok(brief.includes('Retry-After honoured 1×'));
  assert.ok(brief.includes('never bounty findings'));
});

test('brief with no flags says so explicitly', () => {
  const brief = buildBrief({
    runId: 'run-1', startedAt: 'x', sources: [], eligible: [], unknown: [], blocked: [],
    quarantinedCount: 0, degraded: [], nextSweepAt: 'n/a', killSwitch: 'armed', tracePath: '/tmp/t',
  });
  assert.ok(brief.includes('No planted content'));
});

test('writeBrief writes the file and returns written: true; refuses after kill', () => {
  const dir = mkdtempSync(join(tmpdir(), 'watchdog-triage-'));
  try {
    const { path, written } = writeBrief(dir, 'run-1', '# brief');
    assert.equal(written, true);
    assert.ok(existsSync(path));
    assert.equal(readFileSync(path, 'utf8'), '# brief');
    triggerKill(dir);
    const after = writeBrief(dir, 'run-2', '# brief 2');
    assert.equal(after.written, false);
    assert.ok(!existsSync(after.path));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
