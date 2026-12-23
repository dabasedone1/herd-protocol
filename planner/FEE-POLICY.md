# Versioned fee allocations (devnet fixture only)

The original gross tax assumption remains 330 basis points (3.30%), of which 66 bp are attributed to platform fees. Net collected revenue is apportioned in integer lamports across these 264 net basis points:

| Allocation | Baseline v1 | Example v2 |
| --- | ---: | ---: |
| Airdrops | 120 | 60 |
| Holder rewards | 140 | 140 |
| Liquidity budget | 0 | 60 |
| Reserve | 4 | 4 |

The table is the historical fixture family, preserved for original receipt replay. The example is not an approved or live allocation. Only the airdrop/liquidity mix can change; rewards and reserve basis points, gross fee assumptions and other planner limits stay fixed. Integer rounding residuals go to reserve, and all collected fee lamports are conserved. The liquidity budget is accounting only: no account destination, liquidity provision, transfer, signing or execution is implemented.

The fixture planner accepts an optional nextFeePolicy object: version, effectiveAt (aligned Unix milliseconds), airdrop, reward, liquidity, reserve. A proposal is stored atomically with a closing round, requires the next consecutive version, and must activate at or after the next interval start and after all prior scheduled versions. The closing interval uses its existing version. A future policy applies only to fee events in intervals starting at or after its activation boundary; pre-existing airdrop budgets, accrued reward balances and reservations are not reallocated. The input fingerprint includes the proposal: exact replays are idempotent; conflicting and retroactive changes fail closed. The boundary is simulated, not proof of live time or on-chain authorization.

Planner state schema v2 introduces policy history and a separate liquidity budget. Existing v1 fixture files fail closed; use a new isolated fixture state directory. There is no migration of real balances. Do not use the analytics worker's directory.

Security gates still required: authenticate and authorize policy changes, independently verify chain time and receipt completeness, reconcile actual balances and prior liabilities, approve an activation procedure and separately design/review any liquidity executor. No policy is changed on-chain or in Railway. No production access, keys or RPC calls are needed to run these tests.

Run: `node --test runner.test.mjs planner/*.test.mjs`. All fee-policy and planner tests use synthetic fixtures.

## Confirmed launch family and prospective fixture-only revisions

`initialLaunchState` still starts at 330 bp gross, 66 bp Meteora, 120 bp
buyback/delivery and 144 bp rewards. Unlike the historical 140 + 4 bp family,
launch-family versions have zero reserve and keep 144 bp rewards fixed.
A **hypothetical, unapproved** version 2 could divide the existing 120 bp
growth allocation into 60 bp buyback/delivery and 60 bp liquidity accounting.
No proposal changes the gross fee, platform fee, recipient cap, independent
fee budgets, custody, actual on-chain configuration or spending limits.
A launch schedule cannot be converted to the historical family (or vice
versa), or start with a modified v1. A future version may restore the
original mix without reclassifying past fee events.

To preserve exact reward rounding across policy versions, round the full
120/264 growth pot once. Floor the airdrop suballocation and book its
residual to the inert liquidity bucket, leaving reward lamports exactly as
under launch v1, even when the fee is one lamport. Existing historical
arithmetic is unchanged.

`auditFixtureFeeTimeline` filters neither data nor receipts: it reconstructs
the exact announced policy sequence from all recorded rounds, rejects
unannounced, retroactive, skipped or inconsistent versions, and compares each
round's active policy and closing boundary against the schedule. Planner
replay and both unsigned reward and airdrop intent reconcilers require it.
It does not authenticate the underlying fixture journal. The combined
campaign rehearsal tests policy activation across three consecutive rounds,
with delivery and reward settlement, existing balance carryover, unchanged
reward allocations, exact replay and a shortfall blocked because the inert
liquidity budget is not available to fund acquisition/delivery. This is
synthetic, not a production policy authorization path.

No changes to a live policy are made. No liquidity executor exists, and
actual activation requires operator approval and independent security review.

## Private claim-time scenario comparison

The paired devnet replay can compare preserved historical per-claim splits
against a separately pinned hypothetical launch schedule, including prospective
version boundaries and a pre-activation bucket. It excludes non-claim custody
credits and checks exact gross/net/network-fee conservation. The scenario
digest and expected paired mixed/holder checkpoints must be supplied separately.
The comparison uses claim recognition time, not underlying fee accrual time;
it neither reclassifies actual receipts nor establishes policy entitlement,
spendable funds, recipient eligibility or public feed data. Paired archive
tests use replay evidence; the boundary/negative tests are synthetic. Receipt
source authentication and history completeness remain separate review gates.
