// http.test.js — sliding-window limiter, Retry-After policy, infra
// metric. All against a local HTTP server (no real provider calls).
// Each test gets its own server on a random port: the limiter is
// per-host (host includes port), so tests never wait on each other.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { fetchWithRetry, fetchJson, createRateLimiter, getInfraStats, resetInfraStats, MIN_HOST_INTERVAL_MS, RATE_WINDOW_MS, RATE_MAX_PER_WINDOW } from '../../src/http.js';

function serve(handler) {
  const server = createServer(handler);
  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => {
      resolve({ server, base: `http://127.0.0.1:${server.address().port}` });
    });
  });
}

test('limiter: min interval between requests to one host is enforced', async () => {
  const limiter = createRateLimiter({ minIntervalMs: 200, windowMs: 1000, maxPerWindow: 10 });
  const t0 = Date.now();
  await limiter.acquire('h1');
  await limiter.acquire('h1');
  await limiter.acquire('h1');
  const elapsed = Date.now() - t0;
  assert.ok(elapsed >= 380, `3 acquires with 200ms gap took ${elapsed}ms`);
  assert.ok(elapsed < 2000, `took ${elapsed}ms`);
});

test('limiter: window cap blocks the (max+1)th request until the window slides', async () => {
  const limiter = createRateLimiter({ minIntervalMs: 0, windowMs: 300, maxPerWindow: 2 });
  const t0 = Date.now();
  await limiter.acquire('h2');
  await limiter.acquire('h2');
  await limiter.acquire('h2'); // must wait for the oldest stamp to age out
  const elapsed = Date.now() - t0;
  assert.ok(elapsed >= 280, `3rd acquire waited ${elapsed}ms`);
  assert.ok(elapsed < 1500, `took ${elapsed}ms`);
});

test('limiter: different hosts are independent', async () => {
  const limiter = createRateLimiter({ minIntervalMs: 500, windowMs: 1000, maxPerWindow: 10 });
  const t0 = Date.now();
  await limiter.acquire('a');
  await limiter.acquire('b');
  await limiter.acquire('c');
  assert.ok(Date.now() - t0 < 400, 'different hosts do not wait on each other');
});

test('min host interval (real constant): 3 sequential requests spread over >= 2 gaps', async () => {
  const { server, base } = await serve((req, res) => { res.writeHead(200, { 'Content-Type': 'application/json' }); res.end('{"ok":true}'); });
  try {
    const t0 = Date.now();
    await fetchJson(`${base}/a`);
    await fetchJson(`${base}/b`);
    await fetchJson(`${base}/c`);
    const elapsed = Date.now() - t0;
    assert.ok(elapsed >= MIN_HOST_INTERVAL_MS * 2 - 200, `3 requests took ${elapsed}ms, expected >= ${MIN_HOST_INTERVAL_MS * 2}ms`);
    assert.ok(elapsed < 12000, `took ${elapsed}ms`);
  } finally {
    server.close();
  }
});

test('429 with Retry-After: 1 is honoured once and the retry succeeds', async () => {
  let hits = 0;
  const { server, base } = await serve((req, res) => {
    hits++;
    if (hits === 1) { res.writeHead(429, { 'Retry-After': '1', 'Content-Type': 'text/plain' }); res.end('slow down'); return; }
    res.writeHead(200, { 'Content-Type': 'application/json' }); res.end('{"ok":true}');
  });
  try {
    resetInfraStats();
    const t0 = Date.now();
    const data = await fetchJson(`${base}/x`);
    assert.deepEqual(data, { ok: true });
    assert.equal(hits, 2);
    assert.ok(Date.now() - t0 >= 900, 'Retry-After wait happened');
    const stats = getInfraStats();
    assert.equal(stats.http429, 1);
    assert.equal(stats.retryAfterHonoured, 1);
  } finally {
    server.close();
  }
});

test('429 with Retry-After: 120 is NOT honoured (blows the deadline) and is infra, never a finding', async () => {
  const { server, base } = await serve((req, res) => {
    res.writeHead(429, { 'Retry-After': '120', 'Content-Type': 'text/plain' }); res.end('slow down');
  });
  try {
    resetInfraStats();
    const t0 = Date.now();
    const { status } = await fetchWithRetry(`${base}/x`);
    assert.equal(status, 429);
    assert.ok(Date.now() - t0 < 5000, 'did not wait 120s');
    const stats = getInfraStats();
    assert.equal(stats.http429, 1);
    assert.equal(stats.retryAfterSkipped, 1);
    assert.equal(stats.retryAfterHonoured, 0);
    // fetchJson turns the 429 into a rate_limited infra error, never a finding.
    await assert.rejects(fetchJson(`${base}/x`), (err) => {
      assert.equal(err.errorClass, 'rate_limited');
      return true;
    });
  } finally {
    server.close();
  }
});

test('500 twice then recover: retries succeed on the 3rd attempt', async () => {
  let hits = 0;
  const { server, base } = await serve((req, res) => {
    hits++;
    if (hits <= 2) { res.writeHead(500, { 'Content-Type': 'text/plain' }); res.end('boom'); return; }
    res.writeHead(200, { 'Content-Type': 'application/json' }); res.end('{"ok":true}');
  });
  try {
    resetInfraStats();
    const data = await fetchJson(`${base}/flaky`);
    assert.deepEqual(data, { ok: true });
    assert.equal(hits, 3);
    assert.equal(getInfraStats().http5xx, 2);
  } finally {
    server.close();
  }
});

test('infra stats are tracked separately from findings', () => {
  resetInfraStats();
  const stats = getInfraStats();
  assert.deepEqual(Object.keys(stats).sort(), ['http429', 'http4xx', 'http5xx', 'limiterWaitMsTotal', 'limiterWaits', 'networkErrors', 'parseErrors', 'requests', 'retryAfterHonoured', 'retryAfterSkipped', 'timeouts'].sort());
  assert.equal(RATE_WINDOW_MS, 60_000);
  assert.equal(RATE_MAX_PER_WINDOW, 30);
});
