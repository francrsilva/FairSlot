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
fairness examples. The simulated 24 hours from proposal to confirmation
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
