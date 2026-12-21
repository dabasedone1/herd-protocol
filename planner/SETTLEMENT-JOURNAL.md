# Durable synthetic settlement journal

Explicitly initialized local fixture-only journal freezes each round/kind's planner input, quote and fee payer. Every append replays its full receipt list through the corresponding pure reward or airdrop verifier. Receipt identifiers cannot be reused across round/kind records; exact same-record replay is idempotent. Conflicting evidence, changed quote/obligation, backward observation times, invalid partial receipts, missing storage or checksums, and concurrent/stale locks stop. Writes are fsynced and atomically renamed on suitable local Linux filesystems. No receipt is treated as real settlement; no retry is authorized. A failed record remains halted.

The journal stores synthetic full snapshots, not a production datastore. Its unkeyed checksums do not prove authenticity or detect deleted/rolled-back whole histories. It cannot safely refresh a frozen quote, automatically release reservations, resolve uncertain state, or execute a transaction. Multi-replica durability, production backup/rollback protection, raw on-chain receipt attribution and accounting, operational approval and independent review remain required. Never initialize an already-used missing journal. Do not deploy this as a payment worker or feed live credentials into it.

Run: `node --test runner.test.mjs planner/*.test.mjs`.

## Read-only admission of actual reserved settlement observations

`reserved-settlement-review.mjs` composes the existing strict parsed
reward/delivery receipt review with verification of already-existing signed
message bytes and a separately pinned reservation manifest. Its scope is
the fixed HERDTEST treasury, mint and inventory source; it does not accept
a caller-selected mainnet scope. Each reservation binds one known signature,
exact recipient/payment pairs, execution window, and fee/rent ceilings.
Historical receipt signatures and prior delivered-wallet exclusions must be
explicitly retained; duplicate reservation IDs, signatures, delivery
recipients or rewards within the bounded review window are rejected.

Four independently supplied budgets cover reward principal, reward network
fees, airdrop rent plus network fees, and 10-token recipient inventory. No
budget can be substituted for another. Observations must match the reserved
signature, finalized reported status, slot, signed message and successful
parsed receipt, in monotonic chain order. The complete manifest commitment
must be obtained and retained separately from both the receipt data and
any mutable journal. The output summarizes observed accounting and preserves
the full reservation even for a fully matched review. Missing receipts retain
their reservation; failed, uncertain, conflicting, reordered or late
observations reject rather than authorize release or retry.

The regression covers already-existing actual historical analytics delivery
and reward receipts when the operator export is available, plus negative
mutations and synthetic budgets. It does not create or sign any message.
A valid existing signature authenticates the message bytes only, not
RPC metadata, finality, complete account history, custody, holder
entitlement or funding provenance. This is a local devnet review stage for
an eventual durable single-writer journal. It neither advances nor closes
an actual engine journal, enables mainnet, nor establishes a spendable
balance. Production integration requires separately authenticated finalized
evidence, independently reviewed reservations, atomic settlement admission
and the release/security review. No production engine or policy changes
are made by this module.
