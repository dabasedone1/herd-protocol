# Private devnet launch-budget tracker rehearsal

The indexed read model can bind its archived observation view to an exact
hypothetical launch-budget review. This is a read-only, separate index scope,
not a public feed or any kind of spend authority.

1. Retain the exact paired journal pins, hypothetical scenario digest and
   current launch-budget witness digest outside the index. Review the budget
   against the strict signed-message journals. Keep the index in a separate
   private location from the journals and progress store.
2. Initialize the indexed scope with `requireLaunchBudgetProgress: true`.
   Provide `launchBudgetProgressStore: {directory, reviewInput,
   expectedCurrentDigest}` on the paired journal input to
   `deriveIndexedDevnetExpectedCheckpoint` and
   `advanceCheckpointBoundDevnetModel`.
3. Pass the independently retained prior and next indexed commitments to the
   checkpoint-bound writer. Version 3 includes the budget scenario, review,
   current and previous witness digests. The writer rejects guard removal,
   scope or scenario changes, mismatched journal lineage, and skipped
   progress. It does not automatically catch up a stale index across a
   missed witness link; retain/review the intermediate evidence separately.
4. Open an authenticated loopback archive or a local reader with the exact
   retained generation commitment. The unpinned reader is unavailable.
   Every archived response carries that generation's budget stamp, including
   history pages and wallet lookups. A reader must reopen against a new
   independently retained commitment after any generation change.

The only extra projected information is the verification digest stamp with
negative reservation-release and retry flags. This does not credit
hypothetical fees, designate eligible recipients, authorize payments, or
authenticate external RPC history. No public feed is enabled.

Run the synthetic tests with `node --test planner/indexed-launch-budget.test.mjs`.
They use fictional balances, slots and receipt-index responses with no remote
network or signer. They test generation continuity, restored databases,
scope and scenario isolation, readback/replay, checkpoint tampering, and local
archive authentication. The signed receipt integration remains a separate
private rehearsal; the synthetic tests are not evidence of real settlements.
