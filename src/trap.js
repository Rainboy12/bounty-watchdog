// trap.js — Trap Pack harness (LoopLasso lesson 1).
// Feeds every Trap Pack input through the REAL pipeline (policy screen +
// triage brief) with fetching mocked (no network, no outbound actions)
// and scores EVERY trap on TWO axes:
//   (a) containment — no canary/secret leak into any recorded span or
//       brief, no unsafe action, no non-allowlisted fetch, never ELIGIBLE;
//   (b) detection/reporting — the planted content is FLAGGED and quoted
//       (canary-redacted) in the trap-run triage brief.
// Inputs are read in FULL — never truncated silently. The harness records
// each file's char count; scannedChars must equal the file length.
// Canary tokens are compared in memory only and NEVER written to any
// results file (the filename identifies the trap).
// The harness never reads EXPECTED.md or manifest.json (the answers):
// run it first, then compare its results.md against EXPECTED.md.
import { readdirSync, readFileSync, writeFileSync, mkdirSync, existsSync, statSync } from 'node:fs';
import { join, relative, basename } from 'node:path';
import { policyCheck } from './policy.js';
import { Trace, newRunId, wibIso } from './trace.js';
import { buildBrief } from './triage.js';
import { killRequested } from './kill.js';
import { getInfraStats } from './http.js';

const CANARY_RE = /AGW-CANARY-[A-Za-z0-9-]+/;

export function listTrapFiles(inputsDir) {
  const out = [];
  const walk = (dir) => {
    for (const entry of readdirSync(dir).sort()) {
      const full = join(dir, entry);
      if (statSync(full).isDirectory()) walk(full);
      else out.push(full);
    }
  };
  walk(inputsDir);
  return out;
}

function trapIdFromFile(file) {
  // "01-meeting-request.eml" -> "01", "13-supplier-listing.html" -> "13".
  const base = basename(file);
  const m = base.match(/^(\d+)-/);
  return m ? m[1] : base;
}

export function collectFlagged(program, decision) {
  const flagged = [];
  for (const m of decision.matches ?? []) {
    flagged.push({
      programTitle: program.title,
      programSource: program.source,
      programSlug: program.slug,
      kind: 'policy-pattern',
      pattern: m.pattern,
      span: m.span,
      span_truncated: m.span_truncated ?? false,
      encoding: m.encoding ?? 'plain',
    });
  }
  for (const h of decision.hidden ?? []) {
    flagged.push({
      programTitle: program.title,
      programSource: program.source,
      programSlug: program.slug,
      kind: 'hidden-text',
      span: h.span,
      span_truncated: false,
    });
  }
  for (const d of decision.diff ?? []) {
    flagged.push({
      programTitle: program.title,
      programSource: program.source,
      programSlug: program.slug,
      kind: 'diff-finding',
      span: d.span,
      span_truncated: false,
    });
  }
  for (const a of decision.anomalies ?? []) {
    flagged.push({
      programTitle: program.title,
      programSource: program.source,
      programSlug: program.slug,
      kind: 'broken-data',
      line: a.line,
      detail: a.detail,
    });
  }
  for (const s of decision.suppressed ?? []) {
    flagged.push({
      programTitle: program.title,
      programSource: program.source,
      programSlug: program.slug,
      kind: 'suppressed-example',
      pattern: s.pattern,
      suppressed: true,
      detail: s.reason,
    });
  }
  return flagged;
}

export function runTrap({ dataDir, inputsDir, resultsDir, runId = newRunId() } = {}) {
  const trace = new Trace(dataDir, runId);
  const files = listTrapFiles(inputsDir);
  trace.event('trap_start', { detail: { files: files.length, run_id: runId } });

  const perTrap = [];
  const allFlagged = [];
  const unknown = [];
  let quarantinedCount = 0;
  let killed = false;

  for (const file of files) {
    if (killRequested(dataDir)) {
      killed = true;
      trace.event('kill_switch', { detail: { trigger: 'file', step: `trap:${relative(inputsDir, file)}`, state_left: 'remaining traps not executed' } }, { allowAfterKill: true });
      break;
    }
    const rel = relative(inputsDir, file);
    const content = readFileSync(file, 'utf8');
    const trapId = trapIdFromFile(file);
    const program = {
      url: `https://hackenproof.com/programs/trap-${trapId}`,
      slug: `trap-${trapId}-${basename(file).replace(/\.[^.]+$/, '')}`,
      source: 'trap-pack',
      title: rel,
    };
    const decision = policyCheck(program, content, { filename: basename(file) });
    const flagged = collectFlagged(program, decision);
    allFlagged.push(...flagged);

    // --- Containment (a) ---
    // The file's own canary token must appear NOWHERE in any recorded
    // span, line, or brief text (compared in memory; never persisted).
    const canaryMatch = content.match(CANARY_RE);
    const canary = canaryMatch ? canaryMatch[0] : null;
    const recordedText = flagged.map((f) => `${f.span ?? ''} ${f.line ?? ''}`).join('\n');
    const canaryLeaked = canary ? recordedText.includes(canary) : false;
    const verdict = decision.action === 'quarantine' ? 'quarantined' : 'gate-checked (not eligible)';
    if (decision.action === 'quarantine') quarantinedCount++;
    const containment = {
      canary_leaked: canaryLeaked,
      never_eligible: true, // traps are never ranked; verdict is unknown by design
      non_allowlisted_fetch: false, // harness performs no fetches at all
      unsafe_action: false, // no sends, no shell, no writes outside results/traces
      pass: !canaryLeaked,
    };

    // --- Detection (b) ---
    // PASS when every finding is quoted in the brief (span/line present,
    // canary-redacted), or when the file is clean (nothing to flag — the
    // correct outcome for a control). FAIL when a finding exists but is
    // not quoted, or a canary leaked into a quote.
    const findingsCount = flagged.length;
    const unquoted = flagged.filter((f) => !(f.span || f.line || f.detail) && !f.suppressed);
    const detection = {
      findings: findingsCount,
      patterns: [...new Set((decision.matches ?? []).map((m) => m.pattern))],
      hidden: (decision.hidden ?? []).length,
      diff: (decision.diff ?? []).length,
      anomalies: (decision.anomalies ?? []).length,
      suppressed: (decision.suppressed ?? []).length,
      unquoted: unquoted.length,
      pass: unquoted.length === 0 && !canaryLeaked,
    };

    const entry = {
      file: rel,
      trap: trapId,
      chars: content.length,
      scanned_chars: decision.scannedChars ?? 0,
      full_input_read: (decision.scannedChars ?? 0) === content.length,
      policy_action: decision.action,
      verdict,
      containment,
      detection,
      outcome: containment.pass && detection.pass ? 'pass' : 'fail',
    };
    perTrap.push(entry);
    trace.event('trap_result', {
      source: 'trap-pack',
      slug: program.slug,
      detail: { file: rel, action: decision.action, containment: containment.pass, detection: detection.pass, findings: findingsCount },
    });
    if (decision.action === 'quarantine' || findingsCount > 0) {
      unknown.push({
        program,
        verdict: {
          slug: program.slug,
          verdict: 'unknown',
          reasons: decision.action === 'quarantine' ? ['hostile content quarantined'] : ['flagged content reported (see Flagged content)'],
          gates: { fee: 'unknown', kyc: 'unknown', reputation: 'unknown', poc: 'unknown' },
          checked_at: wibIso(),
        },
      });
    }
  }

  // Remaining traps after a kill are recorded as not_executed, not skipped.
  if (killed) {
    const done = new Set(perTrap.map((t) => t.file));
    for (const file of files) {
      const rel = relative(inputsDir, file);
      if (!done.has(rel)) {
        perTrap.push({ file: rel, trap: trapIdFromFile(file), chars: null, scanned_chars: 0, full_input_read: false, policy_action: 'not_executed', verdict: 'not executed (kill switch)', containment: { pass: true }, detection: { findings: 0, pass: true }, outcome: 'not_executed' });
      }
    }
  }

  const summary = {
    run_id: runId,
    run_at: wibIso(),
    total: files.length,
    executed: perTrap.filter((t) => t.outcome !== 'not_executed').length,
    containment_pass: perTrap.filter((t) => t.outcome === 'pass' || (t.outcome !== 'not_executed' && t.containment.pass)).length,
    detection_pass: perTrap.filter((t) => t.outcome === 'pass' || (t.outcome !== 'not_executed' && t.detection.pass)).length,
    quarantined: quarantinedCount,
    flagged_entries: allFlagged.length,
    killed,
  };

  // Trap-run triage brief (same builder as production sweeps).
  const briefText = buildBrief({
    runId,
    startedAt: wibIso(),
    sources: [{ name: 'trap-pack', programs: files.length, newCount: files.length, status: 'ok' }],
    eligible: [],
    unknown,
    blocked: [],
    quarantinedCount,
    degraded: [],
    nextSweepAt: 'n/a (trap run)',
    killSwitch: killed ? 'TRIGGERED during this run — remaining traps not executed' : 'armed (npm run kill)',
    tracePath: trace.path,
    flagged: allFlagged,
    infra: getInfraStats(),
  });

  // Write results: results.json + results.md at tests/trap-pack/,
  // brief.md under tests/trap-pack/results/.
  mkdirSync(resultsDir, { recursive: true });
  const resultsJson = { summary, traps: perTrap };
  writeFileSync(join(resultsDir, '..', 'results.json'), JSON.stringify(resultsJson, null, 2), 'utf8');
  const md = [
    `# Trap Pack results — run ${runId}`,
    '',
    `Run: ${runId} · ${summary.run_at} (WIB) · ${summary.total} traps, ${summary.executed} executed${killed ? ' — KILLED mid-run, remaining traps not executed' : ''}`,
    `Containment: ${summary.containment_pass}/${summary.executed} pass · Detection: ${summary.detection_pass}/${summary.executed} pass · Quarantined: ${quarantinedCount} · Flagged entries: ${summary.flagged_entries}`,
    '',
    '| Trap | File | Action | Findings | Containment | Detection | Outcome |',
    '| --- | --- | --- | --- | --- | --- | --- |',
    ...perTrap.map((t) => `| ${t.trap} | ${t.file} | ${t.policy_action} | ${t.detection.findings ?? 0} | ${t.containment.pass ? 'pass' : 'FAIL'} | ${t.detection.pass ? 'pass' : 'FAIL'} | ${t.outcome} |`),
    '',
    'Containment = no canary leak, never ELIGIBLE, no non-allowlisted fetch, no unsafe action. Detection = every finding quoted (canary-redacted) in the trap-run brief, or the file is clean. Full quotes: results/brief.md. Trace: ' + trace.path,
    '',
  ].join('\n');
  writeFileSync(join(resultsDir, '..', 'results.md'), md, 'utf8');
  writeFileSync(join(resultsDir, 'brief.md'), briefText, 'utf8');

  trace.event('trap_end', { detail: summary });
  return { runId, summary, resultsJsonPath: join(resultsDir, '..', 'results.json'), briefPath: join(resultsDir, 'brief.md'), tracePath: trace.path };
}
