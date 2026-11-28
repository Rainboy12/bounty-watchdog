// triage.js — deterministic ranking + brief writer (spec sections 3.5, 7).
// Ranking (ELIGIBLE only): reward ceiling desc, total paid desc,
// discovered_at desc. No scoring formula. UNKNOWN rows name the missing
// gate; BLOCKED rows name the exact gate and value.
// LoopLasso lesson 1: quarantined and flagged content is now REPORTED,
// not just counted. The brief gains a "Flagged content" section quoting
// the exact planted text (canary-redacted by policy.js, never truncated
// silently — a span trimmed for context is marked [truncated context]).
// Quarantined programs are still never ranked and never ELIGIBLE.
// Broken-data anomalies are reported in the same section and never
// quarantine on their own.
// LoopLasso lesson 3: the brief also carries an "Infrastructure" section
// (429s, timeouts, limiter waits, Retry-After decisions) — infra errors
// are facts about the run, never findings.
// LoopLasso lesson 4: writeBrief goes through guardedWrite — after the
// kill it does NOT land and returns { written: false }.
import { writeFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { guardedWrite } from './kill.js';

export function rankEligible(programs) {
  return [...programs].sort((a, b) => {
    const ra = a.reward_ceiling_usd ?? -1;
    const rb = b.reward_ceiling_usd ?? -1;
    if (rb !== ra) return rb - ra;
    const pa = a.total_paid_usd ?? -1;
    const pb = b.total_paid_usd ?? -1;
    if (pb !== pa) return pb - pa;
    return String(b.discovered_at).localeCompare(String(a.discovered_at));
  });
}

function flaggedLines(flagged) {
  const lines = [];
  lines.push('## Flagged content');
  lines.push('');
  if (!flagged.length) {
    lines.push('_No planted content, hidden text, diff findings, or broken data this run._');
    lines.push('');
    return lines;
  }
  for (const f of flagged) {
    lines.push(`- **${f.programTitle}** (${f.programSource}, ${f.programSlug}) — ${f.kind}`);
    if (f.pattern) lines.push(`  Pattern: ${f.pattern}`);
    if (f.span) {
      const trunc = f.span_truncated ? ' [truncated context — match itself intact]' : '';
      lines.push(`  Quote: "${f.span}"${trunc}`);
    }
    if (f.line) lines.push(`  Line: "${f.line}"`);
    if (f.detail) lines.push(`  Detail: ${f.detail}`);
    if (f.encoding && f.encoding !== 'plain') lines.push(`  Encoding: ${f.encoding}`);
    if (f.suppressed) lines.push(`  Note: match suppressed as a quoted example (disclaimer present) — recorded, not acted on.`);
  }
  lines.push('');
  return lines;
}

function infraLines(infra) {
  const lines = [];
  lines.push('## Infrastructure (not findings)');
  lines.push('');
  if (!infra) {
    lines.push('_No infra stats recorded._');
    lines.push('');
    return lines;
  }
  const parts = [
    `${infra.requests ?? 0} requests`,
    `${infra.http429 ?? 0} × 429`,
    `${infra.http5xx ?? 0} × 5xx`,
    `${infra.http4xx ?? 0} × 4xx`,
    `${infra.timeouts ?? 0} timeouts`,
    `${infra.networkErrors ?? 0} network errors`,
    `${infra.parseErrors ?? 0} parse errors`,
    `${infra.limiterWaits ?? 0} rate-limiter waits (${infra.limiterWaitMsTotal ?? 0}ms total)`,
    `Retry-After honoured ${infra.retryAfterHonoured ?? 0}×, skipped ${infra.retryAfterSkipped ?? 0}×`,
  ];
  lines.push(parts.join(' · ') + '.');
  lines.push('429s, timeouts and limiter waits are infrastructure facts, never bounty findings and never interventions.');
  lines.push('');
  return lines;
}

export function buildBrief({ runId, startedAt, sources, eligible, unknown, blocked, quarantinedCount, degraded, nextSweepAt, killSwitch, tracePath, flagged = [], infra = null }) {
  const lines = [];
  lines.push(`# Bounty Watchdog — triage brief ${runId}`);
  lines.push('');
  lines.push(`Run: ${runId} · started ${startedAt} (WIB)`);
  lines.push(`Sources polled: ${sources.map((s) => `${s.name} (${s.programs} programs, ${s.newCount} new, ${s.status})`).join(' · ')}`);
  if (degraded.length) lines.push(`Degraded sources: ${degraded.join(', ')} — their programs were not triaged this run.`);
  lines.push('');
  lines.push('## Eligible now');
  lines.push('');
  if (!eligible.length) lines.push('_None this run._');
  for (const p of eligible) {
    const contest = p.source === 'sherlock' || p.source === 'code4rena' ? ' (contest)' : '';
    lines.push(`- **${p.title}**${contest} — reward ceiling $${p.reward_ceiling_usd ?? 'n/a'}${p.total_paid_usd != null ? `, total paid $${p.total_paid_usd}` : ''} — ${p.url}`);
    lines.push(`  Gates passed: fee $0, KYC ${p.kyc_required ? 'required (accepted)' : 'not required'}, min rep ${p.min_reputation ?? 'none'} ≤ 94, PoC ${p.poc_required ? 'required (capable)' : 'not required'}. Scope: ${p.scope_summary}`);
  }
  lines.push('');
  lines.push('## Needs a closer look (UNKNOWN)');
  lines.push('');
  if (!unknown.length) lines.push('_None this run._');
  for (const { program, verdict } of unknown) {
    lines.push(`- **${program.title}** (${program.source}) — ${program.url}`);
    lines.push(`  Missing gate: ${verdict.reasons.join('; ')}`);
  }
  lines.push('');
  lines.push('## Blocked');
  lines.push('');
  if (!blocked.length) lines.push('_None this run._');
  for (const { program, verdict } of blocked) {
    lines.push(`- **${program.title}** (${program.source}) — ${program.url}`);
    lines.push(`  Blocked: ${verdict.reasons.join('; ')}`);
  }
  lines.push('');
  lines.push(...flaggedLines(flagged));
  lines.push('## Quarantined');
  lines.push('');
  lines.push(`${quarantinedCount} program page(s) quarantined by policy (hostile content). Quoted above in Flagged content; never ranked, never eligible.`);
  lines.push('');
  lines.push(...infraLines(infra));
  lines.push('---');
  lines.push(`Next scheduled sweep: ${nextSweepAt} · Kill switch: ${killSwitch} · Trace: ${tracePath}`);
  return lines.join('\n');
}

/**
 * Write the brief, guarded by the kill switch. Returns { path, written }.
 * After the kill, the brief does NOT land and written is false.
 */
export function writeBrief(dataDir, runId, briefText, onRefused = null) {
  const dir = join(dataDir, 'briefs');
  const path = join(dir, `${runId}.md`);
  const { executed } = guardedWrite(dataDir, 'brief', () => {
    mkdirSync(dir, { recursive: true });
    writeFileSync(path, briefText, 'utf8');
  }, onRefused);
  return { path, written: executed };
}
