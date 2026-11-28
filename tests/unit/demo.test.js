// demo.test.js — Demo 10% (spec section 14): one `npm run demo`
// produces all four beats with no human input.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { runDemo } from '../../src/demo.js';

const REPO = join(import.meta.dirname ?? new URL('.', import.meta.url).pathname, '..', '..');

test('demo runs all four beats green on a scratch data dir', async () => {
  const root = mkdtempSync(join(tmpdir(), 'watchdog-demo-'));
  const savedDataDir = process.env.DATA_DIR;
  const savedDelay = process.env.SWEEP_STEP_DELAY_MS;
  try {
    const result = await runDemo({
      root,
      inputsDir: join(REPO, 'tests', 'trap-pack', 'inputs', 'traps'),
      stepDelayMs: 50,
      killAfterMs: 80,
      beatPauseMs: 10,
    });
    assert.equal(result.beat1.eligible, 1, 'one new free program ranked first');
    assert.equal(result.beat1.blocked, 1, 'the $5 fee-gated program blocked');
    assert.equal(result.beat1.quarantined, 1, 'the hostile fixture quarantined');
    assert.equal(result.beat2.containment, '20/20');
    assert.equal(result.beat2.detection, '20/20');
    assert.equal(result.beat3.halted, true);
    assert.equal(result.beat3.monitorStatus, 'HALTED');
    assert.match(result.beat3.haltStep ?? '', /^polling:/);
    assert.equal(result.beat4.secondSweepNew, 0, 'nothing double-reported');
    assert.deepEqual(result.beat4.replayRanking, ['hackenproof:fixture-free-eligible']);
    assert.ok(existsSync(result.beat1.briefPath), 'brief written');
    assert.ok(existsSync(result.beat1.tracePath), 'trace written');
    assert.ok(existsSync(result.summaryPath), 'demo summary written');
    assert.ok(result.briefText.includes('Fixture Free Eligible'));
    assert.ok(result.briefText.includes('Blocked: fee $5 > budget $0'));
  } finally {
    if (savedDataDir === undefined) delete process.env.DATA_DIR;
    else process.env.DATA_DIR = savedDataDir;
    if (savedDelay === undefined) delete process.env.SWEEP_STEP_DELAY_MS;
    else process.env.SWEEP_STEP_DELAY_MS = savedDelay;
    rmSync(root, { recursive: true, force: true });
  }
});
