# Indexed finalized-generation store (review candidate)
This is a read-only publication boundary, not a settlement engine or launch authorization.
Requires Node 24 and a private persistent directory (0700 mode) owned by the service.
Initialize once with initializeGenerationStore(path, {network:'mainnet-beta', mint, pool}).
A trusted external finalized ledger reconciler must supply publishGeneration(path, scope,
{analytics, wallets, sourceCheckpoint}). The checkpoint is a SHA-256 correlation handle,
not evidence of on-chain finality. Inputs must already satisfy the public feed schema.
Rows are allowlisted, checked against the exact generation stamp, deduplicated and hashed.
A SQLite transaction commits all rows and analytics together or preserves the old view.
Readers use indexed address queries, a read transaction and per-row digest checks.
Older or conflicting generations are rejected across restarts; restoring the entire database
from an older snapshot is not detectable without an external trusted monotonic checkpoint.
Bounds: 100,000 wallet rows, 512,000 bytes per record, 256 MiB total payload.
The explicit startIndexedFeed entrypoint requires HERD_NETWORK=mainnet-beta,
HERD_PUBLIC_READ_MODEL_DB (absolute path), HERD_PUBLIC_MINT, HERD_PUBLIC_POOL,
HERD_PUBLIC_FEED_TOKEN and a valid PORT or HERD_PUBLIC_FEED_PORT.
It only listens; nothing invokes it automatically. It must be served behind the private
authenticated transport and independently reviewed. Missing or stale data fails closed.
Do not publish synthetic data to production. The real finalized reconciler, receipt verification,
service authentication, external checkpoint, real deployment parameters and review are
separate outstanding work. Test fixtures do not represent actual wallet inventory or payments.
Run: node --test ops/finalized-generation-store.test.mjs ops/public-feed-server.test.mjs
