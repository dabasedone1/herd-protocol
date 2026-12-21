# Independent expected-checkpoint audit
This review candidate reads the SQLite generation in a single read-only transaction
and recomputes its complete bounded content digest, including every wallet row.
Expected checkpoint must come from a separately authenticated and independently
retained settlement-ledger reconciliation service; it must not be copied from
the same database being examined. Required expected fields: network, mint, pool,
slot, updatedAt, walletCount, sourceCheckpoint, digest.
Call auditIndexedGeneration(path,scope,expected). It rejects missing prerequisites,
scope mismatch, stale/restored DB relative to the expected checkpoint, deleted rows,
modified content or inconsistent digests.
It checks consistency with the supplied expected checkpoint, not on-chain finality;
the caller must independently establish that the checkpoint is authentic and current.
This is an offline audit; no receipt classification, witness service, signatures,
RPC, transactions, or deployment are provided. A privileged actor controlling
both independent checkpoint and database remains outside this check. Actual
production feed activation must be gated on an authenticated source of current
checkpoint data and verified complete settlement history. Never generate
synthetic checkpoints to authorize deployment.
