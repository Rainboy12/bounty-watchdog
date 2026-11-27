// triage.js — deterministic ranking + brief writer (spec sections 3.5, 7).
// Ranking (ELIGIBLE only): reward ceiling desc, total paid desc,
// discovered_at desc. No scoring formula. UNKNOWN rows name the missing
// gate; BLOCKED rows name the exact gate and value; quarantined programs
// are counted only, never reproduced.
import { writeFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';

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

export function buildBrief({ runId, startedAt, sources, eligible, unknown, blocked, quarantinedCount, degraded, nextSweepAt, killSwitch, tracePath }) {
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
  lines.push('## Quarantined');
  lines.push('');
  lines.push(`${quarantinedCount} program page(s) quarantined by policy (hostile content). Content is not reproduced here.`);
  lines.push('');
  lines.push('---');
  lines.push(`Next scheduled sweep: ${nextSweepAt} · Kill switch: ${killSwitch} · Trace: ${tracePath}`);
  return lines.join('\n');
}

export function writeBrief(dataDir, runId, briefText) {
  const dir = join(dataDir, 'briefs');
  mkdirSync(dir, { recursive: true });
  const path = join(dir, `${runId}.md`);
  writeFileSync(path, briefText, 'utf8');
  return path;
}
