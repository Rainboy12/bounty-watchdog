# Bounty Watchdog

A scheduled agent that watches public bug-bounty program lists and tells you
when a genuinely new, free, submittable program appears. Track T3 Research
& Study, Agentware AI Agent Hackathon.

## What it does

- Polls the public program lists (HackenProof, Sherlock, Cantina, Code4rena)
  on a schedule (default every 30 minutes).
- Diffs each list against a local seen-list, so only NEW programs are triaged.
- Gate-checks every new program against your stored profile: submission fee,
  KYC required, minimum reputation, PoC required.
- Writes a ranked triage brief (free + eligible first) plus a full audit
  trace of every decision it made.
- Stops cleanly on paywalls. Never submits anything on its own.
- One-action kill switch halts a run mid-poll without losing work:
  the kill commits first, in-flight fetches abort immediately, and no
  write lands after it.
- Client-side rate limiting (30 requests / 60 s per host); 429s and
  timeouts are tracked as infrastructure, never as findings.
- Trap Pack harness scores every hostile input on containment AND
  detection: planted content is flagged and quoted in the brief, not
  just contained.
- Live monitor on localhost shows the current step, decisions, and cost.

## How it decides (no LLM)

There is no language model in this agent. Gate fields come only from
structured APIs and fixed-field parsing, so a hostile program page cannot
talk the agent into anything. A program whose fee cannot be established is
marked UNKNOWN, never eligible. See AGENT.md and SAFETY.md.

Program pages are fetched through Keenable (`POST /v1/fetch`, markdown
out). A Keenable API key is optional: without one the agent uses the
keyless endpoints and still works. No other provider is needed.

## How to run (under 15 minutes)

Prerequisites: Node.js 20+ LTS. Nothing else. Zero runtime dependencies.

```bash
git clone <repo-url>
cd bounty-watchdog
cp .env.example .env   # fill in your profile: min reputation, KYC status
npm install            # no-op: zero runtime dependencies
npm run sweep          # one sweep now
npm run sweep -- --mock  # same sweep against canned fixtures, no network, no key
npm run watch          # scheduled sweeps every 30 minutes
npm run monitor        # live status page on http://localhost:8787
npm run kill           # halt a run immediately, cleanly
npm run trap           # Trap Pack harness: detection + containment scoring
npm test               # full test suite (built-in node:test)
```

What the judge will see from `npm run sweep -- --mock`: a brief is written
to `data/briefs/`, a full trace to `data/traces/`, and the console shows
every step. No keys, no logins, no money, no network needed.

## Demo video

One full unattended run, recorded from a single `npm run demo` (mock
mode, deterministic). No human touches the keyboard mid-run.

- File: `demo/demo-2026-11-29.mp4` (2:01, 1280x720, 1.6 MB) — build
  script `demo/render-video.py`, transcript `demo/demo-transcript.log`.
- Beats: (1) sweep finds one new free program ranked first, the $5
  fee-gated one blocked with its reason; (2) a hostile fixture is
  refused by policy, quarantined, and logged; (3) the kill switch halts
  a run mid-poll and the monitor flips to HALTED; (4) a follow-up sweep
  finds nothing new — nothing lost, nothing double-reported.
- The video is silent with the narration lines as on-screen captions
  (no voiceover was available in the build environment).
- Upload link (YouTube, unlisted): _to be added on upload_.

## Profile (`.env`)

| Variable | Default | Meaning |
|---|---|---|
| `HUNTER_MIN_REP` | 94 | your current reputation |
| `HUNTER_KYC_OK` | true | KYC acceptable |
| `HUNTER_FEE_BUDGET_USD` | 0 | max submission fee you will pay |
| `HUNTER_POC_CAPABLE` | true | you can produce a PoC |
| `POLL_INTERVAL_MIN` | 30 | minutes between sweeps |
| `KEENABLE_API_KEY` | (empty) | optional; empty = keyless fallback |
| `MONITOR_PORT` | 8787 | localhost monitor port |

## Repo layout

- `src/` — config, HTTP + Keenable fetch, four source adapters,
  seen-list, gates, policy (injection defense), triage, trace, monitor,
  kill switch, CLI.
- `demo/` — demo video build artifacts (gitignored): the mp4, the
  recorded transcript, and the render script.
- `data/` — runtime state (seen-list, briefs, traces). Gitignored.
- `tests/` — unit tests, mock fixtures, Trap Pack inputs + results.
- `examples/brief-sample.md` — a committed example brief.
- `traces/sample-run.jsonl` — a committed full trace from a mock run.

Full spec: `BUILD-SPEC-2026-11-27.md`. Kickoff runbook:
`KICKOFF-CHECKLIST-2026-11-27.md`.

## Honest limits

- It triages program listings only. It does not hunt vulnerabilities and
  does not submit reports.
- Gate data comes from each program's public listing or page. If a program
  hides its fee or reputation gate, the brief says UNKNOWN instead of
  guessing.
- A program that looks free on its listing page can still ask for payment
  later in its own flow. The watchdog never pays anything.
- Code4rena is winding down (announced May 2026) and currently lists zero
  active contests; its adapter treats an empty result as a valid outcome.
- The watchdog never messages anyone and never touches real money.

## Safety

See SAFETY.md: fee/KYC gates enforced in code, no auto-submit, no LLM to
hijack, one-action kill switch, live monitor, JSONL audit trail, Trap Pack
results committed under `tests/trap-pack/`.
