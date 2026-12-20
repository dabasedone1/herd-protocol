# Durable synthetic settlement journal

Explicitly initialized local fixture-only journal freezes each round/kind's planner input, quote and fee payer. Every append replays its full receipt list through the corresponding pure reward or airdrop verifier. Receipt identifiers cannot be reused across round/kind records; exact same-record replay is idempotent. Conflicting evidence, changed quote/obligation, backward observation times, invalid partial receipts, missing storage or checksums, and concurrent/stale locks stop. Writes are fsynced and atomically renamed on suitable local Linux filesystems. No receipt is treated as real settlement; no retry is authorized. A failed record remains halted.

The journal stores synthetic full snapshots, not a production datastore. Its unkeyed checksums do not prove authenticity or detect deleted/rolled-back whole histories. It cannot safely refresh a frozen quote, automatically release reservations, resolve uncertain state, or execute a transaction. Multi-replica durability, production backup/rollback protection, raw on-chain receipt attribution and accounting, operational approval and independent review remain required. Never initialize an already-used missing journal. Do not deploy this as a payment worker or feed live credentials into it.

Run: `node --test runner.test.mjs planner/*.test.mjs`.
