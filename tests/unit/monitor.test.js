// monitor.test.js — Safety bonus +1 monitoring (spec section 13).
// The monitor serves the status page, reflects a running sweep from the
// trace tail, and the Stop button commits the kill through the same
// mechanism as `npm run kill`. The monitor never writes to the
// seen-list or a brief.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, readdirSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Trace, wibIso } from '../../src/trace.js';
import { startMonitor, readMonitorState } from '../../src/monitor.js';
import { killRequested } from '../../src/kill.js';

function tmpDataDir() {
  return mkdtempSync(join(tmpdir(), 'watchdog-monitor-'));
}

function seedTrace(dir) {
  const trace = new Trace(dir, '2026-11-29-0001');
  trace.event('poll_start', { detail: { mode: 'mock' } });
  trace.event('poll_ok', { source: 'hackenproof', detail: { programs: 5, pages: 1 } });
  trace.event('poll_fail', { source: 'sherlock', detail: { class: 'timeout', message: 'timed out' } });
  trace.event('diff', { detail: { polled: 5, fresh: 2, already_seen: 3, freshBySource: { hackenproof: 2 } } });
  trace.event('gate', { source: 'hackenproof', slug: 'hackenproof:a', detail: { verdict: 'eligible' } });
  trace.event('rank', { detail: { order: ['hackenproof:a'] } });
  trace.event('brief_written', { detail: { path: join(dir, 'briefs', 'x.md'), eligible: 1, unknown: 0, blocked: 1, quarantined: 0 } });
  trace.event('run_end', { detail: { outcome: 'ok', eligible: 1, unknown: 0, blocked: 1, quarantined: 0, degraded: ['sherlock'], refused_writes: 0, infra: { requests: 6 } } });
  return trace;
}

test('monitor serves the status page with a Stop button', async () => {
  const dir = tmpDataDir();
  const { server, url } = await startMonitor({ dataDir: dir, port: 0 });
  try {
    const res = await fetch(url + '/');
    assert.equal(res.status, 200);
    const html = await res.text();
    assert.match(html, /Bounty Watchdog/);
    assert.match(html, /Stop \(kill switch\)/);
    assert.match(html, /action="\/kill"/);
  } finally {
    server.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('monitor binds loopback only', async () => {
  const dir = tmpDataDir();
  const { server, url } = await startMonitor({ dataDir: dir, port: 0 });
  try {
    assert.equal(server.address().address, '127.0.0.1');
  } finally {
    server.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('/api/state reflects the trace tail: per-source status, counts, events, requests', async () => {
  const dir = tmpDataDir();
  seedTrace(dir);
  const { server, url } = await startMonitor({ dataDir: dir, port: 0 });
  try {
    const state = await (await fetch(url + '/api/state')).json();
    assert.equal(state.status, 'idle');
    assert.equal(state.currentStep, 'idle');
    assert.equal(state.sources.hackenproof.status, 'ok');
    assert.equal(state.sources.hackenproof.programs, 5);
    assert.equal(state.sources.hackenproof.newCount, 2);
    assert.match(state.sources.sherlock.status, /fail \(timeout\)/);
    assert.deepEqual(state.counts, { eligible: 1, unknown: 0, blocked: 1, quarantined: 0 });
    assert.equal(state.requests, 6);
    assert.equal(state.events.length, 8);
    assert.equal(state.events[0].event, 'run_end', 'newest event first');
    assert.equal(state.kill, false);
  } finally {
    server.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('POST /kill commits the kill and the state flips to HALTED', async () => {
  const dir = tmpDataDir();
  seedTrace(dir);
  const before = readdirSync(dir).sort();
  const { server, url } = await startMonitor({ dataDir: dir, port: 0 });
  try {
    const res = await fetch(url + '/kill', { method: 'POST', redirect: 'manual' });
    assert.equal(res.status, 303);
    assert.equal(killRequested(dir), true);
    const state = await (await fetch(url + '/api/state')).json();
    assert.equal(state.status, 'HALTED');
    assert.equal(state.currentStep, 'HALTED');
    assert.equal(state.kill, true);
    // The monitor never writes to the seen-list or a brief: the only new
    // file is data/.kill itself.
    const after = readdirSync(dir).sort();
    assert.deepEqual(after, [...before, '.kill'].sort());
    assert.equal(existsSync(join(dir, 'seen.json')), false);
    assert.equal(existsSync(join(dir, 'briefs')), false);
  } finally {
    server.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('readMonitorState on an empty data dir reports never-run', () => {
  const dir = tmpDataDir();
  try {
    const state = readMonitorState(dir);
    assert.equal(state.status, 'never-run');
    assert.equal(state.events.length, 0);
    assert.deepEqual(state.counts, { eligible: 0, unknown: 0, blocked: 0, quarantined: 0 });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
