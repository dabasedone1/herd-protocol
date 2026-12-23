# Durable positive delivery exclusions

A private SQLite index records observed delivery-only receipts per pinned devnet campaign, mint, treasury, source account and payer. It derives destination/owner pairs from the transaction instructions and post-token-balance rows, then uses the strict delivery-only receipt parser to reconcile every transfer, token delta, fee and account-creation rent. Signature, slot/time, status and signer-count consistency are checked. No raw receipt is persisted in the database, only the observation fingerprint and the recipient/source facts needed for conservative exclusions.

Use explicit initialization in a private directory. Each append is atomic, exact replays are idempotent (even via another evidence source), contradictions abort without partial writes, and a later separate delivery to the same wallet does not make it a new candidate. The read operation checks counts and exposes a revision over the observed receipts and delivery rows. It cannot prove the absence of deleted history or malicious database edits. No automatic reset, pruning, production replication, rollback protection or authority is provided.

The fixed-bundle importer requires the previously reviewed 25-receipt manifest and exact digest. It keeps both fixed test campaigns separate and stores only observations from that export; the raw file and database must stay private. The generic observation import requires a supplied finalized receipt with exact matching scope; it does not independently authenticate the RPC source. The fixtures deliberately use synthetic transaction identities. Positive exclusion evidence is useful even without complete history, but **no absence from the index proves that a wallet has never received tokens**.

The ranked wallet observation wrapper requires a HERDTEST delivery index as well as externally supplied exclusions (for example opt-outs and open reservations). The union is excluded before RPC reads. If the history revision changes during wallet observation, discard the result. This path still does not certify eligibility, complete previous delivery/opt-out/reservation coverage, live account history, identity or payment authority. No balance credit, transaction construction, signing or broadcast.

Use Node 24: `node --test *.test.mjs planner/*.test.mjs`. Tests cover atomic conflict rollback, malformed receipts, exact replay, overlapping delivery recipients, wrong scope, missing index, exclusion before account queries and a concurrent delivery append. The tests do not imply live throughput or actual production readiness.

### Paired transcript-derived exclusion transition (devnet review only)

The revision digest is now schema 2: it binds the entire scope, every receipt
fingerprint, signature, slot, time, provenance and recipient count, plus every
recipient/destination row. Scope-specific empty revisions differ. Unknown
receipt provenance, malformed rows and hard-linked files fail closed. No stored
row/schema migration or raw receipt rewrite is needed, but **v1 revision pins
are intentionally not accepted as v2 pins**. Reconstruct and separately retain
v2 commitments from reviewed receipt evidence, not from a destination being
audited. Do not reset or silently re-pin an existing index.

Use `derivePairedSequenceDeliveryWitness(proposal, windows, sequenceDigest,
priorWindowCount)` to replay the bounded paired transcript and build a
disposable exclusion index. It independently reparses only receipts admitted
as deliveries by both aligned journals, checks the exact raw transaction
digest, recipient/destination set, fee and rent against the paired observation,
and derives the prior and next commitments. The witness covers the transcript
prefix since the reviewed opening, **not earlier delivery history**. Any
pre-opening historical exclusion receipts must be separately retained and
included in independently reviewed full-index commitments; a prefix-only
witness is insufficient if the destination contains those earlier receipts.

Use `advancePairedSequenceDeliveryExclusions(file, proposal, windows,
{expectedSequenceDigest, prior, next})` with separate reviewed pins. It
replays the whole pinned sequence offline and atomically verifies the old
revision, appends exact receipt observations (idempotent for identical
receipts), and verifies the expected next revision before committing.
Wrong prior/next, inconsistent evidence and malformed receipts leave the
old observations untouched. For a no-new-delivery continuation or exact
replay, both commitments must equal the independently retained current pin.
Use the resulting reviewed v2 revision with reserved candidate funding
review; do not use a digest freshly read from the destination as a witness.

The private historical regression uses actual archive claim, buyback,
delivery and reward receipts with synthetic opening and RPC-window
responses. It verifies a missing exclusion blocking funding, a wrong
checkpoint rolling back, exact replay and metadata tamper rejection, and
subsequent reserved candidate funding review. It authenticates neither RPC
history nor earlier delivery completeness, and grants no eligibility,
reservation release or spending permission.

### Strict signed delivery lineage

A new read-only exclusion index may set `requireSignedMessages: true`. It
uses SQLite schema 2 and revision digest schema 3, retaining the verified
existing signed message digest and exact JSON receipt digest for each
delivery without retaining the receipt itself. The strict mode is part of
the scope fingerprint; legacy files are not migrated or silently upgraded.
The fixed archive import verifies the original signed message in this mode.

A strict paired transcript derives a strict exclusion witness automatically.
Exact coverage of each paired delivery requires both digests, its signature,
slot/time, and recipient/destination rows. Strict aligned candidate funding
requires the matching strict exclusion scope and independently retained
reservation and exclusion pins. Even supplying a recomputed revision for
an altered row will not pass exact paired coverage. A quiet strict window
produces no new delivery and retains the opening commitment. Replays, wrong
next commitments and malformed signed messages leave the previous state
unchanged. These checks do not prove earlier exclusion completeness or
independent RPC finality; they grant no eligibility or payment authority.

The archive rehearsal exercises an actual historical signed delivery and
a private synthetic candidate database, with fixture opening/index and
closing snapshots. No new delivery is executed.
