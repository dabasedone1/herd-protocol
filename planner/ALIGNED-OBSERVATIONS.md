# Paired settlement and holder observation review (devnet only)

The previously independent mixed settlement and holder cursors can now share
one finalized account snapshot and reconcile their overlapping evidence.
`refreshAlignedObservations({mixedDir, holderDir, network, mode, campaign,
expectedSettlements, call})` is a read-only observer, not a payment worker.
Initialize the two existing private journals separately with reviewed opening
checkpoints and anchors (see MIXED-CURSOR.md and HOLDER-CURSOR.md).

- Require the same campaign, opening watermark, mint, treasury, supply, two
  supported route scopes, shared inventory and base-vault indexes, and matching
  opening inventory and shared anchors. Scope expansion requires review.
- Read the union of the two pinned snapshot account sets at one finalized RPC
  context (at most 33 accounts), then pass only the exact subset snapshots to
  the existing two refreshers. Each still validates finalized history, raw
  receipt shapes, balances and its own cursor. The adapter permits only the
  existing read methods, and no retry or submission.
- Read both completed journals back, require equal closing watermark, compare
  closing inventory, shared anchors and every overlapping signature's receipt
  representation digest, block order/time and shared address membership.
  Compare per-receipt inventory movement and exact delivery destinations and
  amounts as well. Missing common receipts or disagreement suppresses the
  joined report. Identical digest is not independent RPC authentication.
- Only aggregate observations are returned by the joined report. Opening-only
  and no-shared-receipt results are distinguished. Never serve the detailed
  journal evidence helper outputs as public website responses. No eligibility,
  spending capacity, reward allocation, claims, payments or signing are
  enabled. All authorization amounts are zero.

The journals are **not a distributed atomic transaction**. A mixed refresh may
persist before a holder refresh fails. A subsequent joined read refuses
unaligned watermarks. A transport error stops the call; review the durable
readbacks and settlement expectations before a separate read-only refresh.
Never resubmit an already observed expectation or execute a payment to recover
the checkpoint. Use a single operator/writer for the pair; do not run
independent refreshers concurrently. Bounds for both journals are 2,000
windows, 10,000 stored observations and 32 MiB; stop at a bound instead of
pruning or resetting history. The paired report's watermark/asOf describe
historical observation evidence, not a guarantee of current freshness.

The integration fixture validates two routes, a delivery and reward, same-slot
readback, single snapshot, missing shared index receipt despite independently
consistent closing balances, changed raw receipt representation, and partial
refresh/explicit read-only catch-up. Real paired cursor advancement awaits
complete finalized devnet archive evidence for the fixed reviewed cohort.
No raw operator export is stored in the repository.

## Site readiness gate

`inspectDevnetSiteReadiness` accepts the fixed HERDTEST Site snapshot/tick,
structured successful Railway round attributes (with their actual UTC log
time in milliseconds as observedAt), and an explicit observation time. It
checks the exact known receipt identities, fixed historical totals, holder
report arithmetic, dry-run arithmetic, no enabled/sent transactions, and at
least four consecutive distinct 15-minute rounds. It separately requires the
Site and latest clean Railway boundary to agree with current time (one-minute
grace for a new round). Passing historical arithmetic is not live freshness.
Report input is caller-supplied and is not independently authenticated.
This is a local validation module; the Site and Railway are not modified.

Actual read-only reports inspected 2026-12-21 01:23:48 UTC+8: four consecutive
Railway dry-run boundaries 00:30, 00:45, 01:00 and 01:15, all 15 known receipts,
zero unclassified and zero transactions sent. The saved Site report remained
at the previous day's 20:45 boundary, updated 20:57:09; its historical totals and
dry-run arithmetic were consistent but its live freshness gate failed
(`blocked-site-not-aligned`). No manual refresh was used to hide the gap.
The integration tests are synthetic and the Site report comparison is observed
report evidence, not a fresh blockchain settlement or a security review.

Run `node --test *.test.mjs planner/*.test.mjs` with Node 24.

## Runtime incident/recovery check

`reviewDevnetRuntimeWindow` (in `runtime-recovery-review.mjs`) accepts the
bounded, fully returned Railway query window (explicit from/to/now UTC
milliseconds, hasMore flags, and rows containing observedAt, structured
attributes and message). Keep blocked and failed rows; do not filter to
successes before review. This local report review does not authenticate the
log source or confirm the completeness of the blockchain history. It ignores
the separate discovery component. An analytics block, exit, unsuccessful
read, invalid receipt count, unknown status or unclassified round resets
the successful suffix; duplicate boundary rows never increase it. A gap
resets the suffix. A nonzero/uncertain reported transaction flag in a round
blocks the entire reviewed window. An incomplete or stale query does not
pass. Require at least four distinct consecutive clean reported boundaries
after the last incident and a fresh query before passing the suffix to the
separate Site gate. The latest safe-looking round cannot erase the incident.

Observed Dec 21 at 03:25 UTC+8: the full bounded query contained repeated
blocked rows referring to one signature from the 02:45 window until 03:03.
A separately deployed exact custody-proof classifier was followed by resumed
03:00 and 03:15 dry-run reports. This was only two successful quarters after
the interruption; it did not meet the four-round recovery gate. The fixed
campaign totals in the saved Site snapshot remained historical. No deploy,
restart or settings change was performed by this development review.

Observed Dec 21 at 04:24 UTC+8: the bounded complete Railway query covering
03:30 through 04:24 contained four consecutive clean reported boundaries
(03:30, 03:45, 04:00, 04:15), each 15 receipts, zero unclassified, and zero
transactions sent. The new runtime recovery reviewer returned
`current-consecutive-reported-rounds`. The saved Site snapshot remained
at the preceding day's 20:45 boundary (updated 20:57:09), so the separate
Site gate still returned `blocked-site-not-aligned`. These are structured
runtime and Site reports, not independently obtained raw chain state.
