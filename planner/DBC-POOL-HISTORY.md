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
