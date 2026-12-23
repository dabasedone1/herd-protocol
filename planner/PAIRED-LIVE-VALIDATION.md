# Fixed HERDTEST opening proposal and live read-only corroboration

The existing mixed settlement and holder observation cursors require a
reviewed opening reference. `deriveFixedPairedOpening` derives one from the
operator's **exact** 25-receipt export (the previously reviewed response-string
digest). It reuses the strict mint ledger for the original 15 receipts, checks
the known isolated funding transfer against the last original treasury
balance, pins the original DBC/DAMM routes and finds the last known receipt
for every inventory, mint, holder, pool, vault, treasury and position index.
It checks each token endpoint against its last known receipt. It does not
treat those endpoints, observed at different slots, as an authenticated
simultaneous snapshot or silently credit historical fees or purchase ages.

On the supplied export, the proposed opening slot is 534899132 (the already
completed isolated funding transfer); six mint accounts give ten mixed
indexes, seven holder indexes and six distinct historical anchor receipts.
The known treasury post-reward balance agrees exactly with the pre-funding
balance. The resulting reference is **not** live custody or complete history.
The raw export remains private and outside the repository. Known historical
receipts are not executed or credited again; all opening holder lots are
unaged.

## Collect and replay the missing live evidence

From the development branch with Node 24, using the private existing export:

```sh
node planner/validate-live-pair.mjs --check-opening "$HOME/Desktop/herd-devnet-receipts.json"
node planner/validate-live-pair.mjs --record "$HOME/Desktop/herd-devnet-receipts.json" "$HOME/Desktop/herd-paired-review.json"
node planner/validate-live-pair.mjs --replay "$HOME/Desktop/herd-devnet-receipts.json" "$HOME/Desktop/herd-paired-review.json"
```

The first command is offline and prints only aggregate reference counts.
The second uses public devnet RPC or a privately configured
`HERD_DEVNET_RPC_URL` pointing at the existing permitted HTTPS devnet RPC
provider; it never prints or stores the credentialed URL. It checks the
genesis and finalized slot, corroborates the six anchor receipts against
their chain-relevant parsed facts (exact fee/native/token units, signatures,
instructions, account keys and ordered inner instructions), and verifies
finalized block membership and time. Lossy token UI display values and JSON
property order do not participate in the comparison. Matching parsed facts
is not cryptographic signature verification or proof that the provider's
history is complete.

Then it creates **temporary, observation-only** paired journals, takes a
single finalized account snapshot, scans all anchored indexes through that
snapshot, and reconciles both durable cursors. No later reward or delivery
is pre-authorized; unsupported activity, missing anchors, changed cohort,
stale snapshot, mismatched balances or receipt details block release of a
joined result. A successful no-new-receipt window is distinguished from
positive new shared observations. The fresh closing block must be within
five minutes of the observation clock. The paired review is limited to the
known narrow, fixed devnet cohort, 1,500 total RPC calls, 32 MiB transcript,
and bounded history pages. No retry follows a failed request. Temporary
journals are deleted after the run; a completed evidence transcript is
created privately with mode 0600, without overwriting an existing file.

Replay requires the same original opening derived from the private export,
exact RPC methods/parameters/results, clocks, and summary. The transcript is
operator-supplied evidence, not independently authenticated. Do not publish
or commit it. A blocked result may be reviewed but never promoted to
eligibility. All outputs retain zero spendable amounts and zero transactions
sent. No signer, funds movement, production work, or deployment is included.

The new integration test uses a synthetic historical endpoint (two claims,
delivery, reward), then corroborates the synthetic anchors and checks a new
synthetic DBC claim in a fresh bounded paired window. It verifies exact replay,
rejects changed anchor facts/block membership, missing proofs, altered
transcripts, mismatched snapshots, and mainnet scope. The actual private
export passed the **offline** opening proposal on Dec 21, 2026; the fresh
RPC corroboration remains unrun in the restricted workspace (direct Solana/
Helius RPC network access is not available). Do not claim live validation
until a complete fresh evidence transcript can be collected and reviewed.

Run `node --test *.test.mjs planner/*.test.mjs` with Node 24.

## Separately identified external custody test receipt

On Dec 21, 2026 (UTC+8), the deployed read-only worker reported a fixed
signature as unclassified beginning at the 02:45 boundary. The independently
updated main branch's [classifier commit](https://github.com/dabasedone1/herd-protocol/commit/13103e6ab4500144266abda95461b1404b8e8f67)
identifies it as a 1,000-lamport devnet custody test transfer, paid by a
different source wallet (5,000 lamport network fee). Railway subsequently
reported successful dry-run boundaries at 03:00 and 03:15 with 15 known
campaign receipts, zero unclassified activity and zero transactions sent.
The receipt was not in the prior private 25-receipt export. The deployed
classifier and recovery logs are **report evidence**, not independently
retrieved raw receipt evidence. Do not repeat the transfer.

The development-only mixed cursor now checks this exact public signature
against finalized transaction/block evidence during a normal paired scan.
It requires the pinned test mint and treasury, exact three account flags and
the single System Program transfer, sole treasury index membership, no token
or inner instructions, and exact native deltas. No arbitrary new custody
signature or transfer can use this exception. The journal separately observes
the external treasury credit (1,000 lamports); it does not credit claim income,
treasury-paid fees, purchases, rewards, delivery, holder age or spendable
funds. The external fee is not the treasury's fee. Closing balance continuity
and the existing paired holder index checks still apply. Missing or changed
raw evidence, a conflicting settlement expectation or unexplained treasury
balance blocks advancement. The summary adds the separate
`externalCustodyCreditLamports` total only when observed, preserving the
previous no-proof summary format for recorded transcripts.

This version has synthetic end-to-end tests of the treasury-only receipt,
rejection of malformed/unknown receipts and replay, including exact balance
and inventory conservation and a rehashed but inconsistent journal record.
It does not independently verify the new live receipt or expand the original
export digest. The bounded live paired recording command above is still
needed; the new receipt must be collected in the history window, not inserted
into or used to replace the historical opening.

## Cryptographic signed-message check (offline, no new signatures)

`signed-message-audit.mjs` reconstructs the **existing signed message** bytes
from the operator's exact reviewed parsed receipts. It validates the legacy/v0
header, ordered static keys, recent blockhash and each outer instruction.
For the narrow parsed System transfer, idempotent associated-token creation,
legacy SPL sync/close/checked transfer layouts it reconstructs the compiled
data and account order; already-raw instructions retain their original
base58 bytes. It rejects unsupported layouts, lookup tables, duplicate keys,
noncanonical flags, malformed integers and over-limit packets. All existing
signatures are verified with Node's Ed25519 verification; no private keys
are loaded/generated and no transaction is signed or sent. Only counts and
the fixed export digest are printed. The reconstructed bytes are not returned
as transaction data.

Run privately from the development branch with Node 24:

```sh
node planner/signed-message-audit.mjs "$HOME/Desktop/herd-devnet-receipts.json"
```

Actual local result on Dec 21, 2026 (UTC+8), exact previously reviewed digest:
**25 of 25 existing signed messages verified, 40 valid signatures** in
24 v0 messages without lookup tables and one legacy message. Separate local
negative checks rejected all 50 deliberate changes to the existing
blockhash or first signature. The private export and copies of its raw
messages are not committed. Unit tests use an existing RFC 8032 verification
vector and synthetic malformed message shapes; no new signature is generated.

This establishes cryptographic validity of the reconstructed **signed inputs**
only. A signature does not attest to the RPC's execution status, fee,
token/native balances, inner instructions, program effects, slot/time, block
membership, chain finality or completeness. It does not establish identity,
current custody, eligibility or spendable funds. The existing strict
metadata/current-snapshot reconciliation and independent review are still
mandatory. Devnet scope is established by the fixed export and read-only RPC
checks, not by the message signature itself.

The fixed opening derivation now also runs this audit. A fixed live paired
recording verifies every fetched parsed message's signatures and rejects
a mismatched or unsupported message instead of accepting an asserted
signature string. The fixed live summary reports unique signed-message
and verified-signature counts while retaining all existing false
authentication/finality/completeness flags. Synthetic paired fixture
proposals are not permitted to enter this fixed campaign merely by changing
their campaign name; the fixed digest is required and invalid anchor signatures
stop before the account snapshot. An older fixed live transcript that lacks
the new signed-message summary fields will fail strict replay; obtain a new
read-only evidence recording if necessary. The positive live fresh-history
path is still unavailable in the restricted workspace; no new request to a
known blocked endpoint was made for this audit.

## Offline transcript-to-index rehearsal

The read-only transcript can now supply a private indexed devnet generation
without keeping the disposable paired journals or copying raw evidence into
the repository. Use the fixed private export to derive the opening proposal;
retain the transcript commitment and expected generation checkpoints outside
both the transcript and index stores. The transcript digest is SHA-256 over
the exact UTF-8 JSON.stringify serialization of its parsed object (property
order matters; outer file formatting does not). It is an integrity pin, not
proof of RPC provenance or completeness.

The programmatic two-phase API in `validate-live-pair.mjs` is:

1. `derivePairedTranscriptCheckpoint(proposal, transcript, expectedTranscriptDigest)`
   replays the exact read sequence, clocks, anchors and summary to propose
   an index checkpoint without reading or modifying the destination.
2. After review, initialize a private devnet index explicitly with
   `initializeIndexedDevnetModel` from `indexed-devnet-read-model.mjs` if
   it is new. Call `advancePairedTranscriptIndex(file, proposal, transcript,
   {expectedTranscriptDigest, prior, next})` with the externally retained
   prior (null only for an empty index) and reviewed next checkpoint.
   It replays again, rejects blocked or contradictory transcripts, and
   uses the audited atomic checkpoint-bound writer. Exact replay is
   idempotent; unrelated journal lineage is not an authorized advance.
   Use `checkpointBoundDevnetReaders` with the retained next commitment.

The callers must keep the private inputs and database outside the repository;
do not derive an expected checkpoint from the destination being audited.
This offline API does not contact RPC, authorize eligibility, create payout
intents, sign, send, publish a public feed or claim an independent review.
Historical archive tests exercise genuine signed anchor inputs in a synthetic
no-new-receipt closing window, alongside a fully synthetic new claim window.
Neither test window establishes fresh devnet finality, current balances or
complete holder history. A compatible independently corroborated continuing
source journal and separate checkpoint custody are still necessary for a
continuous trusted finalized feed.

### Multiple bounded windows without resetting history

A schema-1 initial transcript can now be extended by schema-2 continuation
windows, replaying the *same* original journal lineage in private temporary
directories. Unlike a single replacement capture, the prefix's journal heads
are retained, so an independently pinned prior index can be advanced.

- Retain the ordered transcript array and independent
  `pairedTranscriptSequenceDigest(windows)` commitment. The array is capped
  at 32 windows and 32 MiB **total**; each RPC window is capped at 1,500
  recorded reads. Each continuation binds the previous transcript's exact
  digest, original opening fingerprint, explicit expected settlement and
  account-expansion observation descriptors, RPC queries and clock samples.
- `recordPairedContinuation(proposal, windows, expectedSequenceDigest,
  {call, clock, expectedSettlements, expandedAccounts})` reconstructs the
  entire pinned prefix, then captures one strictly later finalized-watermark
  window via only the read-only adapter. The original opening is not
  replaced. Both cursors must reconcile before the next transcript is
  returned. A timeout, blocked receipt, missing index or partial advancement
  discards the disposable journals; the retained prefix remains intact.
- `derivePairedSequenceCheckpoint(proposal, windows, expectedSequenceDigest)`
  derives a proposed private index commitment without accessing the
  destination. With the independently retained prior and reviewed next
  checkpoints, `advancePairedSequenceIndex(file, proposal, windows,
  {expectedSequenceDigest, prior, next})` verifies the whole chain before
  using the atomic indexed writer. Restart with the same *committed* next
  as prior is idempotent; stale prior, rollback, missing or reordered windows,
  altered descriptors, unconsumed reads and competing transitions fail closed.
- The first window verifies the historical signed anchor messages. On the
  fixed campaign every newly fetched parsed transaction in later windows
  must also pass existing signed-message verification; signature counts in
  continuation summaries refer to that window only. Receipt and treasury
  totals, by contrast, are cumulative observations from the reviewed opening.
  Signed message verification is not independent RPC finality or history
  authentication.

The settlement descriptors are for observing already-existing receipts,
not permission to build, submit or retry a payment. Synthetic claim and
reward windows test cumulative accounting without double-counting; historical
signed-anchor inputs are tested through two synthetic quiet closing windows.
The harness has no production feed or signing path. At the explicit window
or byte bound, a separately reviewed continuation/archive strategy is required;
do not cut a new opening or discard evidence merely to resume processing.

## Reservation and staged candidate review from the same replay

The development-only API now reconstructs the pinned sequence for independent
reservation and candidate checks, without retaining or exporting either
temporary observation journal:

1. `derivePairedSequenceObservationPin(proposal, windows, sequenceDigest)`
   proposes the four-field pair commitment. Retain it separately, with the
   sequence digest; this is a replay witness, not authenticated RPC evidence.
2. `reviewReservedPairedSequence(proposal, windows, sequenceDigest,
   {reservation, expectedPair})` matches every reserved payment exactly against
   the reconstructed mixed and holder observations, using the separately
   pinned campaign descriptor and round checkpoints. Earlier observed
   payment/wallet exclusions and unresolved reservations remain binding.
3. `reviewStagedReservedPairedSequence(proposal, windows, sequenceDigest,
   input, transfer)` additionally invokes the staged candidate accounting
   review with the independently pinned transfer bytes, original CSV revision
   and exclusions, delivery exclusion revision and reviewed acquisition
   signatures. Supply the existing aligned funding input without journal
   paths or a callable RPC adapter. The replay creates and removes those
   paths internally. The review's freshness reference is the explicit
   `input.asOf`; it does not establish current live custody.

All outputs are private count/accounting reviews, with zero eligible recipients,
spendable amounts and sends, even when opening budgets are positive. The
reservation ceilings cannot manufacture claim or buyback credits. The staged
candidate database is never activated or modified, and the archive index
is not rewritten. A changed/stale checkpoint, transfer, missing receipt,
history exclusion, or interrupted transcript fails closed. The existing fixed
signed anchor test uses synthetic quiet closing snapshots, a synthetic candidate
and synthetic reservation budgets, including a retained pending delivery;
this is not evidence of a new finalized delivery or of a live hosted import.
Separately, a synthetic pre-migration opening and closing adapter replay the
actual historical claim, buyback, 10-token delivery and reward receipts. The
reservation join checks their exact payment receipts and existing signed
message bytes, rejects an empty reservation commitment and missing delivery
exclusion, and audits a two-row private test candidate snapshot. The fake
opening and index membership remain fixtures, not authenticated history.

### Private funded-observation capture and restart rehearsal

A read-only funding review can now continue from the same pinned sequence
without referencing exported journal directories.

- `deriveStagedCandidateSelectionDigest(input, transfer)` proposes a digest
  over the staged candidate revision, discovery checkpoints, exact selected
  wallets/page and delivery exclusions. Review and retain the digest separately;
  it is not proof of discovery completeness or recipient eligibility.
- `recordStagedFundedPairedSequence(proposal, windows, sequenceDigest, input,
  transfer, {call, clock})` reconstructs both journals, checks reservations
  and the staged bytes, and requires the retained `input.expectedSelectionDigest`.
  The selection used for recipient RPC must match before any wallet reads,
  and remain unchanged through the result. A funded comparison queries only
  the bounded finalized devnet wallet, mint, treasury, inventory and rent read
  methods. Use the existing bounded devnet RPC adapter for collection; do
  not pass a signer or credentials to the review. Zero coverage or a pending
  reservation returns zero without querying wallets (selection not evaluated).
- Keep the resulting funded transcript **private**, separately from the
  ledger transcript; it includes wallet addresses and RPC response data.
  Retain its exact `pairedTranscriptDigest(bundle)` independently.
  `replayStagedFundedPairedSequence(proposal, windows, sequenceDigest, input,
  transfer, bundle, expectedDigest)` re-audits the original private inputs,
  replays the exact clock and query sequence (no live RPC), and rejects
  changed inputs, missing/extra reads and contradictory results. The input
  fingerprint binds the original paths, scopes, pins, and fee assumptions;
  changing paths requires a fresh reviewed capture. Bounds: 5,100 reads,
  32 MiB per funded transcript, five-minute observation window.

The positive test replays the actual archived claim and buyback receipts,
with synthetic opening, index membership, candidate trade, wallet accounts,
rent and clock. It demonstrates a one-wallet *illustrative* 10-token
coverage ceiling and count-only 387-byte packet estimate, not an actual
serialized message, fee quote, verified eligibility, authenticated custody
or a send. Timeouts, balance drift, stale selection pins, tampered evidence,
and unresolved reservations return no authorized action. No stored candidate
or payment state is promoted, and neither transcript is publishable.

The funded transcript input additionally requires
`expectedDiscoveryCheckpoint` from a separately retained full discovery
index commitment (see `TRADER-DISCOVERY.md`). Derive the staged selection
digest with this exact pin. On positive funding coverage, full index
verification and ranking occur in one SQLite read snapshot and are
rechecked before returning; a changed row or lineage blocks rather than
silently accepting the same selected wallet list. The pinned writer is
development-only and not wired to any hosted process.

### Strict signed-message lineage

For new observation-only runs, opt in with
`deriveFixedPairedOpening(export, {requireSignedMessages:true})` (or
`--check-opening-strict`, `--record-strict`, `--replay-strict` on the
existing CLI). Both opening configurations and each anchor proof now pin
the existing signed-message digest. The replay verifies anchor message
bytes as well as the independent parsed facts pin, then persists signed
message digests for newly observed receipts in both journals. Generic
reviewed opening proposals can use the same strict option; unsupported
message formats fail closed. The legacy modes remain available to reproduce
previous transcript fingerprints, not to upgrade prior evidence.

Strict private projections retain the message digest on each observed
transaction row, and their indexed generation commitment covers it.
When joined to reserved settlement review, both the raw receipt digest
and verified signed message digest must match the mixed journal and, for
delivery, the holder journal. No reservation is released and no transaction
is authorized. Existing signed input bytes do not authenticate execution
metadata, current custody, completeness or independent finality. The fixed
archive test still uses synthetic closing snapshots/index membership.

For strict paired reservation coverage, the private reservation input also
supplies `unsignedMessagesByRound`: one array of {reservationId, envelope}
records in descriptor round order. All nonempty rounds require every
zero-signature envelope and its exact message digest/packet ceiling in the
independently pinned manifests, even when a receipt is absent or unknown.
No receipt-only fallback is allowed in strict mode. Empty campaigns need no
envelopes. The legacy observation mode remains available to replay historical
receipt-only campaigns; if it is supplied envelopes they are checked too.
The paired join checks the complete envelope shape and size and separately
reconciles extant signed receipts; the funding comparison carries only the
aggregate packet count and maximum size. These are offline reviews of
archived/fixture envelopes, not authenticated current fee quotes, blockhash
freshness, prospective signatures or eligibility. Classic-token ATA
derivation is checked locally for the reserved envelope addresses only. Unknown reservations
remain held in full. Keep all envelope contents private.
