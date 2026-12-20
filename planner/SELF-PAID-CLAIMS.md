# Pre/post-migration claim and historical reward observations

`inspectSelfPaidClaim` covers the narrow exact layout observed in the original
HERDTEST devnet campaign: DBC claim trading fee and DAMM v2 claim position
fee, with the treasury as the sole signer, fee payer and unwrap destination.
The scoped selector, account layout, claim vault transfer, token identities
(including the unchanged Token-2022 position NFT), event CPI length/prefix,
temporary wrapped SOL creation and close, compute fee instructions and
**every** native and token balance delta must agree. The gross quote vault
debit is distinguished from the transaction fee and the refunded wrapped SOL
account funding. The observed existing base ATA may be checked idempotently,
but unexpected base-account creation, another token credit, other instructions,
ambiguous metadata or a different fee payer are unsupported. This is not
general Meteora program validation, semantic event decoding, LP entitlement
verification, or evidence of current custody.

`auditFixedSelfPaidClaims` verified the supplied historical export digest
`dcf6bc94b32a11a83b8612d06711feed1813f08446f181db20c6f76d129fed41` against
the fixed manifest. Exactly two DBC and one DAMM claim receipts reconciled:
27,828,931 lamports gross claims, 19,200 lamports claim transaction fees,
27,809,731 lamports net increase attributable to those claim transactions.
The temporary wrapped account funding was refunded to its original payer.
The existing separate-payer isolated signer audit is unchanged.

`inspectSelfPaidReward` reconciles each original reward payment's exact
unique system transfers to the fixed beneficiary scope, transaction fee,
sole signer and every balance delta, without allowing token changes or
unclassified instructions. The fixed historical comparison groups claim
amounts between observed historical reward receipts:

| Observed claims (lamports) | Historical reward allocation (lamports) | Actual observed payouts (lamports) |
| ---: | ---: | ---: |
| 7,920,000 | 4,200,000 | 4,200,000 |
| 19,908,931 | 10,557,766 | 10,557,766 |

The aggregate historical 140/264 reward allocation matches both payouts,
14,757,766 lamports total. As expected, flooring claims individually would
yield a one-lamport lower value in the second group. This comparison retains
the historical allocation and does **not** change the new campaign's
144/264 rewards and 120/264 acquisition-and-delivery split. The observed
claim and reward transaction fees total 32,000 lamports. The residual
historical reserve of 389,651 lamports is an arithmetic comparison after
only those fees, **not** an available wallet balance; all other operations,
including airdrop delivery, are outside this comparison. The grouping is a
historical amount-consistency check, not proof of funding provenance, full
history, trader eligibility or holding age. No claim or payment is replayed.

`reviewDualPoolHistory` adds a bounded read-only scan for both pinned DBC and
DAMM self-paid claims and the existing buy decoders. It requires reviewed pool,
vault, treasury, DAMM position and position-NFT anchors and finalized block
order. Every referenced tracked address must independently index its receipt.
Failed, unknown, late or cross-index-missing evidence suppresses ALL candidate
cursor progress and fee observations. Migration operations, sells, unrelated
treasury transfers, arbitrary reward and delivery activity are not part of
this particular narrow scan and will block it rather than silently pass.
No candidate cursor is committed and no fee amounts are made spendable.

Unit tests use synthetic parsed receipts and mock RPC, not independently
authenticated real live chain data. The separate historical audit was run
against the operator's actual private export; neither that file nor any
raw export content is committed. The current Railway worker and website
remain unchanged. Before connecting a production payment planner, obtain
independently authenticated complete history, expanded classification,
current claim/position entitlement and holder evidence, live quotes,
an approved secure execution design and independent security review.
Run `node --test *.test.mjs planner/*.test.mjs`.
