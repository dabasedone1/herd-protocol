# Bounded durable holder observation cursor (devnet, read-only)

The holder lot reviewer can now retain observed purchases across multiple finalized snapshot windows and process restarts. The cursor only records observations. It never changes payout eligibility, inventory available for spending, or any payment journal.

## Preconditions and operation

- Initialize with `initializeHolderCursor(dir, input)`: an explicit devnet/read-only campaign; reviewed opening slot, block time (milliseconds) and whole token supply represented by a reviewed opening cohort of at most 31 initialized legacy SPL token accounts; a distinct mint and treasury; tracked owners, pinned buy route scopes, and one historical signature anchor for the mint and each account. Supply, ownership, and configuration are checked locally. Opening balances are unaged; explicitly tracked owners may start with no observed account or balance; the supplied opening checkpoint is not independently authenticated.
- `refreshHolderCursor(dir, {network, mode, campaign, call})` reads only finalized genesis, account, slot, address-history, transaction, and block evidence through the supplied read-only RPC adapter. The snapshot defines the watermark, the finalized block defines the observation time, and the scanner reconciles all observed receipt movements and cross-index membership to the closing balances. Unsupported holder-affecting events and unreviewed new accounts block advancement. An optional `expandedAccounts` array of exact `{account,owner,creationSignature,creationSlot}` descriptors pins newly initialized legacy token accounts to independently supplied creation anchors strictly after the prior watermark. The same finalized snapshot includes old and new accounts; the creation receipt must be found in the old history and as the new index anchor, and raw replay must prove actual creation with zero opening balance and exactly reconcile all subsequent indexed transfers. A successful expansion persists the descriptors, observations and new anchors together in one checksummed record. Retry after a committed expansion without its now-consumed descriptors; replaying them is rejected. Activity after the snapshot is deferred.
- `readHolderCursor(dir, {network, mode, campaign})` validates the local record chain and replays observed purchase lots, outgoing debits and unaged inventory from the original checkpoint. A no-trade window can mature existing observed lots, but the clock is chain-reported block time rather than local wall time. Gifted tokens and opening inventory do not acquire purchase age. Same-slot identical observations are idempotent.
- The private local journal has a checksum chain, exact configuration, exclusive writer lock and atomic fsynced replacement. Failed reads and unclassified events do not advance it. Interrupted writes or stale locks require operator review; do not blindly clear them. No automatic history truncation, discovery, scope expansion or retry is provided. Bounds: 2,000 windows, 10,000 stored receipt observations and 32 MiB. If exhausted, stop and review a migration; never silently reset observed lots.

## Evidence and limits

The new integration fixture exercises buy, no-trade age progression, restart, a direct gift consuming oldest observed purchase lots, missing cross-index entries, unsupported receipt shapes, RPC timeout, unfinalized or missing time evidence, stale lock, interrupted write, same-slot replay and checksum corruption. An additional test uses the exact retained historical airdrop receipt and prefix replay with a synthetic finalized snapshot/history adapter, including absent-anchor and wrong-owner failures and durable restart. Another synthetic test checks activity following creation. These are not independently authenticated live history or new transactions. Existing fixed-export evidence remains separately scoped to the operator-supplied historical receipts; neither that bundle nor this journal establishes complete live holder history. The checksum chain detects inconsistency but does not authenticate the source or prevent an authorized filesystem writer from replacing the full journal.

The resulting `cursorCommitted` flag means a local **observation** checkpoint only. `holdingAgeVerified`, `completeHistoryVerified`, and `rawReceiptSourceAuthenticated` remain false; all eligible weights, eligible recipients, spendable inventory/lamports, and transactions sent remain zero. Sale decoding, automatic discovery and complete account coverage, source authentication, and independent security review remain explicit gates. No production integration or deployment is included.

## Receipt-time reward observation (private read model)

The paired Devnet projection now annotates each observed reward payment with
`observedHolderAtPayment`, replaying the exact reviewed holder journal once in
slot/transaction order. It records the recipient's immediately preceding
observed atomic balance, self-funded and sponsored purchase lots, unaged
inventory, and self-funded observed weight at the receipt's block time. Gifts,
opening stock, sponsored purchases and later transactions do not inflate that
self-funded weight. An owner absent from the reviewed cohort has a **null**
observation, not an inferred zero balance. A tracked owner can have a zero
observed balance. Conflicting shared receipt position, timestamp, signature,
duplicate payment checkpoints or recipients, and excessive audit work are
rejected. The observation is bounded to 10,000 payment checkpoints and one
million recipient/active-lot visits; no silent partial attribution.

These values are deliberately not earned rewards, payment authorization,
complete holding history, or authenticated RPC evidence. Eligible weight
remains zero and holding age remains unverified. The private history and
per-wallet payout rows carry the same observation through indexed generation
audit and authenticated local archive reads. Existing pre-change private view
digests are not compatible with recomputing a same-slot generation under the
new projection; retain historical witnesses and review a new isolated index
before migrating them. No production feed or active worker changes.

Tests use both synthetic purchase/gift/sale/order mutations and the exact
archived devnet reward and sponsored conversion receipts, with the existing
synthetic finalized snapshot/history adapter. The latter compares the reward's
pre-receipt holder balance and sponsored purchase delta to retained receipt
replay, not to a fabricated eligibility outcome.

### Private paired cursor prior-checkpoint guard

Holder and mixed observation stores share bounded no-follow, single-link
private file reads and an exclusive durable writer. External reads fail
closed during active/interrupted writes. A failed write after persistence
begins retains its lock; there is no automatic recovery or lock deletion.
The paired refresh accepts an optional independently retained
`expectedPriorPair` (mixed and holder checksums). It rejects mismatch before
RPC and each cursor verifies the initially read checksum again under its
own lock, preventing a restored or concurrently advanced cursor from
quietly replacing the earlier reviewed state. This does not turn the two
files into one atomic transaction; partial read-only observation advance
still requires reconciliation, and a locally derived pin is not an
independent authenticated checkpoint. No payment eligibility is granted.

### Private whole-cohort reward batch comparison

The separate `reviewRewardDistributionPairedSequence` replay requires an exact
sequence digest and independently retained pair checkpoint. It examines all
tracked owners immediately before each observed reward receipt, including
owners not paid in that batch, and compares observed principal to a
hypothetical largest-remainder division by observed self-funded weight.
It preserves actual receipts, excludes sponsored/unaged amounts from weight,
accounts separately for paid recipients outside the tracked cohort, and
does not calculate a reference at all when any paid recipient is untracked
or observed weight is zero. Principal and transaction fees reconcile to the
paired ledger; no private addresses leave the aggregate review.

A batch is not a round, and the observed cohort is not the full population.
Prior liabilities, payout thresholds, original round pot/boundary, policy
entitlement, complete account history and RPC authenticity are unverified.
A match or difference is therefore an accounting comparison only, not a
validity verdict, a payment instruction, or permission to release reserves.
The archive test replays the original 4,200,000-lamport reward and identifies
zero observed self-funded weight in its bounded cohort. This does not prove
that the historical payment was invalid. Its surrounding index/snapshot
adapter is synthetic; no funds are moved.
