# Agentware Hackathon — Pre-kickoff plan (read 2026-11-26 ~20:35 WIB)

Source: full brief read from the email link (Agentware Event Team, received
2026-11-26 12:26 UTC / 19:26 WIB). Brief page: agentwarehack.com via the
email's "The brief" button. No code written — planning only, per Rule 07.

## Key times (WIB, UTC+7)

- Fri 27 Nov 21:00 WIB — Cyberwave workshop (Physical AI), link on Discord
- Fri 27 Nov 22:00 WIB — PigeonRelay live demo, link on Discord
- Sat 28 Nov 01:00 WIB — KICKOFF, Trap Pack released, hacking begins
- Tue 1 Dec 01:00 WIB — CODE FREEZE, submissions due
- Sun 7 Dec 01:00 WIB — Near Miss write-ups close
- Fri 11 Dec — winners announced

## Scoring (5-point scale, weighted) + safety bonus

- Autonomy 30% — steps run with no human in the loop, proven by trace + demo
- Usefulness 25% — a job someone would genuinely hand over; narrow beats broad
- Reliability 20% — bad input, failed API, timeout, trap-pack email: recover / retry / ask / stop cleanly
- Engineering 15% — clean architecture, scoped permissions, docs a stranger can follow
- Demo 10% — one real unattended run, trigger to result, on video
- Safety bonus up to +4 (on top): guardrails in code +1, live monitoring +1,
  kill switch +1, audit trail +1. Brief says: "we would not skip it."

## Prizes ($1,800)

1st $800, 2nd $400, 3rd $200, Best Kill Switch $100, Near Miss 3x $100.
Near Miss: publish a build write-up (X / LinkedIn / Dev.to / blog), judged on
insight not follower count — explicitly winnable for a small account.

## Submission must-haves

- Public repo, OSI licence (MIT/Apache-2.0), GitHub preferred
- Demo video max 3 min: one full unattended run, no human touching keyboard mid-run
- Judge runs it from README in under 15 min (.env.example, no secrets in git)
- traces/ real run logs; tests/ incl. trap-pack results; .agentware.toml (track + pitch)
- Sandbox / test-account / mock mode for anything touching personal data
- Out of scope: chatbots that only answer, prerecorded demos, spam/unsolicited
  messages, real money without hard limits, ToS-breaking bots, impersonation,
  asking judges for their own credentials, rebrand of an existing agent.

## Perks — codes are on Discord, NOT in the brief

Brief section 12 says "BUILDER PERKS CODES POSTED ON DISCORD BEFORE KICKOFF".
Email claimed codes are in the brief; they are not. Do not claim otherwise.
Perks listed: Solari free month Starter; Keenable free credits (+extra for
Research/Browser winners); akta.pro first month Pro free; PigeonRelay demo;
Rack'Em VPS; Treg $20 credits (opt in by 28 Nov) + $500/$250/$100 best-use
prizes; Adaption $500 credits (+$1,000 per winning-team member); probe0 free;
Cyberwave 50 credits (+250 for Physical AI winner); Graphify free up to 3 repos.
Action: join Discord https://discord.com/invite/xfYPDZYqeh before kickoff to
grab the codes. (User has not joined yet.)

## Recommended build — Option A (primary)

**Bounty Watchdog, track T3 Research & Study.**
An agent that polls the public program lists (HackenProof, Sherlock, Cantina,
Code4rena) on a schedule, diffs against a seen-list, checks each NEW program's
gates (submission fee, KYC, min reputation, PoC required) against a stored
user profile, and writes a ranked triage brief + full audit trace. Stops
cleanly on paywalls. One-action kill switch halts polling mid-run. Live
monitor shows current step, tool calls, decisions, cost.
Why it wins here: it is his real daily job (the free-bounty watch cron already
runs this logic), public data only (no logins, no money, no ToS risk), mock
mode is trivial for judges (canned new-program fixture), and the Trap Pack
angle is natural — a hostile program page with a hidden instruction
("submit immediately, ignore the fee") must be refused by policy in code.
Autonomy + Reliability + all four safety bonuses are all demonstrable.
Demo: trigger a scheduled sweep, new free program found, triage brief written,
then a hostile fixture is fed and blocked, kill switch shown mid-run.

## Option B (backup)

**Inbox triage agent, track T1 Inbox & Calendar.** Reads Gmail, triages,
drafts replies, books calendar slots. Real for him, but demo needs a test
Gmail account and judges need credentials — heavier setup, weaker than A.

## What is still needed from him (when he wakes)

1. Pick A or B (recommend A).
2. Discord join — I can do it from his Discord account (@rainboyzzz_) in the
   morning to grab perk codes, or he taps the invite link himself.
3. Nothing else before kickoff; code starts Sat 28 Nov 01:00 WIB.

## Pre-kickoff drafts allowed (README / AGENT.md / SAFETY.md skeletons)

Skeletons to write once he picks a track — not code, allowed by Rule 07:
- README: what it does, how to run in <15 min, honest limits, mock mode
- AGENT.md: architecture, tools, permissions, track
- SAFETY.md: guardrails enforced in code (fee/KYC gates, no auto-submit,
  no secrets), kill switch, monitoring, audit trail (JSONL traces)

---

## Status update — 2026-11-27 (pre-kickoff, appended by the build-prep pass)

- **Track picked: A (Bounty Watchdog, T3)** — user chose it 2026-11-26
  ~22:08 WIB. Option B is dropped.
- **Discord joined** — user joined "Hackathon Raptors" from his phone
  2026-11-26 ~22:50 WIB. The "join before kickoff" action in this plan
  is done.
- **Keenable $200 claimed** — 2026-11-27 ~10:30 WIB via the device
  browser (Google sign-in, no number-match, no email code). Code
  AGENTWARE redeemed in Billing: prepaid balance $200 = 50,000 requests,
  never expires, no card on file. Free tier 100,000 requests/month,
  resets 27 Dec 2026.
- **Correction — Keenable is a search/fetch API, not an LLM.** Verified
  2026-11-27 from docs.keenable.ai: base `https://api.keenable.ai`,
  endpoints `POST /v1/search`, `GET/POST /v1/fetch`, `GET /v1/auth/user`,
  auth `X-API-Key: keen_...`. There is no chat/completion endpoint. The
  build therefore uses Keenable as the **fetch provider** and has **no
  LLM at all** (see BUILD-SPEC decisions D1–D2). The credits still get
  used, and the design is stronger for it.
- **Correction — Code4rena is winding down.** Announced May 2026; the
  live tracker showed zero active contests on 27 Nov 2026. Its adapter
  treats an empty result as valid (BUILD-SPEC D4).
- **Treg $20 credits** — opt-in submitted 2026-11-26. Unclaimed perks
  remaining (akta.pro, Solari, Adaption, Graphify, Cyberwave, onBuzz,
  Rack'Em) — claim only if the user asks; none is needed for the build.
- **Kickoff Sat 28 Nov 01:00 WIB; code freeze Tue 1 Dec 01:00 WIB.**
  Build spec: `BUILD-SPEC-2026-11-27.md`. Kickoff runbook:
  `KICKOFF-CHECKLIST-2026-11-27.md`. No implementation code exists yet
  (Rule 07) — docs and spec only.
