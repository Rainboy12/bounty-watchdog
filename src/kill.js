// kill.js — one-action kill switch (spec section 8 + LoopLasso lesson 4:
// kill FIRST, then abort, never wait).
// Commit order is the whole point: triggerKill writes data/.kill AND
// records the kill in the trace AND aborts the shared AbortController
// BEFORE anything else happens. A slow or non-cancellable write must
// never delay the commit (LoopLasso's 3-second write fault: STOP took
// effect immediately, 0 writes landed after the kill).
// Every write path (traces, seen.json, briefs) goes through guardedWrite,
// which re-checks kill state INSIDE the write: if killed, the write does
// NOT land and is recorded as not_executed (kept in memory, reported in
// the kill event and on the console).
import { writeFileSync, existsSync, rmSync } from 'node:fs';
import { join } from 'node:path';

export function killFilePath(dataDir) {
  return join(dataDir, '.kill');
}

// The shared abort controller for in-flight fetches. The sweep creates
// one per run, hands it to http.js via setKillSignal, and triggerKill
// aborts it. A new controller per triggerKill call keeps the abort
// observable from tests (see tests/unit/kill.test.js).
let activeController = null;

export function newKillController() {
  activeController = new AbortController();
  return activeController;
}

export function getKillController() {
  return activeController;
}

/**
 * Commit the kill, FIRST, then abort pending work.
 * Order (deliberate, do not reorder):
 *   1. write data/.kill (sync, so the commit is durable before we return);
 *   2. record the kill in the trace (allowAfterKill — the trace write
 *      itself must not be refused by the guard it is recording);
 *   3. abort the shared controller — in-flight fetches fail immediately
 *      with AbortError instead of being waited on.
 * Nothing here waits on any in-flight call. Returns the commit record.
 */
export function triggerKill(dataDir, { trace = null, trigger = 'cli', detail = {} } = {}) {
  const committedAt = new Date().toISOString();
  const record = { triggered_at: committedAt, trigger, ...detail };
  // 1. Commit FIRST — durable before anything else.
  writeFileSync(killFilePath(dataDir), JSON.stringify(record), 'utf8');
  // 2. Record it in the trace (bypasses the write guard on purpose).
  if (trace) {
    trace.event('kill_switch', { detail: { trigger, committed_at: committedAt, ...detail } }, { allowAfterKill: true });
  }
  // 3. Abort pending work WITHOUT waiting for any in-flight call.
  if (activeController && !activeController.signal.aborted) activeController.abort();
  return record;
}

export function killRequested(dataDir) {
  return existsSync(killFilePath(dataDir));
}

export function clearKill(dataDir) {
  if (existsSync(killFilePath(dataDir))) rmSync(killFilePath(dataDir));
}

/**
 * Guarded write: re-check kill state INSIDE the same write operation.
 * If killed, fn() is never called, the write does NOT land, and the
 * refusal is reported via onRefused ({ kind, status: 'not_executed',
 * at }). Returns { executed: boolean, result? }.
 * kind is a short label for the write ('trace', 'seen', 'brief').
 */
export function guardedWrite(dataDir, kind, fn, onRefused = null) {
  if (killRequested(dataDir)) {
    const refusal = { kind, status: 'not_executed', at: new Date().toISOString() };
    if (onRefused) onRefused(refusal);
    return { executed: false, refusal };
  }
  return { executed: true, result: fn() };
}
