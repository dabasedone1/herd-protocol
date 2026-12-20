# HERD — unsigned mainnet launch preparation

**Status:** offline preview only. The owner authorized preparation, not mainnet signing or broadcasting. The preview's blockhash is deliberately unusable on-chain.

Approved parameters:
- Meteora DBC, name HERD, ticker HERD; 1 billion supply, six decimals.
- Initial market cap: 30 SOL. Migration target: USD 33,000, translated into SOL using a fresh documented quote before approval.
- 5 SOL initial purchase, funded by owner-controlled wallet `6ixpHZ1PZLD58VPpCGEm6apnHUe5CpdYp8E9mPGRt7jg`. Transaction fees and rent are additional.
- Gross trading fee: 3.30%; allocation 1.20% buyback/airdrop, 1.44% holder rewards, 0.66% Meteora. The allocation is a backend settlement split, not a guarantee of returns. Confirm actual fee collection and migration routing on-chain.
- 100% permanent liquidity lock, subject to exact migration configuration validation.
- Fee claimer: `FdAch9AJ35ZkJ1EWRJxiwT5rJ6BpXSV6gp1HFLMeCneQ`; leftover receiver: `Hr2TuCPNbzf7YUYXLoBwY2t1R6mVz1P7jtVVaLxL5JW9`.

## Owner-only prerequisite

In a trusted interactive terminal on the owner's own device, from this directory, with Node 24 and npm:
```sh
npm ci
node local-launch-keys.mjs --i-am-on-my-own-device
```
Only share the printed public mint/config/pool addresses. Private files are in a new directory in the owner's home, never in the repository. Do not upload them to Railway, GitHub or chat. This command does not fund, sign, or submit any transaction. It refuses to overwrite existing files. If files already exist, recover public keys locally rather than generating replacements.

## Review process

1. Confirm production mint and config public keys, distinct from all devnet accounts; verify a public, preferably immutable token metadata URI with HERD name, ticker, image, description and official site.
2. Verify finalized mainnet genesis, program IDs, account nonexistence, deployer funding (5 SOL plus rent and fees), and no pre-existing nonzero wrapped SOL account at the payer. Refresh SOL/USD and explicitly agree on slippage and transaction costs.
3. Generate the unsigned SDK preview with the verified public inputs: `HERD_MAINNET_MINT`, `HERD_MAINNET_DBC_CONFIG`, `HERD_METADATA_URI`, `HERD_SOL_USD_PREVIEW`, `HERD_LAUNCH_SLIPPAGE_BPS`, `HERD_ENABLE_TRANSACTIONS=false`; run `node prepare-mainnet-launch.mjs`. The preview cannot be signed for live use and contains no private keys.
4. Inspect real serialized instructions, fresh finalized account state, rent, fees, all authority fields, quote and minimum output. Simulate without submission; pool creation simulation requires config state, so the second dependent transaction cannot be fully simulated against current mainnet before the first lands unless using an appropriate isolated state simulation. Review both messages independently before any signing. The config creation needs the owner's deployer and new config signatures; the pool creation and first buy need the owner's deployer and new mint signatures.
5. Obtain explicit approval of the finalized launch plan. No broadcast is authorized by this preparation. After any separately authorized launch, verify finalized configuration and pool before enabling production settlement; independently review signer policies, fee routes, recipient selection, and funded mainnet settlement controls. Do not infer that offline preview or devnet evidence proves mainnet readiness.

The metadata URI, actual launch keys, live balance, fresh blockhash, final slippage and complete live simulation remain unverified. Production signing remains disabled.
