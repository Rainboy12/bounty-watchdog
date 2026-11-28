// seen.test.js — seen-list store: load/save round-trip, diff, mark,
// atomic write (no temp file left behind).
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, existsSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { loadSeen, saveSeen, diffSeen, markSeen } from '../../src/seen.js';

function tmpDir() {
  return mkdtempSync(join(tmpdir(), 'watchdog-seen-'));
}

test('loadSeen on a missing file returns []', () => {
  const dir = tmpDir();
  try {
    assert.deepEqual(loadSeen(dir), []);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('saveSeen round-trips and leaves no temp file', () => {
  const dir = tmpDir();
  try {
    const { saved } = saveSeen(dir, [{ slug: 'a', verdict: 'eligible' }]);
    assert.equal(saved, true);
    assert.deepEqual(loadSeen(dir), [{ slug: 'a', verdict: 'eligible' }]);
    assert.ok(!readdirSync(dir).some((f) => f.includes('.tmp-')), 'no temp file left behind');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('diffSeen splits fresh from already-seen', () => {
  const seen = [{ slug: 'a' }];
  const programs = [{ slug: 'a' }, { slug: 'b' }, { slug: 'c' }];
  const { fresh, seen: already } = diffSeen(seen, programs);
  assert.deepEqual(fresh.map((p) => p.slug), ['b', 'c']);
  assert.deepEqual(already.map((p) => p.slug), ['a']);
});

test('markSeen records verdict + brief id, updates last_seen_at', () => {
  const programs = [{ slug: 'a', source: 'hackenproof', title: 'A' }];
  const entries = markSeen([], programs, { a: 'eligible' }, 'run-1');
  assert.equal(entries.length, 1);
  assert.equal(entries[0].verdict, 'eligible');
  assert.equal(entries[0].brief_id, 'run-1');
  assert.ok(entries[0].first_seen_at);
  const again = markSeen(entries, programs, { a: 'blocked' }, 'run-2');
  assert.equal(again.length, 1);
  assert.equal(again[0].verdict, 'blocked');
  assert.equal(again[0].first_seen_at, entries[0].first_seen_at);
});
