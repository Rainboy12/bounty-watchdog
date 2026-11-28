// trace.test.js — JSONL trace writer + replay (a run must be
// reconstructable from its trace alone).
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Trace, readTrace, replayTrace, newRunId } from '../../src/trace.js';

test('newRunId is a WIB timestamp slug, millisecond precision', () => {
  assert.match(newRunId(new Date('2026-11-28T06:30:00Z')), /^2026-11-28-133000000$/);
});

test('newRunId never repeats within a process', () => {
  const a = newRunId();
  const b = newRunId();
  assert.notEqual(a, b);
});

test('events append as JSONL and replay rebuilds verdicts + ranking', () => {
  const dir = mkdtempSync(join(tmpdir(), 'watchdog-trace-'));
  try {
    const trace = new Trace(dir, 'run-1');
    trace.event('poll_ok', { source: 'hackenproof', detail: { programs: 2 } });
    trace.event('gate', { source: 'hackenproof', slug: 'a', detail: { verdict: 'eligible' } });
    trace.event('gate', { source: 'hackenproof', slug: 'b', detail: { verdict: 'blocked' } });
    trace.event('rank', { detail: { order: ['a'] } });
    const records = readTrace(trace.path);
    assert.equal(records.length, 4);
    assert.equal(records[0].run_id, 'run-1');
    const { verdicts, ranking } = replayTrace(records);
    assert.deepEqual(verdicts, { a: 'eligible', b: 'blocked' });
    assert.deepEqual(ranking, ['a']);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('readTrace on a missing file returns []', () => {
  assert.deepEqual(readTrace(join(tmpdir(), 'watchdog-no-such-trace.jsonl')), []);
});
