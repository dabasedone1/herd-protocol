# Bounded read-only runtime incident capture and restart halt

On Dec 21, 2026 (UTC+8) the bounded Railway query showed three successful
15-minute rounds (04:30, 04:45, 05:00) followed by repeated blocked rounds
beginning at 05:15. They reported 15 known campaign receipts, one new
unclassified signature and zero transactions sent. The active deployment
subsequently reported CRASHED. The new observed signature was:

```
2KDzpfJed2dKXZAaCy55GU6tBdjqiQXpkbWaRYDNnsbXMAXmoXoMnDvahKjN3F7XDktKvfC5rCA4pzwLziPi3WRh
```

It is not contained in the original reviewed 25-receipt export. The log report
does not establish what it did. Do not allowlist, rerun or infer the type of
this receipt. The new development branch latch described in RAILWAY.md fixes
the automatic retry-on-restart gap in the standalone **read-only** runner,
not the already deployed main branch.

From a permitted devnet RPC environment with existing Node 24 and the
development checkout, one private evidence capture is available:

```sh
node planner/validate-runtime-incident.mjs --record \
  2KDzpfJed2dKXZAaCy55GU6tBdjqiQXpkbWaRYDNnsbXMAXmoXoMnDvahKjN3F7XDktKvfC5rCA4pzwLziPi3WRh \
  "$HOME/Desktop/herd-runtime-incident.json"

node planner/validate-runtime-incident.mjs --replay "$HOME/Desktop/herd-runtime-incident.json"
```

The existing HTTPS devnet RPC URL can be supplied privately via
`HERD_DEVNET_RPC_URL`. No key or URL is printed or saved. A new capture
requires devnet genesis, finalized watermark, matching parsed receipt
identity, block membership/order evidence and membership in every referenced
fixed analytics index (treasury, DBC pool, DAMM pool). It searches bounded
finalized index pages back to the incident. Missing index evidence is
explicitly reported. An existing signature is checked cryptographically if
its exact message format is supported; unsupported or invalid messages remain
not verified. **No classification**, claim/fee admission, eligibility, custody
permission or restart/unlock is inferred from these observations. Any scope
or raw receipt/block conflict, timeout or failed RPC stops the capture without
retrying. At most 18 reads, four 100-signature pages per referenced index,
five minutes and 16 MiB evidence are accepted. The output file is private
and created exclusively; don't commit it. Replay checks the digest and exact
read/clock/summary consistency, not authenticity or completeness of an
operator-supplied transcript. It does not perform any RPC calls.

Local fixture tests verify a new unknown receipt, missing/conflicting index
membership, invalid genesis, outside scope, block conflict, timeout,
corruption and replay. Separate runner fixtures verify first blocked
observation, restart without reads, legacy blocked snapshot, healthy
one-round deduplication, sanitized transport failure, corrupted/local
interrupted state and a failed durable incident write. No new real RPC read
was performed or transaction sent. The current live unknown receipt still
requires raw independently checked evidence and review before recovery.
