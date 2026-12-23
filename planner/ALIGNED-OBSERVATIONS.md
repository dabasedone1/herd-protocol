# Paired settlement and holder observation review (devnet only)

The previously independent mixed settlement and holder cursors can now share
one finalized account snapshot and reconcile their overlapping evidence.
`refreshAlignedObservations({mixedDir, holderDir, network, mode, campaign,
expectedSettlements, expandedAccounts, call})` is a read-only observer, not a payment worker.
Initialize the two existing private journals separately with reviewed opening
checkpoints and anchors (see MIXED-CURSOR.md and HOLDER-CURSOR.md).

- Require the same campaign, opening watermark, mint, treasury, supply, two
  supported route scopes, shared inventory and base-vault indexes, and matching
  opening inventory and shared anchors. An optional explicit `expandedAccounts` descriptor list follows HOLDER-CURSOR.md: validated against the current holder checkpoint before RPC; no aliases with the mixed indexes, and no creation after the paired snapshot. The account union includes these new destinations.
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
the checkpoint. For a mixed-success/holder-failure during a new-account delivery,
retain the still-unconsumed creation descriptors, omit already-observed settlement
expectations only after verifying the durable mixed readback, and resume read-only
reconciliation. Conflicting index metadata about a creation anchor blocks the holder
cursor. Once the holder descriptor is consumed do not submit it again. Both
readbacks must descend from their prior local checksum lineages. Use a single operator/writer for the pair; do not run
independent refreshers concurrently. Bounds for both journals are 2,000
windows, 10,000 stored observations and 32 MiB; stop at a bound instead of
pruning or resetting history. The paired report's watermark/asOf describe
historical observation evidence, not a guarantee of current freshness.

The integration fixture validates two routes, a delivery and reward, same-slot
readback, single snapshot, missing shared index receipt despite independently
consistent closing balances, changed raw receipt representation, and partial
refresh/explicit read-only catch-up. A new synthetic ATA fixture and separate exact archived claim, buyback, new-account
airdrop, sponsored conversion purchase and reward rehearsal test interrupted
creation-index reads, explicit catch-up, one finalized snapshot, conservation,
no duplicate delivery, and both checkpoint-bound indexed and private read-model
projection. The archived fixture uses synthetic history/index anchors, closing
snapshots and a zero placeholder for the not-yet-created DAMM account; it is not
a real complete or independently authenticated chain-history capture. A sponsored
purchase never counts as a self-funded conversion. Real complete paired cursor
advancement still requires independently authenticated finalized chain-history evidence.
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

## Unified deployment + full log + pinned Site report review

The historical Site check is now reusable independently of current runtime
health. `checkPinnedSiteReceipts` pins the SHA-256 of a canonical projection of
all fifteen historical receipt rows and the separate isolated funding row,
derived from the exact previously reviewed operator export. The canonical
projection includes receipt type/signature, slot, time, volume, claimed
lamports, airdrop amount, and each holder purchase and reward payment. A
redistribution that preserves the aggregate is not accepted. Reordering
display rows does not change the digest. The pin includes no private raw
receipt contents or new on-chain evidence. Fixed conversion and retention
display arithmetic are checked for the one historical test recipient; they
are not current campaign-wide retention measurements.

Use `reviewCombinedDevnetReadiness` from `combined-readiness.mjs`, with:
- `network: 'devnet', mode: 'read-only', now` (UTC epoch ms);
- `scope: RAILWAY_SCOPE` and the complete service-scoped RailQL response
  `query`, including environment, UTC range, warnings, page flags and columns
  timestamp, service, deployment, message, attributes, in that order;
- latest deployment observation `deployment` with id, status, serviceId,
  environmentId, branch (main), commitHash and updatedAt, and its actual read
  time `observedDeploymentAt` in epoch ms;
- saved Site `snapshot` and `tick`.

Check the source scope and complete page before calling. The reviewer checks
all rows, including fault rows and component-labelled nonzero transaction
flags. Four clean consecutive quarters must come from the current running
deployment, not a former deployment; ambiguous duplicate cross-deployment
boundaries are excluded. The Site must be current and aligned with that clean
suffix. A missing page, invalid time or scope, crashed service, incorrect
historical row, stale Site or unsafe log report blocks the combined gate.
Output contains only report-level status, aggregate historical totals and
zero authorization; even a consistent report does not confer live eligibility,
spending, authenticated chain history, launch approval or security review.

**Observed December 21, 2026, approximately 06:25 UTC+8:** The read-only
Site report independently matched the historical export's normalized digest
`2855261e6880a9e986693c9bb03350195c1ca67f1f9238b08933e7b38dce98d5`.
15 receipt rows, 1,224,126,164 volume lamports, 27,828,931 claimed lamports
and 14,757,766 paid lamports remain consistent with that historical data.
The Site was still at the previous day's 20:45 boundary. The complete service
log window from 04:30 to 06:25 had clean boundaries at 04:30, 04:45 and
05:00, 11 blocked entries referring to the same unknown signature at 05:15,
and no subsequent successful reports. Latest deployment CRASHED; zero
reported sends and zero postincident clean quarters. The unified review
returned blocked-review-required with deployment, consecutive-round, and
Site freshness blockers. This is a new comparison of read-only reports
against the known historical pin, not a new devnet settlement or independent
RPC proof. No raw receipt for the new unknown signature has been admitted.

Tests include source scope, missing pages, old/mixed deployments, unsafe
component flags and mutated receipt projections. To include the optional
private historical export regression, supply its existing local path via
`HERD_PRIVATE_FIXED_EXPORT` and run
`node --test *.test.mjs planner/*.test.mjs`. That test uses original historical
receipt rows with synthetic deployment/log times and holder balance fixtures;
the actual Site / Railway comparison above is separate. Do not commit the
private export. No network calls, deployment or transaction submission are
performed by the new reviewer.

### Witness-bound indexed generation transition

`advanceCheckpointBoundDevnetModel(file, scope, input, {prior, next})` requires
the separately retained expected prior generation and the independently
derived expected next generation. The explicit `prior: null` form is allowed
only for an empty initial store. The writer compares the complete proposed
source-derived commitment with the expected next checkpoint, then, inside
one SQL transaction, audits **every** prior persisted row against the
expected prior before replacing anything. Only a successful full post-write
readback against the expected next checkpoint can commit. This prevents
advancement over rehashed but corrupted old rows, or a restored former DB
and source history when the independently retained checkpoint is newer.

The caller retains its trusted prior/next evidence outside both the projection
and source stores. On an interrupted or uncertain commit, inspect and audit
against the independently retained checkpoints; do not retry blindly. A
same-generation replay requires the independently reviewed current checkpoint
as both prior and next. A successful transition does not authenticate its
external witness or establish complete chain history. The original local
diagnostic writer remains isolated; do not use it as a trusted publisher.
The bound transition is exercised on paired synthetic observations, injected
rollback and concurrent-reader fixtures, and a separate actual archived
claim/buyback receipt prefix with synthetic window/account responses.
No public endpoint, signing capability, production state or spend is enabled.

### Pinned signed-message review

For a fresh paired devnet rehearsal, set `requireSignedMessages: true` in **both**
mixed and holder opening configurations and retain their opening checksums
independently. Each newly observed finalized receipt must reconstruct an
existing supported Solana signed message and verify every existing Ed25519
signature before observation. Both journals retain its message digest, and
comparison requires equality for receipts present in both. A mode mismatch
blocks paired review. Old journals remain legacy observation-only journals;
this option does not retroactively authenticate their observations. Unsupported
message layouts (including address lookup tables) fail closed in strict mode.

This checks signed input bytes only. RPC index membership, execution metadata,
and completeness still require separately authenticated evidence. Even strict
paired observations are not eligibility, spendable balances, or authorization.
The private archive rehearsal exercises existing historical signed receipts,
while its opening anchors, RPC adapter and closing snapshots remain fixtures.
No signer or sender is used.
