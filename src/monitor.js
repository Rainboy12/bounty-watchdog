// monitor.js — localhost-only status server (spec section 9).
// The monitor reads state; it never writes to the seen-list or a brief.
// State comes from the trace tail + the latest brief, re-read on every
// request, so a running sweep is reflected within one refresh (2 s).
// Kill status comes from the data/.kill file; the Stop button commits
// the kill through the same triggerKill mechanism as `npm run kill`
// (spec section 8: one mechanism, three triggers).
import { createServer } from 'node:http';
import { readdirSync, readFileSync, existsSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { readTrace } from './trace.js';
import { killRequested, triggerKill } from './kill.js';

const SOURCES = ['hackenproof', 'sherlock', 'cantina', 'code4rena'];

function latestTracePath(dataDir) {
  const dir = join(dataDir, 'traces');
  if (!existsSync(dir)) return null;
  const files = readdirSync(dir).filter((f) => f.endsWith('.jsonl'));
  if (!files.length) return null;
  let best = null;
  let bestMtime = -1;
  for (const f of files) {
    const mtime = statSync(join(dir, f)).mtimeMs;
    if (mtime > bestMtime) {
      bestMtime = mtime;
      best = join(dir, f);
    }
  }
  return best;
}

function stepLabel(event) {
  switch (event?.event) {
    case 'poll_start': return 'polling';
    case 'poll_ok':
    case 'poll_fail': return `polled ${event.source ?? 'source'}`;
    case 'diff': return 'diffing';
    case 'gate': return `gating ${event.slug ?? ''}`.trim();
    case 'refusal': return 'refusing hostile content';
    case 'quarantine': return `quarantined ${event.slug ?? ''}`.trim();
    case 'rank': return 'ranking';
    case 'brief_written': return 'brief written';
    case 'run_end': return 'idle';
    case 'kill_switch': return 'HALTED';
    default: return event?.event ?? 'idle';
  }
}

/**
 * Read the monitor state from disk. Pure read: no writes of any kind.
 * Returns { status, currentStep, runId, sources, counts, events,
 * kill, requests, tracePath }.
 * - status: 'HALTED' | 'running' | 'idle' | 'never-run'
 * - sources: per source { status, time, programs, newCount }
 * - counts: { eligible, unknown, blocked, quarantined } from the latest
 *   run_end / brief_written event, or zeros when no run has finished.
 * - events: last 20 trace events, newest first.
 * - requests: requests used this run (from the run_end infra detail).
 */
export function readMonitorState(dataDir) {
  const killed = killRequested(dataDir);
  const tracePath = latestTracePath(dataDir);
  const events = tracePath ? readTrace(tracePath) : [];
  const last = events[events.length - 1] ?? null;

  const sources = {};
  for (const name of SOURCES) {
    const poll = [...events].reverse().find((e) => (e.event === 'poll_ok' || e.event === 'poll_fail') && e.source === name);
    sources[name] = poll
      ? {
          status: poll.event === 'poll_ok' ? 'ok' : `fail (${poll.detail?.class ?? 'error'})`,
          time: poll.ts,
          programs: poll.detail?.programs ?? 0,
          newCount: null,
        }
      : { status: 'not polled yet', time: null, programs: 0, newCount: null };
  }
  const diff = [...events].reverse().find((e) => e.event === 'diff');
  if (diff?.detail?.freshBySource) {
    for (const [name, n] of Object.entries(diff.detail.freshBySource)) {
      if (sources[name]) sources[name].newCount = n;
    }
    for (const name of SOURCES) {
      if (sources[name].newCount === null && sources[name].status !== 'not polled yet') sources[name].newCount = 0;
    }
  }

  const end = [...events].reverse().find((e) => e.event === 'run_end' || e.event === 'brief_written');
  const counts = end?.detail
    ? {
        eligible: end.detail.eligible ?? 0,
        unknown: end.detail.unknown ?? 0,
        blocked: end.detail.blocked ?? 0,
        quarantined: end.detail.quarantined ?? 0,
      }
    : { eligible: 0, unknown: 0, blocked: 0, quarantined: 0 };
  const runEnd = [...events].reverse().find((e) => e.event === 'run_end');
  const requests = runEnd?.detail?.infra?.requests ?? null;

  const status = killed ? 'HALTED' : !last ? 'never-run' : last.event === 'run_end' ? 'idle' : 'running';
  return {
    status,
    currentStep: killed ? 'HALTED' : stepLabel(last),
    runId: last?.run_id ?? null,
    sources,
    counts,
    events: events.slice(-20).reverse(),
    kill: killed,
    requests,
    tracePath,
  };
}

function escapeHtml(s) {
  return String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

function renderPage(state) {
  const rows = SOURCES.map((name) => {
    const s = state.sources[name];
    return `<tr><td>${name}</td><td>${escapeHtml(s.status)}</td><td>${s.time ?? '—'}</td><td>${s.programs}</td><td>${s.newCount ?? '—'}</td></tr>`;
  }).join('\n');
  const events = state.events.map((e) => `<li><b>${escapeHtml(e.ts)}</b> ${escapeHtml(e.event)}${e.source ? ` · ${escapeHtml(e.source)}` : ''}${e.slug ? ` · ${escapeHtml(e.slug)}` : ''}</li>`).join('\n');
  return `<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8"><title>Bounty Watchdog — monitor</title>
<style>body{font-family:monospace;max-width:900px;margin:2em auto;padding:0 1em}h1{font-size:1.4em}.halted{color:#b00;font-weight:bold}.ok{color:#070}table{border-collapse:collapse}td,th{border:1px solid #999;padding:.3em .6em;text-align:left}button{font-size:1.1em;padding:.4em 1em}</style>
</head><body>
<h1>Bounty Watchdog — live monitor</h1>
<p>Status: <span class="${state.status === 'HALTED' ? 'halted' : 'ok'}">${escapeHtml(state.status)}</span> · Step: ${escapeHtml(state.currentStep)} · Run: ${escapeHtml(state.runId ?? '—')}</p>
<p>Counts — eligible ${state.counts.eligible} · unknown ${state.counts.unknown} · blocked ${state.counts.blocked} · quarantined ${state.counts.quarantined} · requests this run: ${state.requests ?? '—'}</p>
<form method="post" action="/kill"><button type="submit">■ Stop (kill switch)</button></form>
<h2>Sources</h2>
<table><tr><th>source</th><th>status</th><th>last poll</th><th>programs</th><th>new</th></tr>
${rows}</table>
<h2>Last 20 trace events</h2>
<ul>${events || '<li>no events yet</li>'}</ul>
<p>Trace: ${escapeHtml(state.tracePath ?? '—')} · auto-refreshes every 2 s</p>
<script>setInterval(async () => { const s = await (await fetch('/api/state')).json(); document.querySelector('h1').nextElementSibling.innerHTML = 'Status: <span class="' + (s.status === 'HALTED' ? 'halted' : 'ok') + '">' + s.status + '</span> · Step: ' + s.currentStep + ' · Run: ' + (s.runId || '—'); }, 2000);</script>
</body></html>`;
}

/**
 * Create the monitor server. Binds loopback only (127.0.0.1), never
 * 0.0.0.0. Routes: GET / (status page), GET /api/state (JSON),
 * POST /kill (commit the kill switch, same mechanism as `npm run kill`).
 * Returns the http.Server; call .listen(port, '127.0.0.1').
 */
export function createMonitorServer({ dataDir }) {
  return createServer((req, res) => {
    const url = new URL(req.url, 'http://127.0.0.1');
    if (req.method === 'GET' && url.pathname === '/api/state') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(readMonitorState(dataDir)));
      return;
    }
    if (req.method === 'POST' && url.pathname === '/kill') {
      triggerKill(dataDir, { trigger: 'monitor_button' });
      res.writeHead(303, { Location: '/' });
      res.end();
      return;
    }
    if (req.method === 'GET' && url.pathname === '/') {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(renderPage(readMonitorState(dataDir)));
      return;
    }
    res.writeHead(404, { 'Content-Type': 'text/plain' });
    res.end('not found');
  });
}

/** Start the monitor; resolves with { server, url, port }. */
export function startMonitor({ dataDir, port }) {
  return new Promise((resolve, reject) => {
    const server = createMonitorServer({ dataDir });
    server.once('error', reject);
    server.listen(port, '127.0.0.1', () => {
      resolve({ server, url: `http://127.0.0.1:${server.address().port}`, port: server.address().port });
    });
  });
}
