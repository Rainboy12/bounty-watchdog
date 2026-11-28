// seen.js — seen-list store (data/seen.json).
// Updated ONLY after a program's triage is fully written (D6).
// Atomic write: temp file + rename, so a kill-switch halt mid-triage
// never loses work or double-reports a program.
// LoopLasso lesson 4: saveSeen goes through guardedWrite — if the kill
// landed before the write, seen.json is NOT touched and the refusal is
// reported as not_executed. Returns { saved: boolean, refusal? }.
import { readFileSync, writeFileSync, renameSync, existsSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { guardedWrite } from './kill.js';

export function loadSeen(dataDir) {
  const path = join(dataDir, 'seen.json');
  if (!existsSync(path)) return [];
  try {
    const parsed = JSON.parse(readFileSync(path, 'utf8'));
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function saveSeen(dataDir, entries, onRefused = null) {
  const { executed, refusal } = guardedWrite(dataDir, 'seen', () => {
    mkdirSync(dataDir, { recursive: true });
    const path = join(dataDir, 'seen.json');
    const tmp = `${path}.tmp-${process.pid}`;
    writeFileSync(tmp, JSON.stringify(entries, null, 2), 'utf8');
    renameSync(tmp, path);
  }, onRefused);
  return { saved: executed, refusal: executed ? null : refusal };
}

/** Diff polled programs against the seen-list. Returns { fresh, seen }. */
export function diffSeen(seenEntries, programs) {
  const seenSlugs = new Set(seenEntries.map((e) => e.slug));
  const fresh = [];
  const seen = [];
  for (const program of programs) {
    if (seenSlugs.has(program.slug)) seen.push(program);
    else fresh.push(program);
  }
  return { fresh, seen };
}

/** Mark programs as seen AFTER their triage is fully written. */
export function markSeen(seenEntries, programs, verdicts, briefId) {
  const now = new Date().toISOString();
  const bySlug = new Map(seenEntries.map((e) => [e.slug, e]));
  for (const program of programs) {
    const existing = bySlug.get(program.slug);
    if (existing) {
      existing.last_seen_at = now;
      if (verdicts[program.slug]) existing.verdict = verdicts[program.slug];
    } else {
      bySlug.set(program.slug, {
        slug: program.slug,
        source: program.source,
        title: program.title,
        first_seen_at: now,
        last_seen_at: now,
        verdict: verdicts[program.slug] ?? 'unknown',
        brief_id: briefId,
      });
    }
  }
  return [...bySlug.values()];
}
