# HERD recurring payment planner — devnet fixtures only

This branch adds a **simulation**, not a live funds worker. It is independent of `runner.mjs`; the Railway analytics process remains the existing read-only worker. There is deliberately no blockchain client, signer, key, claim instruction, transaction builder, or broadcaster in the planner. `complete` and `finalized` are fixture assertions, not cryptographic proof. Do not feed untrusted RPC data directly to it, use it for balances, or deploy it as a payment service.

`node --test runner.test.mjs planner/*.test.mjs` exercises both workers. The planner accepts normalized chronological, scoped, consecutive quarter-hour fixtures. It initially splits finalized claim fixture amounts at 120:140:4 (the existing post-platform-fee 2.64% split); see [versioned fee allocation](FEE-POLICY.md) for the fixture-only prospective airdrop/liquidity mix. It tracks purchase lots and FIFO outgoing sales/transfers, and excludes transfers-in and airdrops from eligibility. Plans use integer largest-remainder allocation; any amount under the 0.001 SOL payout threshold stays owed. Planned payouts and airdrops are **reserved, not paid**. Individual batch size, airdrop round cap, candidate cost assumptions, and excluded accounts are validated; batch limits, exclusions and payout threshold changes halt for review, and previously reserved recipients cannot be planned again. Candidate fixtures must represent the full estimated SOL cost (including fees, buyback cost, rent and slippage); reward transfer costs must be budgeted separately before execution. The planner does not select or vet real wallets.

Persisted simulation state is atomic and fsynced on supported Linux volumes, with an exclusive lock and deterministic input fingerprint. Same-round exact replay returns the same plan; conflicts, gaps, unknown activity and unfinalized fixtures stop. A stale lock stops processing and must be inspected rather than automatically removed. No missed-boundary catch-up or live claim settlement is implemented. A narrowly scoped native settlement fixture is described in [SETTLEMENT.md](SETTLEMENT.md). Do not reuse the analytics worker's state directory.

Remaining implementation: finalized program-specific swap/claim decoding and complete cursor/backfill, transaction ordering and chain reconciliation, fixed verified pool/treasury/mint policy, actual candidate discovery and cost quotes, fee/rent/slippage reserves, bounded buyback and distribution executor with finality journal and separate custody, receipt-linked settlement, retries/expiry handling, pause controls and independent security review. Current plans cannot trigger payments. Never use production credentials or keys in this repo.

See [packet-round journal and delivery evidence](PACKET-ROUND.md) for the independent single-round fixture checks and historical native delivery-cost reconciliation.

See [paired cursor and Site readiness review](ALIGNED-OBSERVATIONS.md) for the separate read-only observation/freshness checks.

See [fixed opening and paired live validation](PAIRED-LIVE-VALIDATION.md) for the disposable read-only operator evidence command.

See [offline signed-message verification and fixed live evidence](PAIRED-LIVE-VALIDATION.md#cryptographic-signed-message-check-offline-no-new-signatures) for cryptographic checks of the existing private historical receipts (not proof of chain finality or metadata).

See [runtime incident capture](RUNTIME-INCIDENT.md) for the development-only durable stop and bounded unknown-receipt evidence tool. This is not a recovery or classification authorization.

See the [unified deployment, runtime and pinned Site review](ALIGNED-OBSERVATIONS.md#unified-deployment--full-log--pinned-site-report-review) for the current read-only readiness gate, which binds the fixed historical receipt projection to the previously reviewed operator evidence without authorizing launch or spending.

The [runtime recovery evidence review](RUNTIME-INCIDENT.md#subsequent-observed-service-recovery-and-independent-evidence-requirement) separates restored container/read-only report health from review of the three receipts reported unclassified by the Site.

Private prelaunch candidate import: see [CANDIDATE-INVENTORY.md](CANDIDATE-INVENTORY.md).
