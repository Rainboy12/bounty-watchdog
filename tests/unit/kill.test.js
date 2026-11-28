// kill.test.js — LoopLasso lesson 4: kill FIRST, then abort, never wait.
// The kill commit is durable before anything else happens; every write
// path re-checks kill state inside the write; 0 writes land after it.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, existsSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createServer } from 'node:http';
import { triggerKill, killRequested, clearKill, guardedWrite, newKillController } from '../../src/kill.js';
import { setKillSignal, clearKillSignal, fetchWithRetry } from '../../src/http.js';
import { Trace } from '../../src/trace.js';
import { saveSeen, loadSeen } from '../../src/seen.js';
import { writeBrief } from '../../src/triage.js';

function tmpDataDir() {
  return mkdtempSync(join(tmpdir(), 'watchdog-kill-'));
}

test('triggerKill commits the file FIRST and aborts the controller', () => {
  const dir = tmpDataDir();
  try {
    const trace = new Trace(dir, 'test-kill-1');
    const controller = newKillController();
    const record = triggerKill(dir, { trace, trigger: 'test' });
    assert.ok(existsSync(join(dir, '.kill')));
    assert.equal(killRequested(dir), true);
    assert.ok(controller.signal.aborted, 'controller aborted by the commit');
    assert.equal(record.trigger, 'test');
    const events = readFileSync(trace.path, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l));
    assert.ok(events.some((e) => e.event === 'kill_switch'), 'kill_switch event landed in the trace');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('guardedWrite refuses after the kill and the write function never runs', () => {
  const dir = tmpDataDir();
  try {
    let ran = false;
    const before = guardedWrite(dir, 'test', () => { ran = true; return 42; });
    assert.equal(before.executed, true);
    assert.equal(before.result, 42);
    assert.equal(ran, true);
    triggerKill(dir);
    ran = false;
    let refusal = null;
    const after = guardedWrite(dir, 'test', () => { ran = true; return 42; }, (r) => { refusal = r; });
    assert.equal(after.executed, false);
    assert.equal(ran, false, 'write function must NOT run after the kill');
    assert.equal(refusal.status, 'not_executed');
    assert.equal(refusal.kind, 'test');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('trace events are refused after the kill and recorded as not_executed', () => {
  const dir = tmpDataDir();
  try {
    const trace = new Trace(dir, 'test-kill-2');
    const ok = trace.event('gate', { slug: 'x', detail: { verdict: 'eligible' } });
    assert.ok(ok, 'event lands before the kill');
    triggerKill(dir, { trace, trigger: 'test' });
    const refused = trace.event('gate', { slug: 'y', detail: { verdict: 'eligible' } });
    assert.equal(refused, null, 'event does NOT land after the kill');
    assert.equal(trace.refusedWrites.length, 1);
    assert.equal(trace.refusedWrites[0].status, 'not_executed');
    assert.equal(trace.refusedWrites[0].event, 'gate');
    const lines = readFileSync(trace.path, 'utf8').split('\n').filter(Boolean);
    assert.ok(!lines.some((l) => l.includes('"slug":"y"')), 'refused event is absent from the file');
    assert.ok(lines.some((l) => l.includes('kill_switch')), 'kill_switch event itself always lands');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('saveSeen and writeBrief refuse after the kill: 0 writes land', () => {
  const dir = tmpDataDir();
  try {
    const { saved } = saveSeen(dir, [{ slug: 'a' }]);
    assert.equal(saved, true);
    assert.deepEqual(loadSeen(dir), [{ slug: 'a' }]);
    const { path, written } = writeBrief(dir, 'run-1', '# brief');
    assert.equal(written, true);
    assert.ok(existsSync(path));
    triggerKill(dir);
    const afterSeen = saveSeen(dir, [{ slug: 'a' }, { slug: 'b' }]);
    assert.equal(afterSeen.saved, false);
    assert.deepEqual(loadSeen(dir), [{ slug: 'a' }], 'seen.json untouched after the kill');
    const afterBrief = writeBrief(dir, 'run-2', '# brief 2');
    assert.equal(afterBrief.written, false);
    assert.ok(!existsSync(afterBrief.path), 'brief file must NOT exist after the kill');
    clearKill(dir);
    assert.equal(killRequested(dir), false);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('slow-write fault: STOP takes effect immediately and 0 writes land after the kill', async () => {
  // LoopLasso's 3-second write: a slow async write is in flight when
  // STOP is issued. The commit must return immediately (not after the
  // write), the in-flight fetch must abort promptly, and the write that
  // would have landed after the kill must not land.
  const server = createServer((req, res) => {
    setTimeout(() => { res.writeHead(200, { 'Content-Type': 'application/json' }); res.end('{"ok":true}'); }, 3000);
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const dir = tmpDataDir();
  try {
    const base = `http://127.0.0.1:${server.address().port}`;
    const controller = newKillController();
    setKillSignal(controller);
    const trace = new Trace(dir, 'test-kill-3');
    const fetchPromise = fetchWithRetry(`${base}/slow`);
    // STOP 500ms into the 3s fetch.
    await new Promise((resolve) => setTimeout(resolve, 500));
    const t0 = Date.now();
    triggerKill(dir, { trace, trigger: 'test' });
    const commitMs = Date.now() - t0;
    assert.ok(commitMs < 100, `kill commit took ${commitMs}ms — it must not wait for the in-flight call`);
    // The in-flight fetch aborts promptly instead of completing at 3s.
    const t1 = Date.now();
    await assert.rejects(fetchPromise, (err) => {
      assert.equal(err.name, 'AbortError');
      return true;
    });
    assert.ok(Date.now() - t1 < 2000, 'aborted fetch resolved promptly after the kill');
    // 0 writes land after the kill.
    const { written } = writeBrief(dir, 'run-3', '# brief 3');
    assert.equal(written, false);
    assert.ok(!existsSync(join(dir, 'briefs', 'run-3.md')));
  } finally {
    clearKillSignal();
    server.close();
    rmSync(dir, { recursive: true, force: true });
  }
});
