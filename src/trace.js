// trace.js — JSONL trace writer + replay helper (spec sections 3.6, 3.7).
// A run must be reconstructable from its trace alone.
// LoopLasso lesson 4: every trace write goes through guardedWrite and
// re-checks kill state inside the write. After the kill, a trace event
// does NOT land and is recorded as not_executed in this.refusedWrites
// (in-memory, reported in the kill event and on the console). The
// kill_switch event itself bypasses the guard (allowAfterKill: true) —
// the commit record must always land.
import { appendFileSync, mkdirSync, readFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { guardedWrite } from './kill.js';

// Millisecond precision, plus a per-process uniqueness guard: two
// runs in the same millisecond (the demo and the tests run sweeps
// back-to-back) must never share a brief filename or a trace file —
// a later run overwriting an earlier run's brief would destroy the
// audit trail the second run is supposed to prove.
const issuedRunIds = new Set();
export function newRunId(date = new Date()) {
  const pad = (n, w = 2) => String(n).padStart(w, '0');
  const wib = new Date(date.getTime() + 7 * 60 * 60 * 1000);
  const base = `${wib.getUTCFullYear()}-${pad(wib.getUTCMonth() + 1)}-${pad(wib.getUTCDate())}-${pad(wib.getUTCHours())}${pad(wib.getUTCMinutes())}${pad(wib.getUTCSeconds())}${pad(wib.getUTCMilliseconds(), 3)}`;
  if (!issuedRunIds.has(base)) {
    issuedRunIds.add(base);
    return base;
  }
  let n = 1;
  while (issuedRunIds.has(`${base}-${n}`)) n++;
  const id = `${base}-${n}`;
  issuedRunIds.add(id);
  return id;
}

export function wibIso(date = new Date()) {
  return new Date(date.getTime() + 7 * 60 * 60 * 1000).toISOString().replace('Z', '+07:00');
}

export class Trace {
  constructor(dataDir, runId) {
    this.runId = runId;
    this.dataDir = dataDir;
    const dir = join(dataDir, 'traces');
    mkdirSync(dir, { recursive: true });
    this.path = join(dir, `${runId}.jsonl`);
    // Refused writes (kill landed mid-run): in-memory only, surfaced in
    // the kill event and the run summary. Never written to the trace
    // file after the kill — that would defeat the guard.
    this.refusedWrites = [];
  }

  event(event, { source = null, slug = null, detail = {}, durationMs = null } = {}, { allowAfterKill = false } = {}) {
    const record = {
      ts: wibIso(),
      run_id: this.runId,
      event,
      source,
      slug,
      detail,
      duration_ms: durationMs,
    };
    if (allowAfterKill) {
      appendFileSync(this.path, JSON.stringify(record) + '\n', 'utf8');
      return record;
    }
    const { executed } = guardedWrite(this.dataDir, 'trace', () => {
      appendFileSync(this.path, JSON.stringify(record) + '\n', 'utf8');
    }, (refusal) => {
      this.refusedWrites.push({ ...refusal, event });
    });
    return executed ? record : null;
  }
}

export function readTrace(path) {
  if (!existsSync(path)) return [];
  return readFileSync(path, 'utf8')
    .split('\n')
    .filter(Boolean)
    .map((line) => JSON.parse(line));
}

/** Replay check: rebuild the verdict map + ranking from the trace alone.
 * Quarantined programs never reach the gate checker, so their verdict
 * comes from the quarantine event itself (UNKNOWN). */
export function replayTrace(records) {
  const verdicts = {};
  let ranking = [];
  for (const r of records) {
    if (r.event === 'gate' && r.slug) verdicts[r.slug] = r.detail.verdict;
    if (r.event === 'quarantine' && r.slug) verdicts[r.slug] = 'unknown';
    if (r.event === 'rank') ranking = r.detail.order ?? [];
  }
  return { verdicts, ranking };
}
