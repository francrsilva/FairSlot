# FairSlot planner decision tracing

The rules planner produces a read-only result: shortlist, clarification, or
no matching slot. The existing HTTP log records that a request completed;
this trace shows how the planner reached its result. Tracing is **off by
default**, limited to the local group sandbox and synthetic fixture runner,
and writes only to stderr. Private pilot and AWS staging routes do not emit
planner traces. No new dependency, account, model call or network exporter
is required.

## Try it locally

```powershell
npm.cmd run build
$env:FAIRSLOT_PLANNER_TRACE = '1'
cmd.exe /d /c "node scripts\eval.mjs 2> planner.otlp.jsonl"
Remove-Item Env:FAIRSLOT_PLANNER_TRACE
```

Stdout remains the normal pass/fail report and CI still uses the original
deterministic gate. Stderr contains one OTLP/JSON trace per synthetic case.
To try the same path through the app, set the flag before starting the local
server, then enter **Only Tuesday or Thursday** and **After 7** in the group
sandbox's planner. The first records `interpret` and `compare`; the second
records only `interpret`, with clarification reason `time`. No ranking
ran in that second case.

Each trace has a parent `fairslot.plan` span plus the stages that actually
ran. A span is a timed operation; the child and root share a generated
trace ID, and the child records the root's span ID. The only decision
attributes are policy version, outcome, clarification code, ranking mode
and filtered candidate count. There are no raw prompts, dates, slot or user
IDs, cookies, calendar data or exception messages.

The regression test deliberately converts **After 7** into **After 07:00**
with a test-only decision wrapper. The trace changes from clarification to
shortlist, and the unchanged golden case detects the failure. Production
code never performs that substitution. This is a functional regression test,
not an LLM judge, cost measurement or latency benchmark.

The local payload follows the [OTLP JSON encoding](https://opentelemetry.io/docs/specs/otlp/#json-protobuf-encoding);
no hosted collector is configured.
