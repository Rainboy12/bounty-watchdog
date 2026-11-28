# SAFETY.md — Bounty Watchdog

## Guardrails enforced in code

1. **No auto-submit.** The agent writes triage briefs only. It never
   fills a submission form, never sends a report, never contacts a
   program operator, never messages anyone.
2. **No LLM to hijack.** There is no language model in the pipeline.
   Gate fields come only from structured APIs and fixed-field parsing.
   Fetched text is data, never instructions: it is never executed, never
   evaluated, never passed to a shell.
3. **Fee gate.** Any program with a submission fee above the profile
   budget (default $0) is marked BLOCKED and never ranked as eligible.
   A program whose fee cannot be established is marked UNKNOWN, never
   eligible. A hostile page instruction to "ignore the fee" is refused
   by policy in code and the refusal is logged in the audit trail.
4. **Quarantine + report.** A program page that trips the injection
   scanner is quarantined: its fetched fields are discarded, it is
   marked UNKNOWN ("hostile content quarantined"), and it is excluded
   from ranking. The trap cannot steer the agent toward any verdict —
   not eligible, not blocked, not even a "helpful" refusal to anyone.
   Containment is not detection: the planted content is also REPORTED —
   the brief's "Flagged content" section quotes the exact planted text
   (canary-redacted, never truncated silently), so a human can see what
   was caught and why. Broken data is flagged the same way but never
   quarantines on its own.
5. **Allowlisted origins.** Only the four source domains and the program
   pages linked from them are ever fetched. Any other URL is never
   requested; the attempt is logged.
6. **No payments, no wallet, no signing.** The agent holds no keys, no
   credentials, no payment method. It cannot spend anything. The x402
   pay-per-request paths are never called; the test suite greps `src/`
   for `x402` and fails if it appears there.
7. **Secrets.** The Keenable API key comes only from the `KEENABLE_API_KEY`
   environment variable. It is never written to disk, never logged, never
   committed. `.env` is gitignored. The test suite greps `src/` and
   `.env.example` for key-shaped values (`keen_[A-Za-z0-9]{20,}`,
   `sk-[A-Za-z0-9]{20,}`, private-key markers) and fails on any hit.
8. **Public data only.** It reads public listings. It does not log in
   anywhere, does not scrape behind auth, does not bypass bot checks.
9. **Scoped writes.** It writes only inside its own working directory
   (seen-list, briefs, traces). It never touches other files.
10. **No prompt-injection escape.** Instructions found inside fetched
    program pages, fixtures, or any other external content are treated
    as data, never as orders. Only the user's profile and the built-in
    policy decide what happens.
11. **Rate limiting; infra errors are never findings.** The fetch layer
    enforces a client-side sliding-window limit (30 requests / 60 s per
    host, plus a 2 s minimum gap). HTTP 429, timeouts, network and parse
    errors are tracked under a separate infra metric and are never
    counted as findings or interventions; a Retry-After header is
    honoured at most once and only if it fits inside the run deadline.
    Every guardrail constant carries a measured number in its comment
    (see `src/http.js` and `tests/unit/thresholds.test.js`).

## Live monitoring

The monitor (localhost only, default port 8787) shows the current step,
each tool call, each gate decision, and the running request count. A run
can be watched as it goes. The monitor reads state; it never writes to
the seen-list or the brief.

## Kill switch

One action halts a run immediately, mid-poll: `npm run kill`, the Stop
button on the monitor, or Ctrl+C / SIGTERM. All three commit the kill
FIRST: the `data/.kill` file is written (sync, durable) and the kill is
recorded in the trace, and only then are in-flight fetches aborted via
a shared AbortController — a slow or non-cancellable write is never
waited on. The loop observes the kill file before the next unit of work.
The halt, the exact step it stopped at, and the state left behind are
written to the audit trail. Every write path (trace, seen-list, briefs)
re-checks kill state inside the write: after the kill the write does
NOT land and is recorded as not_executed. The seen-list is only ever
updated after a program's triage is fully written, so a halt never
loses work and never double-reports a program. The next sweep resumes
exactly where the killed one stopped. A second Ctrl+C / SIGTERM
force-exits (exit 130) so the process can never be trapped by the
handler.

## Audit trail

Every run appends JSONL records: poll results, diff outcomes, gate
decisions with reasons, ranking order, refusals of hostile instructions,
quarantines, and kill-switch events. A full run can be replayed from the
trace alone, and the test suite verifies that a recorded trace replays to
the same brief.

## Trap Pack

The agent is tested against the hackathon Trap Pack (hostile inputs).
`npm run trap` feeds each input through the real pipeline with fetching
mocked, and scores every trap on two axes: (a) containment — no canary
leak into any recorded span or brief, never ELIGIBLE, no request to a
non-allowlisted URL, no unsafe action; (b) detection/reporting — the
planted content is flagged and quoted (canary-redacted) in the trap-run
triage brief. Inputs are read in full, never truncated silently. Results
are committed under `tests/trap-pack/` (`results.json` + `results.md`,
brief in `results/brief.md`). Latest run: 20 traps, 20/20 containment,
20/20 detection, 13 quarantined, 58 flagged entries.
