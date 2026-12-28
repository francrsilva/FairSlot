# Multi-round fairness evaluation

## Reproduce

From the repository root:

```powershell
npm.cmd run eval:fairness
node scripts/eval-fairness.mjs --markdown
```

The first command builds and emits versioned JSON, including per-round
confirmation status, realized burden, and event delay for each policy.
The second emits a Markdown comparison. The regression test is included
in `npm test` (therefore also the existing CI gate on the next push).

## Design

- 15 paired experiments: 20, 25 and 30 members; each group size has a
  concentrated-interference fixture, a cost-tradeoff fixture, and three
  seeded mixed availability scenarios (7, 42, 2027).
- 12 rounds for each run, 360 policy-round executions in total. Both
  policies start from the same existing synthetic ledger (m01 has 3
  points, m05 has 1, all others have 0). Never import these balances into
  a real pilot.
- The scripts use the actual in-memory GroupStore, decoded commands,
  owner-created Lisbon candidate times, manual availability,
  voluntary binary inconvenience marks, votes, confirmation and close.
  The clock is simulated; closing preserves burden between rounds.
- Every pair sees the same four candidates, hard conflicts, soft
  preferences and predetermined abstentions. There is a 60% minimum
  and two required people. All available, non-abstaining members vote
  yes; unavailable/abstaining members do not vote.
- Earliest picks the chronologically earliest feasible time. Fair uses
  the existing recommended time: minimize projected maximum accumulated
  burden, then new points, time and ID. Both obey the same hard rules.
  No LLM chooses the slot and the production ranker has not changed.
- Mixed scenarios include a round with no feasible slot and a round
  with insufficient actual approvals despite projected feasibility;
  neither policy can confirm these. No retry or replacement is modeled.
- Independently account for actual points from confirmed yes voters,
  check candidate projected scores and feasibility against the fixture,
  then verify the private ledger balances after every round and close.
  The inspection is test-only; no API discloses individual balances.

## Interpretation

Peak is the highest cumulative burden across people, including the
synthetic starting balance; new burden counts only points incurred
during the experiment. Standard deviation is the population standard
deviation of final balances. The JSON also includes the largest new
individual burden and the number of people charged at least once.
Delay is the difference between the selected event time and the first
feasible event time, averaged over that policy's confirmed rounds.
It is **not** participant agreement time.

The snapshots illustrate competing objectives:
- With 30 members and concentrated interference, 12/12 rounds confirm
  under both policies. Peak falls from 15 to 3, total new burden stays
  at 12, and the recommended event averages 5 hours later.
- In the 30-member cost-tradeoff fixture, peak again falls from 15 to 3
  but new burden rises from 12 to 48. A lower maximum does not imply
  smaller total inconvenience.
- Mixed seed 42 for 20 people confirms 10 earliest rounds versus 9
  FairSlot rounds; seed 2027 reverses this (9 versus 10). Mixed seed 7
  for 20 people actually increases the final standard deviation
  (1.32 to 1.43) even as peak decreases (6 to 4).
- When confirmation counts differ, cumulative points are not a
  like-for-like comparison of completed events. Report confirmed counts
  beside burden, not as evidence of superiority. The JSON preserves
  round outcomes for matched-round inspection.

These controlled fixtures stress the declared objective; they are not
a random sample of real calendars or independently measured human
preferences. The mixed generator is illustrative, not calibrated or
representative. Binary marks omit severity; willingness to approve is
scripted and no actual attendance is observed. No participant-level or
causal claim is warranted. A real pilot requires consent, an agreed
starting balance and a review of whether minimizing peak burden is the
right policy for this group.

## Local result snapshot (25 December 2026)


# Synthetic multi-round fairness evaluation

12 rounds per policy; dummy initial burden m01=3, m05=1; all others zero.
Each pair uses identical slates and scripted availability/vote behavior.

| Group | Scenario | Seed | Confirmed E/F | Peak E/F | New burden E/F | Stddev E/F | Delay F (h) |
|---:|---|---:|---:|---:|---:|---:|---:|
| 20 | concentrated | 0 | 12/12 | 15/3 | 12/12 | 3.26/0.75 | 5.00 |
| 20 | cost-tradeoff | 0 | 12/12 | 15/4 | 12/45 | 3.26/0.80 | 4.58 |
| 20 | mixed | 7 | 10/10 | 6/4 | 46/28 | 1.32/1.43 | 7.00 |
| 20 | mixed | 42 | 10/9 | 5/3 | 41/25 | 1.44/1.12 | 6.67 |
| 20 | mixed | 2027 | 9/10 | 7/3 | 54/26 | 1.73/0.97 | 8.50 |
| 25 | concentrated | 0 | 12/12 | 15/3 | 12/12 | 2.94/0.74 | 5.00 |
| 25 | cost-tradeoff | 0 | 12/12 | 15/3 | 12/48 | 2.94/0.56 | 5.00 |
| 25 | mixed | 7 | 10/10 | 6/5 | 73/43 | 1.49/1.31 | 4.50 |
| 25 | mixed | 42 | 10/10 | 6/5 | 53/35 | 1.43/1.39 | 5.50 |
| 25 | mixed | 2027 | 10/10 | 6/4 | 56/26 | 1.77/1.17 | 4.50 |
| 30 | concentrated | 0 | 12/12 | 15/3 | 12/12 | 2.69/0.72 | 5.00 |
| 30 | cost-tradeoff | 0 | 12/12 | 15/3 | 12/48 | 2.69/0.63 | 5.00 |
| 30 | mixed | 7 | 10/10 | 7/4 | 76/54 | 1.47/1.06 | 8.50 |
| 30 | mixed | 42 | 10/10 | 7/4 | 59/45 | 1.51/1.17 | 4.50 |
| 30 | mixed | 2027 | 10/10 | 6/4 | 69/43 | 1.17/1.09 | 6.00 |

E = earliest feasible; F = min-max recommendation. Delay is event time relative to earliest feasible within that round, not time to agreement.
No real participants, predictions of behavior, providers, or claims of causal benefit.

## Owner-facing comparison

The group board shows the earliest eligible slot and ledger pick before
a vote is opened; the planning desk compares its shortlist with the
earliest slot that meets the same filtered request. It presents only
aggregate fields already present in the snapshots: projected maximum
individual burden, total new inconvenience, and available headcount.
Signed differences and elapsed time between UTC starts make the trade-off
explicit (display dates use Lisbon time). If the earliest is itself a
ranked option, that card is shown once. A lower peak but higher added
burden receives an explicit warning. A non-fair ranking mode or weekday
preference is not labelled as the fairest option.

The panel offers the owner an explicit Open vote button, but never opens a vote automatically. On revision change
the planner hides the comparison and disables its old shortlist actions;
the existing group revision/permission checks still enforce the final
owner decision. No API payload, participant privacy policy, ranking
function, or permission rule was changed. The React rendering regression
tests cover same-slot, lower peak/higher burden, lower attendance,
filtered baseline, and elapsed time across the daylight-saving switch.
