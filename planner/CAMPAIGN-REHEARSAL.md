# Combined devnet campaign rehearsal

`campaign-rehearsal.mjs` brings the existing launch fee planner, 90-day synthetic
trader ranking, adaptive inventory-first airdrop planning, packet journal and
unsigned reward intents/settlement together in one atomic, checksum-chained
fixture journal. It never has an RPC client, signer, real wallet address,
transaction bytes, or broadcast capability. It is not deployed or a replacement
for the current Railway analytics runner.

- Start with `initialLaunchState`: 330 bp gross, 66 bp Meteora assumption,
  120 bp acquisition and delivery, 144 bp rewards. Fee events represent
  already-collected **net** fixture fees (264 bp). The historical policy and
  original receipt replay remain untouched. An optional, hypothetical fixture-only
  nextFeePolicy can redistribute the existing 120 bp growth pot between
  buyback/delivery and inert liquidity accounting, prospectively only. The
  confirmed launch v1 remains the default; no real allocation is changed.
  Liquidity is never available to buyback, delivery or reward settlement.
  See [fee policy history](FEE-POLICY.md).
- Each consecutive 15-minute boundary consumes complete ordered fixture events.
  The same-boundary 90-day activity snapshot excludes treasury, fee payer,
  known holders, prior recipients, reserved recipients and blocked wallets.
  The campaign automatically sizes the ranked prefix to the available airdrop
  budget and inventory, ten tokens each, up to 5,000 per round. It reserves
  a synthetic delivery cost for every packet *before* the exact shortfall
  quote; all unused SOL remains in that allocation. Packet byte bounds and
  costs are supplied synthetic ceilings, **not** measured transaction sizes
  or live quotes.
- Reward principal is reserved independently; transaction fees use a separate
  fixture fee budget, never the airdrop allocation. The existing hold-age
  weighting and below-threshold accrual apply. Each fixture packet and reward
  batch must finalize before the next operation; one buyback at most per round.
  Successful settlement debits actual fixture expenditures, carries remaining
  inventory and keeps every selected recipient reserved. Duplicate IDs,
  cross-operation receipt reuse, stale quotes, ambiguous state, failed
  execution, incomplete evidence and conflicting replay cannot authorize a
  further operation. A failed or uncertain round blocks future rounds.
- Disk persistence is single-writer, same-directory atomic rename with fsync.
  A stale lock or temporary file after interruption fails closed (manual
  investigation required; no automated unlock). Restart replays the entire
  fixture journal, including its checksums. This is not an authenticated or
  tamper-proof production store, and only one fixture journal may represent a
  campaign. No claim, payout or delivery is executed by this module.
- The test suite covers consecutive rounds, exact budgets, carryover,
  cross-round recipient deduplication, 5,000 recipients split over 500
  synthetic packets, mismatched and duplicate receipts, expiry, failed and
  uncertain operations, restart and concurrency. All receipt amounts and
  discovery rows in these tests are synthetic, not actual devnet evidence.

Run `node --test *.test.mjs planner/*.test.mjs` at the repository root.
The separate fixed devnet export audit reconciles known historical receipts;
it is not a complete account history. Live read-only mint/holder/claim history,
actual price and delivery estimates, bounded scheduler integration, authentic
finalized settlement evidence, real active-trader discovery, secure signing
and independent security review remain launch gates. This rehearsal intentionally
serializes everything per boundary, not the production 60-second claim checks
or independent idle airdrop wakes. It changes no schedule or spending limit.
