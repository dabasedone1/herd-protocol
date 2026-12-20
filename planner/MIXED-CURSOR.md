# Durable mixed settlement observation — devnet only

`mixed-cursor-journal.mjs` connects the previously verified mixed-history
review to a persistent read-only checkpoint. It does not call the synthetic
payment planner, calculate spendable funds, reserve or authorize a payment,
or construct, sign or broadcast a transaction. The existing deployment and
all fee policies, spending caps and website statistics are unchanged.

Initialize a dedicated private directory with an explicitly reviewed opening
slot, treasury lamports and shared token-account balance, the two pinned
self-paid claim scopes, all ten required history anchors, the reviewed mint
supply, and bounded scan limits. The opening checkpoint is supplied by the
operator; it is not presumed independently verified. A refresh receives an
exact reviewed list of expected delivery and reward signatures (or an empty
list), not an instruction to make payments.

Each refresh checks the devnet genesis and reads treasury, inventory and mint
at one finalized `getMultipleAccounts` context. It requires a plain system
treasury, initialized legacy SPL inventory for the pinned mint and owner
without delegate/close authority, and a six-decimal initialized mint with
matching supply and revoked mint/freeze authorities. It pins history collection
to the returned context slot, not the requested minimum slot. Later finalized
activity is deferred to a later scan; history is scanned back to every exact
anchor. Existing strict receipt parsers check claims, supported buys, expected
delivery and rewards. Missing expected receipts, unsupported activity,
unexpected recipient/cost, late observations, missing anchor membership,
unexplained balance changes and closing mismatches block advancement.

The journal writes checked normalized observations, a digest of each parsed
receipt representation, its anchored addresses, and pre/post treasury and
inventory accounting checkpoints. The raw RPC bodies and credentials are not
stored. On restart it replays a checksum chain, verifies unique receipt
identities, finalized slot/order, expected payment amounts/limits, exact
balance continuity, and reconstructs all candidate history anchors from the
observations. A same-slot consistent refresh is a no-op, and an already
observed expected signature is rejected before RPC. It persists only after
validating the entire candidate journal, using an exclusive lock, fsync and
atomic replacement. A stale lock or temporary file stops processing and needs
review rather than automatic reset. The directory must remain private and have
a single writer; the checksum is not cryptographic authentication against a
privileged writer or malicious RPC.

Tests exercise two consecutive synthetic windows (DBC and DAMM claims followed
by a reviewed delivery and reward), a bounded slot that defers newer receipts,
restart, no-op replay, missing anchor, stale/incorrect account snapshot, unknown
or wrong settlement, cost/balance mismatch, read timeout, stale lock, interrupted
write, wrong network and journal tampering. The fixed operator receipt export
does not contain exact finalized account snapshots, complete indexed history or
block ordering; it cannot establish live end-to-end cursor advancement. The
snapshot adapter still requires independent, complete devnet RPC evidence.
Unsupported sales, migration and expanded account scope still need separate
review. No observed balance or receipt is promoted to spendable funds, holder
age, recipient eligibility or current fee entitlement. No mainnet use.

Run `node --test *.test.mjs planner/*.test.mjs` using Node 24.
