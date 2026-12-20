# HERD custody and signing preflight (offline)
The hosted deployment remains devnet-only and transaction-disabled. Public custody addresses are configured separately; public addresses do not demonstrate wallet ownership, signer access, or transaction authority.

## Wallet-control proof
`planner/custody-proof.mjs` issues a role- and address-specific, random, ten-minute challenge with a human-readable domain and explicit non-transaction purpose, using private SQLite state. The operator signs exactly the UTF-8 message in their own wallet (not a transaction). The verifier accepts only a canonical base64 Ed25519 signature, validates it against the configured public address, and atomically consumes the nonce. An accepted proof indicates control of that key at the verification time only. No private keys, seed phrases or signer credentials belong in this component, the repository or discovery service. Run this only on an operator-controlled private system; use an authenticated integration to collect signatures. A proof does not enable signing or confer ownership/authority on a program account.

## Reward-message review
`planner/reward-signing-review.mjs` independently checks a restricted legacy Solana message against an expected recipient list, exact amounts, execution payer, recent blockhash value and fee/debit ceiling. Rejects extra accounts/instructions, other programs, versioned messages, treasury destinations, duplicate recipients, altered amounts and trailing bytes. Verified against SDK-generated unsigned messages of 1, 5 and 20 synthetic recipients. Input expectations, quotes, blockhash freshness, aggregate daily caps, pool/holder evidence, eligibility, budget/reservations and settlement finality must be independently verified by the real production integration. Successful inspection explicitly never authorizes signing. This module has no signing or broadcast method. Buybacks and SPL token deliveries require their own separate instruction reviews.

## Remaining launch gates
- Choose operator-controlled policy-enforced remote signer; verify public key is correct and prove control. Keep treasury custody separate. Do not import secret keys into HERD or place them in Railway.
- Complete independently reviewed signing adapter and durable spend/receipt journal with replay-safe handling of ambiguous finality, operation caps and alerting.
- Validate actual mint, pool, position owner and fee-authority rights on mainnet; do not guess these identifiers.
- Complete recipient and holder-history coverage, opt-out and prior-delivery evidence, and signed devnet settlement integration with failure/restart testing.
- Independent security review and explicit launch authorization. Keep HERD_ENABLE_TRANSACTIONS=false until all gates are satisfied.
