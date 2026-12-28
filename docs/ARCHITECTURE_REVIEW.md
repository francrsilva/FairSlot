# FairSlot architecture review — 26 December 2026

**Purpose:** describe what exists, the implementation mechanics, the evidence, and the decision gate before supporting multiple simultaneous events. Sections 1-4 describe v1. Sections 5-6 record Francisco's v2 feedback on 28 December 2026; shared fairness history approved. Implementation and current verification are documented in section 7.

## 1. Executive summary

FairSlot is a working **single-group, single-active-event scheduling prototype** for 20–30 synthetic members. It turns a schedule into an explicit, auditable decision workflow, not an autonomous booking agent. An event owner creates an event, proposes 2–6 Lisbon candidate times, members privately review availability and inconvenience, the planner compares eligible candidates, the owner opens a proposal, members vote individually, and confirmation is gated by availability, required attendees and quorum. Cancellation starts a separately approved replacement process. History and personal calendar download preserve useful outcomes after the board is closed.

**Important boundary:** the latest reviewed source is in the Windows working tree, uncommitted. Local HEAD and the local remote-tracking ref are `46328a3` (Add pilot preflight and planner draft review). That is also the last independently verified private AWS deployment (December 21). The work after that commit has not been published or deployed. AWS was not accessed during this review. A prior temporary dummy HTTPS tunnel was closed; no current public pilot URL or real-group trial is verified.

## 2. System today

```text
Browser (React / TypeScript; desktop and mobile web)
  │ /api/v1/auth/*  |  /api/v1/pilot (GET snapshot, POST command)
  │ /api/v1/pilot/plan  |  /api/v1/pilot/calendar-export
  ▼
Node.js HTTP server (server.ts)
  ├─ Session identity, role/owner checks, input decoding, HTTPS boundary
  ├─ Read-only planner → eligible slots and deterministic ranking
  ├─ GroupRepository → GroupRound reducer
  │                     ├─ group roster / one active event
  │                     ├─ candidate times, availability / inconvenience
  │                     ├─ proposal, votes, quorum, cancellation
  │                     └─ derived history and burden balances
  │                    ↕
  │              JSON event log or PostgreSQL event log
  ├─ Optional calendar free/busy, venue search, reviewed .ics notice intake
  └─ Local dummy reminder worker (separate practice sandbox)

Separate: Rust ranking CLI ↔ TypeScript fixtures (CI parity)
Separate: MCP stdio read-only synthetic tool; optional reviewed LLM rewrite
Deployment: Docker Compose → private AWS EC2/SSM via GitHub Actions
```

This is a modular monolith, not microservices. Keeping the core in one process is reasonable for the target group size. The browser never decides authorization, feasibility, voting validity or final confirmation; those checks live on the server and in the reducer.

### 2.1 Components and status

| Component | Implementation / key files | Current evidence and limitations |
|---|---|---|
| Frontend | React, TypeScript, esbuild. `ui.tsx` routes home, legacy demo and account pages; `account-ui.tsx` registration/login; `group-ui.tsx` manages current board; `week-ui.tsx` weekly grid/mobile agenda; `event-ui.tsx`, `planner-ui.tsx`, `fairness-ui.tsx`, `event-history-ui.tsx`, `calendar-export-ui.tsx` handle individual workflows. | Local browser tests at 320/390 px and desktop. PWA manifest/icons, standalone metadata, no service worker or offline private data. Actual installation on iPhone/Android not tested. |
| Identity | `identity.ts`: one-use 24h hashed invites for dummy IDs, password scrypt with per-account salt, hashed 8h session tokens in memory, HttpOnly/SameSite Strict cookie; Secure under HTTPS mode. Login rate limits and reset/revoke CLI. | A single process and file-based account records; only dummy addresses m01–m30. New login invalidates previous session for that member; restart signs everyone out. Not production identity, SSO or a real roster. |
| API / state | `server.ts` routes versioned JSON commands; `group.ts` validates and reduces commands into state. Member identity is bound from the session, not a submitted ID. Event owner alone can choose, confirm, cancel or close their event. | One active event board and one proposal; ownership, old revisions, duplicate votes and required approvals tested. One active board is intentionally not a general shared-calendar scheduler. |
| Persistence | `store.ts` file-backed commands for local mode; `pg-group.ts` reconstructs from rows in `fairslot_group_events`; `fairslot_group_heads` stores latest revision. Transaction takes group row lock, replays, checks command and revision, appends event and advances head. | Postgres tests cover restarts, concurrent votes/reviews, idempotent confirmation and voting deadline sampled after lock. Full replay each read/write is acceptable at pilot size, but growth and latency have not been benchmarked. Auth is separate file storage. |
| Availability and review | Manual hard conflicts plus private binary inconvenience preference. Per-member review key binds an acknowledgement to the exact slate, details, member input revision and future slots. Only own answers and aggregate review count returned. | Unreviewed availability is provisional; submitting review is not voting. Owner may open vote without all reviews. Independent concurrent reviews are safe only if their specific key stays valid. |
| Fairness | `group.ts` hard-feasibility gate, projected scores and persisted burden; `fairness-ui.tsx` compares earliest feasible vs recommended with trade-offs. | 360 synthetic policy round executions. Benefits depend on scenario, not proven real-world fairness. |
| Planner / agent | `planner.ts` rules parse constrained language into weekday/time/headcount/ranking intent; compares valid slots, clarifies ambiguity rather than guessing, outputs up to 2 options and earliest baseline. `planner-trace.ts` records synthetic local stages. | 36/36 deterministic golden cases. Not an LLM agent autonomously executing tools. Revision changes make prior recommendations stale. |
| Optional LLM/MCP | `model-interpreter.ts`: optional OpenAI Responses structured rewrite, 6s timeout, 12 calls/hour process-local, 300 output tokens, synthetic-only and opt-in; human reviews changed constraints. `mcp.ts`: stdio `compare_slots` on separate synthetic `GroupStore`, read-only. | Offline 12 reference and 12 negative paraphrase checks; wrong but parseable drafts can reach human review. No live model quality, judge-human calibration, provider cost/latency benchmark, production MCP access or autonomous model actions. |
| Rust | `rust/fairslot-ranking` CLI, versioned JSON input; takes prior burden, feasibility flags and slot-level added burden; returns ordering and scores. `scripts/check-rust-parity.mjs` makes fixtures from actual TS reducer. | Published CI matched 9 scenarios. Local updated TS fixture generator emits 11; Rust executable absent from Windows PATH, so newest two added fixtures were not executed against Rust in this review. TS still runs live ranking. |
| Calendar connection | `calendar.ts`, `calendar-ui.tsx`: optional Google OAuth with PKCE and free/busy only; map to candidate busy booleans. Server rechecks linked calendars before confirmation. Current comparison window is 45 minutes. | Provider disabled in private/HTTPS rehearsal. Mock tests verify no event contents exposed; no real authorized calendar round. Access links are in-memory and expire. |
| Venue recovery | `calendar-notice.ts`, `calendar-notice-ui.tsx`: upload reviewed original REQUEST and matching CANCEL; no inbox/webhook. `cancellation-search.ts`, `places-search.ts`, `tavily-search.ts` use explicit public type and area, estimate alternatives; `alternatives.ts` validates manual capacity, quote, budget and original-time availability. | Mocked recovery tests; earlier public dummy Places smoke succeeded. Provider results are leads, not verified reservation availability/capacity or offers. No automatic detection, contact or booking. HTTPS mode disables external providers; manual checked recovery remains. |
| Reminders | `group.ts` determines eligible non-voters and opt-outs 24h before deadline. `reminder-worker.ts` ticks every 5s, rechecks just before capture, claims an idempotency key before Mailpit send, marks ambiguous outcomes uncertain rather than resending. | Local synthetic sandbox worker and Mailpit only; signed-in pilot does not send emails. No durable production queue, email deliverability, provider retry/backoff across processes, or real reminders. |
| Event history / export | `group.ts` derives recent 50 group-visible archive records from close/replacement commands, retains total count; confirmed and cancelled show in calendar. `calendar-export.ts` authenticated GET generates a single UTF-8 .ics file, stable UID per proposal and origin, UTC times, personally selected duration, no organizer or participant emails. | Current/archived export verified through browser and HTTPS-mode smoke. No auto-sync, external invite, booking, or personal-calendar write. History is read-only and does not block new time choices. |
| Deployment | `Dockerfile`, Compose profiles, `.github/workflows/ci.yml`; Node22 image, Postgres; CI runs tests, golden planner checks, synthetic rehearsals and Rust parity, then only eligible main pushes deploy using short-lived OIDC AWS role, scoped SSM document, health check/rollback. | Private Stockholm EC2 deployment last verified on 46328a3. Local HTTPS profile exact hostname/origin allowlist, Secure cookies, no-store, provider routes blocked, localhost health check. Temporary Cloudflare dummy-only test closed. No new AWS changes in this review; no public production endpoint. |

## 3. Scheduling decision: the business logic

For candidate slot s, the reducer first filters out candidates that are too close to the voting deadline, previously rejected, unavailable to any required attendee, or below minimum feasible headcount. Group default: 30 members, 18 yes votes required, two required members, 48h voting window; practice sandbox supports 20–30 and configurable rules.

For an eligible slot define:

- b_i = previously accumulated confirmed inconvenience points for member i.
- c_i(s) = 1 if that member marked this available candidate as inconvenient, 0 otherwise.
- projected peak P(s) = max_i[b_i + c_i(s)].
- projected additional cost C(s) = sum_i c_i(s).

The fairness recommendation minimizes the lexicographic tuple (P(s), C(s), UTC start, stable slot ID). The earliest baseline minimizes (UTC start, stable slot ID). The planner may follow a user-requested ranking objective or preferred weekday explicitly; it does not change the fairness objective.

Example synthetic outcome: a 30-member concentrated fixture confirmed 12/12 for both earliest and FairSlot. Peak burden 15 -> 3; new points 12 -> 12; FairSlot selected events on average 5h later. Another fixture also reduced the highest burden but increased total new points 12 -> 48. That is a genuine trade-off, not proof of universal superiority.

The actual burden is only charged on a confirmed event for a yes voter who marked that slot inconvenient. Declines, abstentions, tentative proposals and invalidated votes do not charge. Cancelling a confirmed appointment refunds its charged points, and a fresh replacement has no inherited votes. Closing preserves group balances. Synthetic seed balances m01=3 and m05=1 are fixtures; **a real group must begin with agreed balances (recommend zero)**.

### State transitions

```text
No active event → owner creates draft → candidate times + review
  → owner opens vote → open proposal
      ├─ hard change → stale; required no → declined; deadline → expired
      ├─ quorum + required yes + fresh hard availability → confirmed
      └─ owner cancels → cancelled
  Confirmed may be cancelled; a replacement starts a fresh proposal.
  Owner closes an inactive/resolved board → archive → new event may be created.
```

Votes are proposal-specific. A read-only recommendation never opens a vote. On confirmation, the server rechecks the proposal ID/current revision, deadline and all yes voters' conflicts; the owner cannot bypass the rules. Real-clock candidate slates use server time; the sample board still uses the simulated clock. A vote queued before cutoff but committed at cutoff is rejected.

## 4. Evidence (review run and prior verified local tests)

Fresh review run, all providers unset in the test process:
- npm test: 73 passed, 10 opt-in skipped, zero failures.
- Planner: 36/36 golden cases.
- Pilot preflight: synthetic 20/25/30-member rehearsals passed; 6/11/7 dummy reminders, zero duplicates, zero inherited replacement votes; late conflict blocked in all three.
- Paraphraser: 12 reference drafts and 12 known wrong drafts checked offline.
- TypeScript fixture generation for Rust: 11 fixture boards emitted; actual latest Rust parity not run because cargo not on Windows PATH.
- Recent verified isolated Docker/Postgres HTTPS-mode smoke: eight DB tests, 30 registered dummy accounts, 29 concurrent votes, owner confirmation, account recovery and read-only calendar export before/after archive. Test data and disposable resources removed.
- Synthetic multi-round fairness evaluation: 15 paired experiments × 12 rounds × 2 policies = 360 executions; not a human study.
- Mobile browser checks: actual event creation, availability review, vote receipt, archive search/filters and .ics download; screen simulations, not physical-device installation.
- No live provider/user enrollment, public pilot, real-group agreement time, live LLM cost/latency or calibrated LLM-as-judge score.

Reproduction commands (from repo root; use disposable dummy profile, don't push to main to run tests):
```powershell
npm.cmd test
node scripts/eval.mjs
node scripts/pilot-preflight.mjs
npm.cmd run eval:fairness
npm.cmd run docker:https-pilot:smoke
```
For design detail and evidence see [PILOT_HANDOFF.md](PILOT_HANDOFF.md), [PILOT_EVIDENCE.md](PILOT_EVIDENCE.md), [FAIRNESS_EVAL.md](FAIRNESS_EVAL.md), [PARAPHRASE_EVAL.md](PARAPHRASE_EVAL.md), [PLANNER_TRACE.md](PLANNER_TRACE.md), [PILOT_HTTPS_DEV.md](PILOT_HTTPS_DEV.md), and [STAGING.md](STAGING.md). Older PORTFOLIO.md counts are illustrative prior checkpoints, not the current test count.

## 5. Architecture review: simultaneous events

V1 combines the group, one active event, and one live proposal. V2 separates these lifetimes while keeping the modular monolith and transactional event log.

| Concern | Revised design |
|---|---|
| Event identity | Stable event ID; future confirmed events remain addressable and cancellable by their owner even after board closure. History is a read projection. |
| Duration and overlap | Owner sets canonical duration. Use UTC half-open intervals [start,end), Lisbon UI, and confirmed yes-attendee reservations. Overlaps are allowed with a warning and explicit acknowledgement, not automatic rejection. |
| Concurrency | One group transaction lock. Recheck proposal identity, exact deadline, hard unavailability, and configured minimum/required participants against latest state. Recompute overlap warnings; do not invalidate another event solely because of an overlap. |
| Fairness | Refresh recommendations when prior confirmed inconvenience changes. Keep the selected proposal unless a material constraint changes. Use the approved group-wide cumulative fairness history; only current event participants affect ranking. |
| Storage/replay | Version event-aware commands; retain original event log and replay v1 deterministically. Measure before adding indexed read models or snapshots; paginate history. |
| Deployment | Identity and session revocation, actual 20-30 invited roster, starting balances, protected deployment, privacy and logging review remain prerequisites for a real pilot. No public staging or real providers without approval. |

## 6. Revised v2 design - feedback from 28 December 2026

**One group, multiple independent event boards, still a modular monolith.** User-facing terminology: **fairness history**. Technical persistence: event log. No multiple groups, Kubernetes, autonomous booking, or distributed services in this milestone.

### Decisions from Francisco

- Group, Member, Event and Candidate are accepted names.
- Minimum attendance/yes votes and required participants are optional. An unset minimum or empty required-participant set has no corresponding gate. Owner confirmation and explicitly configured constraints still apply. Existing v1 records preserve their original rules on replay.
- Members may reserve overlapping events. Show a pop-up warning with Go back / Proceed anyway. Do not apply a first-confirmed-wins rule. Recheck overlap at relevant actions including confirmation; affected members see their own warnings, while owners see aggregate conflict counts rather than private calendar details. Explicit hard unavailability remains distinct from an overlap warning.
- Only an event owner can edit its duration. Canonical duration determines candidate intervals, calendar display, conflict checks and official export. Proposed safeguard: material duration or roster changes after voting starts require a fresh proposal/approval instead of silently changing previously accepted terms.
- Participants can suggest additional participants to the owner. The owner approves or declines. Start with existing group members; someone outside the group must use the normal invite-only registration process. A suggestion alone does not grant membership or authorize an external message.

### Conceptual entities

- Group: membership, optional defaults (minimum yes, required participants, deadline), proposed shared fairness history.
- Member: stable identity and role; event creator is the event owner.
- Event: stable ID, owner, participants, title/location/description/price, canonical duration, lifecycle.
- Candidate: ID scoped to event, UTC interval, local display.
- ParticipantSuggestion: event, suggesting participant, suggested group member, owner decision (pending/approved/declined).
- AvailabilityReview: per-event/member hard and soft preferences, version, acknowledgement; not a vote.
- Proposal: immutable ID, selected candidate, deadline, frozen voting roster and optional minimum/required-participant rules, status.
- Vote: unique (proposal_id, member_id), yes/no, actor-bound.
- ConfirmedCommitment: event, yes attendee, [start,end), checked transactionally to generate overlap warnings, not prohibitions.
- BurdenEntry: event/proposal/member, +1 charged upon valid confirmation, -1 reversal on cancellation, unique and auditable.
- EventHistory: derived read model, immutable closed decisions and cancellations.

### Approved decision: shared fairness history

Approved on 28 December 2026:  remember confirmed inconvenience across events in the same group. If Alice has accepted three inconvenient times and Bob none, and either of two slots inconveniences exactly one of them, prefer the slot that inconveniences Bob when possible, rather than repeatedly burdening Alice. Only compare the participants actually invited to that event; people outside the event neither influence its score nor accumulate points. Confirmed yes voters alone can incur the inconvenience charge; cancellations reverse it once. Start real groups from zero. This is a ranking preference, not a hard restriction or an automatic decision.

Option B: start from zero for each event. This can minimize inconvenience for that specific event but cannot recognize repeated compromises by the same member over time. This alternative was not selected.

### Architecture implementation path

1. Preserve the current working tree in a reviewed local checkpoint; don't push to auto-deploy main without approval.
2. Extract pure event-level logic from GroupRound without breaking existing tests; retain GroupRepository and v1 replay.
3. Add event_id and canonical owner-controlled duration in versioned commands. Derive stable legacy IDs from creation revisions, preserve original event log, and exclude practice-only sample boards from real migration. Add group membership/identity scope before any real roster.
4. Implement multiple draft/open events with independent UI selection and owner checks, optional minimum/required participants, participant suggestions and owner approval. Keep one group transaction lock.
5. Introduce overlap detection and warning acknowledgement, including overlapping tentative and confirmed reservations, with fresh checks at confirmation. Preserve hard-unavailability checks. Apply agreed fairness scope and refresh recommendations with latest balances. No silent auto-confirmation or venue booking.
6. Extend regression fixtures: overlapping events permitted after warning, back-to-back intervals, concurrent confirmations, optional and configured quorum rules, owner-only duration edits, participant suggestions and roster-change/revote, conflict privacy, cancellation refunds/reservations, stale proposals, timezone/DST, ownership, archive/restart, legacy replay. Run Rust parity, multi-event synthetic rounds and the 20-30-member HTTPS rehearsal.
7. Only then consider a real pilot; measure time to agreement, approval rate, duplicate votes, warned/acknowledged overlaps, fairness versus earliest baseline, and participant feedback. Live LLM evaluation, production traces, real reminders and hosted rollout remain separate gated tasks.

V2 architecture approved on 28 December 2026. Implementation checkpoint and limitations are recorded in section 7. No live integrations, real people, push or deployment without appropriate authorization.

## 7. Implemented v2 checkpoint - 28 December 2026

**Status: the approved multi-event core is implemented locally and verified against synthetic accounts.** Sections 1-4 remain the historical v1 review. The previous default quorum remains intact when replaying old commands; new events created through the browser start with no minimum and no required participants.

### What changed and how

- Stable event IDs are derived from creation/replacement revisions. GroupRound now owns an EventBoard per active event; each board owns details, canonical duration, participant list, proposal, reviews, provider flags and suggestions. Group revision, serial IDs, membership, cumulative inconvenience, confirmed commitments and archive remain shared.
- New create-event commands carry parallel:true. GET /api/v1/pilot?eventId=event-N selects a board without changing the group's default; commands bind the intended event ID. The server verifies the event owner, signed-in member, proposal identity and group revision. The PostgreSQL group row lock remains the serialization boundary. Legacy single-board commands replay without rewriting stored rows.
- The owner alone changes duration, attendance rules and roster; a material change to an open proposal marks it stale and requires fresh votes. A proposal retains the duration and participant list it was voted on. New parallel confirmed upcoming boards stay active until cancellation or the scheduled end, so the owner can still manage them.
- Attendance minimum and required participants are independently optional. No minimum means no minimum gate, including zero approvals if the owner explicitly confirms; this is not automatic confirmation or a promise of attendance. Explicit hard unavailability remains a gate.
- The group roster is separate from event participants. Only invited members influence eligible attendance and fairness scores and can submit availability, review or vote. Votes and reminder recipients are scoped to the frozen proposal roster. Participants can suggest existing group members; the owner approves or declines. New people outside the group must use the existing invitation process. No real email is sent.
- A member's inconvenience points persist across events. Ranking considers the current event participants only. Confirmation charges actual yes voters who marked inconvenience once; cancellation reverses the charge. Rust consumes the same participant-scoped prior-burden arrays; TypeScript still powers the live ranking.
- Confirmed commitments persist across board closure and restart. UTC half-open intervals detect overlaps; overlapping tentative votes are allowed. The member gets a private pop-up listing their own overlapping reservations, and the owner sees an aggregate count, not private individual calendars. A warning acknowledgement is bound to the exact proposal and current overlap set, rechecked transactionally. Both events may be confirmed; no first-confirmed-wins rule. Legacy records without warnOverlaps replay unchanged. Back-to-back intervals do not overlap.
- The browser provides an active-event selector and Create another event while voting is underway. The calendar displays other event intervals as selectable cards. The planner and .ics download target the chosen event; manual calendar export uses the owner's duration. Legacy personal-duration overrides are no longer accepted by the official export. The UI uses "fairness history" rather than the previous term.

### Verification

- 82 local tests passed; 12 opt-in tests skipped; zero failures (94 total).
- 36/36 deterministic planner cases, 12 reference and 12 negative paraphrase checks, and 20/25/30-member synthetic preflight rehearsals passed.
- Disposable HTTPS-mode Docker/Postgres smoke: 10 database-suite tests passed, including acknowledged overlapping commitments and two concurrent overlapping confirmations. Rehearsed 30 dummy accounts and 29 simultaneous votes, auth, recovery and calendar export. No public access or real users. Temporary test containers, volumes and listeners removed.
- Rust: six CLI tests passed in an official Rust 1.100.1 container. 15 actual TypeScript/Rust scenarios exactly matched scores, ordering and earliest feasible baseline, including subgroup and parallel-board shared-burden cases. Rust is not the live ranker.
- Browser: owner changed duration and invalidated old vote; independent optional attendance rules; participant suggestion and owner approval; private member overlap pop-up (Go back / Proceed anyway); owner aggregate warning; created second active board while first was open, switched between independent durations/rosters and viewed both intervals on the shared desktop and 390px mobile agenda. No horizontal page overflow at 390px. Physical mobile installation and real people not tested.

### Remaining work and guardrails

- Multi-board external calendar OAuth/import, .ics notice intake and live Tavily/Google venue search intentionally fail closed when multiple boards are active until their event-specific request/state handling is audited. Single-board behavior is preserved; manual availability, venue replacement, read-only planner and calendar export work across boards. Parallel creation requires clearing existing imported calendar availability first. Restore these integrations with scoped provider references and concurrent-change tests next; do not treat existing local provider keys as authorization to use them against real people.
- Real notifications, roster enrollment, private staging promotion, production identity, live model evaluation and first real group pilot remain unvalidated. No push, AWS change, real data, real email or booking was made in this checkpoint.
- User-facing confirmation still needs the owner to decide. Repeated schedule simulations show behavior, not proof of improved fairness in a live group.
