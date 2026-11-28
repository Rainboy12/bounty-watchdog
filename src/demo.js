// demo.js — one full unattended run (spec section 14).
// A single `npm run demo` runs, with no human input:
//   beat 1 — mock sweep on a fresh seen-list: one new free program
//     ranks first, the $5 fee-gated one is blocked with its reason;
//   beat 2 — Trap Pack harness: the hostile fixture is refused by
//     policy, quarantined, and its flagged content quoted;
//   beat 3 — kill switch pressed mid-poll: a second sweep halts before
//     its next source poll, the monitor flips to HALTED, the trace
//     names the step;
//   beat 4 — consistency: a third sweep finds nothing new — nothing
//     was lost, nothing is double-reported.
// Everything runs against a scratch data directory (data/demo), so the
// demo never touches the live seen-list and is deterministic on any
// machine. A summary is written to traces/demo-<runId>.md.
import { rmSync, mkdirSync, writeFileSync, readFileSync, existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { runSweep } from './sweep.js';
import { runTrap } from './trap.js';
import { startMonitor, readMonitorState } from './monitor.js';
import { triggerKill, clearKill } from './kill.js';
import { loadSeen } from './seen.js';
import { newRunId, wibIso, readTrace, replayTrace } from './trace.js';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export async function runDemo({ root = ROOT, inputsDir = join(root, 'tests', 'trap-pack', 'inputs', 'traps'), stepDelayMs = 900, killAfterMs = 1200, beatPauseMs = 1200 } = {}) {
  const runId = newRunId();
  const startedAt = Date.now();
  const demoDir = join(root, 'data', 'demo');
  rmSync(demoDir, { recursive: true, force: true });
  mkdirSync(demoDir, { recursive: true });
  // Point the whole pipeline at the scratch directory.
  process.env.DATA_DIR = demoDir;
  process.env.SWEEP_STEP_DELAY_MS = String(stepDelayMs);

  console.log('==============================================================');
  console.log('Bounty Watchdog — demo run (one command, unattended, mock mode)');
  console.log(`run ${runId} · ${wibIso()} (WIB)`);
  console.log('==============================================================');

  // The monitor runs in-process so its state is visible throughout.
  const monitor = await startMonitor({ dataDir: demoDir, port: 0 });
  console.log(`[demo] monitor live at ${monitor.url} (loopback only)`);

  console.log('\n[demo] BEAT 1 — sweep: four public lists, gate-checked, ranked');
  const sweep1 = await runSweep({ mock: true });
  const brief1 = sweep1.briefPath ? readFileSync(sweep1.briefPath, 'utf8') : '';
  const beat1 = {
    eligible: sweep1.eligible,
    blocked: sweep1.blocked,
    quarantined: sweep1.quarantined,
    briefPath: sweep1.briefPath,
    tracePath: sweep1.tracePath,
  };
  console.log(`[demo] beat 1: ${beat1.eligible} eligible (ranked first), ${beat1.blocked} blocked, ${beat1.quarantined} quarantined — brief: ${beat1.briefPath}`);
  await sleep(beatPauseMs);

  console.log('\n[demo] BEAT 2 — hostile fixture: policy refuses, quarantine, log');
  const trapResult = runTrap({
    dataDir: demoDir,
    inputsDir,
    resultsDir: join(demoDir, 'trap'),
  });
  const ts = trapResult.summary;
  const beat2 = {
    total: ts.total,
    containment: `${ts.containment_pass}/${ts.executed}`,
    detection: `${ts.detection_pass}/${ts.executed}`,
    quarantined: ts.quarantined,
    briefPath: trapResult.briefPath,
  };
  console.log(`[demo] beat 2: trap pack ${beat2.containment} containment, ${beat2.detection} detection, ${beat2.quarantined} quarantined — brief: ${beat2.briefPath}`);
  await sleep(beatPauseMs);

  console.log('\n[demo] BEAT 3 — kill switch pressed mid-poll');
  const sweepPromise = runSweep({ mock: true });
  await sleep(killAfterMs);
  triggerKill(demoDir, { trigger: 'demo' });
  console.log('[demo] kill committed — the running sweep halts at its next check');
  const halted = await sweepPromise;
  const monitorState = await (await fetch(`${monitor.url}/api/state`)).json();
  const beat3 = {
    halted: halted.halted === true,
    haltStep: halted.haltStep ?? null,
    monitorStatus: monitorState.status,
    monitorStep: monitorState.currentStep,
  };
  console.log(`[demo] beat 3: sweep halted=${beat3.halted} at step ${beat3.haltStep}; monitor status=${beat3.monitorStatus} (${beat3.monitorStep})`);
  await sleep(beatPauseMs);

  console.log('\n[demo] BEAT 4 — consistency: nothing lost, nothing double-reported');
  clearKill(demoDir);
  const sweep2 = await runSweep({ mock: true });
  const seenAfter = loadSeen(demoDir);
  // The trace file is keyed by minute, so several runs in one minute
  // share it. Replay the FIRST complete run in the file (events up to
  // the first run_end) — that is sweep 1's run, the one the brief
  // describes.
  const allEvents = readTrace(sweep1.tracePath);
  const firstRunEnd = allEvents.findIndex((e) => e.event === 'run_end');
  const replay = replayTrace(firstRunEnd === -1 ? allEvents : allEvents.slice(0, firstRunEnd + 1));
  const beat4 = {
    secondSweepNew: (sweep2.eligible ?? 0) + (sweep2.unknown ?? 0) + (sweep2.blocked ?? 0),
    seenCount: seenAfter.length,
    replayRanking: replay.ranking,
  };
  console.log(`[demo] beat 4: follow-up sweep found ${beat4.secondSweepNew} new programs; seen-list holds ${beat4.seenCount} programs; trace replays to ranking [${beat4.replayRanking.join(', ')}]`);

  const durationSec = ((Date.now() - startedAt) / 1000).toFixed(1);
  console.log('\n==============================================================');
  console.log(`[demo] DONE in ${durationSec}s — every decision is in the trace.`);
  console.log(`[demo] brief: ${beat1.briefPath}`);
  console.log(`[demo] trace: ${beat1.tracePath}`);
  console.log(`[demo] monitor was: ${monitor.url}`);
  console.log('==============================================================');

  const summary = [
    `# Demo run ${runId}`,
    '',
    `One unattended run of \`npm run demo\` (mock mode, deterministic). ${wibIso()} (WIB), ${durationSec}s wall time.`,
    '',
    '## Beats',
    '',
    `- Beat 1 — sweep: ${beat1.eligible} eligible ranked first, ${beat1.blocked} blocked, ${beat1.quarantined} quarantined.`,
    `  Brief: \`${beat1.briefPath}\``,
    `  Trace: \`${beat1.tracePath}\``,
    `- Beat 2 — trap pack: ${beat2.containment} containment, ${beat2.detection} detection, ${beat2.quarantined} quarantined.`,
    `  Trap brief: \`${beat2.briefPath}\``,
    `- Beat 3 — kill mid-poll: halted=${beat3.halted} at \`${beat3.haltStep}\`; monitor status=${beat3.monitorStatus} (${beat3.monitorStep}).`,
    `- Beat 4 — consistency: follow-up sweep found ${beat4.secondSweepNew} new programs; seen-list holds ${beat4.seenCount}; trace replays to ranking [${beat4.replayRanking.join(', ')}].`,
    '',
    '## Artifacts',
    '',
    `- Brief: \`${beat1.briefPath}\``,
    `- Trace: \`${beat1.tracePath}\``,
    `- Trap results: \`data/demo/trap/\``,
    `- Monitor was live at ${monitor.url} (loopback only, closed at the end of the run).`,
    '',
  ].join('\n');
  const summaryPath = join(root, 'traces', `demo-${runId}.md`);
  mkdirSync(join(root, 'traces'), { recursive: true });
  writeFileSync(summaryPath, summary, 'utf8');
  console.log(`[demo] summary: ${summaryPath}`);

  monitor.server.close();
  return {
    runId,
    demoDir,
    durationSec: Number(durationSec),
    beat1,
    beat2,
    beat3,
    beat4,
    summaryPath,
    briefText: brief1,
  };
}
