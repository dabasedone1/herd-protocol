# Mixed settlement observation (devnet only)

`reviewDualPoolHistory` accepts an optional `settlementReview` containing
a shared token inventory account (`source`), `opening` and `closing`
checkpoints (`slot`, `treasuryLamports`, `inventoryRaw`), and
`expectedSettlements`. Opening slot equals the previous watermark; closing
slot is the requested finalized scan bound. The source must be anchored in
addition to all existing pool, vault, treasury and position anchors.

Each expectation binds a specific signature, kind (reward or delivery),
inclusive start and exclusive expiry times in Unix milliseconds, and maximum
network fee in lamports. Reward expectations specify exact wallet/lamports
pairs; delivery expectations specify exact wallet/destination token account
pairs and maximum account rent. They are reviewed observations, **not**
preauthorized payments, transaction instructions, or holder eligibility proof.
Only the existing strict self-paid native reward and 10-token legacy-token
delivery receipt formats are supported. Sponsored or unsupported actions are
not silently accepted by this mixed reviewer.

The scan checks finalized block ordering, anchor cross-membership, exact
receipt parsing and per-receipt treasury and inventory balance continuity.
Expected payments and deliveries must match exactly, and every expected
signature must occur in the bounded window. Missing receipts, unclassified
activity, failed transactions, late/replayed history, balance gaps and closing
checkpoint mismatches block publication of candidate observations and anchors.
There is no cursor commit. Treasury claim proceeds, reward payments, delivery token
amounts, network fees and rent are reported separately; this does not compute
available protocol funds or entitlements. Sales, migration, and other
unrecognized receipts require separate evidence handling.

Tests exercise mixed DBC/DAMM claims, delivery and reward settlement, missing
or substituted expectations, excess costs, expiry, discontinuities and
unexpected movements. A fixture test is not a live scan. Opening and closing
checkpoints and RPC receipts remain caller-supplied evidence; complete archive
coverage, independently authenticated account state, holder eligibility and
funding provenance are not established. No signing or broadcast path is
present; all returned spendable amounts and transactions sent remain zero.

### Isolated acquisition reservation (existing classic-token DBC inventory)

The private `reviewPairedBuybackReservation` requires separately retained
manifest and paired journal pins and the exact zero-signature message
envelope. It verifies packet size, sole treasury signer, canonical wrapped
and receiving ATAs, scoped DBC exact-in/minimum-output bytes, native wrapping,
compute fee ceiling and returning wrapped rent to treasury. Only the
historically observed **existing receiving ATA**, no combined packet and
no sponsorship, is supported. The manifest sets an independent illustrative
native ceiling protecting the entire delivery reserve plus temporary
wrapped rent, swap input and fee. This is not a live quote or funding proof.

A matched observed buyback must have the same exact signed message digest,
paired holder receipt, token credit, slot/time, rent and net treasury debit.
An absent, duplicate, substituted, expired or out-of-bounds observation never
releases the reservation or authorizes retry. The aggregate retains the full
ceiling even on receipt match. The strict paired-sequence wrapper rejects
legacy transcript mode; the historical integration uses actual existing
signed receipt bytes with synthetic opening and RPC index/snapshot evidence.
No execution metadata authentication, blockhash freshness, full history,
mainnet authorization or transaction construction is implied.

### Combined historical acquisition and settlement ceiling review

`reviewCombinedHistoricalReservation` joins the strict isolated DBC
acquisition envelope and a bounded sequence of settlement packet windows against the same independently
retained mixed/holder checkpoint. It compares the full original acquisition
ceiling plus protected delivery reserve (counted once), reward principal and
reward fee reserve with **prior** observed historical claim allocations.
Claim fees reduce the historical growth reference; later claims and external
credits cannot supply prior funding. The isolated campaign rejects earlier
settlements, unmatched acquisition followed by payment, insufficient inventory,
delivery outside the protected ceiling, and mismatched checkpoints. Actual
pre-acquisition inventory and post-delivery acquisition surplus are reported
without certifying a shortfall purchase, quote, entitlement or spendable funds.
This is a historical 120/140/4 allocation reference, not the launch 120/144
allocation. The private archive test uses real signed receipt bytes with
synthetic opening/index/closing evidence. It cannot authenticate history or
custody, release reservations, renew expired messages or enable public feeds.

### Strict private candidate funding boundary

Strict signed-message paired candidate review cannot admit a treasury
purchase from a list of transaction signatures alone. With observed
acquisition activity, pass an independent `acquisitionReview` containing
exactly `manifest`, `expectedDigest` and the zero-signature `envelope`, in
addition to the separately pinned settlement campaign and delivery exclusion
index. The combined historical reviewer must match the same pair, campaign
and acquisition commitment. Legacy mode cannot consume this guard; strict
multi-acquisition histories are unsupported and fail closed.

The private staged candidate reviewer rechecks the combined result before
returning count-only facts. Full native ceilings and surplus acquired inventory
remain held pending independent release/reconciliation: even a matched
historical acquisition and settlement cannot create a new candidate delivery
budget. Recipient screening consequently makes zero RPC calls while these
ceilings remain held. This is intentionally conservative and is not an
automated inventory-release policy. The archived receipt test also verifies
the independently retained staged CSV/exclusions and rejects missing or
substituted acquisition guards. No candidate identities are published.
The same archived claim and buyback are also replayed across an interrupted
acquisition journal with both payment envelopes pending, then resumed from
its retained checkpoint. Both unresolved stages preserve the original native
ceiling, reject stale pair pins and leave retries disabled.


### One acquisition, multiple settlement packet windows

The combined historical review now admits multiple ordered, independently
pinned packet windows (up to the existing 128-window campaign limit).
All windows consume the **same prior claim allocation**, the same acquisition
credit and the full original native ceilings. A settlement window cannot
start before the isolated acquisition window closes. No second buy or claim
allocation is introduced by splitting packets. The single funded cohort retains its aggregate 5,000-delivery-recipient limit
across all packet windows, in addition to existing per-window bounds. Global unsigned message reuse and repeated
reward recipients across one funded cohort are rejected, including attempts
with a different expected signature or a new message digest. Separate
recurring reward cohorts and multiple acquisitions still require independent
funding/settlement admission; this does not implement them.

The private archive test separates the actual historical delivery and reward
into two windows, replays a delivery-complete/reward-pending interruption,
then checks the completed review and downstream staged candidate accounting.
Synthetic overlapping and duplicate packet reservations are rejected. No
opening token inventory is counted as acquired credit; the entire delivery
inventory ceiling must be covered by the observed acquisition credit. This
is a deliberately conservative source-specific historical comparison, not
a live inventory-first quote or authority to spend previously held assets.

### Cohort-wide reward packet reconciliation

The combined review now compares the complete pinned reward principal across
all reward packet windows, separately from the exact principal observed in
matched receipts and the unmatched reserved principal. It retains each full
fee ceiling. When at least one reward is observed, it uses the paired holder
journal immediately before the **first observed reward receipt** as a single
historical reference for the entire reserved cohort, rather than separately
reallocating a partial payment's amount across the whole cohort. The reference
includes pending recipients; if any planned recipient is untracked or no
self-funded weight is observed, no proportional allocation is calculated.
Without a reward receipt there is no reference position. This position is not
proof of the original allocation boundary, complete holder history, age,
eligibility or entitlement. Count-only results propagate to private candidate
review without releasing inventory, principal or fees. Synthetic two-packet
tests cover partial/restarted accounting, duplicate and mismatched receipts;
the archived signed reward shows zero observed self-funded weight, not that
its original historical payment was illegitimate.

### Prospective launch ceilings versus historical receipt accounting

Each combined review also compares the original retained acquisition,
delivery, reward principal and reward fee ceilings with the 330/66/120/144
launch split on **only** the observed claims before the acquisition
reservation. This is a counterfactual calculation, not a change of policy.
The comparison conservatively subtracts claim network fees from growth,
protects the entire liquidity allocation and reports the separate reward
network fee funding requirement, since the launch allocation has no
dedicated reserve. An apparently adequate aggregate balance cannot cure
a funding gap in a protected bucket. This does not choose a live fee funding
source. An optional independently pinned `launchScenario` (proposal and
expected digest) applies versioned claim-time policies; claims before its
activation are excluded from that scenario budget, and future claims never
cover an earlier reservation. The original historical admission rules and
all ceilings remain unchanged. The default comparison is count-only in
the candidate reviews. No scenario authorizes a policy or payment.

### Fixed cohort progress witness across restarts

The private `reviewCombinedProgress` continuation path freezes the original
acquisition commitment, all settlement manifests and opening/exclusion
histories, plus any prospective launch scenario. The plan commitment excludes
only the changing receipt checkpoints. An independently retained previous
witness binds both journal configurations and exact receipt prefixes, pair
watermark/time, full original ceilings and every window checkpoint. Advance
requires a direct window checkpoint link or exact unchanged checkpoint;
old observations cannot be backfilled, omitted or replaced. A repeat of the
same checkpoint is idempotent; a freshly pinned replacement cohort is not a
continuation. No witness can release a reservation or authorize retry.
The optional private candidate funding/delivery guard additionally requires
the independently retained expected current witness digest. The archived
delivery/reward replay tests exercise the pending-to-complete transition.
The caller must retain the plan/witness pins separately; this local review
does not independently authenticate their source, prove complete history,
or authorize signing or production use.

The optional durable progress store uses a dedicated private directory
outside the repository and the receipt journals. Initialize with a separately
retained expected opening digest; advance under an exclusive local writer
lock with both separately retained current and next digests. Committed
bytes are retained on rejected transitions and an interrupted temporary
write blocks read/advance. An uncertain commit is idempotent only when the
stored checkpoint is the exact expected next digest, linked to the requested
prior digest, and still matches a fresh review of the paired receipt sources.
A duplicate writer cannot append another transition. This is a local
read-only witness, not a signer/process lock for the production engine.

Private candidate funding and delivery can consume that store using
`combinedProgressStore: {directory, expectedPlanDigest, expectedCurrentDigest}`
instead of the in-memory progress guard. They re-review the exact stored
checkpoint and report only its digests and count-only accounting; the path
and receipt rows do not leave the private review. Both forms cannot be used
together. No capacity is released and no recipient RPC is made when ceilings
remain held. The historical paired test verifies private-file restart,
concurrent writers, stale/incorrect pins, restored bytes, hard links and
interrupted writes, using actual signed historical receipts and synthetic
RPC opening/index/snapshot evidence.

Progress witness schema 2 additionally commits to each mixed/holder
journal's opening, exact prior head and lineage index. An alternate
journal with identical receipt prefixes but different checkpoint history
is not a continuation. The previous head must occur at the same position
in both successor lineages. Schema 1 is rejected, not automatically
re-pinned; a fresh independently reviewed rehearsal is necessary.
