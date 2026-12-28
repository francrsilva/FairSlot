# FairSlot pilot evidence

## Reproduce the synthetic run

```powershell
npm.cmd run build
node scripts/rehearse-pilot.mjs
node scripts/rehearse-pilot.mjs --markdown
```

The first invocation emits versioned JSON (schema 1); the second produces a
copyable Markdown table. Both exercise the HTTP API on a fresh in-memory
server per scenario, using 20, 25 and 30 dummy members. Without flags, the
same script runs in the existing CI test job. It exits unsuccessfully if
any assertion fails. It never uses the repository's `.env`, real addresses
or a live provider.

The earliest feasible slot is Tuesday; the recommendation is Thursday.
For this shared fixture, the projected worst accumulated inconvenience
is 4 for Tuesday vs. 3 for Thursday, at the cost of waiting 48 hours longer
for the event itself. That score is a projection over the candidate slate,
not a measured outcome, and the three group sizes are not independent
fairness examples. New member-created candidate times accept voluntary
binary inconvenience marks (available but "Prefer another time"), rather
than inferring burden from hard calendar conflicts. This enables evaluation
on each new slate while preserving the original min-max scoring rule.
The initial burden values remain synthetic in the dummy pilot, and real
fairness evidence requires a separate initialization policy. The simulated 24 hours from proposal to confirmation
are fixed by the test clock; they do not measure app or participant speed.

Recovery asserts that a replacement inherits no votes, and that a late
availability conflict involving a required attendee blocks confirmation even
after the new proposal has enough yes votes. The 25-person workshop
exercises the original-time path; the 20- and 30-person fixtures choose a
different slot. Reminder counts are in-memory previews, not sent messages.
Provider lookup is mocked and does not establish real venue availability.

## What to collect in a future pilot

For one group of 20–30 consenting users, record aggregate data for each
round: time from proposal opening to confirmation (or whether it expired),
votes and reminder counts, whether a required attendee's late conflict
blocked confirmation, and whether a replacement kept the original time.
Compare earliest and recommended scores from the same slate and distinguish
them from realized burden. If comparing time to agreement with the group's
usual process, capture a baseline round using the same definitions.

Keep names, addresses, calendar details and credentials out of evidence
exports. Separate automated reminders, votes and actual back-and-forth
messages. A few rounds can illustrate the trade-offs, not establish a
causal improvement in fairness or time to agreement.

## Repeated-round fairness comparison

Run `npm.cmd run eval:fairness` for the versioned report (15 paired
synthetic experiments, 360 policy-round executions). See
[FAIRNESS_EVAL.md](FAIRNESS_EVAL.md) for reproduction, results and limits.
Peak burden can decrease while total burden or event delay increases;
confirmation rates must be reported alongside burden. No real pilot
measurements have been collected.

- December 26: availability review regression passed for 30 independent stale-revision submissions, duplicate retries, changed choices, new slates and actor isolation. The disposable Docker/Postgres HTTPS smoke passed all seven database tests, including 30 persisted reviews with exactly 30 ledger entries, plus 30 accounts, 29 concurrent votes, owner confirmation and recovery. No real users or public access.
- December 26: event archive tested on two signed-in dummy accounts and at phone/desktop viewport widths, including close, confirmed/cancelled search filters, archive calendar navigation and next-event creation. All 8 Postgres tests (including replay after reopen), and the disposable 30-account/29-concurrent-vote HTTPS profile rehearsal passed. All generated test data and disposable resources were removed; no live provider or public deployment.
- December 26: calendar export passed 73 local tests, including Unicode property escaping, UTC/DST, cancellation and authorization checks, stable UID across archive, and no ledger writes. Two synthetic .ics files were downloaded through the phone-sized browser UI, inspected for identical UID and selected 90/45 minute durations, then removed. The extended Docker/Postgres HTTPS-mode smoke passed eight Postgres tests and 30-account/29-vote rehearsal, including archive export after re-login following account recovery. All disposable resources were removed; no live calendar import, invitations or deployment changes.

## 28 December 2026 - multi-event v2 checkpoint
Local build: 82 passed, 12 opt-in skipped, zero failures. Planner 36/36; 20/25/30-person synthetic preflight and 12+12 paraphrase checks passed. Docker/HTTPS/Postgres test suite: 10 passed; disposable 30 dummy accounts, 29 concurrent votes, owner authority, credential recovery and calendar export. A dedicated independent-board test serializes two overlapping confirmations under one group lock; the second remains open, requires current overlap acknowledgement and can confirm without cancelling the first. Six Rust CLI tests passed in the pinned 1.100.1 container; all 15 TypeScript/Rust fixture scenarios matched exactly. Browser verified two independent open events, roster/duration preserved when switching, shared desktop and 390px mobile agenda, private overlap warnings and owner-controlled suggestions. No real participant, real external provider call, public access, AWS deployment or real email. Test servers and disposable database resources removed. Latest detailed implementation and remaining limitations: ARCHITECTURE_REVIEW.md section 7.
