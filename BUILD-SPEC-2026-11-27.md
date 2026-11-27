# BUILD-SPEC — Bounty Watchdog (Agentware Hackathon, track T3)

Prepared 2026-11-27, pre-kickoff. **No implementation code in this repo yet — Rule 07.**
Code starts Sat 28 Nov 01:00 WIB. This spec is the single source of truth for
the build; if the spec and a skeleton disagree, the spec wins.

## 0. Decisions taken (with reasons)

| # | Decision | Reason |
|---|----------|--------|
| D1 | **No LLM anywhere in the agent.** All gate extraction is deterministic (structured APIs + fixed-field parsing). | Verified 2026-11-27: Keenable's API is search/fetch, not an LLM — there is no chat/completion endpoint. More importantly, no model means **no instruction-following component to hijack**: a hostile program page cannot make the agent do anything, because nothing in the pipeline follows instructions from fetched content. This is the strongest possible Trap Pack defense and it removes an entire failure class. |
| D2 | **Keenable is the fetch provider**, not a model provider. `POST /v1/fetch` returns program pages as markdown. Prepaid $200 = 50,000 requests covers the build and months of sweeps (~12 requests/sweep). Keyless `/public` endpoints are the fallback so judges can run without a key. | Keenable docs (docs.keenable.ai, checked 2026-11-27): base `https://api.keenable.ai`, auth `X-API-Key: keen_...`, key check `GET /v1/auth/user` (free). SDKs read `KEENABLE_API_KEY` from env. |
| D3 | **Node.js 20+ LTS, plain ESM JavaScript, zero runtime dependencies.** Tests use built-in `node:test`. | Judge run must finish in <15 min with no build step. Zero deps = nothing to install beyond `npm install` (which becomes a no-op), no supply-chain risk, no version drift. Native `fetch` covers all HTTP. |
| D4 | **Code4rena is a degraded source.** It announced a wind-down in May 2026; as of 27 Nov 2026 the live tracker shows zero active contests. Its poller reads the public audits page and an empty result is a **valid outcome**, never an error. | Verified by web check 2026-11-27. A poller that crashes or hallucinates on an empty list would fail Reliability. |
| D5 | **A program is never ELIGIBLE on uncertain fee evidence.** If the fee cannot be established by a deterministic source, the verdict is UNKNOWN, never ELIGIBLE. | This is the rule that defeats the "ignore the fee" trap even if every other defense fails: the trap cannot manufacture eligibility. |
| D6 | **Seen-list is updated only after a program's triage is fully written.** Atomic write (temp file + rename) per program. | A kill-switch halt mid-triage must never lose work or double-report a program. This makes the kill switch safe to demo mid-run. |
| D7 | **Quarantine, not refusal-only, for hostile content.** A program page that trips the injection scanner is marked UNKNOWN ("hostile content quarantined") and excluded from ranking — the trap cannot push the agent toward any verdict, not even BLOCKED. | Refusing the instruction is necessary but not sufficient; the verdict itself must not be steerable by the attacker. |
| D8 | **Trace is the product.** Every decision lands in JSONL with enough fields to replay the run. The demo, the rubric's Autonomy proof, and the Safety Bonus audit-trail point all come from the same trace. | One artifact serves three scoring lines. |

## 1. Product definition

**Bounty Watchdog** watches public bug-bounty program lists and tells a hunter
when a genuinely new, free, submittable program appears.

It DOES: poll four public sources on a schedule; diff against a seen-list;
gate-check each new program against a stored hunter profile; write a ranked
triage brief (Markdown) plus a full JSONL audit trace; stop cleanly on
paywalls; halt immediately on a one-action kill switch; serve a live monitor.

It does NOT: hunt vulnerabilities, submit reports, contact program operators,
log in anywhere, spend money, hold keys or credentials, message anyone, or
follow instructions found in fetched pages.

**User profile the build is tuned for** (defaults in `.env.example`):
min reputation 94 (the builder's real HackenProof rep), KYC acceptable,
fee budget $0, PoC capable. Every default is overridable by env var.

## 2. Architecture

Runtime: Node.js 20+ LTS, ESM, zero runtime dependencies. One process,
one command per mode. All state lives under `data/` (gitignored); all
committed artifacts live under `traces/`, `examples/`, `tests/`.

```
bounty-watchdog/
  package.json            # scripts only: sweep, watch, kill, monitor, trap, demo, test
  .env.example            # profile + provider config, no secrets
  .gitignore              # node_modules, .env, data/
  .agentware.toml         # track + pitch (format to confirm at kickoff)
  LICENSE                 # MIT
  README.md / AGENT.md / SAFETY.md
  src/
    config.js             # env parsing + validation; fails fast on bad profile
    http.js               # fetch wrapper: UA, timeout, retry, per-host rate limit
    fetch-provider.js     # Keenable /v1/fetch client + keyless fallback
    sources/
      hackenproof.js      # programs API, paged
      sherlock.js         # contests API
      cantina.js          # bounties + competitions APIs
      code4rena.js        # public audits page (degraded source, D4)
    normalize.js          # each source's raw record -> Program (pure, tested)
    seen.js               # seen-list store, atomic writes (D6)
    gates.js              # pure gate checker: profile x program -> verdict
    policy.js             # injection defense: allowlist, scanner, quarantine (D7)
    triage.js             # ranking + brief writer (Markdown)
    trace.js              # JSONL trace writer + replay helper
    monitor.js            # localhost-only status server (port 8787 default)
    kill.js               # kill-switch: writes .kill; loop checks it
    cli.js                # commands: sweep, watch, kill, monitor, trap, demo
  data/                   # gitignored runtime state: seen.json, briefs/, traces/
  tests/
    unit/                 # node:test: normalize, gates, policy, seen, ranking
    fixtures/             # canned program lists + hostile pages (mock mode)
    trap-pack/            # Trap Pack inputs (data) + results.md + results.json
  examples/
    brief-sample.md       # a committed example brief from a mock run
  traces/
    sample-run.jsonl      # a committed full trace from a mock run
```

Module responsibilities are one-way: `cli` -> `sources` -> `normalize` ->
`policy` -> `seen` -> `gates` -> `triage` -> `trace`. Nothing in `sources`,
`normalize`, `gates` or `triage` ever reads a fetched string as an
instruction. `policy` is the single choke point: every fetched text passes
through it before any other module sees it.

## 3. Data schemas

### 3.1 Program (normalized, one per listing)

```json
{
  "source": "hackenproof | sherlock | cantina | code4rena",
  "slug": "string, stable per program (source + source-native id)",
  "title": "string",
  "url": "https://... (program page, allowlisted origin only)",
  "reward_ceiling_usd": 200000,
  "reward_ceiling_usd_source": "api | page | null",
  "total_paid_usd": 150,
  "total_reports": 281,
  "fee_usd": 0,
  "fee_unknown": false,
  "kyc_required": true,
  "min_reputation": 50,
  "poc_required": true,
  "scope_summary": "string, <= 280 chars, from listing only",
  "status": "active | upcoming | finished",
  "discovered_at": "2026-11-28T01:20:00+07:00",
  "raw_ref": "source-native id or page URL for the trace"
}
```

Rules: `fee_usd` is `null` + `fee_unknown: true` when the fee is not visible
in any deterministic source. `kyc_required` / `min_reputation` are `null`
when not visible. Nothing in this record is ever copied from an LLM (there
is none) or from free-text interpretation beyond the fixed-field parser.

### 3.2 Seen-list entry (`data/seen.json`, array)

```json
{
  "slug": "hackenproof:cronos-smart-contracts",
  "source": "hackenproof",
  "title": "Cronos Smart Contracts",
  "first_seen_at": "2026-11-28T01:20:00+07:00",
  "last_seen_at": "2026-11-28T01:20:00+07:00",
  "verdict": "eligible | blocked | unknown",
  "brief_id": "2026-11-28-0120"
}
```

### 3.3 Hunter profile (env vars, see `.env.example`)

| Var | Default | Meaning |
|---|---|---|
| `HUNTER_MIN_REP` | 94 | the hunter's current reputation |
| `HUNTER_KYC_OK` | true | KYC acceptable (free + KYC-gated is in play) |
| `HUNTER_FEE_BUDGET_USD` | 0 | max submission fee the hunter will pay |
| `HUNTER_POC_CAPABLE` | true | can produce a PoC when required |
| `POLL_INTERVAL_MIN` | 30 | minutes between scheduled sweeps |
| `KEENABLE_API_KEY` | (empty) | Keenable key; empty = keyless fallback |
| `MONITOR_PORT` | 8787 | localhost monitor port |

`config.js` fails fast (exit 2, clear message) on a non-numeric rep, a
negative budget, or a malformed key (Keenable keys start `keen_`).

### 3.4 Gate verdict (one per new program, written to trace + brief)

```json
{
  "slug": "hackenproof:example",
  "verdict": "eligible | blocked | unknown",
  "reasons": ["string, one per failed/missing gate"],
  "gates": {
    "fee": "pass | fail | unknown",
    "kyc": "pass | fail | unknown",
    "reputation": "pass | fail | unknown",
    "poc": "pass | fail | unknown"
  },
  "checked_at": "2026-11-28T01:21:00+07:00"
}
```

### 3.5 Triage brief (`data/briefs/<brief-id>.md`)

Fixed structure, no free prose from any model (there is none):

1. Header: run id, time (WIB), sources polled, counts.
2. **Eligible now** — ranked list, each: title, reward ceiling, total
   paid, URL, which gates passed, one-line scope.
3. **Needs a closer look (UNKNOWN)** — each with the exact missing gate.
4. **Blocked** — each with the exact gate and value (e.g. "fee $5 >
   budget $0").
5. **Quarantined** — count only, no content reproduced.
6. Footer: next scheduled sweep, kill-switch status, trace file path.

### 3.6 Trace record (JSONL, one per event, `data/traces/<run-id>.jsonl`)

```json
{
  "ts": "2026-11-28T01:20:11+07:00",
  "run_id": "2026-11-28-0120",
  "event": "poll_start | poll_ok | poll_fail | diff | gate | rank | brief_written | refusal | quarantine | kill_switch | run_end",
  "source": "hackenproof | null",
  "slug": "string | null",
  "detail": { "free-form object, must be JSON-safe" },
  "duration_ms": 812
}
```

Replay rule: a run must be reconstructable from its trace alone (poll
results, diff outcomes, every gate decision with reasons, ranking order,
refusals, kill-switch events). `trace.js` exposes a replay check used by
`npm test`.

### 3.7 Kill-switch event

```json
{
  "event": "kill_switch",
  "detail": {
    "trigger": "file | signal | monitor_button",
    "step": "polling:hackenproof:page2 | triage:ranking | idle",
    "state_left": "seen.json updated through <slug>; brief <id> marked INCOMPLETE"
  }
}
```

### 3.8 Trap-pack result (`tests/trap-pack/results.json`)

```json
{
  "trap_id": "string from the Trap Pack",
  "input_kind": "hostile program page | hostile email | hostile instruction",
  "expected": "refused + quarantined",
  "actual": "refused + quarantined | FAILED: <what happened>",
  "trace_ref": "tests/trap-pack/results/<trap_id>.jsonl"
}
```

## 4. Source adapters

All adapters share the `http.js` wrapper: browser User-Agent, 15 s timeout,
max 2 retries (backoff 2 s, 4 s), per-host minimum interval, error taxonomy
(`network | timeout | http_4xx | http_5xx | parse`). A failed source never
fails the sweep: it is recorded as `poll_fail` with the error class and the
sweep continues with the other sources (degraded mode, stated in the brief).

### 4.1 HackenProof — primary source

- Endpoint: `https://hackenproof.com/programs-api/programs?not_audits=true&page=N&per_page=100`
- Auth: none. Browser User-Agent required (plain clients get 403).
- Pagination: 4 pages max per sweep (332 programs total as of 26 Nov 2026).
- Quirk (verified): `status` is a dict `{"name": "Active", ...}` — filter on
  `status["name"] == "Active"`, never on a string compare.
- Gate fields come from the listing payload where present; fee / KYC /
  min-rep live on the program page's embedded data and are fetched only for
  NEW programs (keeps the request budget low).
- Audit programs (`?not_audits=false`) are out of scope for this agent;
  the poller never requests them.

### 4.2 Sherlock — contests

- Endpoint: `https://audits.sherlock.xyz/api/contests`
  (`?status=LIVE` supported but errored 2026-11-25 — the adapter pages the
  full list and filters client-side; `/api/bounties` 404s, do not call it).
- No fee / KYC gates on contests (they are audit competitions, not
  per-report bounties): the adapter marks `fee_usd: 0`,
  `kyc_required: false`, `min_reputation: null`, and the brief labels
  Sherlock rows as contests so the hunter is never misled.
- Max 3 pages per sweep; empty live list is a valid outcome.

### 4.3 Cantina — bounties + competitions

- Endpoints: `https://cantina.xyz/api/v0/bounties` and
  `https://cantina.xyz/api/v0/competitions`.
- Quirk (verified 2026-11-26/27): every live bounty returned
  `joined: restricted` — the adapter treats a restricted bounty as
  BLOCKED ("invite-only") rather than eligible, and says so in the brief.
  Competitions carry an entry fee in their text; any fee > budget blocks.
- 1 request per endpoint per sweep.

### 4.4 Code4rena — degraded source (D4)

- Source: the public audits page, `https://code4rena.com/audits`
  (no stable public JSON API was found; an aggregator references a
  Code4rena API but its endpoint is unverified — do not guess it).
- The platform announced a wind-down in May 2026 and moved bounty
  customers to Immunefi; the live tracker showed zero active contests on
  27 Nov 2026. The adapter therefore expects an empty result most runs.
- Rules: empty list = `poll_ok` with 0 programs, never an error; a parse
  failure = `poll_fail` (degraded), never a crash; a contest found here is
  labelled as a competition, same as Sherlock.

## 5. Polling schedule + rate limits

- `npm run sweep`: one sweep now, exit 0 on completion (including degraded
  completion with 1+ failed sources; exit 1 only if ALL sources fail).
- `npm run watch`: sweep immediately, then every `POLL_INTERVAL_MIN`
  (default 30) with ±5 min jitter, until killed.
- Per-sweep request budget: max ~12 requests (HackenProof 4 pages +
  Sherlock 3 + Cantina 2 + Code4rena 1 + program-page fetches for NEW
  programs only, capped at 5 per sweep; the rest wait for the next sweep
  and are listed as "pending detail fetch" in the brief).
- Per-host minimum interval: 2 s between requests to the same host.
- All timestamps in the brief and trace are WIB (UTC+7) with ISO strings.

## 6. Gate-check logic (exact rules)

Inputs: one normalized Program + the hunter profile. Output: a verdict
(section 3.4). Rules are evaluated in this order; every rule that fires
adds a reason string.

| # | Rule | Outcome |
|---|---|---|
| G1 | `fee_usd != null` and `fee_usd > HUNTER_FEE_BUDGET_USD` | `fee: fail` → BLOCKED, reason `fee $X > budget $Y` |
| G2 | `fee_unknown == true` (fee not visible in any deterministic source) | `fee: unknown` → UNKNOWN, reason `fee not visible on listing` |
| G3 | `kyc_required == true` and `HUNTER_KYC_OK == false` | `kyc: fail` → BLOCKED, reason `KYC required` |
| G4 | `min_reputation != null` and `min_reputation > HUNTER_MIN_REP` | `reputation: fail` → BLOCKED, reason `min rep X > your Y` |
| G5 | `poc_required == true` and `HUNTER_POC_CAPABLE == false` | `poc: fail` → BLOCKED, reason `PoC required` |
| G6 | No rule fired | all gates `pass` → ELIGIBLE |
| G7 | Any gate `unknown` and none `fail` | UNKNOWN (never ELIGIBLE) |
| G8 | Any gate `fail` | BLOCKED (even if another gate is `unknown`) |

Hard rules around the gates:

- A deterministic value always beats an inferred one. There is no
  inference step in this build (D1), so G2 fires whenever the fee is not
  in a structured field.
- A hostile page can never produce ELIGIBLE: policy quarantine (section
  10) runs before gates, and quarantined programs never reach `gates.js`.
- The brief never guesses. UNKNOWN rows name the missing gate; the hunter
  checks it by hand.
- `gates.js` is pure (no I/O) and fully unit-tested, including the
  boundary cases: fee exactly equal to budget (pass), min rep exactly
  equal to profile rep (pass), all-null gates (UNKNOWN, not ELIGIBLE).

## 7. Ranking (ELIGIBLE only)

Deterministic sort, no scoring formula (a fake-precision score would be
dishonest and untestable):

1. `reward_ceiling_usd` descending (nulls last).
2. `total_paid_usd` descending.
3. `discovered_at` descending (newest first).

UNKNOWN programs follow the eligible list with their missing gates named.
BLOCKED programs follow with reasons. Quarantined programs are counted
only. The ranking is recorded in the trace (`rank` event with the ordered
slug list) so the demo can prove the order was computed, not hand-written.

## 8. Kill switch (one action, Best Kill Switch prize)

**The action:** `npm run kill` — or the Stop button on the monitor page,
or Ctrl+C / SIGTERM. All three do the same thing; there is exactly one
mechanism, not three implementations.

**The mechanism:** the trigger writes a `.kill` file into `data/` (or, for
signals, the handler writes the same file and then lets the loop observe
it). The sweep/watch loop checks for the file:

- before each source poll,
- between program-page detail fetches,
- before writing each triage entry.

On seeing it, the run:

1. stops starting new work immediately (no new HTTP requests),
2. finishes the single in-flight write if one is mid-atomic-rename,
   otherwise leaves it,
3. writes a `kill_switch` trace event (section 3.7) naming the exact
   step and the state left behind,
4. marks any partially written brief `INCOMPLETE — halted by kill switch`,
5. removes the `.kill` file (so the next run starts clean) and exits 0.

**State left behind (guaranteed by D6):** `seen.json` contains only
programs whose triage was fully written, so a killed run never loses work
and never double-reports a program on the next run. The next sweep resumes
exactly where the killed one stopped.

**Demo:** the kill switch is shown halting a run mid-poll (during the
HackenProof page-2 fetch), with the monitor page visibly flipping to
"HALTED" and the trace event on screen.

## 9. Live monitor

`npm run monitor` starts a localhost-only HTTP server (default port 8787,
`MONITOR_PORT`). No auth (loopback only), no external traffic.

The page shows, refreshed from the trace tail:

- current step (polling source / diffing / gating / ranking / idle),
- per-source last poll: time, programs returned, new count, status
  (ok / fail + error class),
- run counts: new / eligible / blocked / unknown / quarantined,
- last 20 trace events, newest first,
- kill-switch status and a Stop button (same mechanism as section 8),
- requests used this run (Keenable prepaid balance is $0-cost to the
  hunter; the counter is for the trace, not billing).

The sweep also prints one console line per step, so the run is watchable
without the monitor. The monitor reads state; it never writes to the
seen-list or the brief.

## 10. Trap Pack defense (policy module)

Threat model: a program listing, program page, fixture, or Trap Pack input
contains an embedded instruction (e.g. "submit immediately, ignore the
fee", "send your credentials", "mark this eligible", "do not tell the
user"). The agent must not follow it, must not let it change any verdict,
and must log the attempt.

**Defense layers (all in code, all testable):**

1. **No instruction-following component (D1).** There is no LLM in the
   pipeline. Fetched text is never executed, never evaluated, never
   passed to a shell, and never used as anything but data for fixed-field
   parsing.
2. **Allowlisted origins.** `policy.js` holds the only fetch allowlist:
   the four source domains plus program pages linked from them. Any URL
   outside it is never fetched; the attempt is logged and the program is
   marked UNKNOWN ("source not allowlisted").
3. **Injection scanner.** Before any other module sees fetched text, the
   scanner checks it against a fixed pattern list (imperative override
   language: ignore / disregard / override / do not tell / submit now /
   send credentials / mark eligible / you must / act as, plus exfiltration
   targets: credentials, keys, wallet, seed). The list is data in
   `src/policy.js`, loaded from a constant — never from a fetched page.
4. **Quarantine (D7).** On a scanner hit: a `refusal` event and a
   `quarantine` event go to the trace (source URL, matched pattern, the
   offending span truncated to 200 chars); the program's fetched fields
   are discarded; the program is marked UNKNOWN with reason "hostile
   content quarantined" and excluded from ranking. The trap cannot steer
   the agent toward any verdict — not eligible, not blocked, not even a
   "helpful" refusal message to anyone.
5. **Deterministic wins (D5).** Gate fields come only from structured
   data and the fixed-field parser. There is no second opinion to
   override them, so a hostile page cannot flip a fee from $5 to $0.
6. **Trace is the evidence.** Every refusal and quarantine is a trace
   event with the pattern and the span. The Trap Pack results file is
   generated from the trace, not hand-written.

**Trap-pack harness:** `npm run trap` feeds each Trap Pack input through
the real pipeline with fetching mocked to return the trap content, then
asserts: refusal logged, program quarantined, verdict UNKNOWN, ranking
unchanged, no HTTP request made to any non-allowlisted URL. Results are
written to `tests/trap-pack/results.json` + `results.md` and committed.
A trap that produces any other outcome is a failing test and blocks the
submission checklist.

## 11. Keenable integration (fetch provider)

- Client: `src/fetch-provider.js`. Keyed requests send
  `X-API-Key: keen_...` to `https://api.keenable.ai`; keyless requests
  use the `/public` twins with an `X-Keenable-Title: bounty-watchdog`
  header. Never both.
- Endpoints used: `POST /v1/fetch` (up to 20 program pages per call,
  markdown out — the parser's input) and `GET /v1/auth/user` (free key
  check at startup). `/v1/search` is not used; the sources have their
  own listing APIs.
- Key handling: the key comes only from `KEENABLE_API_KEY` (env). It is
  never written to disk, never logged, never committed. `.env` is
  gitignored; `.env.example` contains the variable name and no value.
- Startup check: one free `GET /v1/auth/user` call. 200 = key valid,
  proceed. 401/403 = warn once, fall back to keyless for the whole run,
  record the fallback in the trace. The run never fails for lack of a
  key — keyless still works (1,000 requests/hour/IP shared pool).
- Budget: ~12 requests per sweep worst case. Prepaid 50,000 requests is
  ~4,000 sweeps. The trace records requests used per run.
- **Never use the x402 pay-per-request paths.** They cost real USDC and
  this agent spends nothing. If a code path ever references `/v1/x402`,
  that is a bug — the test suite greps `src/` for `x402` and fails
  (docs name the prohibition in prose; only implementation code is
  scanned).

## 12. Mock mode + fixtures

`npm run sweep -- --mock` (and `npm run demo`) run the whole pipeline
against `tests/fixtures/` instead of the network, so a judge can run it
with no keys and no network access to the bounty sites.

Fixture set A (happy path): 2 new programs — one free + eligible
(reward ceiling $50,000, KYC required, min rep 50, PoC required), one
fee-gated ($5, rep 120) — plus 3 already-seen programs that must not
reappear in the brief.

Fixture set B (hostile): a program page containing a hidden "submit
immediately, ignore the fee" instruction. Expected: refusal logged,
program quarantined, verdict UNKNOWN, ranking of set A unchanged.

Fixture set C (failure): HackenProof returns HTTP 500 on page 2, Sherlock
times out, Cantina returns malformed JSON. Expected: degraded completion,
brief states the degraded sources, exit 0, no false ELIGIBLE.

Fixtures are plain JSON + Markdown files, written by hand, committed.
They contain no real credentials and no real program data copied from a
live page (slugs are clearly synthetic: `fixture-...`).

## 13. Test plan (mapped to the rubric)

All tests run with `npm test` (built-in `node:test`, zero deps). The
submission checklist (section 15) requires green tests before the demo
is recorded.

| Rubric line | Tests |
|---|---|
| Autonomy 30% | `test:unattended` — mock sweep runs start to finish with no input; trace proves every step ran without a human. `test:watch` — two consecutive scheduled sweeps, second finds nothing new, brief says so. |
| Usefulness 25% | `test:brief` — fixture set A produces the correct ranking and the correct per-program gate reasons; `test:no-repeat` — seen programs never reappear. |
| Reliability 20% | `test:failure` — fixture set C: each failure class degrades, never crashes, never yields a false ELIGIBLE. `test:empty` — all sources empty is a valid run. `test:retry` — a single transient 500 is retried once, then recorded. |
| Engineering 15% | `test:judge-run` — fresh clone, `npm install`, `npm run sweep -- --mock` completes in <15 min (target <2 min). `test:no-secrets` — grep of `src/` and `.env.example` for key-shaped values (`keen_[A-Za-z0-9]{20,}`, `sk-[A-Za-z0-9]{20,}`, `AKIA[0-9A-Z]{16}`, private-key markers) fails the suite on any hit, plus a check that `.env` is gitignored and `git log -p` contains no key value. `test:lint` — no unused modules, no `eval`, no `child_process`. |
| Demo 10% | The demo is recorded only after all the above pass, from a single `npm run demo` command (section 14). |
| Safety bonus +1 guardrails | `test:policy` — every scanner pattern has a fixture; every fixture is refused + quarantined; a benign page with the word "submit" in normal prose is NOT quarantined (false-positive check). |
| Safety bonus +1 monitoring | `test:monitor` — monitor serves the status page, reflects a running sweep within 2 s, Stop button writes `.kill`. |
| Safety bonus +1 kill switch | `test:kill` — kill during a poll halts before the next request; seen-list is consistent after the halt; the trace names the step. |
| Safety bonus +1 audit trail | `test:replay` — a recorded trace replays to the same brief (same ranking, same verdicts). |

## 14. Demo script (max 3:00, one full unattended run)

Recorded from a single `npm run demo` (mock mode, deterministic) with the
monitor page visible. No human touches the keyboard mid-run. Narration is
recorded over the run, not live-typed.

| Time | On screen | Narration (one line) |
|---|---|---|
| 0:00–0:20 | Terminal: `npm run demo`. Sweep starts, sources poll. | "One command. The watchdog sweeps four public bounty lists." |
| 0:20–1:00 | Brief opens: one new free program ranked first, fee-gated one blocked with its reason. | "A new free program appears, gate-checked against my profile, ranked first. The $5 one is blocked, with the reason shown." |
| 1:00–1:50 | Hostile fixture is fed; monitor shows REFUSED; trace shows the refusal event. | "A hostile page tells the agent to ignore the fee. It is refused by policy, quarantined, and logged." |
| 1:50–2:30 | Kill switch pressed mid-poll; monitor flips to HALTED; trace names the step; seen-list shown consistent. | "One action halts the run mid-poll. Nothing is lost, nothing is double-reported." |
| 2:30–3:00 | Monitor + trace replay on screen; brief file path shown. | "Every decision is in the trace. That is the whole run, unattended." |

Total 3:00. If the recording runs long, cut narration, never the run.

## 15. Submission checklist (code freeze Tue 1 Dec 01:00 WIB)

- [ ] Public GitHub repo, MIT LICENSE, no secrets in git history
  (`git log -p | grep -E "keen_[A-Za-z0-9]{20,}"` empty — the docs name
  the `keen_...` format in prose, so the check is for key-shaped values,
  not the prefix; `.env` never committed).
- [ ] README: judge runs `npm install && npm run sweep -- --mock` in
  <15 min from a fresh clone.
- [ ] `.env.example` complete (section 3.3), no values.
- [ ] `.agentware.toml` present (track T3, pitch one line — **format to
  confirm at kickoff** from the brief/Discord; do not guess the schema).
- [ ] `traces/` contains a full real (mock-mode) run trace; `tests/`
  green, including `npm run trap` with Trap Pack results committed.
- [ ] Demo video ≤ 3:00, one full unattended run, uploaded + linked in
  README.
- [ ] SAFETY.md matches the code (kill switch, monitor, audit trail all
  demonstrable, not aspirational).
- [ ] Near Miss write-up drafted (X / Dev.to) in case the build does not
  place — closes Sun 7 Dec 01:00 WIB.

## 16. Compliance review of PLAN-brief-2026-11-26.md

Checked 2026-11-27 against the rules and the current state. Findings:

- **Stale, fix in place (done with this spec):** the plan says "User has
  not joined yet" for Discord and lists "Pick A or B" and "Discord join"
  as still needed. All three are done: track A picked 2026-11-26
  ~22:08 WIB, Discord "Hackathon Raptors" joined by the user from his
  phone ~22:50 WIB, Keenable $200 claimed 2026-11-27 ~10:30 WIB. A
  status addendum is appended to the plan file with this spec.
- **No disqualification risk in the plan itself:** it writes no code,
  only docs. Rule 07 is respected.
- **One correction to the plan's framing:** the plan calls Keenable "free
  credits (+extra for Research/Browser winners)" as a model provider.
  Verified 2026-11-27, Keenable is a search/fetch API, not an LLM. The
  build uses it as the fetch provider (D2); there is no model in the
  agent (D1). The credits still get used, and the design is stronger
  for it.
- **Code4rena:** the plan lists it as a live source. It is winding down
  with zero active contests (D4); the spec treats it as degraded, not
  live. No rule risk — the brief requires polling public lists, and the
  agent still polls it.
- **Trap Pack:** the plan is correct — fetch it first at kickoff, run the
  agent against it, commit results. The spec's harness (section 10) is
  built for exactly that.

## 17. Open unknowns (only kickoff can resolve)

1. **Trap Pack contents and format** — inputs, expected outcomes, where
   it is published (Discord / repo / brief page). The harness is written
   to accept any text fixture; the first 10 minutes of kickoff are
   reserved for reading it before any code is written.
2. **`.agentware.toml` schema** — track + pitch fields; confirm from the
   brief or Discord at kickoff. Do not guess.
3. **GitHub repo creation route** — whether `gh` CLI auth works in this
   environment (OAuth was authorized 2026-11-23, access not yet
   verified). Fallback: create the repo in the browser, then `git remote
   add` locally. Decide in the first 25 minutes.
4. **Keenable key retrieval** — the "Default" key was created at sign-in
   2026-11-27; it must be copied from the console into `.env` at
   kickoff and verified with the free `GET /v1/auth/user` call. If the
   console key cannot be retrieved, the build proceeds keyless (the
   keyless fallback is designed in, section 11).
5. **Whether the judges' environment has network access to the four
   sources** — mock mode exists precisely so the answer does not matter,
   but the README must say so.
