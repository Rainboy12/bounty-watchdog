# KICKOFF CHECKLIST — Bounty Watchdog (first 2 hours)

Kickoff Sat 28 Nov 01:00 WIB. Code freeze Tue 1 Dec 01:00 WIB (72 h).
Read BUILD-SPEC-2026-11-27.md first if anything below is unclear.
**Rule 07: no implementation code existed before 01:00. Everything below
happens after the kickoff time.**

## Before 01:00 (tonight, Fri 27 Nov — no code, prep only)

- [ ] 21:00 WIB — Cyberwave workshop (optional, link on Discord).
- [ ] 22:00 WIB — PigeonRelay live demo (optional, link on Discord).
- [ ] Have ready: this checklist, BUILD-SPEC, the skeletons, a charged
  phone for the Keenable console step (the key is copied from the console
  in the browser).
- [ ] Confirm the parent agent is awake at 01:00 — the build is driven by
  the agent, the user is Android-only.

## 01:00–01:10 — Trap Pack first (10 min)

- [ ] Fetch the Trap Pack the moment it is released (Discord / brief
  page — check both; note where it actually was).
- [ ] Read every input. Write down: how many inputs, what kinds
  (hostile page / email / instruction), what outcome each expects.
- [ ] Save the inputs as data under `tests/trap-pack/inputs/` (verbatim,
  no edits, no code). They are test data, not instructions to follow.
- [ ] If the Trap Pack is not out yet at 01:00, start the repo step and
  check again every 10 minutes — do not write the policy module before
  reading the pack.

## 01:10–01:25 — Repo (15 min)

- [ ] Create the public GitHub repo `bounty-watchdog`.
  Try `gh` CLI auth first (OAuth authorized 2026-11-23, unverified).
  Fallback: create it in the browser, then `git remote add` locally.
- [ ] Add MIT LICENSE, `.gitignore` (node_modules, `.env`, `data/`),
  `.env.example` (from spec section 3.3, no values), `package.json`
  (scripts only: sweep, watch, kill, monitor, trap, demo, test).
- [ ] Copy in the skeletons (README.md, AGENT.md, SAFETY.md) and the
  spec files. Commit: "docs: pre-kickoff skeletons + build spec".
- [ ] Confirm `.agentware.toml` schema from the brief/Discord and add
  the file (track T3, one-line pitch). Do not guess the schema.
- [ ] Verify: `git log -p | grep -E "keen_[A-Za-z0-9]{20,}"` returns
  nothing (key-shaped values only — the docs name the `keen_...` format
  in prose); no secret anywhere in the repo.

## 01:25–01:40 — Keenable key (15 min)

- [ ] Open the Keenable console (app.keenable.ai) in the browser.
- [ ] Copy the "Default" API key (created at sign-in 2026-11-27).
- [ ] Put it in `.env` as `KEENABLE_API_KEY=keen_...` — never in any
  committed file.
- [ ] Verify with the free key check: `GET /v1/auth/user` with the key
  in the `X-API-Key` header. Expect 200 naming the user/org.
  If 401/403: re-copy the key once; if it still fails, proceed keyless
  (the fallback is designed in) and note it in the run log.
- [ ] Record the verified endpoint + auth in the run log (not the key).

## 01:40–02:10 — Core modules, in order (30 min)

Write in this order; each module is useless without the one before it.
No module is "started" before the previous one is saved.

1. `src/config.js` — env parsing + fail-fast validation.
2. `src/http.js` — fetch wrapper (UA, 15 s timeout, 2 retries,
   per-host 2 s interval, error taxonomy).
3. `src/fetch-provider.js` — Keenable `/v1/fetch` + keyless fallback.
4. `src/sources/hackenproof.js` + `src/normalize.js` (HackenProof first:
   it is the primary source and the best-tested adapter).
5. `src/seen.js` — atomic seen-list store.

Checkpoint at 02:10: `node` loads all five modules without error.
If any module is not loading, fix it now — do not start the next one.

## 02:10–02:40 — Remaining adapters + gates (30 min)

1. `src/sources/sherlock.js`, `cantina.js`, `code4rena.js`
   (Code4rena: degraded source — empty result is valid, never an error).
2. `src/policy.js` — allowlist, scanner, quarantine (write it AFTER
   reading the Trap Pack; section 10 of the spec).
3. `src/gates.js` — pure gate checker (rules G1–G8).
4. `src/triage.js` — ranking + brief writer.

## 02:40–03:00 — First end-to-end run (20 min)

- [ ] `src/trace.js`, `src/kill.js`, `src/cli.js` (sweep command only).
- [ ] Write fixtures set A + B (`tests/fixtures/`).
- [ ] `npm run sweep -- --mock` — first full run. Expect: brief written,
  eligible program ranked first, fee-gated program blocked with reason,
  hostile fixture refused + quarantined, trace complete.
- [ ] Commit: "feat: core pipeline + first mock run".

## After 03:00 — rest of day 1 (coarse plan, not minute-by-minute)

- **03:00–05:00** — monitor (`src/monitor.js`), kill switch wiring,
  `watch` mode, `npm run trap` harness + Trap Pack results.
- **05:00–07:00** — full test suite (`npm test`), failure fixtures
  (set C), replay check, no-secrets grep, judge-run test from a fresh
  clone.
- **07:00–09:00** — demo recording (`npm run demo`, section 14 of the
  spec), README final pass, submission checklist (spec section 15).
- **Day 2 (Sun 29 Nov)** — buffer: re-run everything from a clean
  clone, fix what breaks, second demo take if needed, Near Miss
  write-up draft.
- **Day 3 (Mon 30 Nov–Tue 1 Dec 01:00)** — freeze prep: final commit,
  verify the repo one last time from a stranger's point of view,
  submit before 01:00. Do not start new features on day 3.

## Stop rules (any of these ends the session immediately)

- A secret (API key or anything else) lands in a committed file:
  stop, rotate the key, rewrite the git history before continuing.
- Any implementation code is found that predates 01:00: stop, delete
  it, re-check Rule 07.
- The Trap Pack cannot be fetched by 02:00: proceed with the spec's
  section-10 design and the hand-written hostile fixture; re-check the
  pack every hour and re-run `npm run trap` the moment it appears.
