# Portable launch-budget guard for private candidate reviews

The existing staged candidate accounting review and funded-observation
record/replay can use a strict paired transcript prefix without referencing a
separate long-lived launch-budget store. Attach:

    launchBudgetSequence: {
      scenario: { proposal, expectedDigest, expectedPairs },
      expectedProgressDigests
    }

The scenario and ordered pair pins have the same private format as
`derivePairedSequenceLaunchBudgetCheckpoints`. Retain the proposed witness
digests independently before supplying them to a candidate review. Every
window is replayed and checked; the last pair must be the exact pair retained
for the independent reservation review.

The temporary budget store is reconstructed from strict paired evidence and
removed after review. It is not indexed or installed on a worker. The
adapter rejects simultaneous external-store and portable-sequence guards,
missing pins, conflicting reservation pairs, or invalid transcripts before
candidate RPC. The normal staged inventory and delivery-exclusion audits,
reservation coverage, acquisition-envelope review, discovery checkpoint and
selection verification remain in force. Budget coverage can only narrow the
existing historical ceiling. If coverage is zero, discovery and selection
are not evaluated and no candidate account reads occur.

For `recordStagedFundedPairedSequence` and
`replayStagedFundedPairedSequence` the original portable guard is covered
by the input fingerprint. Disposable reconstruction paths are never added
to that fingerprint. Successful count-only results include
`launchBudgetSequenceVerified`, the scenario digest and current witness
digest, with no candidate identities or authorization. A transcript replay
requires exactly the same private inputs, not replacement scenario pins.

Run `node --test planner/portable-candidate-budget.test.mjs` for fictional
guard-rejection tests. A separate private strict anchor rehearsal checks
the full staged join, zero coverage, no recipient RPC and repeatable capture
and replay. Neither synthetic results nor archived signed messages
establish complete or independently authenticated history, current funding,
holder eligibility, a new delivery, or any permission to spend.

### Operator-side count-only offline replay

`node ops/audit-staged-funded-replay.mjs ABSOLUTE_PRIVATE_DESCRIPTOR SHA256`
is an offline review entry point: it never records RPC or opens a signer.
The SHA-256 must be separately retained from the exact descriptor file.
Schema 1 descriptor fields are `schema, network, mode, proposal, windows,
sequenceDigest, input, transfer, fundedBundle, fundedDigest`. Use devnet,
read-only, strict signed-message paired and discovery captures, the complete
portable launch budget guard with indexed archive, the exact reserved
campaign, staged inventory and CSV/exclusion pins, discovery sequence and
funded capture. Paths must be absolute, private, canonical and unchanged
from the original funded capture (its fingerprint covers these inputs).
Encode an optional bigint minimumBalanceLamports as a decimal string;
other inputs retain their original JSON shapes and ordering. Keep the
descriptor and all evidence outside the checkout with restrictive permissions.
The complete descriptor is capped at 100 MiB; nested transcript limits still
apply. The CLI emits only scalar counts, commitments and safety flags, and
redacts rejection details. It verifies replay consistency, not RPC source
authentication, actual full history, production staging, eligibility or
payment permission. A new independently reviewed capture is needed if
inputs change; there is no path relocation, retry or reservation release.

### Large private inventory replay

Within one staged review only, the standalone private snapshot is fully
audited against the exact independent CSV and exclusions once. Repeated
funding and selection checks reuse that immutable audited generation only
after streaming SHA-256 verification of both exact files, including at the
end of the review. Changed bytes, SQLite sidecars, mismatched pins or
non-private sources fail closed. The original stage is separately rechecked.
The transient audit context is discarded at completion or failure; direct
inventory audits outside that context still perform full independent row
comparison. This reduces repeated CSV parsing for large snapshots without
treating a saved metadata digest as proof of the rows. It is not a lock against
a hostile local process and does not confer eligibility or authorization.
