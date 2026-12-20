# Turnkey fee-authority funded devnet test

Status: pool funded, settlement routes drafted, not authorized for signing.
Network: Solana devnet genesis EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG.
No mainnet broadcast, no mainnet readiness assertion. Private test payer and mint keys stay outside this repo.

- Config: APLvVFtamP6MBK3fkL7v5x56L81u3YvqNPJFpZVwGk9q
- Pool: BU35kGNR7oU9pWYpaHVprVHnqerWpm6vBxsfu9eTcMjY
- Test mint: 5z9sLQn77dKb9rcHXNBAMLBQoXGkfsxskjrg8Jv3822j
- Fee claimer: FdAch9AJ35ZkJ1EWRJxiwT5rJ6BpXSV6gp1HFLMeCneQ
- Config inspection: 330 bps, 100% permanent partner liquidity lock, Turnkey fee claimer. Test cap scaled to 0.3/1 SOL, not a production configuration.

## Actual finalized setup signatures

- Config: 5waAonfax1Q9euMzMYGJy6NpeAy8fjQBa8cQHBF96zFcn3GRx2AdWKXbyN1UxnhCJQnQjyRqTRBQkcBpvJY6uJK3
- Pool: 5Qvh4R4Ba1H8ZNJEqrbQZ4W4vzdZnZJKjPbs1GaYU1bCvYH3iFo6szzevZX1sG6iocg4z5NMcg5H9ziJNP6fNY4t
- Execution token accounts: 4e1GPyxVYkznDEFVtqkTWygBMEpqara4a3wTfBeHFXJENfG5D7FNKLWmPvrgGWu2RKt27K6twpR8B5LiMuB8fdV6
- Isolated buyer 0.25 devnet SOL: 2jFcYxyZHt9g7qiaQbFHigjxeRRBLFMGr5FAGgZefwETbEtpiJwbUXt3TfqYuiRvUMKHkRoZZuc9kDSxUGprEDai

All four reconciled without resubmission on rerun. Test payer debit 270,685,350 lamports, leaving 1,788,516,918 lamports. Observed partner quote fees 6,600,000 lamports; base fees zero.

## Draft routes (not signed or broadcast)

- Claim at most 6,600,000 lamports; unwrap the canonical execution WSOL account.
- Net partner fee allocation: 3,000,000 lamports to buybacks/delivery; 3,600,000 to rewards.
- Observed ATA rent 754,475 lamports. Buyback input 2,215,525 lamports; quoted minimum 2,880,788,002,206 atomic tokens. Quote must be refreshed and reviewed.
- Deliver 10 test tokens (10,000,000 atomic) into the test recipient ATA.
- Reward 3,595,000 lamports to isolated test buyer, with 5,000 reserved for transaction fee, subject to independently verified 15-minute holding age and balance/history.
- Policy drafts require exact account order, instruction data and both distinct service identities. Turnkey parser acceptance and policy installation not yet verified. Transaction policy cannot independently pin a Solana cluster. Root approval, devnet genesis checks, restricted run window, durable journal, dual independent verification and policy removal after testing are required.
- No production policies, authorization, launch or settlement enabled.
