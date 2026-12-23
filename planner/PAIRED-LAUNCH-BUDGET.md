# Paired launch observation budget review

`compareLaunchObservationBudget` replays a caller-normalized devnet-only
window against a pinned hypothetical launch policy, preserving the existing
historical accounting. It charges claim and acquisition/delivery costs to
growth, maintains reward principal and inert liquidity separately, and
reports network fees for rewards as a separate funding requirement.
Per-receipt treasury and inventory continuity is required. Opening custody,
external credits and unrelated purchases do not become protocol earnings.

The comparison allows finalized same-slot observations in block order,
preserves maximum prefix shortfalls, rejects duplicate deliveries and
checks exact recipient totals. It records deliveries without observed prior
acquisition separately, even when later purchases increase inventory.
Historical observations cannot be mixed into the hypothetical window;
a different launch start requires a separately reviewed opening checkpoint.

`reviewPairedLaunchObservationBudget` reads the existing strict signed-message
mixed and holder journals, verifies externally retained expected pair and
scenario pins, cross-checks journal totals and rereads the pair. This is
private observation arithmetic, not independent RPC authentication,
complete history, fee accrual attribution, actual policy, eligibility,
reservation release, retry permission, or spendable inventory. No signer,
payment, public feed, or production state is modified. The generic tests
use invented figures and identifiers.
