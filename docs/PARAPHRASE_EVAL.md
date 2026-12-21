# Optional paraphraser: offline semantics check

Run from the FairSlot repository:

```powershell
npm.cmd run build
node scripts/eval-paraphrases.mjs
```

This does not use a model key, contact a provider or change a proposal. It
runs the same model adapter used by the local app with injected, scripted
provider replies. It is separate from the 36-case rules-planner CI gate.

The frozen [fixture set](../eval/paraphrase.v1.json) pairs synthetic requests
with author-labeled structured meanings: ranking objective, hard and
preferred weekdays, attendance threshold and start/finish limits. A null
label means that FairSlot should ask before guessing. The evaluator parses
each draft using the existing planner and compares its normalized intent
with the label. This checks more than just the top-ranked result on one
board: a draft can steer toward the same option and still lose a constraint.

Each item has an intentionally wrong but parseable negative reply. For
example, “Prefer Thursday” and “Only Thursday” may both lead to Thursday
on a sample board, but the latter turns a preference into a hard filter.
“Start after 18:00” and “No earlier than 18:00” differ at the boundary.
The report separates wrong replies the runtime will accept as drafts from
whether this offline check detects them. A draft is not approval; the
organizer still needs to review it. The draft panel shows the original request,
the proposed wording, and the planner's parsed weekdays, time limits, attendance
and ranking objective. Confirming review only fills the field; comparing times
requires a separate action. Editing the request clears the review.

This validates the evaluation and adapter plumbing, **not live model
quality**. The labels were authored for synthetic examples, not rated by
independent reviewers. There are no measured token costs or provider
latencies. A future live experiment needs separate authorization, frozen
unseen cases, independent annotations and a budget; an LLM judge should
be compared against the annotations before a gating decision.
