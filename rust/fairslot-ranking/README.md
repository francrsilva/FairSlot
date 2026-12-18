# FairSlot ranking spike (Rust)

This is a standalone candidate for the week's Rust milestone. It does not replace
FairSlot's TypeScript ranker, and the two implementations have not yet been compared.
The crate reads one versioned JSON snapshot on stdin and returns one JSON result on
stdout. It does not use a network, a database, event details, names or email addresses.

## Run locally

```sh
cargo test --locked
cargo run --locked --quiet < fixtures/rotation.json
```

PowerShell:

```powershell
cargo test --locked
Get-Content -Raw fixtures/rotation.json | cargo run --locked --quiet
```

The example shows the earliest feasible slot adding 1 point to the person already
carrying 7; the fairer later slot adds 3 points to someone currently carrying 0.
The largest resulting burden is 8 vs. 7, so rotation wins even though it adds more
points overall. An earlier slot with a hard conflict is ignored.

## Version 1 contract

- Upstream resolves hard constraints, eligibility, attendance and time zones.
- Member vectors use the same order on every slot; upstream supplies zero when
  a member should incur no burden and supplies the historical ledger separately.
- Feasible slots sort by lowest maximum resulting burden, then lowest sum of
  added burden, then earliest UTC epoch milliseconds, then ASCII slot ID.
- The response also preserves the earliest feasible baseline; no feasible slots
  yields an empty ranking and a null baseline.
- Input is at most 128 KiB, 256 candidate slots and 30 member positions. Burden
  points are nonnegative 32-bit integers; sums use 64 bits. Invalid input exits
  nonzero and does not print a recommendation.

## Integration gate

Compare scores, recommendations and earliest baseline with the actual TypeScript
implementation before wiring this into CI. Export synthetic snapshots for equal
scores, optional members, previously burdened members, cancelled/invalidated
proposals and the 30-person sandbox. Confirm how the TypeScript implementation
handles optional/unavailable people and resolves equal-start ties; treat any
difference as a parity failure rather than changing the live policy silently.
