# Funded devnet buyback — blocked, not settled

Both restricted Turnkey users approved the identical scoped devnet buyback in two attempts. The signer blocked at the final pre-broadcast gate. Neither attempt broadcast; no mainnet signing enabled. Do not treat this as a funded swap proof.

| Attempt | Turnkey activity | Expired signature (not found on finalized devnet) |
| --- | --- | --- |
| 1 | 01a29580-e5a8-794a-9cf4-1282b45290b4 | 5byPuwfxwQ6bMEbNqrr5B8WAiyMebsJikHjzpq8oxWqRvCuuzveiokdrVpp3WPdMTQhFVm8wTDs6fTrVijE3WyFo |
| 2 | 01a29583-b6b6-7002-be24-a00c27711b94 | r1StRxjcgyvhDm4PtmmRzBrmNp9ca8uQFXJnvEQTEtczT6ecC9GajUPQb7syj6qaCK9TLyYRhvVst4LY3QEgamX |

Railway read-only diagnostic deployment f254291d-f7d5-498f-b3f0-1cb13e1291f9 verified both durable journals in reserved state with no recorded broadcast, exact completed dual approvals, expired blockhashes, signatures absent from devnet historical status and finalized transaction reads, live scope and unsigned simulation. Observed execution native balance 1,007,332,475 lamports; base inventory zero; wrapped account closed.

Airdrop allocation: 3,000,000 lamports. Proposed swap input 2,215,525, network fee 5,000, reserved delivery 759,475, residual 20,000. Holder reward allocation 3,600,000 protected. Minimum buyback output 2,880,788,002,206 atomic units. None spent in these attempts.

100 signer tests and 27 launch tests pass, including a read-only diagnostic mode guard. Both services' funded buyback modes disabled. Root cause of the earlier pre-broadcast failure is not established; do not bypass any safety check, repeat blind signing attempts, or represent devnet rehearsal or mainnet readiness as completed. Separate concurrent historical RPC workloads from settlement and instrument individual pre-broadcast checks before further attempts. A funded buyback receipt remains required before funded airdrop and reward validation.
