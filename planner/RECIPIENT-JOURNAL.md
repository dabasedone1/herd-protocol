# Persistent recipient reservations — devnet fixtures only

A separate, explicitly initialized journal keeps synthetic recipient reservations across runs. Each batch (maximum 30 synthetic identifiers) has a canonical fingerprint; exact replay returns the existing reservation without writing. A conflicting batch or any previously reserved recipient rejects the entire new batch. Read back the excluded identifiers for queue refreshes. The journal never marks a recipient paid, never releases a reservation, never signs, sends, builds transactions or spends funds.

The file is replaced atomically after fsync under an exclusive lock, followed by a directory fsync, on a suitable local Linux filesystem. Missing, malformed, mismatched, corrupt or ambiguous state stops processing. Stale locks or temporary files halt for review, not automatic cleanup. Never manually reinitialize a missing previously used journal: this would lose durable exclusion history. The checksums detect ordinary record corruption, not malicious tampering or deleted history. Multi-replica distributed locks, backup/rollback protection, production store migration, independent recipient eligibility, real on-chain finality settlement, authenticated approvals and review remain mandatory. This module is not wired to Railway or the live site.

Run: `node --test runner.test.mjs planner/*.test.mjs`.
