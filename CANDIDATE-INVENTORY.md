
SolRadar archive observations have a separate strict candidate-only schema.
The legacy displayed 24h/7d activity format and the 30d observed-count format
retain matching source, window, reported relative age, rank and trade count.
The optional historical wallet link must be empty or match the canonical row
address. The displayed volume in older supplemental evidence is descriptive
only: primary profit, volume, PnL, venue attribution and score cannot be
inferred. Relative age is checked against the reported window, allowing the
archive's four-decimal hour rounding. No provider record constitutes full
history, independently verified activity, final on-chain eligibility, or
delivery authorization. Existing attributed-provider schemas remain separate.

### Optional private archive consistency witness (devnet rehearsal only)

The portable `launchBudgetSequence` guard on staged candidate review, funded
observation capture and offline replay can also include
`indexedArchive: {file, expectedCheckpoint}`. Supply a privately stored
progress-bound indexed devnet model and its separately retained full final
checkpoint. The guard reconstructs every pinned launch-budget window, compares
the reconstructed final checkpoint to the supplied one, then audits every
indexed row before accessing staged candidates or observing recipients. It
re-audits after observation; stale or modified archives fail closed. The
result exposes only the verification flag and content digest, never wallet
records or archive paths. This is an optional local consistency witness, not
an atomic cross-database lock, RPC authentication, eligibility determination,
or payment authorization. It does not create or advance the archive.
