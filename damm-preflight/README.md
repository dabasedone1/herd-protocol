# DAMM v2 migrated-position review (offline)
 
Uses pinned Meteora CP-AMM SDK 1.5.1 and legacy SPL / Token-2022 account layouts. The review requires decoded snapshots of the actual migrated pool and its specific position and NFT. It checks canonical pool and position addresses, the SOL quote mint, position ownership, a permanently locked position, zero delegation, an exact static 330-bps fee with 20% protocol fee, quote-only collection and the SDK's estimated unclaimed quote fee. DBC QuoteToken mode (0) maps to DAMM OnlyB mode (1). The position share is reported as a ratio rather than assumed to represent all future pool liquidity, since other LPs can join.
 
This is a deliberately conservative offline check. It accepts no signatures or secrets. The expected account owners, migration configuration, position address and mint must be derived from a verified migration and fetched from finalized mainnet in a separate read-only adapter; caller-supplied values do not prove actual chain state. It may reject valid NFT accounts with other extensions or retained mint authority pending separate review. The actual DAMM claim instruction has no amount argument, so an off-chain cap is NOT enforced by the program. No claim instruction is produced and the reported amount is not spendable SOL. No signing privileges are granted.
 
Before production: verify migration linkage, actual NFT entitlement and initial lock allocation, live account balances and token-account destinations, preflight simulation, safe bounded signer rules, actual finalized receipts and deduplication. Claim and unwrap remain disabled. Neither this module nor DBC preview is invoked by the hosted worker.
 
Run: npm ci && npm test.
 
Reference: https://docs.meteora.ag/core-products/damm-v2/what-is-damm-v2

## Migrated receipt reconciliation
`migrated-receipt.mjs` verifies an exact narrow DAMM v2 claim into the execution wallet's empty canonical WSOL ATA followed by a later unwrap. The shared DBC/DAMM receipt parser requires the position NFT to appear with the same execution owner, mint and one-token balance before and after the claim. It checks the pinned 15-account instruction, exact claim discriminator, expected transfer/event CPI, native and token deltas, rent exclusion and network fee bound. The estimated available fee is a conservative evidence-review limit, NOT an on-chain instruction cap.

The common read-only Helius receipt adapter and private duplicate-protection journal now accept explicit `route: 'damm'` or `route: 'dbc'`. Both routes share one signature index in the same journal directory and cannot allocate a receipt twice. Fixture and provider-reported evidence remain nonspendable. The production deployment does not invoke this package; no real migrated receipt or independent ownership evidence has been validated.

The DAMM and DBC preflight packages use each other's reviewed modules; install both pinned dependency trees before running their tests. A live migration may have a different supported receiving-account or NFT layout; this conservative parser must reject that until reviewed.
