# FairSlot pilot handoff

Two separate milestones: **rehearse with dummy users** now; **invite the real
group** only after access and data handling are agreed. A green rehearsal is
not permission to import a roster or send email.

## 1. Run the dummy-only preflight

From the checkout on Windows:

```powershell
npm.cmd run pilot:preflight
```

This builds the checkout, then runs the planner golden cases, the mock-model
draft evaluation and HTTP rehearsals for 20, 25 and 30 people. The command
fails if any check fails. The versioned JSON summary contains counts and
pass conditions, not participant data. It does not start Docker, use AWS,
load real calendar data, call a live provider or send email.

For a separate authentication and storage check, follow [private staging](STAGING.md).
The Docker smoke test checks invite-only registration, organizer permissions,
vote persistence after restart, disabled integrations and redacted logs.
A successful synthetic preflight is not a substitute for that smoke test.

## 2. Run an organizer-led walkthrough

Use the synthetic group board for a screen-share, not the live roster.
Show the earliest slot and the fairer slot side by side, including any
delay. Open a vote, demonstrate that a missing required attendee blocks
confirmation, and show that a reminder preview skips people who voted or
opted out. Confirm, intake a dummy cancellation and open a replacement
vote with zero inherited votes. Introduce a late required-attendee conflict
and show that it blocks confirmation. For the invite and sign-in walkthrough,
use the private staging profile with different disposable dummy accounts.

The organizer can download the current **Round summary** as aggregate JSON
after opening a vote. It includes vote and reminder-preview counts, missing
required approvals, whether this is a checked same-time replacement, and
simulated minutes to first confirmation (even if later cancelled). It does
not include participant details or archive earlier proposals. Download before
moving on if you need to keep a result. Reminder previews are not deliveries.

## Event ownership

On the signed-in board, the member who creates an event owns it. The server
records the signed-in member, never a caller-supplied owner ID. The owner
chooses whether to use the agent's suggestions, opens and confirms votes,
and reviews cancellations and replacements. On a fresh shortlist, the owner
can use **Open vote for option** or dismiss it; the agent never opens a vote. The other members can still
vote for themselves; the owner cannot bypass the vote and availability rules.
A same-time replacement stays with the same owner. The group organizer
manages legacy sample rounds but cannot take over a member-created event.

The owner can save two to six custom Lisbon date/time candidates before
opening a vote. FairSlot rejects non-existent and ambiguous clock-change
times instead of guessing. Replacing the list clears both hard availability
and soft inconvenience marks. A signed-in member can mark an available
candidate as "Prefer another time" before voting. This contributes one
projected burden point using the existing fairness ranking; it is not a
hard conflict, vote, or preference inferred from a calendar. Hard conflicts
supersede the mark. Preferences are locked while voting or after confirmation
or cancellation. Only one's own mark is shown; the group sees aggregate
slot scores. A confirmed yes voter with a mark is charged once; a cancelled
confirmation refunds that point. The pilot still begins with synthetic
burden fixtures; a real roster and initial burden policy need separate review.

For a local real-time rehearsal, set `FAIRSLOT_PILOT_REAL_CLOCK=1` before
starting the signed-in app. New custom slates use server time; the demo and
prior simulated proposals are unchanged. The deadline is set when the owner
opens voting. At the deadline the server rejects votes and confirmations,
without a background job or an email. With Postgres, time is sampled after
acquiring the group lock: a vote that waits past the cutoff does not count.
The signed-in board refreshes every 15 seconds, including
the pre-vote draft. The owner can close an expired event. Private AWS staging does not
enable this setting yet.

This pilot has one active event board. The owner can close it after the vote
is no longer open to let another member create the next event. Download any
round summary before closing, as this is not a multi-event archive.

## 3. Decide access before enrolling anyone

Private AWS staging has no public URL. Use it for an organizer review only
after setting up a dedicated non-root staging access identity. A facilitator
can screen-share a demo without giving participants AWS access. Neither path
is a self-serve pilot for 20–30 people. Do not distribute staging invites or
grant participants AWS permissions as a shortcut.

Before the first real round, approve an authenticated participant URL and
who may access it; document what availability data is needed and when it
will be deleted; validate organizer and member roles end-to-end from that
URL. Start with manual availability and real outbound email off. If email
is approved separately, verify opt-out and no duplicate deliveries before
enabling reminders. Do not import the real roster to test either path.
Record aggregate round metrics with the definitions in [pilot evidence](PILOT_EVIDENCE.md).

The local invite-only HTTPS mode is now integrated and has a disposable TLS
rehearsal. See [HTTPS boundary and deployment gates](PILOT_HTTPS_DEV.md).
AWS staging remains private. The disposable 30-account Docker/Postgres
rehearsal passed on December 25, including the live queued-vote cutoff,
29 concurrent votes and owner-preserving account recovery. A free,
temporary [Cloudflare Quick Tunnel](PILOT_QUICK_TUNNEL.md) also passed the
dummy-only public HTTPS rehearsal on December 25. This does not authorize
a permanent public deployment, spending, real data or invitations.

## Mobile-first workspace

The desktop and phone layouts now use four focused destinations:
Events (details, candidate-time editing, voting and recovery), Calendar
(aggregate fairness comparison and selectable dates), Availability (a
member's own hard/soft preferences), Agent (read-only comparison and
explicit owner actions). The dummy simulator has Tools instead of
personal Availability. On a phone, the bottom navigation stays visible
and the weekly grid is replaced with a vertical agenda; on desktop the
calendar keeps its weekly grid and navigation is a left rail.

The owner may create the event from Events, save two or more candidate
times, then use Calendar or Agent to open a vote. Choosing a time returns
to Events. The vote card shows approval progress, remaining required
attendees, a deadline, and clear yes/no controls. A member can switch
to Availability from any view. Aggregate trade-offs are shown on cards
with the first ranked option first and an explicit Open vote action
only when permitted. A stale shortlist loses its comparison and action;
existing backend authorization and revision checks remain authoritative.

Manual desktop + 390px viewport smoke: dummy member sign-in, create event,
save 19/21 January 2027 dates, set 19 January inconvenient, see 21 January
recommended in the agenda and planner, choose an option, open a vote and
vote yes. Confirmation remained disabled at one approval of 18 required.
Mobile nav measured 64px high; recommendation action 48px high and
full card width; desktop weekly view retained. No native mobile build
or real participant testing was performed.

### Mobile visual polish (December 26)

The pilot remains a responsive web app, not an installed iOS or Android app. The second design pass adds a blue-gray app canvas, a dark featured event card, explicit sample-event labels, distinct group summary tiles, stronger next-step cards, and status-specific colors. Group metrics now appear on Events rather than crowding every tab. Calendar opens with the weekly grid on desktop or the agenda on phones; the comparison is below. Candidate setup is not shown during voting or after confirmation/cancellation. The scheduling and owner approval rules are unchanged. Physical mobile testing needs a separately approved, temporary dummy-only HTTPS preview; private AWS staging is unchanged.
### Personal voting receipt and home-screen app

An authenticated member now receives only their own current proposal's vote receipt in the private board snapshot. Refreshing shows the choice, replaces repeat-vote controls, and still allows the owner to confirm only when the server's quorum and availability rules pass. Closed/stale votes are labeled as historical, and a fresh proposal has no receipt. Anonymous/sandbox responses omit the field. This adds a view, not a second vote ledger or a new permission.

The app ships a standalone web manifest, locally generated 192/512 PNG icons and 180px Apple touch icon. The allowlisted HTTPS profile serves these assets without caching. Home-screen installation is online-only; there is deliberately no service worker, offline voting, or client storage of participant data. Real iPhone/Android installation remains to be tested over a separately approved HTTPS preview. No push or AWS changes.
### Explicit availability review before voting

On a member-created event with candidate times, every signed-in member can review their hard conflicts and optional inconvenience marks, then explicitly submit the review. The board and planning screens distinguish submitted reviews from provisional availability, while the owner sees aggregate counts only. Unreviewed availability remains provisional: the recommendation, hard-feasibility rules, votes, quorum, ownership and confirmation contract are unchanged. A review does not open a vote or count as one.

The review key is derived from the exact event/slate epoch, member's last change and future candidate IDs. The server binds the review to the session identity. Independent submissions from older revisions can succeed only when the key still matches the member's current inputs; repeat submissions are no-ops. Changes to personal availability invalidate only that member's review; a changed venue/details, candidate slate, group configuration or replacement resets all reviews. No reminder email, real roster, calendar connection or external API call is introduced. The new action is replayed through the existing event ledger rather than a new database table.
### Event history and read-only calendar records

Members can switch between Current event and History in Events. Closing a member-created board archives its final outcome (confirmed, cancelled, expired, declined, stale or draft). Starting a replacement from a cancelled appointment also archives the original appointment, so the final replacement does not erase the cancellation. History is newest archived first, searchable by title, venue or city, filterable by outcome, and shows the latest 50 records with a total count. Older records remain in the replayable event ledger; pagination is a future extension.

Only the signed-in group view returns the archive; anonymous snapshots, the sandbox and planner views do not contain it. It includes previously group-visible event details, owner, dates and aggregate tally only, not votes by individual, availability, review keys, private calendar information, outbox records or replacement search parameters. Archives never open proposals, modify votes or become automatic hard availability constraints. Confirmed and cancelled archived appointments are read-only entries in desktop calendar and phone agenda; View in calendar focuses the appointment week. Confirmation means the group approved the date, not proof of actual attendance. Historical timestamps preserve whether the clock was simulated or real.

No database migration: history is reconstructed deterministically from the existing event ledger, including prior close/replacement commands. No real data, outreach, external lookups or deployment changes.
### Optional personal calendar export

For a confirmed member-created appointment (current or archived), any signed-in member can choose a personal duration and download one .ics file. The default 45 minutes matches the planner assumption, not a confirmed event duration. The authenticated GET endpoint rechecks the proposal status at download time, blocks draft, open, cancelled, unknown and sample appointments, and sends a no-store attachment. The single UTC VEVENT includes group-visible title, venue, description and price, a stable hash-based UID on the same origin before/after archive, escaped text and UTF-8 line folding. It does not contain attendee emails, individual votes, private availability, a calendar organizer, invitations, reminders or live provider configuration. Export does not write the ledger or any external calendar.

The file is a manual dummy-rehearsal copy, not a booking or live calendar synchronization. The member must deliberately import it; later changes/cancellations require updating that imported copy manually. A closed confirmed event remains available in the archive's latest 50 records. A user-selected duration changes only the exported copy, not FairSlot's ranking or confirmation.
## 28 December 2026 - v2 local build handoff
Multiple independent events now share a group fairness history, with optional attendance rules, owner-only duration and roster edits, participant suggestions and owner approval, and warning-only overlapping reservations. From Events, choose Create another event while a current vote is open, then switch via Choose event; Calendar displays both time intervals. Members submit availability and votes only for invited events. Owner confirmation never happens automatically. New event boards can stay confirmed and active until the scheduled end; no archive is necessary to create another event. Calendar export uses the owner-set duration.

Synthetic verification: 82 local tests passed (12 opt-in skipped), 10 database-suite tests passed, 36 planner cases and 15 Rust parity fixtures matched. Desktop and 390px mobile browser rehearsal passed; physical phone and real users remain untested. External calendar/notice and live venue integrations are temporarily disabled when multiple boards are active pending event-scoped review; manual recovery remains. All code is local, uncommitted and unpushed; AWS remains private.
