# Read-only collection and fee-claim evidence

`receipt-scan.mjs` uses an injected read-only RPC adapter, verifies devnet genesis, pins a finalized slot watermark, pages each configured address back to an explicit prior signature and slot, cross-deduplicates, verifies transaction status and scope, and orders results using finalized blocks. It returns proposed cursors only. A missing anchor, page cap, inconsistency or unrecognized activity must block any cursor commit or planning. This is not proof of complete holder history; RPC retention, pagination consistency, chain clock/boundary selection, actual verified address anchors and discovering all token-account transfers require validation. The collector has only been exercised with deterministic mocks, not an independent live RPC scan.

`claim-evidence.mjs` recognizes the pinned legacy DBC partner `claim_trading_fee` and DAMM v2 `claim_position_fee` layouts with quote token B = native wrapped SOL. Checks instruction discriminator, program, scoped roles, authority signer, quote-vault pre/post balances and the corresponding parsed inner SPL transfer. It returns `unsettled-claim-evidence` and **zero spendable lamports**. The layouts came from the locally installed SDK IDLs. Scope is supplied by the fixture; ownership/position entitlement still requires independently verified account data. Unsupported instructions, Token-2022, inverted quote side, additional instructions touching the vault and ambiguous transfers are rejected. Native unwrapping and rent-aware treasury credit settlement are not implemented, nor are swaps, transfers and other receipts decoded for the recurring planner. Do not promote such evidence to a fee event without settlement and duplicate protection.

Run `node --test runner.test.mjs planner/*.test.mjs`. No RPC calls, keys or transactions in fixtures. The branch is not configured to run on Railway; the existing fixed-campaign read-only runner remains unchanged. Reference: https://solana.com/docs/rpc/http/getsignaturesforaddress and https://solana.com/docs/rpc/http/getblock.

### Finalized intra-slot ordering and restart safety

The shared read-only collector now verifies newest-first address-index order
against the finalized block's transaction positions, including order across
pagination boundaries and the exact prior anchor if newer transactions occur
in its slot. An index which reverses two receipts, omits the anchor from the
block, or reports an earlier receipt as newer blocks observation and cursor
advance. Future-slot rows remain deferred. An opening anchor in an older slot
does not require an extra RPC read merely to revalidate its previously
reviewed checkpoint. A proposed head is thus the newest *observed* receipt in
that index, not merely the first arbitrary within-slot row.

Finalized block signatures are indexed once per block, with exact membership,
duplicate-signature and safe timestamp checks; a separate one-million-entry
aggregate bound limits the block membership work per scan. Large windows
exceeding the bound require a reviewed smaller scan, not partial advancement.
Transaction account keys must be distinct and valid base58-shaped scoped keys.
These checks apply to claim journals, mixed settlement and holder windows,
and trader discovery, without granting any history-completeness guarantee or
payment authority. A conflicting/omitted index result cannot be treated as
successful simply because the receipt amounts reconcile.

Tests include three synthetic valid claims in one block across page
boundaries, one index reversing the order, byte-for-byte journal retention on
failure, a successful retry pinning the latest head, restart without duplicate
credit, and a later-reported same-slot receipt requiring reconciliation. The
new-account same-slot anchor checks use synthetic block membership; existing
historical receipt replay tests continue to use the operator's fixed bundle
and isolated adapters. No live RPC source authentication, signing, transaction
submission, or worker deployment is implied.
