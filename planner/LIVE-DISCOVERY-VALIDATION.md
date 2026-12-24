# Bounded live discovery evidence (devnet only)

This command performs a disposable read-only rehearsal of the discovery index
and wallet screening path. The original website, persistent service state,
signing wallets and deployment are unchanged. It uses Node 24 and an HTTPS
devnet RPC endpoint. The RPC URL can be supplied privately through
`HERD_DEVNET_RPC_URL` (never in the source code or evidence file); otherwise
it uses the public devnet RPC. A node must support finalized account history.

From the development checkout:

```sh
node planner/validate-live-discovery.mjs --record "$HOME/Desktop/herd-discovery-review.json"
```

The default source is the original HERDTEST DAMM pool, anchored at its last
known test buy. No independent positive trader evidence is assumed. For a
different reviewed devnet source, supply a private JSON config file as the
second argument after the output path. The config shape is
`{network:"devnet",mode:"read-only",sources:[{id,scope,watermark,anchors}],excludedWallets:[]}`.
Scopes and all three anchors use the formats in `TRADER-DISCOVERY.md` and
`validateDiscoveryScope` / `validateDiscoveryAnchors`. Review the pool's
program, vaults, mint, authority, treasury and exact anchor identities before
using it; this command does not discover or authenticate source configurations.
At most four sources, 200 receipts per source, 400 signature entries per
anchor, 1,500 RPC calls and 32 MiB evidence are accepted. No retry occurs
after a read fails. The output file is created only after a completed bounded
read, with permission 0600 and no overwrite.

The command pins a fresh finalized slot, checks devnet genesis, stages a
temporary SQLite index, checks each source through that slot, deduplicates
and ranks independently funded buy observations, and checks a bounded prefix
of up to 100 non-excluded wallets for native balance and the HERDTEST mint
account. Fixed test wallets and scoped treasury accounts never enter the
screened candidate prefix. The known test holders serve as separate current
account-screening controls even when no independent wallet is found.
An unsupported or missing history window stops the run; the temporary index
is removed even on failure. The transcript stores requested methods, parameters,
responses and clock samples, never the authenticated endpoint URL or API key.

The evidence file contains public on-chain data but should be kept private
and must not be committed to the repository. Replay requires no RPC access:

```sh
node planner/validate-live-discovery.mjs --replay "$HOME/Desktop/herd-discovery-review.json"
```

Replay requires the exact request order, arguments, clock samples and summary,
and rejects missing/extra/contradictory evidence. It does **not** authenticate
a supplied transcript or prove completeness of a node's account history.
Results distinguish a blocked window, no positive observation, and a positive
observation screened but not eligible. None certifies real identity, meme-coin
coverage, completeness of prior recipient/opt-out history or payment authority.
A positive observation still requires independent review. Only the already
supported narrow buy layouts are tested; this is not a broad Solana trader
crawler and does not prove 50,000+ live-wallet coverage.

The fixture test exercises the same end-to-end capture and replay path with
an independent simulated buy, exclusion checks, three existing-token-account
controls, blocked activity, stale block time, tampered evidence and wrong
network. Historical operator export negative evidence is separate from a live
RPC read. All outputs retain eligibleRecipients=0 and transactionsSent=0.

### Durable offline transcript transition (development only)

For a reviewed opening capture, retain the SHA-256 of its exact JSON
serialization separately from the evidence file. Use
`deriveDiscoveryTranscriptWitness(bundle, expectedDigest)` to reconstruct the
opening and next index commitments in a disposable SQLite index. For up to
eight consecutive captures, `deriveDiscoveryTranscriptSequenceWitness(initialConfig,
entries)` reconstructs the full sequence (each entry supplies `bundle` and
`expectedDigest`); retain the resulting prior/next pairs separately. Missing
epochs, changed scope or cursors, unclassified receipts, and contradictory
transcripts reject. The bounded helper is not an indefinite archival strategy.

After reviewing independently retained commitments,
`applyDiscoveryValidationTranscript(privateIndexPath, initialConfig, bundle,
expectedDigest, {prior, next})` replays the captured RPC methods locally
without new RPC calls. It verifies the opening full-index commitment, matches
every source scope and anchor, advances every source together under one
SQLite write transaction, and verifies the expected next full-index
commitment before commit. A mismatch rolls back all source windows and
observations. Restart reads must use the separately retained next checkpoint;
an already applied capture with its old prior is rejected. A no-buy
continuation still advances its observed cursor without erasing prior trades.

These are private observation-only transitions, not a recipient or settlement
approval path. The transcript digest and index commitments detect changes
relative to the retained evidence; they do not independently authenticate RPC
data, ensure all account history is present, or establish live eligibility.
Do not publish raw captures or candidate rankings. The tests exercise two
synthetic sources, one positive buy, an empty continuation, mismatched next
commitment rollback, contradictory evidence and stale replay. No signer,
network send, production configuration or funded obligation is involved.

### Join a strict discovery archive to funded observation

For an explicit offline audit, `auditDiscoveryValidationSequence` accepts
the private index path, original strict devnet source config, bounded entries
(each exact capture and separately retained digest), and one independently
retained `{prior,next}` commitment per capture. It reconstructs the entire
sequence in disposable storage, compares every transition and audits the
destination through a read-only SQLite connection. Eight captures and 32 MiB
aggregate evidence are the maximum. A stale or altered archive, omitted
window, legacy capture, or wrong commitment fails closed.

The private staged funded capture/replay accepts this optional guard as
`discoverySequence: {entries, expectedTransitions}`. Its final commitment
must equal `expectedDiscoveryCheckpoint`; its last observation must be fresh
for the review and cover the paired reservation watermark. The exact original
guard is included in the funded transcript fingerprint. It is checked before
candidate observation, and the destination commitment is checked again
afterward. This adds an offline consistency audit even at zero coverage;
zero coverage still makes no recipient RPC. The result reports only the
sequence count, verification flag and commitment digest. No full history,
independent RPC authenticity, eligibility, payment or release is established.
