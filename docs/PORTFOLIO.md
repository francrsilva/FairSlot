# FairSlot: fair scheduling that survives a cancellation

When a group meets regularly, the earliest free slot can inconvenience the
same people every week. FairSlot checks hard availability, then prefers the
slot with the lowest maximum accumulated burden. It shows the earliest feasible
slot alongside the recommendation so the trade-off is visible.

## Try it in under five minutes

From this folder, with Node 22 and network access to install dependencies:

```powershell
npm.cmd ci
npm.cmd run rehearse
npm.cmd start
```

Open [the local home page](http://127.0.0.1:4178/) and choose **Open group
calendar**. Search and real messaging require opt-in configuration; the
packaged demo uses no provider keys and contains no previous app state. The
Docker alternative and optional integrations are in [README.md](../README.md).

1. On a fresh synthetic group board, propose **Thursday 14 January 2027 at
   19:00 Lisbon**. Compare the earliest and fair choices using the planner.
2. Run **Simulate 10 optional yes votes** twice and approve as the two required
   members (Member 01 and Member 02). Advance the demo clock by 24 hours and run
   the reminder check to see dummy previews. Confirm the slot.
3. Under **Review a cancellation notice**, link
   [demo-invitation.ics](../examples/calendar-notices/demo-invitation.ics), then
   upload [demo-cancel.ics](../examples/calendar-notices/demo-cancel.ics).
   Review the matched appointment and confirm its cancellation.
4. Choose a fictional alternative or enter verified details manually. Propose
   a fresh slot and observe that it starts with zero approvals.

For a short talk track: **Why not earliest? What can the agent decide? What
must the organizer confirm? What evidence rules out duplicate side effects?**

## How it is built

| Layer | Role |
|---|---|
| React + TypeScript | Weekly calendar, organizer/member interactions, reviewed uploads and replacement drafts |
| Node + versioned HTTP API | Eligibility, ranking, state transitions and authorization boundaries |
| PostgreSQL | Optional signed-in event ledger; serializes concurrent vote updates |
| Reminder worker + Mailpit | Dummy-only reminder capture, with duplicate and uncertain-delivery handling |
| Rules + MCP | Natural-language scheduling comparison over synthetic data; read-only tool |
| Optional model adapter | Proposes a reviewed paraphrase when the rules cannot parse the request; never votes or books |
| Rust CLI | Separate deterministic ranking experiment; not the app runtime |
| Docker Compose + CI config | Reproducible localhost stack and configured regression checks |

The agent can interpret requests and suggest alternatives. The organizer
controls confirmation and cancellation; search never books or contacts a
business. The organizer can verify time, capacity and a per-person EUR quote
before opening a new vote at the original time. No inbox is connected. Notice intake is a reviewed upload, not a
merchant webhook. The localhost prototype is not a public deployment.

## Verified evidence

| Check | Result |
|---|---|
| Synthetic 20-person rehearsal | 13 approvals, 6 dummy reminders previewed, one mocked search, zero votes on replacement |
| Synthetic 25-person venue recovery | Manual cancellation of a workshop, one mocked search, two unsuitable leads blocked, fresh vote for a checked venue at the same time |
| Synthetic 30-person rehearsal | 22 approvals, 7 dummy reminders previewed, one mocked search, zero votes on replacement |
| TypeScript suite | 50 passed by default; 6 opt-in cases skipped |
| Planner golden cases | 36 / 36 against expected answers; not an LLM-as-judge benchmark |
| Separate Postgres + Mailpit checks | 8 passed, including 29 simultaneous votes and one dummy capture without duplication |
| Rust | 6 CLI tests; 9 synthetic boards cover scores, ordering and earliest feasible option, including same-time ties |

For same-time slots, both rankers use the slot ID as the final tie-breaker.
These are engineering checks on
synthetic inputs, not evidence from a real-member pilot. The
[pilot evidence runbook](PILOT_EVIDENCE.md) explains how to regenerate and
interpret the report, including what still needs to be measured with real users.

### Reproduce the checks

```powershell
npm.cmd test
npm.cmd run eval
npm.cmd run rehearse
```

With a working Rust toolchain, run `cargo test --locked --manifest-path
rust/fairslot-ranking/Cargo.toml`, then build that manifest, set
`FAIRSLOT_RANKER_BIN` to the compiled executable, and run
`node scripts/check-rust-parity.mjs` after building the TypeScript app. The
[ranker README](../rust/fairslot-ranking/README.md) explains the scoring input
and the versioned JSON protocol.

The [separate paraphrase evaluation](PARAPHRASE_EVAL.md) checks scripted model drafts for changed or dropped scheduling constraints.

The [pilot handoff](PILOT_HANDOFF.md) gives a one-command synthetic preflight and the separate checklist for a real group.
