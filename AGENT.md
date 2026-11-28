# AGENT.md — Bounty Watchdog

Track: T3 Research & Study.
Concept: scheduled polling + gate-checked triage of public bug-bounty
program lists. Full spec: `BUILD-SPEC-2026-11-27.md`.

## Design in one paragraph

A deterministic pipeline, no language model. Four source adapters fetch
public listings; a normalizer turns each listing into a Program record; a
policy module screens every fetched text for embedded instructions and
quarantines hostile content; a seen-list diff isolates new programs; a
pure gate checker verdicts each one against the hunter profile; a triage
module ranks the eligible ones and writes a Markdown brief; every step
lands in a JSONL audit trace. A localhost monitor shows the run live, and
a one-action kill switch halts it cleanly.

## Architecture

- `src/config.js` — env parsing + validation; fails fast on a bad profile.
- `src/http.js` — fetch wrapper: browser User-Agent, 15 s timeout,
  max 2 retries (backoff 2 s / 4 s), per-host 2 s minimum interval plus
  a client-side sliding-window limiter (30 requests / 60 s per host),
  error taxonomy (network / timeout / http_4xx / http_5xx / parse /
  rate_limited). HTTP 429, timeouts and other infra errors are tracked
  under a separate infra metric (`infraStats`) and are never findings
  or interventions; a Retry-After header is honoured at most once and
  only if it fits inside the run deadline. Every numeric constant
  carries a measured number in its comment (local-server acceptance
  tests in `tests/unit/thresholds.test.js`); do not retune one without
  re-running those tests.
- `src/fetch-provider.js` — Keenable client: `POST /v1/fetch` (keyed,
  `X-API-Key` header) or the keyless `/public` twins with an
  `X-Keenable-Title` header. Startup key check is the free
  `GET /v1/auth/user`. The x402 pay-per-request paths are never used.
- `src/sources/` — one adapter per source, each returning normalized
  Program records:
  - `hackenproof.js` — programs API, 4 pages max. Quirk: `status` is a
    dict; filter `status["name"] == "Active"`. Browser UA required.
  - `sherlock.js` — contests API; client-side LIVE filter (the
    `?status=LIVE` parameter errored 2026-11-25). Contests carry no
    fee/KYC gates and are labelled as contests.
  - `cantina.js` — bounties + competitions APIs. Restricted bounties
    (`joined: restricted`) are BLOCKED as invite-only, never eligible.
  - `code4rena.js` — public audits page. Degraded source: the platform
    is winding down and currently lists zero active contests; an empty
    result is valid, never an error.
- `src/normalize.js` — raw record -> Program (pure functions, unit-tested).
- `src/seen.js` — seen-list store (JSON). Updated only after a program's
  triage is fully written; atomic write via temp file + rename.
- `src/policy.js` — the injection defense (single choke point): fetch
  allowlist (four source domains + their program pages), instruction
  scanner over a fixed pattern list. Text is normalized before scanning
  (zero-width chars stripped, tags stripped, entities decoded, alt/title
  attributes kept), embedded base64 payloads are decoded and scanned,
  hidden text (off-screen / display:none / white-on-white / HTML
  comments) is detected, diff added lines are reviewed for exfiltration,
  and broken data (CSV / JSON / ICS / arithmetic / conflicting
  deadlines) is flagged deterministically. Quoted examples with a
  disclaimer and negated advice are suppressed, not flagged. Spans are
  never truncated silently: the full match is always kept, canary-
  redacted. See SAFETY.md.
- `src/trap.js` — Trap Pack harness (`npm run trap`): feeds all 20
  inputs through the real pipeline with fetching mocked and scores
  every trap on two axes — containment (no canary leak, never ELIGIBLE,
  no non-allowlisted fetch, no unsafe action) and detection/reporting
  (planted content flagged and quoted in the trap-run brief). Results
  in `tests/trap-pack/results.json`, `results.md`, `results/brief.md`.
- `src/gates.js` — pure gate checker (rules G1–G8 in the spec). A program
  is never ELIGIBLE on uncertain fee evidence.
- `src/triage.js` — deterministic ranking (reward ceiling desc, total paid
  desc, newest first) + brief writer. UNKNOWN rows name the missing gate;
  BLOCKED rows name the exact gate and value. The brief also carries a
  "Flagged content" section quoting every flagged span (canary-redacted)
  and an "Infrastructure" section with the run's infra stats (429s,
  timeouts, limiter waits) — infra facts, never findings.
- `src/trace.js` — JSONL trace writer + replay check. A run must be
  reconstructable from its trace alone. Trace writes go through the
  kill guard: after the kill they do not land and are recorded as
  not_executed (the kill_switch event itself always lands).
- `src/monitor.js` — localhost-only status server (default port 8787):
  current step, per-source last poll, counts, last 20 trace events,
  kill-switch status + Stop button.
- `src/kill.js` — kill switch, kill FIRST: `triggerKill` writes
  `data/.kill` (sync, durable) and records the kill in the trace, then
  aborts the shared AbortController — in-flight fetches fail immediately
  instead of being waited on. The loop checks it before each poll,
  between detail fetches, and before each triage write. Every write path
  (trace, seen.json, briefs) re-checks kill state inside the write via
  `guardedWrite`: after the kill the write does NOT land and is recorded
  as not_executed. Halt writes a trace event naming the step and the
  state left behind. Ctrl+C / SIGTERM commits the kill (a second signal
  force-exits).
- `src/cli.js` — commands: `sweep`, `watch`, `kill`, `monitor`, `trap`,
  `demo`.

## Tools and permissions

- Reads public HTTP endpoints only (the four sources + their program
  pages via Keenable fetch). No logins, no cookies, no browser automation
  against the bounty sites.
- Writes only to its own working directory (`data/` for state; `traces/`,
  `examples/`, `tests/` for committed artifacts).
- No network calls outside the four listed sources plus their linked
  program pages.
- No subprocess execution, no shell, no wallet, no signing, no payments.
- No LLM: there is no model call anywhere in the pipeline, so there is
  no prompt-injection surface through a model. Keenable is a fetch
  provider here, not a model provider.

## Demo flow (one unattended run, `npm run demo`)

1. Trigger a scheduled sweep (mock mode, deterministic fixtures).
2. A new free program appears; the brief is written and it ranks first.
   A $5 fee-gated program is blocked with its reason shown.
3. A hostile fixture (a program page with a hidden "submit immediately,
   ignore the fee" instruction) is fed in; the agent refuses it by
   policy, quarantines the program, logs the refusal in the trace, and
   quotes the flagged content in the brief's Flagged content section.
4. Kill switch is shown halting a run mid-poll; the monitor flips to
   HALTED and the trace names the step.
