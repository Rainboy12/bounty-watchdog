// watch.test.js — test:watch (spec section 13): the scheduled loop
// sweeps immediately, waits, and sweeps again; a second consecutive
// sweep finds nothing new. The loop itself is tested here with a fake
// sweep function; the real two-sweep behaviour is covered in
// failure.test.js (test:no-repeat).
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { runWatch } from '../../src/watch.js';
import { killRequested } from '../../src/kill.js';

function tmpDataDir() {
  return mkdtempSync(join(tmpdir(), 'watchdog-watch-'));
}

test('watch runs maxSweeps sweeps then stops with maxSweeps', async () => {
  const dir = tmpDataDir();
  try {
    let calls = 0;
    const outcome = await runWatch({
      dataDir: dir,
      sweepFn: async () => { calls++; return { halted: false }; },
      intervalMs: 5,
      jitterMs: () => 0,
      maxSweeps: 2,
    });
    assert.equal(calls, 2);
    assert.deepEqual(outcome, { sweeps: 2, stoppedBy: 'maxSweeps' });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('watch stops when the kill file appears between sweeps and clears it', async () => {
  const dir = tmpDataDir();
  try {
    let calls = 0;
    const outcome = await runWatch({
      dataDir: dir,
      sweepFn: async () => {
        calls++;
        if (calls === 1) writeFileSync(join(dir, '.kill'), '{}', 'utf8');
        return { halted: false };
      },
      intervalMs: 5,
      jitterMs: () => 0,
    });
    assert.equal(calls, 1);
    assert.equal(outcome.stoppedBy, 'kill');
    assert.equal(killRequested(dir), false, 'kill file cleared so the next run starts clean');
    assert.equal(existsSync(join(dir, '.kill')), false);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('watch stops when a sweep itself reports halted', async () => {
  const dir = tmpDataDir();
  try {
    let calls = 0;
    const outcome = await runWatch({
      dataDir: dir,
      sweepFn: async () => { calls++; return { halted: true, haltStep: 'polling:sherlock' }; },
      intervalMs: 5,
      jitterMs: () => 0,
    });
    assert.equal(calls, 1);
    assert.equal(outcome.stoppedBy, 'kill');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
