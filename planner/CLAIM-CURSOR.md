# Durable read-only claim cursor (devnet development branch)

This component connects the existing finalized receipt collector to a narrow
claim reconciliation journal. Explicit, operator-reviewed starting signatures
and slots are required for each pinned pool, quote vault and non-signing
treasury. There is no inferred starting history, automatic creation of missing
state, signer, payment intent, spendable balance or submission. The fixed
Railway dry-run runner is unchanged.

## Flow and failure behavior

- Pin a finalized watermark after checking the devnet genesis; paginate every
  configured address to its exact prior anchor, deduplicate signatures, fetch
  finalized transactions, and verify block membership/order/time.
- Match exactly one configured DBC/DAMM scope and its known claim instruction.
  Check the native settlement, separating actual fee credit from wrapped-SOL
  account funding. Reject unrelated outer instructions, unrecognized CPI,
  base-token movement, missing cross-anchor evidence, failed receipts, replay,
  and late-indexed history at/below the committed watermark. Only the observed
  DBC event envelope is recognized; the event payload is not semantically
  decoded. Unsupported DAMM event variants fail closed.
- Commit the proposed anchors and watermark together only after all receipts
  reconcile and the candidate checksum chain has been replayed. Exclusive
  process lock, atomic replacement and file/directory sync prevent overlapping
  scans. Stale locks or incomplete temporary files require operator review;
  no automatic reset/repair. The checksum chain detects accidental corruption;
  it is not an authenticated audit log against a privileged writer.
- Journal records contain normalized receipt digests and evidence, not full
  RPC bodies. In all states, `spendableLamports: "0"`,
  `completeHistoryVerified: false`, `programEntitlementVerified: false`,
  and `transactionsSent: 0`. Failed or unknown activity leaves the previously
  committed state untouched. Do not treat these observations as fee allocations.

`read-only-rpc.mjs` provides a bounded Node 24 HTTPS adapter for the supported
devnet Helius and public Solana endpoints. It allows only the five collection
methods, validates response IDs, rejects redirects, limits request count/body
size/time, preserves large integer lexemes, sanitizes errors and does not retry
failed operations. The adapter accepts a trusted injected transport for tests.
It is not a proof that an RPC provider has complete or authentic history.

## Verification and remaining gates

Run `node --test runner.test.mjs planner/*.test.mjs`. The continuous scan,
pagination, cursor/lock/failure tests and HTTP integration use synthetic
fixtures, not live traffic. The two fixed historical signer DBC claim
receipts from the operator-supplied 25-receipt export were separately checked
against the stricter envelope and native settlement at development time:
5,280,000 and 2,642,640 fee lamports, with 754,475 account-funding lamports
excluded on each. The fixed receipt auditor's response-string digest was
`dcf6bc94b32a11a83b8612d06711feed1813f08446f181db20c6f76d129fed41`.
This is not the SHA-256 of the surrounding JSON file. No raw export is included. The export does not contain finalized block order;
the envelope checks do not prove an actual continuous scan, independently
authenticated RPC results, complete account history or claim entitlement.

**Not a general pool indexer.** Swaps, non-claim treasury movements,
migrations, deliveries, rewards and other unsupported activity block this
cursor. Before recurring payment orchestration may rely on history, broader
receipt decoding, actual independently sourced anchored scans, holder/token
account history, independent entitlement and inventory/quote checks, durable
reservation reconciliation, operator approval and external security review
are still required. No deployment or change to the existing devnet limits.
