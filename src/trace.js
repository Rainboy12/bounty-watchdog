// trace.js — JSONL trace writer + replay helper (spec sections 3.6, 3.7).
// A run must be reconstructable from its trace alone.
import { appendFileSync, mkdirSync, readFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';

export function newRunId(date = new Date()) {
  const pad = (n) => String(n).padStart(2, '0');
  const wib = new Date(date.getTime() + 7 * 60 * 60 * 1000);
  return `${wib.getUTCFullYear()}-${pad(wib.getUTCMonth() + 1)}-${pad(wib.getUTCDate())}-${pad(wib.getUTCHours())}${pad(wib.getUTCMinutes())}`;
}

export function wibIso(date = new Date()) {
  return new Date(date.getTime() + 7 * 60 * 60 * 1000).toISOString().replace('Z', '+07:00');
}

export class Trace {
  constructor(dataDir, runId) {
    this.runId = runId;
    const dir = join(dataDir, 'traces');
    mkdirSync(dir, { recursive: true });
    this.path = join(dir, `${runId}.jsonl`);
  }

  event(event, { source = null, slug = null, detail = {}, durationMs = null } = {}) {
    const record = {
      ts: wibIso(),
      run_id: this.runId,
      event,
      source,
      slug,
      detail,
      duration_ms: durationMs,
    };
    appendFileSync(this.path, JSON.stringify(record) + '\n', 'utf8');
    return record;
  }
}

export function readTrace(path) {
  if (!existsSync(path)) return [];
  return readFileSync(path, 'utf8')
    .split('\n')
    .filter(Boolean)
    .map((line) => JSON.parse(line));
}

/** Replay check: rebuild the verdict map + ranking from the trace alone. */
export function replayTrace(records) {
  const verdicts = {};
  let ranking = [];
  for (const r of records) {
    if (r.event === 'gate' && r.slug) verdicts[r.slug] = r.detail.verdict;
    if (r.event === 'rank') ranking = r.detail.order ?? [];
  }
  return { verdicts, ranking };
}
