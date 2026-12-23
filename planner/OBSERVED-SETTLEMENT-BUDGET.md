# Generic historical observation budget comparison

`reviewObservedSettlementBudget` is a pure devnet-only, read-only accounting
comparison for caller-normalized observations. It requires strictly increasing
slots, nondecreasing times, unique IDs, exact native balance continuity and
closed historical claim/reward cohorts. The historical aggregate and per-claim
floor calculations are kept separate from the hypothetical launch allocation.
Opening custody and excluded test debits are not fee revenue. Acquisition and
delivery costs reduce growth; delivery must use the exact configured legacy
six-decimal token amount. Prefix shortfalls are retained even when later
observations restore a positive residual. No private receipt adapters or
evidence are bundled in this interface.

These results are not spendable balances, eligibility, verified custody,
authenticated observations or complete account history. They cannot release
reservations or authorize retries. The public tests use invented amounts and
IDs only.
