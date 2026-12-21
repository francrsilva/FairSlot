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
