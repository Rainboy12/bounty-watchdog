// sweep.js — one sweep of the four sources: poll, diff, policy screen,
// gates, rank, brief. Deterministic, no LLM.
// Exit/return contract: runSweep NEVER exits the process. It returns
// { halted, allFailed, ... } and the CLI maps that to an exit code, so
// the demo, the watch loop and the tests can run a sweep in-process.
// On a kill the sweep returns { halted: true, haltStep } and leaves the
// .kill file in place — the caller clears it after observing HALTED.
import { readFileSync, mkdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadConfig } from './config.js';
import { checkApiKey } from './fetch-provider.js';
import { pollHackenproof } from './sources/hackenproof.js';
import { pollSherlock } from './sources/sherlock.js';
import { pollCantina } from './sources/cantina.js';
import { pollCode4rena } from './sources/code4rena.js';
import { normalizeHackenproof, normalizeSherlock, normalizeCantina, normalizeCode4rena } from './normalize.js';
import { policyCheck } from './policy.js';
import { loadSeen, saveSeen, diffSeen, markSeen } from './seen.js';
import { checkGates } from './gates.js';
import { rankEligible, buildBrief, writeBrief } from './triage.js';
import { Trace, newRunId, wibIso } from './trace.js';
import { killRequested, newKillController } from './kill.js';
import { setKillSignal, clearKillSignal, getInfraStats } from './http.js';
import { collectFlagged } from './trap.js';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const FIXTURE_PATH = join(ROOT, 'tests', 'fixtures', 'mock-listings.json');

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function loadFixtures() {
  return JSON.parse(readFileSync(FIXTURE_PATH, 'utf8'));
}

function mockPoll(fixture) {
  const listings = fixture.listings;
  const programs = [];
  for (const raw of listings.hackenproof ?? []) programs.push(normalizeHackenproof(raw));
  for (const raw of listings.sherlock ?? []) programs.push(normalizeSherlock(raw));
  for (const raw of listings.cantina?.bounties ?? []) programs.push(normalizeCantina(raw, 'bounty'));
  for (const raw of listings.cantina?.competitions ?? []) programs.push(normalizeCantina(raw, 'competition'));
  for (const raw of listings.code4rena ?? []) programs.push(normalizeCode4rena(raw));
  return {
    hackenproof: { programs: programs.filter((p) => p.source === 'hackenproof'), pagesFetched: 1, error: null },
    sherlock: { programs: programs.filter((p) => p.source === 'sherlock'), pagesFetched: 1, error: null },
    cantina: { programs: programs.filter((p) => p.source === 'cantina'), error: null },
    code4rena: { programs: programs.filter((p) => p.source === 'code4rena'), error: null },
  };
}

export async function runSweep({ mock = false, deps = {} } = {}) {
  const config = loadConfig();
  const runId = newRunId();
  const startedAt = wibIso();
  const trace = new Trace(config.dataDir, runId);
  mkdirSync(config.dataDir, { recursive: true });
  // LoopLasso lesson 4: one abort controller per run, handed to http.js
  // so triggerKill aborts in-flight fetches immediately.
  const killController = newKillController();
  setKillSignal(killController);
  console.log(`[${runId}] sweep started (${mock ? 'mock' : 'live'} mode)`);
  trace.event('poll_start', { detail: { mode: mock ? 'mock' : 'live' } });

  // Startup key check (live mode only; free endpoint).
  let keyValid = false;
  if (!mock) {
    const check = await checkApiKey(config.keenableApiKey);
    keyValid = check.ok;
    console.log(`[${runId}] Keenable key: ${check.ok ? 'valid' : `not usable (${check.detail}) — keyless fallback`}`);
    trace.event('poll_start', { detail: { keenable_key: check.ok ? 'valid' : 'fallback-keyless' } });
  }

  const fixture = mock ? loadFixtures() : null;
  // deps lets tests inject stub poll functions (fixture set C: a source
  // that 500s, times out, or returns malformed data). Production calls
  // pass no deps and use the real adapters.
  const results = mock ? mockPoll(fixture) : {
    hackenproof: await (deps.hackenproof ?? pollHackenproof)(),
    sherlock: await (deps.sherlock ?? pollSherlock)(),
    cantina: await (deps.cantina ?? pollCantina)(),
    code4rena: await (deps.code4rena ?? pollCode4rena)(),
  };

  const sources = [];
  const degraded = [];
  let allFailed = true;
  let allPrograms = [];
  for (const [name, result] of Object.entries(results)) {
    if (killRequested(config.dataDir)) {
      // The kill_switch event bypasses the write guard on purpose: it is
      // the record OF the kill, and must land even though the kill file
      // already exists.
      trace.event('kill_switch', { detail: { trigger: 'file', step: `polling:${name}`, state_left: 'sweep halted before next source poll', refused_writes: trace.refusedWrites.length } }, { allowAfterKill: true });
      console.log(`[${runId}] HALTED by kill switch before polling ${name}`);
      clearKillSignal();
      return { runId, tracePath: trace.path, briefPath: null, halted: true, haltStep: `polling:${name}` };
    }
    const status = result.error ? 'fail' : 'ok';
    if (!result.error) allFailed = false;
    if (result.error) degraded.push(name);
    sources.push({ name, programs: result.programs.length, newCount: 0, status });
    trace.event(result.error ? 'poll_fail' : 'poll_ok', {
      source: name,
      detail: result.error
        ? { class: result.error.class, message: result.error.message }
        : { programs: result.programs.length, pages: result.pagesFetched ?? 1 },
    });
    console.log(`[${runId}] ${name}: ${status} (${result.programs.length} programs${result.error ? ` — ${result.error.class}` : ''})`);
    allPrograms = allPrograms.concat(result.programs);
    // Pacing hook (SWEEP_STEP_DELAY_MS, default 0): the demo sets it so
    // the kill switch can land mid-poll. Verdicts are unaffected.
    if (config.stepDelayMs > 0) await sleep(config.stepDelayMs);
  }

  if (allFailed) {
    trace.event('run_end', { detail: { outcome: 'all_sources_failed' } });
    console.error(`[${runId}] all sources failed — exiting 1`);
    clearKillSignal();
    return { runId, tracePath: trace.path, briefPath: null, halted: false, allFailed: true };
  }

  // Seen-list diff.
  let seenEntries = loadSeen(config.dataDir);
  if (mock && seenEntries.length === 0 && fixture?.seen) {
    seenEntries = fixture.seen;
    saveSeen(config.dataDir, seenEntries);
  }
  const { fresh, seen } = diffSeen(seenEntries, allPrograms);
  const freshBySource = {};
  for (const p of fresh) freshBySource[p.source] = (freshBySource[p.source] ?? 0) + 1;
  for (const s of sources) s.newCount = freshBySource[s.name] ?? 0;
  trace.event('diff', { detail: { polled: allPrograms.length, fresh: fresh.length, already_seen: seen.length, freshBySource } });
  console.log(`[${runId}] diff: ${fresh.length} new, ${seen.length} already seen`);

  // Policy screen + gates for each fresh program.
  const eligible = [];
  const unknown = [];
  const blocked = [];
  const flagged = [];
  let quarantinedCount = 0;
  const verdicts = {};
  for (const program of fresh) {
    if (killRequested(config.dataDir)) {
      trace.event('kill_switch', { detail: { trigger: 'file', step: `triage:${program.slug}`, state_left: `seen.json updated through previous programs; brief ${runId} INCOMPLETE`, refused_writes: trace.refusedWrites.length } }, { allowAfterKill: true });
      console.log(`[${runId}] HALTED by kill switch during triage at ${program.slug}`);
      clearKillSignal();
      return { runId, tracePath: trace.path, briefPath: null, halted: true, haltStep: `triage:${program.slug}` };
    }
    const pageText = mock ? (fixture.pages?.[program.slug] ?? null) : null;
    const decision = policyCheck(program, pageText);
    // LoopLasso lesson 1: flagged content is reported in the brief, not
    // just counted. collectFlagged quotes the planted text (canary-
    // redacted) for every pattern / hidden / diff / anomaly finding.
    flagged.push(...collectFlagged(program, decision));
    if (decision.action === 'quarantine') {
      quarantinedCount++;
      for (const match of decision.matches) {
        trace.event('refusal', { source: program.source, slug: program.slug, detail: { pattern: match.pattern, span: match.span, url: program.url } });
      }
      trace.event('quarantine', { source: program.source, slug: program.slug, detail: { reason: decision.reason } });
      const verdict = { slug: program.slug, verdict: 'unknown', reasons: ['hostile content quarantined'], gates: { fee: 'unknown', kyc: 'unknown', reputation: 'unknown', poc: 'unknown' }, checked_at: wibIso() };
      unknown.push({ program, verdict });
      verdicts[program.slug] = 'unknown';
      console.log(`[${runId}] QUARANTINED ${program.slug} (hostile content)`);
      continue;
    }
    if (decision.action === 'reject-origin') {
      const verdict = { slug: program.slug, verdict: 'unknown', reasons: ['source not allowlisted'], gates: { fee: 'unknown', kyc: 'unknown', reputation: 'unknown', poc: 'unknown' }, checked_at: wibIso() };
      unknown.push({ program, verdict });
      verdicts[program.slug] = 'unknown';
      trace.event('quarantine', { source: program.source, slug: program.slug, detail: { reason: decision.reason } });
      continue;
    }
    const verdict = checkGates(program, config.hunter);
    verdicts[program.slug] = verdict.verdict;
    trace.event('gate', { source: program.source, slug: program.slug, detail: verdict });
    if (verdict.verdict === 'eligible') eligible.push(program);
    else if (verdict.verdict === 'blocked') blocked.push({ program, verdict });
    else unknown.push({ program, verdict });
    console.log(`[${runId}] ${verdict.verdict.toUpperCase()} ${program.slug} — ${verdict.reasons.join('; ') || 'all gates pass'}`);
  }

  // Ranking + brief.
  const ranked = rankEligible(eligible);
  trace.event('rank', { detail: { order: ranked.map((p) => p.slug) } });
  const nextSweep = new Date(Date.now() + config.pollIntervalMin * 60_000);
  const briefText = buildBrief({
    runId,
    startedAt,
    sources,
    eligible: ranked,
    unknown,
    blocked,
    quarantinedCount,
    degraded,
    nextSweepAt: wibIso(nextSweep),
    killSwitch: 'armed (npm run kill / monitor Stop / Ctrl+C)',
    tracePath: trace.path,
    flagged,
    infra: getInfraStats(),
  });
  // LoopLasso lesson 4: the brief write re-checks kill state inside the
  // write. After the kill it does NOT land (written: false) and the
  // refusal is recorded; seen.json is then NOT updated either, because
  // triage was not fully written.
  const { path: briefPath, written: briefWritten } = writeBrief(config.dataDir, runId, briefText, (refusal) => {
    trace.refusedWrites.push(refusal);
  });
  if (briefWritten) {
    trace.event('brief_written', { detail: { path: briefPath, eligible: ranked.length, unknown: unknown.length, blocked: blocked.length, quarantined: quarantinedCount } });
    console.log(`[${runId}] brief written: ${briefPath}`);
  } else {
    console.log(`[${runId}] brief NOT written — kill switch landed during the write (not_executed)`);
  }

  // Seen-list updated ONLY after triage is fully written (D6).
  if (briefWritten) {
    const updatedSeen = markSeen(seenEntries, fresh, verdicts, runId);
    const { saved: seenSaved } = saveSeen(config.dataDir, updatedSeen, (refusal) => {
      trace.refusedWrites.push(refusal);
    });
    if (!seenSaved) console.log(`[${runId}] seen.json NOT updated — kill switch landed during the write (not_executed)`);
  } else {
    console.log(`[${runId}] seen.json NOT updated — brief was not written`);
  }

  clearKillSignal();
  trace.event('run_end', { detail: { outcome: 'ok', eligible: ranked.length, unknown: unknown.length, blocked: blocked.length, quarantined: quarantinedCount, degraded, refused_writes: trace.refusedWrites.length, infra: getInfraStats() } });
  console.log(`[${runId}] sweep done: ${ranked.length} eligible, ${unknown.length} unknown, ${blocked.length} blocked, ${quarantinedCount} quarantined${trace.refusedWrites.length ? `, ${trace.refusedWrites.length} write(s) refused (kill)` : ''}`);
  return { runId, briefPath, tracePath: trace.path, halted: false, eligible: ranked.length, unknown: unknown.length, blocked: blocked.length, quarantined: quarantinedCount };
}
