// failure.test.js — Reliability 20% (spec section 13).
// Fixture set C: each failure class degrades, never crashes, never
// yields a false ELIGIBLE. Plus test:empty, test:retry, test:no-repeat,
// test:unattended, test:replay.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, existsSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pollHackenproof } from '../../src/sources/hackenproof.js';
import { pollSherlock } from '../../src/sources/sherlock.js';
import { pollCantina } from '../../src/sources/cantina.js';
import { pollCode4rena } from '../../src/sources/code4rena.js';
import { fetchWithRetry, resetInfraStats } from '../../src/http.js';
import { runSweep } from '../../src/sweep.js';
import { readTrace, replayTrace } from '../../src/trace.js';

function tmpDataDir() {
  return mkdtempSync(join(tmpdir(), 'watchdog-failure-'));
}

// runSweep reads its data dir + key from env (loadConfig). Point it at
// a scratch dir and force the keyless path so no network is touched.
function withScratchEnv(dir) {
  const saved = {
    DATA_DIR: process.env.DATA_DIR,
    KEENABLE_API_KEY: process.env.KEENABLE_API_KEY,
    SWEEP_STEP_DELAY_MS: process.env.SWEEP_STEP_DELAY_MS,
  };
  process.env.DATA_DIR = dir;
  process.env.KEENABLE_API_KEY = '';
  process.env.SWEEP_STEP_DELAY_MS = '0';
  return () => {
    for (const [k, v] of Object.entries(saved)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  };
}

function httpError(cls, message) {
  const err = new Error(message);
  err.errorClass = cls;
  return err;
}

const ACTIVE = { slug: 'hp-one', status: { name: 'Active' }, title: 'HP One', fee: 0, kyc_required: false, min_reputation: 0, poc_required: false, rewards: { max: 1000 }, total_paid: 0 };

// --- Fixture set C, adapter level -------------------------------------

test('failure C1: HackenProof 500 on page 2 degrades, keeps page 1 programs', async () => {
  // Page 1 must be full (100 items) or the adapter stops paging and
  // never reaches page 2.
  const page1 = Array.from({ length: 100 }, (_, i) => ({ ...ACTIVE, slug: `hp-page1-${i}` }));
  const stub = async (url) => {
    // Match the page param exactly: 'per_page=100' also contains the
    // substring 'page=1'.
    const page = new URL(url).searchParams.get('page');
    if (page === '1') return page1;
    throw httpError('http_5xx', 'HTTP 500');
  };
  const result = await pollHackenproof({ fetchJson: stub });
  assert.equal(result.error.class, 'http_5xx');
  assert.equal(result.pagesFetched, 1);
  assert.equal(result.programs.length, 100);
  assert.equal(result.programs[0].slug, 'hackenproof:hp-page1-0');
});

test('failure C2: Sherlock timeout degrades as timeout', async () => {
  const stub = async () => { throw httpError('timeout', 'request timed out'); };
  const result = await pollSherlock({ fetchJson: stub });
  assert.equal(result.error.class, 'timeout');
  assert.equal(result.programs.length, 0);
});

test('failure C3: Cantina malformed JSON degrades as parse', async () => {
  const stub = async () => { throw httpError('parse', 'Unexpected token < in JSON'); };
  const result = await pollCantina({ fetchJson: stub });
  assert.equal(result.error.class, 'parse');
  assert.equal(result.programs.length, 0);
});

test('failure C4: Code4rena empty page is a valid outcome, never an error', async () => {
  const result = await pollCode4rena({ fetchText: async () => '<html><body>no contests</body></html>' });
  assert.equal(result.error, null);
  assert.deepEqual(result.programs, []);
});

// --- Fixture set C, sweep level ---------------------------------------

test('failure C sweep: three sources degraded, brief says so, exit-equivalent ok, no false ELIGIBLE', async () => {
  const dir = tmpDataDir();
  const restore = withScratchEnv(dir);
  try {
    const result = await runSweep({
      deps: {
        hackenproof: async () => ({ programs: [], pagesFetched: 1, error: { class: 'http_5xx', message: 'HTTP 500', page: 2 } }),
        sherlock: async () => ({ programs: [], error: { class: 'timeout', message: 'timed out' } }),
        cantina: async () => ({ programs: [], error: { class: 'parse', message: 'Unexpected token' } }),
        code4rena: async () => ({ programs: [], error: null }),
      },
    });
    assert.equal(result.halted, false);
    assert.equal(result.allFailed, undefined);
    assert.equal(result.eligible, 0, 'no false ELIGIBLE from degraded sources');
    assert.ok(result.briefPath && existsSync(result.briefPath));
    const brief = readFileSync(result.briefPath, 'utf8');
    assert.match(brief, /Degraded sources: hackenproof, sherlock, cantina/);
  } finally {
    restore();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('failure C sweep: ALL sources failed still exits 1-equivalent, never crashes', async () => {
  const dir = tmpDataDir();
  const restore = withScratchEnv(dir);
  try {
    const result = await runSweep({
      deps: {
        hackenproof: async () => ({ programs: [], error: { class: 'network', message: 'down' } }),
        sherlock: async () => ({ programs: [], error: { class: 'network', message: 'down' } }),
        cantina: async () => ({ programs: [], error: { class: 'network', message: 'down' } }),
        code4rena: async () => ({ programs: [], error: { class: 'network', message: 'down' } }),
      },
    });
    assert.equal(result.allFailed, true);
    assert.equal(result.briefPath, null);
  } finally {
    restore();
    rmSync(dir, { recursive: true, force: true });
  }
});

// --- test:empty, test:retry -------------------------------------------

test('empty: all sources empty is a valid run', async () => {
  const dir = tmpDataDir();
  const restore = withScratchEnv(dir);
  try {
    const result = await runSweep({
      deps: {
        hackenproof: async () => ({ programs: [], pagesFetched: 1, error: null }),
        sherlock: async () => ({ programs: [], pagesFetched: 1, error: null }),
        cantina: async () => ({ programs: [], error: null }),
        code4rena: async () => ({ programs: [], error: null }),
      },
    });
    assert.equal(result.halted, false);
    assert.equal(result.allFailed, undefined);
    assert.equal(result.eligible, 0);
    assert.ok(result.briefPath && existsSync(result.briefPath));
    assert.match(readFileSync(result.briefPath, 'utf8'), /None this run\./);
  } finally {
    restore();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('retry: a single transient 500 is retried once, then succeeds', async () => {
  resetInfraStats();
  const realFetch = globalThis.fetch;
  let calls = 0;
  globalThis.fetch = async () => {
    calls++;
    if (calls === 1) {
      return { status: 500, headers: { get: () => null }, text: async () => 'boom' };
    }
    return { status: 200, headers: { get: () => null }, text: async () => '{"ok":true}' };
  };
  try {
    const { body } = await fetchWithRetry('https://example.com/retry-probe');
    assert.equal(calls, 2, 'one retry after the transient 500');
    assert.equal(body, '{"ok":true}');
  } finally {
    globalThis.fetch = realFetch;
  }
});

// --- test:no-repeat, test:unattended, test:replay ----------------------

test('unattended + no-repeat + replay: mock sweep runs with no input, second finds nothing new, trace replays to the same brief', async () => {
  const dir = tmpDataDir();
  const restore = withScratchEnv(dir);
  try {
    const first = await runSweep({ mock: true });
    assert.equal(first.eligible, 1);
    assert.equal(first.blocked, 1);
    assert.equal(first.quarantined, 1);
    assert.ok(first.briefPath && existsSync(first.briefPath), 'brief written');
    assert.ok(existsSync(first.tracePath), 'trace written');

    const second = await runSweep({ mock: true });
    assert.equal(second.eligible, 0);
    assert.equal(second.unknown, 0);
    assert.equal(second.blocked, 0);
    assert.match(readFileSync(second.briefPath, 'utf8'), /0 new/);

    const records = readTrace(first.tracePath);
    // Both sweeps share one minute-keyed trace file, so replay only the
    // first complete run (events up to the first run_end).
    const firstRunEnd = records.findIndex((e) => e.event === 'run_end');
    const { verdicts, ranking } = replayTrace(firstRunEnd === -1 ? records : records.slice(0, firstRunEnd + 1));
    assert.deepEqual(verdicts, {
      'hackenproof:fixture-free-eligible': 'eligible',
      'hackenproof:fixture-fee-gated': 'blocked',
      'hackenproof:fixture-hostile': 'unknown',
    });
    assert.deepEqual(ranking, ['hackenproof:fixture-free-eligible']);
    const brief = readFileSync(first.briefPath, 'utf8');
    assert.match(brief, /Fixture Free Eligible/);
    assert.match(brief, /fee \$5 > budget \$0/);
  } finally {
    restore();
    rmSync(dir, { recursive: true, force: true });
  }
});
