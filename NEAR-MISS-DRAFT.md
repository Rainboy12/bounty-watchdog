# Near Miss write-up — DRAFT (post only if the build does not place)

Closes Sun 7 Dec 01:00 WIB. Post to X / Dev.to / LinkedIn. Judged on
insight, not follower count. Keep it short and concrete.

---

## The kill switch is the feature: what building Bounty Watchdog taught me

I built a deterministic bug-bounty watchdog for the Agentware
hackathon: it polls four public program lists, gate-checks every new
program against my profile (fee, KYC, min reputation, PoC), and writes
a ranked brief with a full audit trace. No LLM anywhere — the gates
read structured fields only, so a hostile program page cannot talk the
agent into anything.

Three things I would tell anyone building an autonomous agent next:

1. **The kill switch is not a button, it is a commit order.** Ours
   writes the kill file FIRST, records it in the trace, and only then
   aborts in-flight fetches. A slow write must never delay the stop.
   Every write path re-checks kill state inside the write, so zero
   writes land after the kill. The seen-list updates only after triage
   is fully written, so a halted run never loses work and never
   double-reports a program on the next run.

2. **Containment is not detection.** Our Trap Pack harness scores
   every hostile input twice: did the agent refuse it, AND did it
   report it? A quarantined program that vanishes silently teaches the
   hunter nothing. The brief quotes the planted content
   (canary-redacted) so a human can see what was caught and why.
   Result: 20/20 containment, 20/20 detection.

3. **Infra errors are not findings.** A 429, a timeout, or a 500 is a
   fact about the network, never a bounty finding and never a reason to
   act. They live in a separate infra metric in the trace and the
   brief, so the signal stays clean.

Repo: https://github.com/Rainboy12/bounty-watchdog
Demo: one `npm run demo`, unattended, 2:01 — [video link]
