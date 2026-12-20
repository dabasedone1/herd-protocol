# Holder lot and holding-age observation rehearsal

`holder-lot-review.mjs` connects full scoped mint-account continuity to narrow
receipt classification and an owner-wide purchase-lot replay. It returns
**observed** holdings, ages and weight; it never returns a spendable balance,
eligible trader, payout instruction, cursor commit or verified live holding age.

- Known opening inventory without purchase history, incoming gifts, and
  checked treasury delivery packets create unaged inventory, not purchases.
  Every supported buy creates its own elapsed-time lot. Sponsored test
  purchases remain separate from observed same-payer purchases; neither
  alone proves genuine eligibility. Weight uses the existing 15-minute
  minimum, intermediate ranks and maximum 4.00x at 24 hours.
- Cross-owner sales/transfers consume the oldest purchase lots first before
  consuming non-purchase inventory. An observed narrow direct transfer
  between two accounts of the same owner preserves owner-level purchase age.
  No incoming transfer can manufacture purchase age. Closing account totals
  must equal the surviving lots plus unaged inventory.
- Buy classification requires the existing exact DBC/DAMM raw decoder and
  matching raw mint-ledger movement. Direct transfer supports only a
  single checked transfer between already existing accounts with exact
  payer/source signers, compute envelope and native fee accounting.
  Treasury delivery packets use the existing delivery-cost verifier and
  all ten-token transfers must reconcile. Unknown holder-affecting movement
  blocks the entire review, not just that holder.
- Reverse-direction, exact-input DBC/DAMM sale layouts have been added to
  the shared narrow swap decoder **as synthetic fixtures only**. The token
  debit, minimum output, quote-vault movement, temporary wrapped SOL
  creation/close, event envelope and every native balance delta reconcile
  for those synthetic layouts. No finalized sale receipt exists in the
  supplied test bundle. The real read-only holder review deliberately
  rejects this unproven sale layout; fixture-only rehearsals may exercise it.
  No production path has been added.
- Duplicate, unordered or regressed observations, unsupported classifications,
  overdrawn balances and closing mismatches are blocked. The pure lot replay
  assumes its inputs are classified by the raw wrapper and independently
  complete history is still required. The tracked owner cohort is explicitly
  supplied; it is not a discovery result.

## Verification

`auditFixedHolderLots` is a local-only optional consistency audit against the
existing fixed receipt manifest. Historical source receipts and the detailed
operator-export-derived results must remain private; this document does not
publish those results. Unit tests use synthetic receipts and data, including
raw buy-to-sale fixture replay, FIFO with gifts, same-owner movement, time
boundaries, replay protection and exact closing balance checks. No real
eligible trader, mature holding period, current balance or payout right is
inferred by this module.

Run `node --test *.test.mjs planner/*.test.mjs`. Independent complete
holder/account index evidence, real finalized sales and additional
transfer/account lifecycle layouts, reliable time-aligned snapshots, actual
trader discovery, authenticated receipt sourcing, secure execution and
independent review remain launch gates. Original website and Railway worker
are unchanged.
