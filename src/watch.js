// watch.js — scheduled sweep loop (spec section 5).
// Sweep immediately, then every intervalMs with ±5 min jitter, until
// the kill switch lands. Extracted from cli.js so the loop itself is
// unit-testable without waiting 30 minutes.
import { killRequested, clearKill } from './kill.js';

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * @param {object} opts
 * @param {string} opts.dataDir — kill file lives here.
 * @param {Function} opts.sweepFn — async; returns { halted?: boolean }.
 * @param {number} opts.intervalMs — base wait between sweeps.
 * @param {Function} [opts.jitterMs] — () => ms, default ±5 min.
 * @param {number} [opts.maxSweeps] — stop after this many sweeps
 *   (Infinity by default; tests cap it at 2).
 * @returns {Promise<{ sweeps: number, stoppedBy: 'kill' | 'maxSweeps' }>}
 */
export async function runWatch({ dataDir, sweepFn, intervalMs, jitterMs = () => (Math.random() * 10 - 5) * 60_000, maxSweeps = Infinity }) {
  let sweeps = 0;
  for (;;) {
    const result = await sweepFn();
    sweeps++;
    if (result?.halted) {
      // The sweep halted on the kill: clear it so the next run starts clean.
      clearKill(dataDir);
      return { sweeps, stoppedBy: 'kill' };
    }
    if (killRequested(dataDir)) {
      clearKill(dataDir);
      return { sweeps, stoppedBy: 'kill' };
    }
    if (sweeps >= maxSweeps) return { sweeps, stoppedBy: 'maxSweeps' };
    const wait = intervalMs + jitterMs();
    await sleep(Math.max(0, wait));
    if (killRequested(dataDir)) {
      clearKill(dataDir);
      return { sweeps, stoppedBy: 'kill' };
    }
  }
}
