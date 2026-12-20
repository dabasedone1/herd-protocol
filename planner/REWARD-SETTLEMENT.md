# Synthetic SOL reward settlement

Reconciles exact recipient credits and the full principal debit from the planned treasury, with a distinct synthetic fee payer whose fee is bounded by the frozen quote. A finalized successful synthetic receipt must match all destinations and amounts; partial delivery, extra recipients, unknown or unfinalized data, wrong payer, mismatched fingerprints and cost discrepancies stop. A failed synthetic receipt may consume the bounded external fee but must report zero principal movement, leaving the entire reward liability outstanding and halted. A second signature for an already resolved/halted obligation stops. Identical receipt replay is a no-op.

The result is pure fixture reconciliation, not evidence of chain settlement. The source, fee payer, finality, recipient deltas and transaction effects are assertions rather than independently decoded and authenticated data. No signer, actual transaction, custody or retries are provided. Persistent cross-round reconciliation, rollback protection and independent security review are still required. No real funds, website or deployment changes.

Run: `node --test runner.test.mjs planner/*.test.mjs`.
