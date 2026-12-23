# Durable devnet trader observations

The discovery index uses Node 24's built-in SQLite. Initialize a private file in a private directory with explicitly pinned sources and initial reviewed finalized checkpoints. Do not commit the database or WAL. The configuration (including initial scope and anchors) is fingerprinted. A bounded source window advances its cursor and inserts deduplicated observations atomically. Same-signature cross-source observations must agree on wallet, slot, block time and position; exact window replays are no-ops and conflicting windows fail closed. Each ranking reads a consistent database snapshot. The data is retained for audit; ranking is limited to the last 90 days and fails above its explicit 200,000-wallet query bound. Retention/pruning, backup, migrations and multi-worker deployment are not implemented.

## Evidence limits

Only pinned six-decimal Meteora DBC and DAMM exact-input buy layouts already checked by the narrow transaction parser are supported. Each source requires the pool and both vault anchors, cross-index membership, finalized block ordering and reconciled transfer/fee/rent/owner data from the provided read RPC. Sponsored purchases, treasury purchases, failed transactions and expired observations do not enter the index. Any unsupported successful activity (including unverified sale layouts, claims and other programs), missing anchor/index evidence, or late receipt blocks that entire proposed window without committing its cursor. The scanner does not discover new pools or cover all Solana venues. Pinned scope, timestamps and RPC data are caller-supplied; integrity/coverage, meme-coin classification and identity/bot screening are not independently proven.

The ranking emits **observations only**, not eligible recipients. No live list, real allocation, signing or funds movement is authorized. Separate verification of live pool coverage, independently authenticated history, actual balance/holdings, bot/opt-out screening, exclusion journal integration and an independent review are required. In particular, a partial or stale source window is not proof of completeness. No new RPC calls are made by the synthetic test suite.

## Local fixture checks

The SQLite test exercises 60,000 synthetic wallet records across two overlapping source histories (120,000 source observations), reopening the database for each operation. It checks transaction deduplication, deterministic ranking, 90-day expiry, atomic conflict rollback, replay, and fixture-only screening. The existing adaptive planner limits a candidate prefix to 5,000, prioritizes held inventory, reserves the delivery fees first, and requests only the exact shortfall if needed. The fixture preview does not reserve or deliver anything. Raw DBC fixture tests exercise the same read-only scanner with mocked finalized RPC responses, including a blocked unknown activity window. All results remain zero-transaction previews; these are not live throughput or payment tests.

Run locally with Node 24: `node --test *.test.mjs planner/*.test.mjs`.

### Independent durable index commitments (development only)

`deriveDiscoveryIndexCheckpoint(path, scope)` streams a digest of the
configuration, every source anchor/checkpoint, bounded contiguous window
lineage, deduplicated receipt attribution (including slot and position), and
every source membership edge. It returns counts and a digest, not wallets or
raw evidence. The v1 index does not retain historical RPC windows, so this
commitment is not independent receipt authentication or a complete history.
The audit has explicit bounds of 2 million trades, 2 million links and
200,000 windows; do not truncate observations to fit these limits.

Retain the commitment separately and supply it as `expectedCheckpoint` to
`readDiscoveryRanking`: the entire audit and ranking use one SQLite read
transaction. For the isolated review writer, use
`refreshCheckpointBoundDevnetDiscovery(path, scope, sourceId, options,
{prior,next})`. Independently retain the exact prior and reviewed next
commitments (e.g. derive the latter from a disposable witness index using
reviewed read-only evidence). The prior is verified before any RPC, and
both commitments are checked within the atomic write transaction. A wrong
next rolls back all trades, source links and cursor changes. A stale prior
cannot inherit or silently overwrite a newer generation. The fixture-only
equivalent tests exact replay using the already-committed pin as both prior
and next. Never derive the expected next from the written destination.

The private funded candidate sequence now requires
`input.expectedDiscoveryCheckpoint` as well as the exact retained selection
digest. The pin is verified before any wallet RPC and during repeated
selection audits; a modified receipt position that leaves the ranking
unchanged still blocks. With zero acquisition coverage no wallet reads are
performed and the discovery pin is not evaluated. The tests use 60,000
synthetic wallets (120,000 source memberships), an isolated synthetic
discovery witness and archived actual claim/buyback receipts. No new
independent live trader evidence or authorization is established.

### Opt-in strict signed-message discovery

Set `requireSignedMessages: true` on a new read-only discovery configuration.
The new private schema 2 binds each admitted transaction to its independently
reconstructed existing signed-message digest and includes a digest of all
reviewed signed receipts in the window fingerprint, even if all are excluded.
Both persisted source scope and transcript replay retain the mode; a legacy
opening cannot be substituted. The full-index commitment includes the signed
message digest of each indexed trade; cross-source attribution must agree on
it, and strict ranking re-audits the index. No automatic migration or
retroactive upgrade of schema 1 is attempted.

The fixed archive includes sponsored DAMM purchases, not independently
self-funded trader discoveries. Its strict replay verifies their existing
message bytes and excludes both from the ranking using fixture RPC index and
account responses. A separate synthetic positive storage test checks digest
conflicts, checkpoint rollback and cross-source deduplication; it is not a
verified signed self-funded trade. Signed bytes do not prove RPC metadata,
current identity, completeness or independent finality. No eligibility or
transaction permission results.
