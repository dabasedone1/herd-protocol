# Bounded read-only runtime incident capture and restart halt

On Dec 21, 2026 (UTC+8) the bounded Railway query showed three successful
15-minute rounds (04:30, 04:45, 05:00) followed by repeated blocked rounds
beginning at 05:15. They reported 15 known campaign receipts, one new
unclassified signature and zero transactions sent. The active deployment
subsequently reported CRASHED. The new observed signature was:

```
2KDzpfJed2dKXZAaCy55GU6tBdjqiQXpkbWaRYDNnsbXMAXmoXoMnDvahKjN3F7XDktKvfC5rCA4pzwLziPi3WRh
```

It is not contained in the original reviewed 25-receipt export. The log report
does not establish what it did. Do not allowlist, rerun or infer the type of
this receipt. The new development branch latch described in RAILWAY.md fixes
the automatic retry-on-restart gap in the standalone **read-only** runner,
not the already deployed main branch.

From a permitted devnet RPC environment with existing Node 24 and the
development checkout, one private evidence capture is available:

```sh
node planner/validate-runtime-incident.mjs --record \
  2KDzpfJed2dKXZAaCy55GU6tBdjqiQXpkbWaRYDNnsbXMAXmoXoMnDvahKjN3F7XDktKvfC5rCA4pzwLziPi3WRh \
  "$HOME/Desktop/herd-runtime-incident.json"

node planner/validate-runtime-incident.mjs --replay "$HOME/Desktop/herd-runtime-incident.json"
```

The existing HTTPS devnet RPC URL can be supplied privately via
`HERD_DEVNET_RPC_URL`. No key or URL is printed or saved. A new capture
requires devnet genesis, finalized watermark, matching parsed receipt
identity, block membership/order evidence and membership in every referenced
fixed analytics index (treasury, DBC pool, DAMM pool). It searches bounded
finalized index pages back to the incident. Missing index evidence is
explicitly reported. An existing signature is checked cryptographically if
its exact message format is supported; unsupported or invalid messages remain
not verified. **No classification**, claim/fee admission, eligibility, custody
permission or restart/unlock is inferred from these observations. Any scope
or raw receipt/block conflict, timeout or failed RPC stops the capture without
retrying. At most 18 reads, four 100-signature pages per referenced index,
five minutes and 16 MiB evidence are accepted. The output file is private
and created exclusively; don't commit it. Replay checks the digest and exact
read/clock/summary consistency, not authenticity or completeness of an
operator-supplied transcript. It does not perform any RPC calls.

Local fixture tests verify a new unknown receipt, missing/conflicting index
membership, invalid genesis, outside scope, block conflict, timeout,
corruption and replay. Separate runner fixtures verify first blocked
observation, restart without reads, legacy blocked snapshot, healthy
one-round deduplication, sanitized transport failure, corrupted/local
interrupted state and a failed durable incident write. No new real RPC read
was performed or transaction sent. The current live unknown receipt still
requires raw independently checked evidence and review before recovery.

## Subsequent observed service recovery and independent evidence requirement

At approximately 07:24 Bali time on Dec 21, 2026, the read-only Railway
deployment list reported SUCCESS for main commit
`f3a8eff0c704d6cda8920badcc5323c15d2dd41c`. Main was changed and deployed
separately from this development task. A preceding deployment
(`87e5f92014b67eb2f32e5d34cf33fdb35509b947`) identifies the 05:15 incident
as a second exact 1,000-lamport external custody transfer, not fee revenue.
It was itself followed by eleven blocked log entries at 06:52–06:53 for
this additional unknown signature:

```
5waAonfax1Q9euMzMYGJy6NpeAy8fjQBa8cQHBF96zFcn3GRx2AdWKXbyN1UxnhCJQnQjyRqTRBQkcBpvJY6uJK3
```

The subsequently deployed analytics source describes this exact receipt as
an isolated config account creation paid by an external payer,
3,028,200 lamports in rent and 10,000 lamports fee, with zero legacy treasury
movement. These are **claims in public deployed source code**, not new raw
receipt evidence obtained in this review. No raw capture for either new
incident was available here. Runtime reported three consecutive clean
boundaries at 06:45 (reported 06:55), 07:00 and 07:15, each 15 known receipts,
zero unclassified and zero sends. The preceding day's saved Site snapshot
was still unchanged. No new transaction or deployment was performed by this
task.

The new supervisor keeps unrelated read-only discovery running if analytics
stops. Its container SUCCESS status therefore cannot alone establish
analytics health. The development reviewer now also resets clean rounds on
the new degraded analytics-stop/spawn-error lifecycle attributes.

Use the existing read-only bounded capture command at the top of this
document for the first signature and the following for the second. Run from
a permitted devnet RPC environment; do not retry missing/failed evidence
blindly, share keys, or commit either private file.

```sh
node planner/validate-runtime-incident.mjs --record \
  5waAonfax1Q9euMzMYGJy6NpeAy8fjQBa8cQHBF96zFcn3GRx2AdWKXbyN1UxnhCJQnQjyRqTRBQkcBpvJY6uJK3 \
  "$HOME/Desktop/herd-runtime-config-incident.json"
# The current reviewer also requires the earlier custody receipt (see below).
node planner/review-recovery-evidence.mjs \
  "$HOME/Desktop/herd-runtime-first-custody.json" \
  "$HOME/Desktop/herd-runtime-incident.json" \
  "$HOME/Desktop/herd-runtime-config-incident.json"
```

The offline reviewer compares the exact reported incident shapes,
including the public outer instruction digest for the isolated config,
account flags, external transfers, fee, rent and zero token changes. It
requires replay-consistent reported treasury index and block
membership observations, successful execution, and verification of each
existing signed message. The config event payloads are not pinned or
interpreted; it verifies the reported event-only account shape, not their
authenticity or program semantics. A missing evidence file, mismatching
receipt, incorrect signature, extra movement or contradictory metadata blocks the compatibility
report; fabricated but internally consistent metadata is not independently
authenticated. The structural helper can accept synthetic metadata but
the evidence reviewer rejects fixtures with invalid actual signatures.
Even a compatible signed message and operator-supplied metadata do not
authenticate RPC results or prove complete account history, fee entitlement,
custody readiness or independent review. No classification/admission is added
to the planner, no spending or restart authorized.

`reviewDevnetRecoveryReadiness(input, privateIncidentBundles)` wraps the
existing combined read-only report gate with a separate bounded incident
evidence requirement that survives sliding log windows. Four rounds and a
fresh Site are necessary but not enough; even matched incident evidence
returns independent incident and security review required. The normal
combined report-only function remains available to show runtime recovery
separately. Tests are synthetic except the existing optional historical
export regression; no new actual raw receipt was fetched or verified.

## Site refresh identifies all three outstanding receipts (Dec 21, 08:25 UTC+8)

The Site was active, but both attached devnet schedules were disabled. A
single explicitly read-only manual Site refresh was performed after the
newly observed runtime recovery, then its persisted snapshot was read back.
The Site refresh **worked as a read**, but intentionally returned a blocked
dry-run (Stop: unresolved activity), 15 known receipts, transactions disabled
and zero sends. The persisted snapshot now lists three unclassified
signatures: the two above, plus the earlier custody receipt:

```
2F9Mae89dbUpRv95T3s7UMNXPcfmn5WhZTnKuRfpizj9ypxMfkBMT6vBJ1UHvhEfevv2JkSkrJsURj57mSG1ruwy
```

This is the historical first custody signature in the earlier development
shape review; its actual raw receipt is not in the original 25-receipt
export and has not been independently authenticated here. The manifest for
offline incident review now includes all three exact reported identities.
Capture the first with the same bounded read-only tool:

```sh
node planner/validate-runtime-incident.mjs --record \
  2F9Mae89dbUpRv95T3s7UMNXPcfmn5WhZTnKuRfpizj9ypxMfkBMT6vBJ1UHvhEfevv2JkSkrJsURj57mSG1ruwy \
  "$HOME/Desktop/herd-runtime-first-custody.json"
```

Keep all three private capture files out of GitHub. The existing exact
transfer shape (1,000 lamports external credit, 5,000 lamports external
fee, zero admitted revenue) is checked for each custody signature;
signatures, block/index membership and raw receipt contents must still
be supplied and validated independently for each capture. No new
receipt allowlist was added to the planner or deployed worker.

The unified recovery reviewer distinguishes a blocked Site with a valid
historical fixed receipt projection from malformed/changed historical
evidence. The actual blocked snapshot matched the existing normalized
historical pin and aggregate totals (15 receipts, 1,224,126,164 volume
lamports / 27,828,931 claimed / 14,757,766 paid); the three incident
identities matched the review set. Any additional unclassified signature
requires its own evidence and remains a blocker. Separately, the Railway
query through approximately 08:27 showed SUCCESS and five distinct
consecutive clean quarters from 07:15 through 08:15; no nonzero
transaction-send reports. The difference between those successful Railway
reports and the Site's blocked report is real, not a stale timestamp alone.
The recovery gate remains blocked on Site unresolved activity, all three
missing raw incident bundles and independent incident and security review.

The manual refresh was not proof of automatic scheduling. No schedule,
configuration, deployment or transaction was changed. Do not blindly
repeat the blocked refresh, allowlist by identity alone or re-enable
schedules to make this gate look healthy. The updated tests include the
three incident identities, duplicate/additional unknown signatures, the
historical receipt pin, and rejections of synthetic evidence without actual
valid signatures. Fixture tests remain separate from the actual Site and
Railway report observations.
