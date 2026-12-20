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
