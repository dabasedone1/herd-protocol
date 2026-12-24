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
