# Mixed settlement observation (devnet only)

`reviewDualPoolHistory` accepts an optional `settlementReview` containing
a shared token inventory account (`source`), `opening` and `closing`
checkpoints (`slot`, `treasuryLamports`, `inventoryRaw`), and
`expectedSettlements`. Opening slot equals the previous watermark; closing
slot is the requested finalized scan bound. The source must be anchored in
addition to all existing pool, vault, treasury and position anchors.

Each expectation binds a specific signature, kind (reward or delivery),
inclusive start and exclusive expiry times in Unix milliseconds, and maximum
network fee in lamports. Reward expectations specify exact wallet/lamports
pairs; delivery expectations specify exact wallet/destination token account
pairs and maximum account rent. They are reviewed observations, **not**
preauthorized payments, transaction instructions, or holder eligibility proof.
Only the existing strict self-paid native reward and 10-token legacy-token
delivery receipt formats are supported. Sponsored or unsupported actions are
not silently accepted by this mixed reviewer.

The scan checks finalized block ordering, anchor cross-membership, exact
receipt parsing and per-receipt treasury and inventory balance continuity.
Expected payments and deliveries must match exactly, and every expected
signature must occur in the bounded window. Missing receipts, unclassified
activity, failed transactions, late/replayed history, balance gaps and closing
checkpoint mismatches block publication of candidate observations and anchors.
There is no cursor commit. Treasury claim proceeds, reward payments, delivery token
amounts, network fees and rent are reported separately; this does not compute
available protocol funds or entitlements. Sales, migration, and other
unrecognized receipts require separate evidence handling.

Tests exercise mixed DBC/DAMM claims, delivery and reward settlement, missing
or substituted expectations, excess costs, expiry, discontinuities and
unexpected movements. A fixture test is not a live scan. Opening and closing
checkpoints and RPC receipts remain caller-supplied evidence; complete archive
coverage, independently authenticated account state, holder eligibility and
funding provenance are not established. No signing or broadcast path is
present; all returned spendable amounts and transactions sent remain zero.
