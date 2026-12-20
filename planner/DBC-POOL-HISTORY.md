# DBC buy evidence and mixed read-only history review

The prior claim-only cursor stops on any non-claim transaction. This companion
module adds a strict **observation-only** decoder for the six-decimal base
token / wrapped SOL DBC exact-input buy layout seen in the completed devnet
test. The broader review uses the existing bounded finalized collector, not
a new payment runner. The deployed service and original cursor are unchanged.

`inspectDbcBuyEvidence(receipt, scope)` requires a pinned devnet pool, config,
base/quote vaults, mint, event authority and treasury. It checks the successful
parsed receipt and signer roles, exact-input discriminator and minimum output,
the two checked token transfers, the three observed DBC event envelopes
(length and prefix only, not semantic event decoding), and exact buyer/vault
token-account deltas. All outer instructions and inner groups must follow the
supported compute budget, optional explicit payer funding, canonical ATA
creation, native wrapping, swap, and close sequence. All native account
balance changes must reconcile to fees, funding, rent and input. Existing
base balances are not counted as purchases. Only this narrow no-referral,
legacy SPL-token layout is supported.

The decoder distinguishes treasury buybacks, sponsored buys (different
transaction payer) and same-payer buys. Even a same-payer buy is **not** proof
of an independent human trader, external source of funds, eligibility or
holding duration. Every output has zero spendable tokens and no transaction
authorization. No account creation or signing occurs in this code.

`reviewDbcPoolHistory` combines the decoder with the strict claim settlement
checker. Pool, base vault, quote vault and treasury need independently reviewed
starting anchors and a prior watermark. A matching transaction must appear
in all relevant address indexes; cross-address duplicates are counted once.
Unknown, failed, delayed or ambiguous activity suppresses ALL observations
and candidate cursors for that window. A successful scan only proposes
observations and candidate cursors; **no cursor or settlement is committed**.
It expressly does not cover sales, swaps through other venues, arbitrary
airdrops/transfers, migrations, DAMM activity or all wallet/token accounts.

## Verification

Run `node --test *.test.mjs planner/*.test.mjs`. Tests are deterministic
synthetic fixtures, including mixed buy/claim scanning and failure cases.

On Dec 20, 2026, separately evaluated four existing successful signer campaign
receipts in the operator-supplied 25-receipt export. The fixed receipt auditor's
response-string digest matches
`dcf6bc94b32a11a83b8612d06711feed1813f08446f181db20c6f76d129fed41`.
The pool, mint, signer payer, treasury and vaults match already recorded
campaign scope; config and event authority were read from the first
supplied receipt and matched in subsequent receipts, not independently
authenticated. The decoder returned:
- Three sponsored buys at 0.10 SOL input and 0.104 SOL payer funding each.
  The conversion receiver's preexisting ten-token airdrop is excluded from the
  newly acquired amount.
- One treasury buyback at 0.0001 SOL input with 113,115.142020 tokens acquired.
- Zero verified eligible traders, zero spendable tokens and no sends.

The raw export remains private. This is historical receipt consistency
evidence, not independently verified chain history, current inventory,
complete holder history, or proof of a live mixed scan. The export has no
finalized block order, so the actual four receipts were tested at the decoder
level; mixed scanning was tested with mocks. A live history adapter/coverage
review, complete sell/transfer/airdrop classification, authenticated
snapshots, durable mixed cursor/settlement and external security review
are still required before any production payment use.

## Post-migration buy evidence and fixed holder reconciliation

The shared narrow decoder now supports the observed DAMM v2 exact-input SOL-to-HERD layout through a separate `inspectDammBuyEvidence` entry point. DBC and DAMM use distinct pinned program/authority/account layouts, discriminator and CPI envelope checks. Both reconcile exact checked input/output token transfers, buyer and vault balance changes, minimum output, wrapped SOL funding/close, canonical ATA setup, sponsorship, actual transaction fee and every native balance delta. Compute limit and price instructions are accepted only in their observed encoded lengths and once each. DAMM ATA funding may originate from the buyer or transaction payer; exact outer and inner funders and native balance movement must agree. This does not assert a generalized DAMM parser, event-semantic decoding, independent authentication or current pool entitlement.

`auditFixedAnalyticsBuys` reuses the fixed manifest and operator export digest. It verifies six regular historical analytics buys (three DBC and three DAMM, excluding the different graduation layout), using pinned observed public pool/vault/config/event accounts rather than deriving scope from each incoming receipt. Three purchases originated from the treasury: 0.30 SOL initial buy, 0.0001 SOL historical buyback and 0.02 SOL post-migration buy. The decoder's historical treasury-role label does not prove which fee allocation funded any purchase. The other three were explicitly sponsored buys (0.02, 0.06 and 0.11 SOL). Their observed mint-ledger endpoints reconcile exactly:

| Holder | Purchase atomic units | Airdrop atomic units | Observed closing atomic units |
| --- | ---: | ---: | ---: |
| First test recipient | 17006197876442 | 10000000 | 17006207876442 |
| Second test holder | 13205620781890 | 0 | 13205620781890 |
| Third test holder | 20842419032057 | 0 | 20842419032057 |

The fixed holder audit rejects unexplained credits, missing purchases, outgoing holder movements and mismatched endpoint balances. The supplied receipts are actual historical devnet evidence but not independently authenticated. All three purchases were sponsored; no self-funded activity, verified holding age or eligible trader is asserted, and no spendable balance or payment authorization is conferred. Raw receipts stay private. Synthetic tests exercise both decoders, malformed instructions and funding, and the holder linkage. The fixed export was evaluated separately. This code does not implement the graduation swap variant, sell accounting, complete account coverage or a live DAMM claim/cursor adapter, and it does not alter the deployed worker.
