# Durable launch budget progress (private devnet review)

The hypothetical launch-budget comparison can be bound to a private,
append-only observation history. Its fixed scenario pin is not a live fee
policy. A witness commits to both journal configurations, their exact prior
receipt prefixes and lineage positions, the paired watermark and clock, and
the complete comparison digest. It does not contain wallet lists or
transaction bodies. Retain witness digests separately from the local store.

Use `reviewLaunchBudgetProgress` on independently reviewed source checkpoints
to derive a proposed initial or successor witness. Supply the fixed scenario
pin and expected paired checkpoint; for a successor also supply the prior
witness and independently retained prior digest. A restored journal,
different scenario, backfill, changed result at the same watermark or
alternate lineage cannot become a valid continuation.

The private store functions initialize, read and advance only with exact
expected witness digests. The store directory must exist, be private, and
be outside the code and source journal directories. Atomic writes use the
existing exclusive cursor writer; an interrupted write requires review.
An already committed exact transition is rechecked and returned without
writing, never interpreted as a new payment or retry permission. A new
scenario requires its own separately reviewed opening and store.

This is observation integrity relative to supplied pins, not independent
authentication, complete receipt history, verified funds, eligibility or
authorization. No network send, signing, production configuration,
reservation release or public feed publication is implemented.
