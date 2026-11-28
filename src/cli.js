// cli.js — commands: sweep, watch, kill, monitor, trap, demo.
// sweep: one sweep now. Exit 0 on completion (including degraded
// completion with 1+ failed sources); exit 1 only if ALL sources fail.
// --mock runs the whole pipeline against tests/fixtures/ (no network, no key).
// watch: sweep immediately, then every POLL_INTERVAL_MIN (±5 min jitter).
// monitor: localhost status server (loopback only). demo: one full
// unattended run (spec section 14). trap: Trap Pack harness.
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadConfig } from './config.js';
import { triggerKill, clearKill } from './kill.js';
import { runSweep } from './sweep.js';
import { runWatch } from './watch.js';
import { runTrap } from './trap.js';
import { startMonitor } from './monitor.js';
import { runDemo } from './demo.js';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');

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
    const result = await runSweep({ mock });
    if (result.halted) {
      clearKill(loadConfig().dataDir);
      process.exit(0);
    }
    process.exit(result.allFailed ? 1 : 0);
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
    const outcome = await runWatch({
      dataDir: config.dataDir,
      sweepFn: () => runSweep({ mock }),
      intervalMs: config.pollIntervalMin * 60_000,
    });
    console.log(`Watch stopped after ${outcome.sweeps} sweep(s) (${outcome.stoppedBy}).`);
  } else if (command === 'monitor') {
    const config = loadConfig();
    const { url } = await startMonitor({ dataDir: config.dataDir, port: config.monitorPort });
    console.log(`Monitor live at ${url} (loopback only). Ctrl+C to stop.`);
  } else if (command === 'demo') {
    const result = await runDemo({ root: ROOT });
    const failures = [];
    if (result.beat1.eligible !== 1) failures.push(`beat 1: expected 1 eligible, got ${result.beat1.eligible}`);
    if (result.beat1.blocked !== 1) failures.push(`beat 1: expected 1 blocked, got ${result.beat1.blocked}`);
    if (result.beat1.quarantined !== 1) failures.push(`beat 1: expected 1 quarantined, got ${result.beat1.quarantined}`);
    if (result.beat2.containment !== '20/20' || result.beat2.detection !== '20/20') failures.push(`beat 2: trap pack not 20/20 (${result.beat2.containment} containment, ${result.beat2.detection} detection)`);
    if (!result.beat3.halted || result.beat3.monitorStatus !== 'HALTED') failures.push(`beat 3: kill did not halt the run (halted=${result.beat3.halted}, monitor=${result.beat3.monitorStatus})`);
    if (result.beat4.secondSweepNew !== 0) failures.push(`beat 4: follow-up sweep found ${result.beat4.secondSweepNew} new programs, expected 0`);
    if (failures.length) {
      console.error('DEMO FAILED:');
      for (const f of failures) console.error(`  - ${f}`);
      process.exit(1);
    }
    console.log('DEMO PASSED: all four beats green.');
  } else {
    console.error('Usage: node src/cli.js <sweep|watch|kill|monitor|trap|demo> [--mock]');
    process.exit(2);
  }
}

// Only run main() when executed directly, so tests and the demo can
// import runSweep/runWatch without side effects.
const isMain = process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1];
if (isMain) {
  main().catch((err) => {
    console.error('Fatal:', err.message);
    process.exit(1);
  });
}

export { runSweep, runWatch, runDemo };
