# HERD production read-only public feed (v1)
Status: frontend and transport validated with fixtures only; not a live settlement engine. The current deployed Railway supervisor runs devnet/discovery; no production mint, pool, or finalized ledger API is deployed. Never fill the production read model from test data.

The website expects two authenticated HTTPS GET endpoints, /public/v1/analytics and /public/v1/wallet?address=PUBLIC_SOLANA_ADDRESS. Site secrets/variables: HERD_PUBLIC_FEED_URL (origin only), HERD_PUBLIC_FEED_TOKEN (random high-entropy shared secret), HERD_PUBLIC_MINT and HERD_PUBLIC_POOL (verified official mainnet addresses). The token stays server-side; never put it in JS, GitHub or URLs.

Production engine integration: after the settlement worker reconciles finalized on-chain records, atomically publish an allowlisted read model to its persistent store. The included read-only server adapter accepts two reader functions, or files analytics.json and wallets/<public address>.json in HERD_PUBLIC_READ_MODEL_DIR. Prefer indexed per-wallet database reads for high scale; files are a reference adapter only. No signing or wallet credentials are required. Only a public HTTPS route to this authenticated read-only handler may be exposed, never an execution/signer endpoint. Configure the same verified mint and pool and token on the backend and site. The current devnet worker intentionally refuses to start this adapter.

Envelope fields: schemaVersion=1, network="mainnet-beta", commitment="finalized", mint, pool, slot (integer >0), updatedAt (Unix ms, no older than 20 minutes). The publisher must determine these from its reconciliation output, not blindly stamp them on arbitrary data. A migration changes the official pool: verify the new pool and update both configurations before displaying its data; preserve historical records with reconciled lineage.

Analytics metrics: walletsReached, convertedBuyers, conversionRate (fraction or null before eligible denominator), retention24h (fraction or null), averageHoldMs (number or null), paidLamports, roundPot, walletsEarning, volumeLamports (last 24h), nextRoundAt (actual next scheduled boundary ms or null). Arrays rounds (number,time,paidLamports,wallets), activity (time,signature,kind,lamports or null,tokens or null), leaderboard (wallet,power,share,rank), groups (tier A-D,airdropped,bought,holding,score fraction or null). Rounds newest first. All histories and lists bounded to latest/top 100. Treasury keys: claimedLamports, buybacks, spentLamports, airdroppedTokens, acquisitionLamports, vaultLamports, owedLamports, pendingLamports, reserveLamports, carryLamports. History lists receipts (time,signature,lamports,acquisitionLamports,rewardLamports,round or null), buybacks (time,signature,lamports,tokens), airdrops (time,signature,wallet,tokens), payouts (time,signature,round,wallet,lamports), ledger (activity shape). Activity kinds: fee, buyback, airdrop, payout, delivery fee, reserve.

Wallet envelope also has address, records: balance, rank (named rank or null), power, earnedLamports, lots (time,signature,tokens,ageMs,rank,power), payouts (same shape as analytics history, only requested wallet). Lamports are nonnegative base-10 integer strings, token amounts and power decimal strings. All timestamps Unix ms, public wallets and signatures base58. Counts actual finalized counts, conversion and weight shares fractions. Unknown data must not be reported as zero. Incomplete snapshots are rejected; no test feed or simulation is public.

Mainnet acceptance gate:
1. Deploy read-only publication from the actual production settlement ledger and verify network genesis, mint, pool relationship, fee routing, and finalized receipt classification; do not publish any devnet records.
2. Reconcile at least one actual finalized fee receipt, buyback, airdrop, qualifying purchase and holder payout against signatures and balances. Verify dedupe, holding lot ages, eligible share, 15-minute cadence and exact treasury accounting.
3. Configure both sides with verified addresses and server-only shared secret, expose only read-only endpoint. Confirm the site refuses stale/malformed/wrong-network/wrong-mint or mismatched-wallet responses, handles outages, and clears stale numbers.
4. Verify home, treasury, dashboard, chart, countdown, ranking, retention, conversion, record links and wallet history against the real ledger, including empty states and multiple unique wallets. Run a concurrency/rate-limit check suitable for launch; do not assume 100k-wallet capacity.
5. Production transaction enablement, custody/security review, and launch authorization are separate. Nothing in this adapter approves or broadcasts transactions.

## Devnet development branch: historical tracker rehearsal

The production contract is carried here for review only. Do not start or deploy the production server from this branch. `planner/devnet-read-model.mjs` reconstructs the private original 15-receipt analytics campaign from the pinned 25-receipt operator export, reconciles actual claims, a buyback, a 10-token airdrop, two payment batches, and observed holder lots. The second isolated signer campaign is deliberately excluded. These are historical observations (including sponsored test purchases), not independently authenticated ledger history, genuine trader eligibility, or a current wallet balance. The projection deliberately has no fresh publication timestamp, cannot be accepted by the production contract, and does not produce any public feed files. Incomplete current, 24-hour, ranking, eligibility, group, round, and treasury accounting fields remain null. The observed historical conversion is a test-recipient conversion, not a live conversion metric. The original fee allocations are preserved in the historical comparison; the new launch policy is not applied retroactively.

Run the full suite with the operator-supplied export held outside the repository:

```sh
HERD_PRIVATE_FIXED_EXPORT=/private/path/herd-devnet-receipts.json node --test *.test.mjs planner/*.test.mjs ops/*.test.mjs
```

The transport rejects backwards slot/time within one process and conflicting analytics content for the same version; duplicate claim/buyback identities, duplicate wallet+signature drop/payout identities, duplicate leaderboard wallets and duplicate round IDs are rejected. Aggregate multiple movements for the same identity before publication. A multi-recipient packet may share a signature across different wallets. The slot/time watermark is process-local, applies to both endpoints, and is not a durable rollback checkpoint or proof of finality. Production still needs atomic generation publication, durable reconciliation checkpoints, a bounded indexed storage adapter, end-to-end site validation with the verified mainnet ledger, and production-like concurrency/load testing. The private rehearsal's bounded pagination was exercised on 50,000 synthetic rows; a local authenticated HTTP fixture accepted 32 simultaneous requests. Neither is a production capacity claim.

## Continuous private devnet projection checkpoint

`planner/continuous-devnet-read-model.mjs` now consumes the *same* two
durably read and reconciled mixed/holder journal snapshots through
`readAlignedObservationEvidence`. It requires both scopes and the closing
watermark, inventory, overlapping receipt digests and shared index heads to
agree. A partially advanced pair cannot publish a view. It projects observed
fee claims, buybacks, delivery amount/cost, payment batches and wallet-specific
receipts, plus the bounded observed holder balance/lot data. External custody
credits have a separate history; they are never claim revenue. Counts,
amounts and conversions refer only to observations since the reviewed opening
checkpoint (only later self-funded buys count toward observed conversion).
Unknown lifetime, 24-hour, eligible, entitlement, rank, power and allocation
fields stay null. No historical fee split is silently changed, and no
production/current publication timestamp is generated.

Use a separate private directory (0700) and explicit
`initializeDevnetReadModel(dir,{mixedDir,holderDir,network:'devnet',
mode:'read-only',campaign})` once, then `advanceDevnetReadModel` and
`readDevnetReadModel` with the identical scope. The atomic, fsynced
checkpoint pins both journal opening/head checksums and record indices,
the observed slot/time and a digest of the normalized projection, **not**
raw RPC bodies. Advancing requires both previous journal heads still occur
at the same lineage indices. Regressed or forked journals, changed scope,
conflicting same-slot data, stale publication, interrupted writes, busy
locks and corrupt checkpoints fail closed. No-op replay preserves bytes.
Reads reconstruct from the validated journals, compare the saved checkpoint
and give a private immutable-generation model with bounded 100-row pages,
generation digest and per-wallet histories. A missing/unknown wallet has
no invented zero balance. This deliberately does not serve HTTP or write the
production read-model directory; it refuses all non-devnet scope.

The durable high-water mark assumes a private single-writer directory and
retention of the checkpoint. A privileged party capable of rolling back
all files together is outside this local checksum mechanism; an independent
durable checkpoint and authenticated finality are still needed for
production. No automatic pruning or checkpoint reset. The projection is
bounded at 100,000 normalized history rows (under the existing 32 MiB /
10,000-observation journal bounds), not a promise of 100k production-wallet
throughput. Tests exercise two consecutive fixture windows, replay,
catch-up, partial failure, rollback, fork, tampered checkpoint, wrong
network, delivery and payout totals, transaction links, recipient isolation,
and non-revenue custody proof. The prior real fixed receipt projection
remains a distinct historical test; this new continuous path has not been
validated with complete actual paired finality evidence.

### Private indexed devnet rehearsal

The separate review branch `mainnet-generation-store` at
`0f85f631f7ccf96fb81aa88cd4e5a5a909f49999` uses atomic SQLite replacement
and indexed wallet lookups, but requires a trusted finalized projection.
On this development branch, `planner/indexed-devnet-read-model.mjs` rehearses
that storage boundary with the existing paired mixed/holder journal replay.
It has no mainnet scope, arbitrary JSON publisher, HTTP entrypoint or signer.

- Create an isolated 0700 non-symlink directory and a new 0600 SQLite file
  using `initializeIndexedDevnetModel(file, scope)`. Scope pins devnet,
  read-only mode, campaign, mint and the two pool addresses.
- `advanceIndexedDevnetModel(file, scope, input)` takes the same paired
  journal directories/scope as the continuous private read model. It
  reconstructs and reconciles both journals, independently checks that
  both stored lineage heads are ancestors of the new pair, and commits the
  view watermark, analytics, indexed wallet summaries and ordered histories
  in one SQL transaction. Same-generation replay is a no-op. Conflicts,
  source rollback, fork, partial journal advance or injected write failure
  do not publish an updated view.
- `indexedDevnetReaders(file, scope)` opens read-only, returns the explicit
  private devnet envelope, and uses bounded indexed pages. Carry the returned
  `viewDigest` on subsequent pages; if it changes, restart pagination.
  Missing/invalid records fail closed where integrity checks apply. Call
  `close()` when finished. Digests detect incidental corruption, not a
  hostile actor who can rewrite the complete database/checkpoint.
- All observed values stay separate from global totals, verified eligibility,
  rankings, spendable balances and production tracker data. No candidate list,
  raw transaction body, RPC URL or signing material is copied to this model.
  No fresh timestamp is fabricated. The production publisher still rejects
  this envelope, even if a timestamp is supplied.

The paired test exercises synthetic claims, delivery and reward records,
dual lineage rollback/fork, mid-write failure, reopen, page generation changes,
scope isolation and read integrity. The archive integration uses two actual
operator-exported devnet receipt payloads (7,920,000 lamports claimed and
100,000 lamports buyback input), with explicitly synthetic anchors, snapshot,
history and clock. This is not an independently authenticated end-to-end
live ledger or authorization to publish on mainnet. The separate production
store still requires trusted finalized history/lineage, actual deployed mint
and pool, approved private ledger wiring, independent review and a separate
production activation decision.

#### Independent indexed checkpoint audit

The production review candidate `mainnet-generation-store` at
`6b775326e03f282d07d193ed44a18b3d5f441f38` adds an offline expected-checkpoint
audit. Its production expected checkpoint must originate from a separately
retained authenticated finalized settlement ledger, **never from the indexed
database being audited**. Until that trusted ledger exists, this is not a
production integrity or activation gate that has passed.

The isolated devnet implementation now supports the equivalent contract:

1. `deriveIndexedDevnetExpectedCheckpoint(scope, pairedInput)` independently
   replays the paired source journals, and commits the exact metadata,
   analytics, sorted wallet summaries and all ordered histories with framed
   SHA-256; binds both source lineage endpoints, slot, campaign, mint, pools,
   counts and observation clock. There is no indexed DB input.
2. Retain the resulting small checkpoint in a private, separately controlled
   store. Never replace it based on the database's current watermark. On a
   subsequent journal advance, independently verify the monotonic paired
   checkpoint and retain the newer expected digest. The existing private
   continuous checkpoint supplies the lineage checks; this additional content
   commitment is not proof of RPC authenticity.
3. `auditIndexedDevnetGeneration(file, scope, expected)` opens the database
   read-only and compares every row, row checksum, row count, scope and
   complete generation commitment in a single transaction. An older restored
   DB, a fork, a missing or added row, or a modified row with a recomputed
   row checksum cannot match the retained expected commitment.
4. The writer now also verifies the full projection before committing a new
   generation and checks every row on same-slot replay. Failed readback or
   silent write corruption rolls back without advancing the generation.
   Fast readers still check per-row integrity and generation stamps; the full
   offline independent audit is separate and must not be inferred from a
   successful fast lookup.

Tests exercise independently derived checkpoints before any DB generation,
retained checkpoint read after reopening, prior generation restoration,
same-slot fork, recomputed history checksum, missing wallet, added history,
silent write corruption and actual archived claim/buyback receipt payloads
with explicitly synthetic opening/history/clock evidence. No production
publishing, network call, signing or transaction submission is involved.

#### Checkpoint-bound private reader rehearsal

The separate production review branch at
`fad4e68ba84f0361b358c6390a1c60c9af6c391b` introduces independently
authenticated checkpoint verification with a separate witness, not a
transaction signer. The actual independent production checkpoint provider
and external security approval remain prerequisites.

The unsigned devnet equivalent `checkpointBoundDevnetReaders(file, scope,
expected)` requires the independently retained expected checkpoint. It
fully audits the database before opening, retains private commitments for
each wallet and history row, and validates the generation header and served
rows in the same SQL snapshot on each read. It rejects absent or added
wallets that contradict the audited set, substituted row contents, and a
changed generation. It does not silently adopt a newer database: explicitly
reopen with a newer independently reconciled retained checkpoint. Missing
or invalid expected checkpoints fail closed. Fast unbound readers remain
internal diagnostic tools only.

This is an archived, local, unsigned rehearsal; no witness signing,
live freshness, network route, or production authentication is provided.
The retained checkpoint is trusted input, not proof of Solana finality or
an independent security assessment. The paired test covers checkpoint
scope, generation replacement, restored snapshots and selected row
integrity after opening. The archive integration uses actual historical
claim and purchase payloads with synthetic opening and account history.
An authenticated latest production checkpoint and approval are required
before connecting any public feed.

### Private loopback devnet archive transport

`ops/private-devnet-archive.mjs` is an isolated rehearsal of authenticated
tracker reads, **not** a production publisher or a live devnet service.
`startPrivateDevnetArchive({file, scope, expected, token, port: 0})` opens the
private indexed DB read-only, audits it against the separately retained
checkpoint and binds only to IPv4 loopback. It has no command-line startup,
environment-variable configuration, Railway integration, signing, or RPC.
The caller explicitly supplies a separate local bearer token (32–256 printable
non-space characters); it is never returned in the URL or logged. Close the
returned handle after the local rehearsal. Do not forward/proxy this port,
use the production public-feed token, or connect it to the public Site.

Only four GET paths exist under `/private/devnet/v1/archive/`:
`analytics`, `wallet`, `history`, and `wallet-history`.
Every request requires the reviewed `viewDigest` query value and bearer auth.
Wallet addresses must be canonical 32-byte keys; history pages additionally
require `kind` and accept a canonical `offset` and `limit` (1–100).
Unknown/duplicate query fields, cross-origin/proxy requests, non-loopback
hosts and production routes are rejected. No raw receipt export or candidate
inventory is loaded by the adapter. Responses are capped at 512,000 bytes
and marked no-store. The envelope repeats the exact checkpoint, scope and
observation time with `updatedAt: null`, `live: false`, false history/source
authentication and public-feed/transaction flags. Existing explorer links
are checked for canonical signed-receipt identifiers and the explicit
devnet cluster; unverified lots have no transaction link.

An old pinned server refuses a replacement generation rather than silently
updating its checkpoint. Reopen only after independent review of the new
generation. Historic observation time is never refreshed, so this cannot
satisfy a current public tracker freshness gate.

The integration test compares actual archived claim, buyback, delivery and
reward receipt payloads with the paired indexed read-model and local
authenticated tracker responses using synthetic account/snapshot/index
observations. It also checks scope, auth, pagination, transaction links,
old-generation rejection and 64 concurrent local lookups. The separate
40,497-wallet test constructs an entirely synthetic independent fixture
commitment, exercises bounded 100+5 row pagination, 64 distinct concurrent
lookups and rejection of rewritten rows and wrong-cluster links. This is
load/contract evidence, not 40,497 actual holders or an independently
authenticated settlement ledger. Production feed remains strictly separate.

### Settlement-progress-bound private index

A separate private indexed generation may bind its historical tracker
projection to the durable, independently pinned combined reservation witness.
Supply `combinedProgressStore: {directory, reviewInput, expectedPlanDigest,
expectedCurrentDigest}` alongside the paired journal input to
`deriveIndexedDevnetExpectedCheckpoint` and
`advanceCheckpointBoundDevnetModel`. The witness is freshly reviewed against
the exact projected receipt pair. The private analytics generation commits
to count-only matched receipts, the original retained native and inventory
ceilings and the progress plan/current/previous digests. It cannot transition
to an unguarded generation, switch cohorts or skip a progress link; the
normal independently retained prior and next indexed checkpoints remain
required. No reservation is released or retry authorized. Use a separate
private directory outside the source and progress journals; the archived
read-only endpoint remains loopback-only and devnet-labelled. Historical
receipt tests use actual signed transactions and synthetic index/opening
evidence, not authenticated complete chain history or live mainnet data.

For the stricter progress-bound index, initialize with the separate scope
`requireSettlementProgress: true`. It is persisted in the deployment scope,
so the legacy unpinned reader and legacy/unguarded writer cannot adopt a
progress-bound generation even with the same campaign/mint/pools. Version 2
of the independent indexed checkpoint includes the exact count-only
settlement progress stamp. All archive responses share that stamp.
Unprotected indices retain version 1. Older progress-bound rehearsal
indices are not auto-migrated: create a separate reviewed scope and pin.
