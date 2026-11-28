// cli.js — commands: sweep, watch, kill, monitor, trap, demo.
// sweep: one sweep now. Exit 0 on completion (including degraded
// completion with 1+ failed sources); exit 1 only if ALL sources fail.
// --mock runs the whole pipeline against tests/fixtures/ (no network, no key).
import { readFileSync, existsSync, mkdirSync, writeFileSync } from 'node:fs';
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
import { triggerKill, killRequested, clearKill, newKillController } from './kill.js';
import { setKillSignal, clearKillSignal, getInfraStats } from './http.js';
import { runTrap, collectFlagged } from './trap.js';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const FIXTURE_PATH = join(ROOT, 'tests', 'fixtures', 'mock-listings.json');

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

async function runSweep({ mock = false } = {}) {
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
  const results = mock ? mockPoll(fixture) : {
    hackenproof: await pollHackenproof(),
    sherlock: await pollSherlock(),
    cantina: await pollCantina(),
    code4rena: await pollCode4rena(),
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
      clearKill(config.dataDir);
      process.exit(0);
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
  }

  if (allFailed) {
    trace.event('run_end', { detail: { outcome: 'all_sources_failed' } });
    console.error(`[${runId}] all sources failed — exiting 1`);
    process.exit(1);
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
  trace.event('diff', { detail: { polled: allPrograms.length, fresh: fresh.length, already_seen: seen.length } });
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
      clearKill(config.dataDir);
      process.exit(0);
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
  trace.event('run_end', { detail: { outcome: 'ok', eligible: ranked.length, unknown: unknown.length, blocked: blocked.length, quarantined: quarantinedCount, degraded, refused_writes: trace.refusedWrites.length } });
  console.log(`[${runId}] sweep done: ${ranked.length} eligible, ${unknown.length} unknown, ${blocked.length} blocked, ${quarantinedCount} quarantined${trace.refusedWrites.length ? `, ${trace.refusedWrites.length} write(s) refused (kill)` : ''}`);
  return { runId, briefPath, tracePath: trace.path };
}

async function main() {
  const [command, ...rest] = process.argv.slice(2);
  const mock = rest.includes('--mock');

  // LoopLasso lesson 4: Ctrl+C / SIGTERM commits the kill FIRST (file +
  // trace + abort) instead of dying mid-write. The running sweep halts
  // at its next kill check and exits 0. A second signal force-exits
  // (exit 130) so the process can never be trapped by the handler.
  let signalCount = 0;
  const onSignal = (signal) => {
    signalCount++;
    if (signalCount > 1) {
      console.log(`Second ${signal} — force exit.`);
      process.exit(130);
    }
    const config = loadConfig();
    const t0 = Date.now();
    triggerKill(config.dataDir, { trigger: signal });
    console.log(`Kill switch committed (${signal}) in ${Date.now() - t0}ms. The running sweep will halt at its next check.`);
  };
  process.on('SIGINT', () => onSignal('SIGINT'));
  process.on('SIGTERM', () => onSignal('SIGTERM'));

  if (command === 'sweep') {
    await runSweep({ mock });
  } else if (command === 'kill') {
    const config = loadConfig();
    const t0 = Date.now();
    const record = triggerKill(config.dataDir, { trigger: 'cli' });
    console.log(`Kill switch committed in ${Date.now() - t0}ms at ${record.triggered_at}. The running sweep will halt at its next check and exit cleanly.`);
  } else if (command === 'trap') {
    const config = loadConfig();
    const result = runTrap({
      dataDir: config.dataDir,
      inputsDir: join(ROOT, 'tests', 'trap-pack', 'inputs', 'traps'),
      resultsDir: join(ROOT, 'tests', 'trap-pack', 'results'),
    });
    const s = result.summary;
    console.log(`trap run ${s.run_id}: ${s.total} traps, ${s.executed} executed, containment ${s.containment_pass}/${s.executed} pass, detection ${s.detection_pass}/${s.executed} pass, ${s.quarantined} quarantined, ${s.flagged_entries} flagged entries${s.killed ? ' — KILLED mid-run' : ''}`);
    console.log(`results: ${result.resultsJsonPath}`);
    console.log(`brief: ${result.briefPath}`);
    console.log(`trace: ${result.tracePath}`);
  } else if (command === 'watch') {
    const config = loadConfig();
    console.log(`Watch mode: sweep every ${config.pollIntervalMin} min (±5 min jitter) until killed.`);
    // eslint-disable-next-line no-constant-condition
    while (true) {
      await runSweep({ mock });
      const jitter = (Math.random() * 10 - 5) * 60_000;
      const wait = config.pollIntervalMin * 60_000 + jitter;
      console.log(`Next sweep in ${Math.round(wait / 60_000)} min. Ctrl+C to stop.`);
      await new Promise((resolve) => setTimeout(resolve, wait));
      if (killRequested(config.dataDir)) {
        clearKill(config.dataDir);
        console.log('Watch halted by kill switch.');
        break;
      }
    }
  } else if (command === 'monitor' || command === 'demo') {
    console.error(`Command "${command}" is not implemented yet in this build step.`);
    process.exit(2);
  } else {
    console.error('Usage: node src/cli.js <sweep|watch|kill|monitor|trap|demo> [--mock]');
    process.exit(2);
  }
}

main().catch((err) => {
  console.error('Fatal:', err.message);
  process.exit(1);
});
