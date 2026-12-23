# Devnet-only acquisition and delivery packet checks

The new packet-round journal is a **fixture-only** bridge between the exact-shortfall acquisition planner and delivery packet windows. A round freezes the ordered recipient prefix (at most 5,000 wallets, 10 tokens each at six decimals), opening reserved inventory, acquisition SOL budget, fee/ATA rent ceilings and expiry. Windows must cover the prefix exactly once, with no gaps or overlaps and at most 1,232 serialized bytes per packet. The sizing measurements themselves are supplied by the caller; this journal does not serialize or simulate a real transaction. Use the independent rehearsal sizing tool to test actual byte counts. It checks all packet costs together against the same budget via the existing acquisition planner. No buy is planned when the opening inventory is sufficient. A single finalized synthetic acquisition must cover the shortfall before delivery; a completed buy is never repeated for subsequent packets.

The exclusive fsynced journal records one pending operation at a time, then validates a matching finalized synthetic receipt. Pending state survives restart. Exact event replay is idempotent, while inconsistent receipts, reused signatures, slot regression, changed recipients, invalid costs or out-of-order operations stop advancement. A failed or explicitly uncertain operation halts the round; inspect rather than retry or release reservations. Late finalized evidence may be recorded for a still-pending operation even after quote expiry; another operation cannot begin after expiry. No automatic lock recovery, refund, new round creation or live custody authorization is implemented. Unspent SOL is an accounting figure only, not permission to reuse it. Different directory instances must never share a real inventory/budget; global cross-round reconciliation is still required. All journal event IDs and receipt signatures are synthetic fixture labels.

The independent `auditDropPacket` parser reconciles supplied successful parsed legacy-SPL delivery-only receipt evidence for an exact frozen recipient list and known payer/treasury/source/mint. It rejects extra instructions, unexpected signers/native balance changes, incorrect token debits/credits and inconsistent account creation. New idempotent ATA creation must match the observed canonical 165-byte account initialization sequence. Existing accounts incur no creation rent in the checked packet. Actual fees and rent are reported separately. It does not establish canonical addresses independently, authenticate RPC responses, discover current inventory, or authorize any transfer. Mixed swap/reward packets and other instruction layouts are intentionally out of scope.

`auditFixedPacketCosts` extends the existing fixed-receipt manifest audit. On the operator-supplied historical export with the previously recorded digest, both delivery-only packets reconciled:
- Original analytics campaign: 10 tokens, one new account, 6,400 lamports transaction fee, 754,475 lamports rent, total 760,875 lamports.
- Isolated signer campaign: 10 tokens, one new account, 10,000 lamports transaction fee, 754,475 lamports rent, total 764,475 lamports.

These are actual historical receipt values from the supplied export, not current prices or proof of independently authenticated history. No raw export is stored in the repository. The multi-recipient and interruption tests are synthetic; no new live devnet payments were run. Neither component is a production payment executor. Next integration must bind live verified finalized receipt evidence and globally reserved inventory to a reviewed persistent round without treating fixture assertions as on-chain facts.

Run `node --test planner/packet-round-journal.test.mjs planner/drop-receipt-evidence.test.mjs` and the complete protocol suite with `node --test *.test.mjs planner/*.test.mjs`.

## Durable receipt-side reservation checkpoint (isolated read-only devnet)

The fixture journal remains separate from the historical receipt reviewer.
`reserved-settlement-review.mjs` accepts a reviewed `maxPacketBytes` on
each reservation (no greater than 1,232). The stricter durable wrapper
`reserved-settlement-checkpoint.mjs` requires it on **every** packet.
The size is checked against the reconstructed, already-signed message's exact
wire length including the signature vector, not a caller-supplied receipt size.
The manifest also binds the known devnet scope, recipient/destination or reward
amount, existing signature, execution window and separate inventory/fee ceilings.
This does not turn an unsigned simulation into a receipt.

Use a pre-existing private directory outside the repository. With the reviewed
manifest and its separately retained digest, calculate an empty opening
checkpoint with `calculateReservedReviewCheckpoint` and explicitly initialize
once. For an append, retain the expected current and proposed next checkpoint
outside the observation store; the proposed checkpoint is computed from the
cumulative reviewed evidence and the previous checkpoint. The application
compares the complete raw prefix and its validated summary, verifies each
existing message signature, and requires the exact expected next commitment.
Store and compare these commitments through an independently trusted process;
computing the expected checkpoint from the same potentially modified journal
is not an independent witness.

The local single-writer store fsyncs a private temporary snapshot, renames
atomically and fsyncs the directory. Stale checkpoints, duplicate receipts,
changed history, missing/failed/unfinalized observations and size violations
cannot advance it. A timeout with no new receipt leaves the snapshot unchanged.
If interrupted, preserve lock/temp artifacts and reconcile the independently
retained current/next pins before any manual recovery; no automatic retry,
release, or reinitialization is provided. If the write completed but its result
was lost, read using the independently retained next checkpoint; replaying
with the old checkpoint fails closed. If a previously missing earlier receipt
appears after a later observation was committed, the append-only prefix rule
blocks it for explicit reconciliation rather than silently reordering history.
All reservations remain accounting-only
even when every observation matches.

Regression tests replay original historical devnet delivery and reward
packets (439 and 269 bytes), including partial then complete observation
checkpoints, concurrent processes, restored snapshots, altered metadata and
wire-limit rejection. The historical export remains private, and signature
verification does not authenticate RPC metadata or prove complete history,
finality or funding. This is not a live packet sender, holder or eligibility
decision, production engine journal, or a cross-round inventory-release
authority. Actual independently authenticated checkpoints and global
cross-round settlement must be integrated and reviewed before execution.

### Cross-window reservation accounting

`reserved-campaign-review.mjs` reviews an ordered set of separately pinned,
private reservation checkpoints without touching the journals. The external
campaign descriptor fixes the scope, opening time and four exact accounting
pools (reward principal, reward network fees, delivery SOL reserve, inventory),
historical receipt and delivered-wallet exclusions, and the ordered per-window
manifest and observation checkpoints. Retain its
`reservedCampaignDigest` independently of every journal and pass that exact
digest and the private journal directories to `reviewReservedCampaign`.
The descriptor/pins are **not** authenticated by this offline calculation.

Each new window must carry the exact preceding unreserved accounting amounts
and complete accumulated signature/recipient exclusions. Prior windows must
be fully matched, with no overlapping execution windows or regressing receipt
slot/order. Each original ceiling is charged in full; successful observation
does **not** release fee/rent savings, permit another buyback, refund an
uncertain reservation, create more inventory or grant retry authority.
No refill path exists. A pending or missing receipt blocks later rounds.
The read model reopens all pinned round stores before returning aggregate
counts and accounting; it neither writes a global payment journal nor
permits independent directories to spend. A separate authorized reconciler
must establish current acquisition provenance, complete account history,
eligibility and funding before any real release.

The regression replays one historical airdrop and two historical reward
receipts in three distinct review windows, with purposely synthetic opening
budgets and no new acquisition credit. It rejects individually valid but
globally conflicting checkpoints, duplicate histories, overlapping windows,
budget inflation, rollback and fabricated slot/order regression. The receipt
messages are historical; these are not verified live quarter-hour payouts,
current balances, or a production security review.

### Paired reservation and observation review

The internal `reviewReservedPairedObservations({reservation, paired,
expectedPair})` in `reserved-paired-review.mjs` combines the above
campaign review with the validated mixed treasury and holder cursors.
Supply the same devnet campaign identifier and mint/treasury/inventory source,
the private reservation directories and retained campaign digest, and an
externally retained `expectedPair` containing `mixedChecksum`,
`holderChecksum`, `watermark` and `asOf`. The two cursor watermarks
must align and cover the reservation observation extent. The expected
checkpoints must come from a separate trusted process, not from the
files being audited.

Every observed payment since the campaign opening must match one reserved
receipt by signature, full parsed-transaction JSON SHA-256, slot, block
order, time, exact fees, delivery rent and token quantity or reward amount,
and every recipient/destination. Delivery receipts also require the same
holder observation. Earlier observed payments must already be represented
by the pinned exclusion history. Extra, missing, redistributed, changed or
rolled-back observations fail closed. Both sources are reopened before
returning aggregate results; no raw addresses/receipts are returned by
the paired review. A pending reservation remains pending even if the
paired observations match everything observed so far. There is no release,
retry, funding proof or eligibility decision.

The historical regression independently parses the three original archived
devnet payment receipts into the expected mixed shape and compares them
to the durable reservation review; the corresponding holder row is a
synthetic fixture. The paired durable-journal wrapper is tested with an
isolated synthetic custody-only journal, including stale pins and
cross-campaign rejection. These are offline integration checks, not an
independent attestation of the archive, a complete live paired holder
history (new token accounts remain unsupported by that cursor), or a
production payment authorization.

A second integration regression uses the original archived 4,200,000-lamport
reward transaction as the RPC fixture, with explicitly synthetic opening
anchors, holder snapshot and block extent. It passes both durable cursors,
the pinned reservation journal and the paired audit across repeated reads,
and rejects a paired observed payment whose reservation remains pending.
No network call or additional transaction is made by this test.

### Reservation-backed fixture wire measurement

The aggregate reserved packet coverage now reconstructs an in-memory, unsigned
v0 message for each distinct packet size (one through ten anonymous synthetic
destinations). It includes one zero signature placeholder, six shared static
keys, two distinct keys per destination, idempotent ATA creation and an exact
10 HERD checked transfer per destination. The independently calculated
296 + 91n bound must equal the reconstructed wire length before the packet
journal can reserve the full fee/rent ceilings. No real candidate addresses,
SDK transaction submission bytes, signer, or network are used. Ten fixture
destinations measure 1,206 bytes. This verifies only the fixture layout, not
the actual future packet, ATA derivation, fees, account existence, blockhash
freshness, finality, eligibility or authorization. Different layouts require
fresh measurement and independent review.

### Exact message pins across reservation and receipt review

A reservation can now include `expectedMessageDigest` alongside its explicit
wire-size ceiling. The independently retained manifest digest includes both.
`reviewReservedUnsignedMessages` compares a complete set of zero-signature
parsed envelopes against those pins, without returning messages or executable
bytes. For this narrow devnet rehearsal, it also checks the exact treasury,
writable and signer account sets, each idempotent account creation followed by
an exact 10 HERD checked transfer, each reserved reward principal, and an
optional bounded compute-unit limit and price prelude. The priority fee must
leave room within the reserved fee ceiling; actual base fee and ATA rent
remain separate unverified quotes. No raw receipt metadata is accepted in
this envelope interface. Later signed receipt admission checks the same
message digest and shape before accounting for finalized observations.
Older manifests without message pins retain their historical review semantics.

The private archive rehearsal replaces only existing signature placeholders
with zeros in memory and compares them to the existing verified signed
message digests. It tests altered amounts, unexpected instructions, account
flags, fee ceiling, duplicate envelopes, stale pins and partial durable
journal restart. It uses archived signature references as identifiers;
this is not a mechanism to assign new signatures or authorize future
payments. Fresh blockhash, real recipient eligibility, actual fees, complete
history and independent finality remain unverified. See below for the narrow
offline ATA comparison.

### Offline canonical destination comparison

Pinned delivery envelopes and their matching receipt shapes now independently
recompute classic SPL Token associated addresses from the wallet, token
program, mint and canonical program-derived-address bump. A different
destination does not pass even when the manifest and wire digest are
recomputed together. Strict delivery exclusion admission additionally
checks those addresses before writing new observations. This is a narrow
read-only implementation with no SDK or signer dependency; noncanonical
or exceptional curve encodings stop review. It does not cover Token-2022
or non-ATA delivery modes. Previous receipt-only manifests are unchanged.
The test compares the calculation with 26 classic-token ATA creates in the
historical signed operator export plus a separate modular square-root
reference over deterministic synthetic point encodings. No new transaction
is constructed. The aggregate paired funding flag refers only to reserved
envelope destinations, not new candidate accounts, rent, eligibility, blockhash
freshness, RPC completeness, authenticated custody, or independent review.
