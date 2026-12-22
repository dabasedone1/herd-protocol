# Private research inventory (devnet-only preflight)

Research data is **not** proof of trading, recipient eligibility, sufficient funds, or a successful payment. Keep the checkpoint, addresses, supplemental provider evidence, SQLite file and any backups outside GitHub and outside public website feeds. No production credentials, signing or transactions are used here.

`candidate-inventory.mjs` adds a private SQLite research index to the existing discovery/delivery observation modules. It checks the exact dated checkpoint schema, canonical 32-byte base58 keys, candidate-only status, unique ranks/addresses, contiguous rank coverage and bounded input. Retain the original CSV in private storage for evidence; the database stores its SHA-256 and per-row evidence digests, not the full provider narratives. Rankings are refreshed only by a new explicit, monotonically increasing saved revision. The same revision and digest is idempotent; conflicting or older revisions reject atomically. Removed candidates are retired from the active generation rather than silently queued. Pages require the inventory and exclusion generation for continuation. The database and its containing directory must be private (0600/0700); do not put the database inside the Git repository.

Before use, supply all operator custody, reserved, blocked and opt-out public addresses through `appendCandidateExclusions` from private authorized data. Known fixed devnet campaign identities and the system program are automatically excluded. Exclusions are append-only across refreshes/restarts. The research ranking is merely an ordering hint. `observeImportedCandidates` intersects it with separately indexed finalized devnet trading observations and conservative settled-delivery exclusions. It uses the existing finalized wallet/account observation and rejects stale or changing checkpoints. All outputs still report zero eligible recipients; history/opt-out and authorization completeness remain unproven. A CSV candidate can never authorize an airdrop.

`previewImportedCandidateFixtures` is fixture-only, not an execution path. It requires explicit fresh screening, independently indexed fixture trades, and delivery-history exclusions, and uses the existing 10-HERD inventory-first shortfall planner with a maximum 5,000 recipients and delivery/SOL reserve estimation. Planning does not change delivery status. Confirmed delivery receipts alone enter the delivery exclusion index after strict transfer and token/native balance reconciliation. A duplicate receipt replay or a candidate's rank change cannot clear that exclusion. Use the separate finalized buyback, inventory reservation and packet settlement journals for actual inventory evidence; this module does not authorize their use or assert finalized funding.

The 40,497-row bulk test uses synthetic public keys and fixture observations exclusively. A local import of operator-provided research is not proof of actual active devnet wallets. There is no remote importer endpoint or Railway deployment in this change. Secure transfer to an authenticated candidate-only ingestion surface (or a reviewed private worker-volume import) and independent review of complete eligibility, scope, finalized inventory, settlement and custody are prerequisites. Never expose this index through the public read-model. No mainnet, signing, payment automation or configuration changes are enabled.

## Receipt-bound acquisition review (no permission to spend)

`candidate-funding-review.mjs` connects the private candidate index to the already reconciled receipt journals. The aligned route reopens both mixed and holder journals, requires the same HERDTEST mint, treasury, source and fresh five-minute observation window, and requires explicit reviewed acquisition signatures for **every** observed treasury purchase. A treasury purchase is not automatically a fee-funded buyback. It checks the observed credit and native debit against the scoped inventory and treasury balance deltas, deducts observed buyback and delivery costs, and never credits opening inventory, external custody deposits, sponsored or holder swaps, or reward amounts. A delivery without preceding observed acquisition credit, or an interim funding gap, cannot be cured by a later claim. Historical HERDTEST allocation is conservatively floored claim-by-claim at 120/264, and all claim fees are subtracted for this comparison only, not reassigned in the historical ledger. This does not invent a new launch fee policy or prove funding provenance.

The queue is counted in bounded pages under a consistent candidate revision; every observed paid recipient must already be present in the strict delivery exclusion index. Missing or repeated deliveries suppress the observation ceiling and require review. A proposed delivery never creates an exclusion. Before and after journal reads recheck both lineages and candidate/delivery revisions. Outputs are private aggregate observations, never ranked wallet addresses or an authorization. They always report zero spendable inventory, zero spendable SOL, zero eligible recipients and zero sends.

The exact fixed operator export can exercise this composition against the historical analytics campaign. Only the explicit historical **buyback** label counts, not other treasury purchases. The historic post-drop token balance and later claim receipts have different observation slots; the comparison does not restamp them as a current simultaneous snapshot. The existing inventory-first planner is exercised with synthetic placeholders and the historical single-destination fee/rent amount; the calculated delivery reserve and illustrative count are a **fixture**, not a current quote or wallet list. No new buy is requested for already acquired inventory. Continuous live holder/recipient history, current allocation and custody, current quotes, approval, and independently reviewed payment settlement are still required. No remote import, deployment, signing or on-chain action.

## Private transfer handoff and bounded delivery-cost review

After authorized private transfer, the offline candidate-only CLI can import the exact saved revision into a reviewed private worker-volume directory. Both CSV and database must be outside the repository, and the files/directories must be private (0600/0700). Use the SHA-256 of the saved CSV as a separately verified transfer manifest. The command rejects unknown/duplicate options, stale/conflicting revisions, symlinked input files, wrong campaign or digest, and does not overwrite an existing database with initialization. It emits aggregate counts and a reopened digest, not addresses. An initial run may use `--initialize`; omit it for subsequent imports or replay. This is **not deployed** and doesn't populate Railway remotely.

```sh
node ops/import-private-candidates.mjs --db /private/herd/candidates.sqlite \
  --csv /private/herd/checkpoint.csv --campaign REVIEWED_CAMPAIGN \
  --revision SAVED_REVISION --sha256 VERIFIED_CSV_SHA256 --initialize
```

`candidate-delivery-review.mjs` connects aligned acquisition accounting to bounded read-only candidate observations (100 by default; up to 5,000 with explicit RPC budget as described below). If receipt-backed accounting has no coverage, no RPC is needed. Otherwise it intersects the indexed discovery and delivery evidence, counts only observed funded system wallets with no HERDTEST account, tests a fresh finalized scoped treasury/inventory/mint snapshot against the aligned journals (including plain treasury shape, no inventory delegate or close authority, unchanged mint supply and revoked mint/freeze authorities), and queries token-account rent. It compares historical accounting and acquired inventory with the conservative full rent plus an explicit assumed network-fee ceiling per wallet. The selection and receipt lineage must remain unchanged. This is a count-only current-cost comparison, not an execution quote, funded batch, current eligibility determination or spend authorization; it does not initiate a buyback or mark anyone sent. The accounting-only and external-custody zero-coverage paths are tested with synthetic fixtures. The optional private-export test also replays the exact archived first self-paid claim and subsequent known treasury buyback through both cursor journals; it uses **synthetic** history anchors, a zero DAMM account placeholder, finalized account responses, independent trader purchase, candidate research row and clock. It exercises the complete positive candidate-review path: one illustrative recipient at 760,875 lamports (fixture rent plus assumed fee), without eligibility or a send. It verifies drift, authority changes, wrong genesis, timeouts, cost insufficiency, repeated readback, and a concurrent opt-out. This is not a live RPC result or current rent quote, and it cannot establish complete historical coverage or authenticate a supplied export. Actual fresh reconciled devnet observations and independently reviewed complete funding and recipient history remain prerequisites. Stop on drift and refresh the reviewed journals rather than retrying blindly.

## Multi-page research and one global observed funding ceiling

The private `readImportedCandidateObservationPage` and `observeImportedCandidates` take an optional continuation `cursor` produced by the previous page. They bind the full matched rank sequence, inventory/exclusion revisions, discovery checkpoints, delivery revision, source scopes, review time and exclusion list to a generation digest. Continuations reopen the databases and must use the same page size and generation; stale cursors fail if rankings, exclusions, finalized observations or delivery records change. Pages are private observations, not an authenticated authorization token or a delivery reservation. A 40,497-wallet synthetic intersection/restart test verifies exhaustive traversal without duplicate wallets and invalidation after all four change types.

A **single** funded coverage comparison supports an explicitly bounded prefix up to 5,000 candidates (100 native accounts per RPC batch). The default 120 RPC read calls cover up to 100 wallets; larger prefixes require explicit `maxReadCalls` (at most 5,100). The entire comparison stops on budget exhaustion, regressing clocks, a stale 5-minute review window, slot drift, inconsistencies or RPC failure; it cannot return partial funding coverage. It calculates the one common observed funding ceiling after all candidates in the prefix have been observed and reports screened/deferred counts. It rejects research continuation cursors: **never sum unrelated page-level budgets or reserve the same funds twice**. More than one funded review is not a settlement; no payment is authorized. Actual 5,000-wallet RPC feasibility depends on the provider and the strict finalized-slot/time window.

The optional archive test replays the same two historical receipts while supplying 105 distinct synthetic trader observations. It validates two native-account batches (100 and 5), one shared illustrative ceiling of 4 wallets/3,043,500 lamports, a default-budget 100-wallet review, read-only continuation for the remaining five, rejection of a continuation in the funded review, and failure without retry or partial results when the read budget is exhausted. These are synthetic account/rent/trader observations, not live recipient verification or a new transaction.

## Independent offline staging audit

`auditCandidateInventory` takes the private database path, the exact devnet
candidate-only scope, and a separately retained private CSV path, expected
revision and SHA-256 digest. Supply the independently retained expected
exclusion revision, initial custody keys and any subsequently appended
exclusion records. Do not obtain these expected values from the database
being audited. A new database can pin reviewed additional initial custody
keys through `initializeCandidateInventory(..., {initialCustodyWallets})`;
later exclusions still use the append-only API. Keep the private custody
manifest outside GitHub and out of logs.

The audit opens the database read-only, checks the candidate-only schema,
SQLite integrity and foreign-key checks, independently parses the exact saved
CSV, and compares every active row (including evidence digest and ranking)
and every exclusion against the separate checkpoint. It verifies the active
generation only, not retired research history or actual trading eligibility.
Import replay also compares active rows instead of trusting the recorded
digest/count; a new import checks the written rows before committing. Missing
fixed custody exclusions block candidate readback and selection.

Run the audit on a private, quiescent staging copy with mode 0600 in a 0700
directory and use only the aggregate result. Synthetic tests cover 40,497 rows,
rank refresh, interrupted or altered writes, replay, stale scope/checkpoints,
missing exclusions and row tampering. Audit success on a local copy is not
proof of remote delivery; obtain a separate authenticated remote staging
receipt before reporting a successful transfer. Do not transfer the CSV to
a public endpoint or use it to bypass final on-chain observation or payment
approval. No eligibility, transactions or remote import are created by this
audit.

## Provider-attributed aggregate trading boards

The CSV parser also accepts the explicitly scoped Thrive Photon and Bloom
24-hour leaderboard rows. These rows report aggregate provider fee
attribution, not an individual wallet's last trade time or audited profit.
They require matching supplemental evidence: the same venue, board timestamp,
24-hour selected and reported period, reported trade count of at least five,
rank and conservative observation age, explicit unknown individual trade
time, and the provider-coverage caveat. A reported board timestamp or approximate
age must not be substituted for finalized on-chain trade observations.
The strict SolanaTracker row format remains unchanged. Invalid board scope,
timestamp, attribution, count or missing companion evidence rejects the
entire import; unknown provider URLs are not accepted. The original CSV and
its row digests and custody exclusions remain private. No eligibility is
inferred from these additional research sources.

## Checkpoint-bound funding and candidate observation

The aligned, read-only funding and delivery-observation paths now require
`candidateCheckpoint` with the separately retained private CSV path,
revision, expected SHA-256, explicit expected exclusion revision,
initial custody wallet list and additional exclusion records (both arrays
must be provided, even if empty). Never populate this manifest by consulting
the candidate database under review. Missing or changed data aborts rather
than accepting a matching stored count/digest.

The internal `readAuditedCandidateQueue` reads the pending research rows in
the same read-only SQLite transaction as the full independent row, scope,
schema and exclusion verification. The observation cursor binds the exclusion
content commitment as well as the revision/digest. Funding comparison and
observation review reopen and re-audit the pinned checkpoint after asynchronous
reads; an unexpected opt-out, rank change, or same-revision tampering fails
closed. The returned private aggregate reports whether a candidate checkpoint
was verified; even a successful result is neither proof of active trading nor
payment eligibility. The old fixed historical comparison remains an archived
diagnostic, explicitly not checkpoint verified. The indexed fixture-only
planning paths retain their synthetic scope.

The mixed archive integration tests use actual historical claim and purchase
payloads with synthetic current account/recipient observations; they test
missing manifests, modified same-revision rows, concurrent opt-out and stale
checkpoint rejection, explicit reviewed opt-out refresh, and a 105-wallet
bounded cost comparison. The 40,497-row synthetic test verifies the audited
queue read path at launch-scale. No signing, sending or deployed integration.

The explicitly marked seven-day aggregate board now also supports the
provider-declared selected seven-day period, at least 20 swaps, and the
global latest-included swap timestamp (not a wallet timestamp). Its primary
row must have the matching seven-day profit window and conservative age
label within 30 days, with an age of at least 168 hours and no more than
720. The primary/companion period, venue, rank, reported count and activity
description must agree. A seven-day aggregate must not be interpreted as
24-hour trading activity.

Cached dEdge wallet research is accepted only from the specific wallet board
and methodology source with matching companion evidence: seven-day positive
provider-reported realized SOL, a separate 15-day closed-trade count and sort,
unknown USD profit/volume (blank in CSV, null in evidence), explicit unaudited
cost basis, and bounded conservative reported activity age. The report cannot
postdate its Bali observation date, and the age must account for rounding and
at least the lag through the start of that observation date. This is a
consistency lower-bound check, not verification of the provider's claimed age.
No SOL-to-USD conversion or verified profit is inferred; every wallet remains
a research candidate subject to separate finalized eligibility checks.

## Staged transfer bridge (unsigned review only)

`ops/staged-candidate-bridge.mjs` composes a separately verified transfer
receipt (byte count, SHA-256 and active candidate count) with the independent
CSV checkpoint and custody/opt-out manifest. A linked or non-private file,
SQLite sidecar, changed digest or incomplete exclusion evidence fails closed.
The audit reads a disposable private copy of exactly the pinned bytes, never
the staged DB itself as mutable planning state. The caller must supply the
transfer receipt and the current separately retained exclusion manifest;
neither is discovered from the staged database.

The three aggregate review entrypoints, `reviewStagedFixedFunding`,
`reviewStagedAlignedFunding` and `reviewStagedFundedObservation`, explicitly
use that same copy for historical receipt accounting, aligned observation
accounting or a bounded devnet delivery-cost review, respectively. They
recheck the original transfer bytes and the audited copy after the review;
an intervening stage opt-out/change or differing CSV fails instead of
returning a stale result. Neither source file is updated. The historical
route still compares archived costs only. The positive delivery test uses
actual archived claim/buyback receipts with synthetic recipient discovery,
rent and account responses; it rejects concurrent stage modification and a
wrong receipt before RPC. These are local read-only checks, not a hosted
integration or an eligibility decision. A current independently reviewed
exclusion checkpoint and complete finalized live history are still required.

Broad activity criteria accept provider-labeled 90-day positive, zero or
negative realized PnL research with matching activity and numeric evidence,
or explicitly unverified venue/window research with blank profit/volume
fields. The latter may retain provider-displayed text only as evidence.
Missing broad ranking scores are stored as neutral zero; the saved rank
controls the queue. Neither profitability nor venue nor an eligibility
decision is inferred from these research records.

### Offline staging acceptance receipt

Before integrating a staged candidate snapshot, run the aggregate-only command
on a private, trusted worker with the exact staged database, separately retained
CSV and independently approved JSON descriptor. It is not a production route or
an import/activation command. The descriptor has exactly these keys:

- `scope`: `network` (`devnet`), `mode` (`candidate-only`), `campaign`.
- `transfer`: `sha256`, `bytes`, `candidates` from the independent transfer receipt.
- `checkpoint`: `revision`, `expectedDigest` (CSV SHA-256),
  `expectedExclusionRevision`, `expectedInitialCustodyWallets`,
  `expectedAdditionalExclusions`, including explicit empty arrays if appropriate.

Supply the independently retained descriptor digest, not a digest computed from
an untrusted staged descriptor. Keep all files outside the repository, within
private non-symlink directories; descriptor and archive must be mode 0600 or
stricter. Never disclose descriptor content or candidate addresses in logs.

```sh
node ops/audit-staged-candidates.mjs --db "$STAGED_DB" --csv "$PRIVATE_CSV" \
  --manifest "$INDEPENDENT_DESCRIPTOR" --manifest-sha256 "$EXPECTED_DESCRIPTOR_SHA256"
```

Optionally append `--fixed-export "$PRIVATE_ARCHIVE" --fixed-sha256 "$EXPECTED_ARCHIVE_FILE_SHA256"`
with the raw-file digest from separately retained evidence; the existing fixed
receipt parser separately checks its canonical content digest. This rebuilds the
historical delivery exclusions in a temporary private database and performs the
receipt-backed funding comparison using the audited stage. The temporary copy
is removed and neither source file is changed. Historical cost ceilings are not
current quotes and the output has zero spendable amounts, zero eligible
recipients, disabled transactions and no engine activation. Only whitelisted
aggregate fields are emitted; failures emit a generic error with nonzero exit.
A successful receipt demonstrates the observed staged bytes and independent
checkpoint agree at audit time, not that the hosted engine uses them. Live
finalized holder and eligibility evidence, production scope verification,
independent review, and operator approval are separate requirements.

### Broad recent provider trade-count observations

The candidate-only parser accepts the separately identified broad recent trade
evidence cohort for the Thrive Photon, Bloom and GMGN displayed 24-hour
boards (at least five provider-attributed swaps) and dEdge wallets, bots and
win-rate cached 15-day closed-trade reports (at least 20 trades). Exact wallet
detail links must identify the same canonical wallet. The primary row and
companion must match venue/coverage, rank, sort, count, observation date,
report timestamp and reported activity; conservative age cannot be shorter
than the provider window plus the lag through the beginning of the Bali
observation day. These are consistency bounds, not independently verified
individual trading timestamps. Future reports, different wallet links,
inconsistent windows and stale or understated ages reject the entire import.

The new cohort requires blank profit window, USD profit, volume and score,
an explicit unknown-profit status, and neutral stored score. It cannot
assert audited profit, actual recipient eligibility, delivery or spending.
Existing narrower positive-PnL and other broad research schemas keep their
previous validation. Only the independently pinned private CSV and DB
contain research addresses or source evidence; these never enter public
test fixtures, feeds or logs.

### Additional activity-only research evidence
The candidate-only importer explicitly accepts three newer saved research
cohorts: SolanaTracker trade activity (14-day provider window), SolanaTracker
14D displayed ROI ordering without captured numerical PnL, and Vybe provider
30-day token-trader counts. Exact source, provider window, rank, displayed
count, cohort date (where retained), observation text and caveats are checked.
Vybe requires a canonical token mint, positive 30-day count and a nonnegative
24-hour count no greater than the 30-day count. An individual last-trade time
is **not** inferred: a blank age stores 24 or 720 hours as a conservative
provider-window bound, according to the verified count relationship. No
actual activity timestamp, PnL, volume, eligibility or delivery is established.
All three schemas require blank PnL/volume/score and explicitly pending
eligibility, and the exact original evidence remains in the private CSV.
Unrecognized schemas and inconsistent or inflated evidence fail closed; old
schemas, custody exclusions, revision checks and private audit are unchanged.

### Reservation-bound staged coverage (read-only devnet rehearsal)

Use `reviewStagedReservedAlignedFunding` or `reviewStagedReservedFundedObservation`
in the staged bridge. Supply an independently retained `reservationReview`
with the campaign descriptor, its expected digest and private round directories;
the expected paired mixed/holder checksums, watermark and observational time;
and the exact delivery exclusion index revision. The campaign, mint, treasury
and inventory source must agree. All prior delivered wallets and exact paired
delivery signature/slot/time/destination rows must appear in the exclusion index.
Pins must come from retained external evidence rather than the stores under review.

The preview holds unused original delivery and inventory ceilings and all unspent
reward funding, caps observed acquisition coverage by the remaining original
campaign budgets, and returns zero coverage before RPC if any reservation is
unresolved or the previous window is not closed at the paired watermark. It
cannot release or retry a reservation, spend, designate eligibility, or initiate
a purchase or delivery. No private candidate rows are returned. Legacy unguarded
reviews remain diagnostics only. Tests use the archived operator claim, purchase
and delivery receipts with synthetic clocks, openings and account observations;
these do not authenticate the RPC source, prove complete history or authorize
production use.

The subsequent 14D activity-only research revision explicitly records the ROI
board sort in its companion evidence. Ascending and descending forms are
accepted only when the displayed sort matches the primary row exactly; the
old companion without sort remains valid only for its original descending
form. Neither direction establishes profitability, losses, or payout eligibility.

A guarded positive acquisition/delivery comparison now also produces an
anonymous count-only packet journal opening rehearsal. It charges every
recipient's full assumed fee and observed ATA rent, protects the original
reservation ceilings, and splits at ten recipients (at most 1,206 estimated
wire bytes for the narrowly defined one-signature v0 delivery-only shape,
without lookup tables or compute budget instructions). The fixture uses
ordinal synthetic labels only, not actual candidate addresses, and never
constructs a transaction or records a reservation. Different priority
instructions, account layouts or fee settings require exact message sizing
and simulation before authorization; no actual message size or live fee
quote is asserted by this arithmetic. The actual archived claim/purchase
positive integration checks the resulting one-wallet reserve; the 5,000
recipient capacity and packet bounds are synthetic.

Provider archive imports accept explicitly attributed Shrine decoded swaps and
SolNook reported creator-sale estimates as candidate-only observations. The
source-hour and reported time/age must agree; dataset partitions can be the launch UTC date
or its following day. Empty BONK asset identifiers remain unknown,
never verified mints. No inferred PnL, volume, individual pool-wide trade count
or eligibility is admitted. The bounded streaming UTF-8 parser accepts up to
192 MiB and 160,000 distinct contiguous ranks (200,000 persisted historical
rows; 256 MiB standalone SQLite staging limit), hashes the same open descriptor
and preserves the independently pinned checkpoint digest. These are research
records, not devnet history or a permission to deliver tokens.
The offline import CLI and staged snapshot bridge share these bounds.
A 125,724-row synthetic test exercises the full verified staged-queue bridge,
reopen, replay and pagination. This does not activate a recipient queue.

### Historical reward protection in observed delivery comparisons

The paired devnet acquisition review now independently compares the original
HERDTEST historical reward allocation with actual ordered observed claims and
reward receipts, before any candidate-account reads. The reference is the
aggregate floor of observed claim principal times 140/264; it is an upper
reference for the unpaid portion of that historical allocation when exact
round boundaries are unavailable, not a determination of what any wallet is
owed. The 144/264 launch family and its prospective fixture revisions are
unchanged. It does not spend or reallocate a historical claim.

Opening custody, external credits, buys, gifts and future claims are not
reward revenue. Exact native debit/recipient totals are checked against the
already validated paired observations. A payment exceeding the preceding
observed reference latches a funding gap even if later claims are large
enough to hide the gap. Claims' net increase and claim/reward network fees
remain separately reported. A positive reference does not prove funding
provenance or holder eligibility.

Before illustrating acquisition/delivery capacity, hold the unpaid historical
reward reference in observed native custody. The separate pinned reservation
review still protects its own full remaining reward and delivery ceilings;
the two custody constraints overlap and are not added together. A reference
gap or binding custody constraint yields zero delivery coverage and no
recipient RPC calls. Both the ordinary and staged/pinned funded transcript
routes use this comparison; retained transcript summaries from before this
change require a reviewed new capture rather than silent reinterpretation.

Tests compare the exact archived claim's 4,200,000-lamport historical reward
reference with the original 4,200,000-lamport payout in isolated paired
journal replay, including the preceding unpaid reference used by the
receipt-backed candidate funding path. Synthetic cases exercise partial
payments, earlier funding gaps, unrelated custody credits, conflicting
recipient totals and binding native reserves. Neither archive data nor the
fixture RPC adapter is independently authenticated. No signing, payment
authorization, production allocations, or hosted configuration changes.
