# HERD devnet analytics worker

First independent backend milestone: a read-only 15-minute HERDTEST analytics runner, with no AI dependency, no transaction signing and no mainnet support. It monitors the fixed original devnet campaign, not arbitrary tokens or live production payouts.

## Railway setup
1. Deploy this GitHub repository as a single worker service; do not generate a public domain.
2. Attach a persistent volume mounted at /data. The worker uses Railway's provided RAILWAY_VOLUME_MOUNT_PATH.
3. Set service variables HERD_NETWORK=devnet, HERD_ENABLE_TRANSACTIONS=false and HERD_DEVNET_RPC_URL to your dedicated Helius DEVNET endpoint. Keep the endpoint secret in Railway, never commit credentials. The runner verifies the devnet genesis hash.
4. Set start command npm start if not automatically detected. Disable serverless sleeping when testing continuous execution. Use one replica and restart policy Never for the test; the runner halts on unknown activity, overlapping state lock, or RPC failure.
5. Confirm logs show the read-only worker started, 15 receipts reconciled, zero unclassified signatures and transactionsSent: 0. Observe at least two consecutive UTC quarter-hour boundaries. Snapshot is persisted on the mounted volume. To test restart deduplication, redeploy between boundaries.
6. For a stale lock after an interrupted worker, verify all instances are stopped, reconcile the saved snapshot and only then remove round.lock.

Run npm test before deploying. Local test: HERD_NETWORK=devnet HERD_DEVNET_RPC_URL=<your secret RPC> node runner.mjs --once. This is a read-only DEVNET test. Do not fund any wallet, enter a seed phrase, or configure mainnet.

The separately hosted Site retains its bounded, already finalized devnet signer experiment. This repository does not contain that signing key or a production transfer engine. Production signer custody, generalized indexing and migration-aware fee claims, recurring acquisition/reward execution, recipient policy, and security review remain separate deployment milestones.

## Mainnet rewards engine
The mainnet rewards engine runs as its own Railway service, separate from this read-only worker. Setup is in [mainnet/README.md](mainnet/README.md), step 5c.
