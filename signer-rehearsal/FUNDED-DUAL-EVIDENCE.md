# Funded dual-user Devnet evidence

Actual Turnkey automation and independent reviewer approved one fixed 1,000 lamport transfer on Solana devnet. No mainnet signing or broadcasting was enabled. The only installed policy is the fixed two-user test transfer, not the production settlement policy.

- Commit: `73796ec1c4dddc35c38327f850b99f24e0ebde0e`
- Activity: `01a2954c-709e-7560-9646-4949150b6fad`
- Message SHA-256: `4d4e3ab073b40ec9057e4069223f00eb437dfd155c9a159cc3b16235c2882402`
- Devnet finalized transaction: `2KDzpfJed2dKXZAaCy55GU6tBdjqiQXpkbWaRYDNnsbXMAXmoXoMnDvahKjN3F7XDktKvfC5rCA4pzwLziPi3WRh`
- Payout: 1,000 lamports; fee: 5,000 lamports.
- Signer deployment `c07651c3-0183-41b6-9403-4722e39e5b0f`: SUCCESS, `funded-dual-finalized`, `transactionsSent:1`.
- Reviewer deployment `bb09439b-6c3c-4d6d-8a62-965bfad68e95`: SUCCESS, `funded-dual-approval-verified`, same activity and message, `transactionsSent:0`.
- Signer redeployment `116abca5-2eb3-4a74-8623-1cc4ccebea9e`: SUCCESS, same finalized signature, `duplicatePrevented:true`, `transactionsSent:0`.

Both one-shot test modes were subsequently set to disabled. The production policy must be restricted to independently verified live pool, mint, fee authority and obligations. This test does not authorize mainnet funds, show production route approvals or prove a complete production settlement worker.
