// thresholds.test.js — LoopLasso lesson 2 acceptance tests.
// Every numeric guardrail constant carries a measured number in its
// comment (src/http.js). These tests ARE the measurement: healthy-run
// latency, slow-but-legitimate completion, and the timeout mechanism.
// The legitimate-slow case must NEVER be interrupted or killed.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { fetchJson, fetchWithRetry, TIMEOUT_MS, MAX_RETRIES, RETRY_BACKOFF_MS, MIN_HOST_INTERVAL_MS, getInfraStats, resetInfraStats } from '../../src/http.js';

function serve(handler) {
  const server = createServer(handler);
  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => {
      resolve({ server, base: `http://127.0.0.1:${server.address().port}` });
    });
  });
}

const slowHandler = (ms) => (req, res) => {
  setTimeout(() => { res.writeHead(200, { 'Content-Type': 'application/json' }); res.end('{"ok":true}'); }, ms);
};

test('constants match the measured values documented in src/http.js', () => {
  assert.equal(TIMEOUT_MS, 15_000);
  assert.equal(MAX_RETRIES, 2);
  assert.deepEqual(RETRY_BACKOFF_MS, [2000, 4000]);
  assert.equal(MIN_HOST_INTERVAL_MS, 2000);
});

test('healthy request completes in well under a second', async () => {
  const { server, base } = await serve((req, res) => { res.writeHead(200, { 'Content-Type': 'application/json' }); res.end('{"ok":true}'); });
  try {
    const t0 = Date.now();
    const data = await fetchJson(`${base}/ok`);
    assert.deepEqual(data, { ok: true });
    // Measured: healthy local requests complete in ~3-7ms.
    assert.ok(Date.now() - t0 < 1000, 'healthy request took too long');
  } finally {
    server.close();
  }
});

test('legitimate-slow 3s response completes inside the timeout', async () => {
  const { server, base } = await serve(slowHandler(3000));
  try {
    const t0 = Date.now();
    const data = await fetchJson(`${base}/slow3`);
    assert.deepEqual(data, { ok: true });
    const elapsed = Date.now() - t0;
    assert.ok(elapsed >= 2900 && elapsed < TIMEOUT_MS, `3s slow took ${elapsed}ms`);
  } finally {
    server.close();
  }
});

test('legitimate-slow 6s response completes inside the timeout and is NEVER interrupted or killed', async () => {
  const { server, base } = await serve(slowHandler(6000));
  try {
    resetInfraStats();
    const t0 = Date.now();
    // No kill signal is set in this test: nothing interrupts the request.
    const data = await fetchJson(`${base}/slow6`);
    assert.deepEqual(data, { ok: true });
    const elapsed = Date.now() - t0;
    assert.ok(elapsed >= 5900 && elapsed < TIMEOUT_MS, `6s slow took ${elapsed}ms`);
    assert.equal(getInfraStats().timeouts, 0, 'a legitimate-slow response must never count as a timeout');
  } finally {
    server.close();
  }
});

test('timeout mechanism fires: a 3s response with a 500ms timeout errors as timeout', async () => {
  const { server, base } = await serve(slowHandler(3000));
  try {
    resetInfraStats();
    const t0 = Date.now();
    await assert.rejects(fetchWithRetry(`${base}/slow3`, { timeoutMs: 500 }), (err) => {
      assert.equal(err.errorClass, 'timeout');
      return true;
    });
    // 3 attempts x 500ms + backoffs 2s + 4s (+ limiter waits) — bounded, never infinite.
    assert.ok(Date.now() - t0 < 20000, 'timeout test took too long');
    assert.equal(getInfraStats().timeouts, 3, 'one timeout per attempt');
  } finally {
    server.close();
  }
});
