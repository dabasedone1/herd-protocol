# Portable budget-bound devnet archive

Use the strict signed-message paired transcript sequence to rebuild an
independent launch-budget comparison and indexed archive without permanently
storing duplicate source journals. All source captures, scenario data and
separately retained commitments are private.

- Derive a proposal with `derivePairedSequenceLaunchBudgetCheckpoints`:
  provide the opening proposal, complete bounded transcript sequence, its
  independently retained digest, and `{proposal, expectedDigest,
  expectedPairs}` for the hypothetical launch scenario. Supply one exact
  independently retained mixed/holder pair pin for every window. The result
  includes the proposed budget and indexed commitments in chronological
  order. The destination database is not read.
- Review and retain those commitments independently before writing.
  Initialize a separate devnet-only index with
  `requireLaunchBudgetProgress: true`. Call
  `advancePairedSequenceLaunchBudgetIndex` with the transcript prefix and
  transition `{expectedSequenceDigest, scenario, expectedProgressDigests,
  prior, next}`. Every prefix witness is recomputed and checked. The prior
  must be the immediately preceding indexed commitment, or the exact next
  commitment for an explicit replay. Initialize only at the first window.
- Open the archived generation using the exact independently retained
  indexed checkpoint. No source directories or raw transcript are exposed
  in the archive envelope. A skipped prefix, changed scenario, altered
  receipt, mismatched witness or contradictory transcript blocks the write.

All reconstruction uses temporary private directories removed on return or
ordinary exception. A process kill may leave the temporary directories on
disk; preserve private filesystem permissions and remove abandoned temporary
copies after review. The existing atomic SQLite writer protects the prior
generation. This is a local observation-integrity rehearsal; no verification
of completeness, external RPC provenance, spendable funds, holder eligibility,
policy changes, signing, payment retry, deployment or public feed activation
is implied.
