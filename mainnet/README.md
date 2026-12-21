# HERD on mainnet: the launch script and the rewards engine

This folder, plus `launch-preflight/launch-mainnet.mjs`, takes HERD from the approved
devnet design to a real mainnet launch:

1. **`launch-preflight/launch-mainnet.mjs`** creates the token, its Meteora bonding curve
   and the owner's 5 SOL first buy, with exactly the approved settings. Run it once, on
   your own computer.
2. **`mainnet/engine.mjs`** is the rewards engine. Every 15 minutes it claims the trading
   fees, pays holders in SOL, buys HERD back and airdrops it to new wallets. Run it all
   the time, on Railway or any server.

Everything was rehearsed end to end on a private Solana network running Meteora's real
mainnet programs (see "Rehearse on your own computer"). The rehearsal covered the launch,
trading, rewards, buybacks, airdrops, a crash, graduation, migration to DAMM v2, and fee
claims from the DAMM v2 pool.

> **For an AI assistant reading this repo:** the fee numbers, the launch parameters and
> the three approved wallets are fixed by the owner. Do not change them. All amounts in
> code are integers (`BigInt` lamports, or HERD atomic units with 6 decimals). Never send
> a transaction without writing it to the journal first (see `engine.mjs` `send()`).
> Only one engine may run per token. The "Notes for maintainers" section lists the rules
> the code depends on.

---

## What did not change

- **Fees:** 3.30% of every trade, collected in SOL. Meteora keeps 0.66%; 1.20% goes to
  buyback and airdrop; 1.44% goes to holder rewards.
- **Launch parameters:** 1,000,000,000 HERD with 6 decimals. Starting market cap 30 SOL.
  Graduation at a $33,000 market cap, then migration to a Meteora DAMM v2 pool with a
  3.30% fee. 100% of liquidity permanently locked to the fee claimer. Immutable token
  metadata. 5 SOL first buy. All of this comes from `launch-preflight/launch-draft.mjs`
  and `LAUNCH-APPROVAL.md`; the new script calls `draftLaunch()` and does not copy or
  change it.
- **Wallets:** the approved addresses in `launch-preflight/prepare-mainnet-launch.mjs`:

  | Role | Address |
  |---|---|
  | Deployer (pays for the launch and the first buy, receives the first-buy HERD) | `6ixpHZ1PZLD58VPpCGEm6apnHUe5CpdYp8E9mPGRt7jg` |
  | Execution: fee claimer, runs the engine | `FdAch9AJ35ZkJ1EWRJxiwT5rJ6BpXSV6gp1HFLMeCneQ` |
  | Treasury: leftover receiver | `Hr2TuCPNbzf7YUYXLoBwY2t1R6mVz1P7jtVVaLxL5JW9` |

  On mainnet both scripts refuse any other execution wallet.
- **Existing code:** the devnet worker, discovery, the preflight tools and all their tests
  are untouched. The engine reuses `analytics.mjs` (ranks), `fee-policy.mjs` (the 120/144
  split) and `planner/prelaunch-queue.mjs` (airdrop candidates) as they are.

## Where the money goes

| Of each trade | Who gets it | How |
|---|---|---|
| 0.66% | Meteora | Kept by the protocol (20% of the 3.30% fee) |
| 2.64% | Execution wallet (fee claimer) | The engine claims it every round |
| ↳ 1.20% (120 of 264) | Buyback and airdrop pot | Buys HERD and airdrops it to new wallets |
| ↳ 1.44% (144 of 264) | Holder reward pot | Shared among holders, paid in SOL |

Example: 100 SOL of trading gives a 3.30 SOL fee: 0.66 to Meteora, 1.20 to buyback and
airdrop, 1.44 to holders. After graduation the DAMM v2 pool charges the same 3.30% and
Meteora again keeps 20%. The rehearsal measured exactly 2.64% arriving at the fee claimer.

---

## Before launch: checklist

- [ ] Node.js 24 (`node --version`).
- [ ] A mainnet RPC URL, e.g. Helius. The engine needs `getProgramAccounts` (Helius allows it).
- [ ] The **deployer** wallet holds at least **5.1 SOL**: 5 SOL for the first buy plus
      about 0.1 SOL for accounts and fees. The real cost is about 0.03 SOL; the rest stays
      in the wallet.
- [ ] The deployer's key file on your computer. A Solana CLI JSON file or a Phantom
      private-key export (base58 text in a file) both work.
- [ ] **Token metadata** uploaded somewhere permanent, ideally IPFS or Arweave: a JSON file
      with `"name": "HERD"`, `"symbol": "HERD"` and an `"image"` link. Metadata is
      immutable, so the token keeps this link forever. The script checks the file loads
      and warns if the host is not IPFS or Arweave.
- [ ] The SOL price in USD, checked right before launch. It fixes the $33,000 graduation
      target in SOL, e.g. 220 SOL market cap at $150.
- [ ] The **execution** wallet holds about **0.1 SOL** for network fees (see "The fee float").
- [ ] Decide the points in "Decisions for you" below.

## Step 1: install

```bash
git clone https://github.com/dabasedone1/herd-protocol && cd herd-protocol
(cd launch-preflight && npm ci)
(cd mainnet && npm ci)
(cd damm-preflight && npm ci)       # only for the existing launch-preflight tests
(cd mainnet && npm test)            # 12 tests
(cd launch-preflight && npm test)   # 40 tests
```

## Step 2: make the launch keys (once)

```bash
cd launch-preflight
node local-launch-keys.mjs --i-am-on-my-own-device
```

This writes two new private files, `~/.herd-launch-keys/mint.json` and `config.json`, and
prints the future mint, config and pool addresses. Back the files up offline. Never upload
or commit them. The mint address becomes HERD's token address.

## Step 3: dry run of the launch

```bash
cd launch-preflight
export HERD_RPC_URL='https://mainnet.helius-rpc.com/?api-key=YOUR_KEY'
export HERD_DEPLOYER_KEYPAIR=~/path/to/deployer.json
export HERD_SOL_USD=150                  # the price you checked just now
export HERD_LAUNCH_SLIPPAGE_BPS=100      # 1% minimum-output protection on the first buy
export HERD_METADATA_URI='https://.../herd.json'
npm run launch
```

The dry run sends nothing. It:
- checks the RPC really is mainnet (genesis hash);
- checks the metadata file;
- checks the deployer key matches the approved deployer and has enough SOL;
- builds both transactions with the real Meteora SDK;
- checks them against the approved plan (only the expected programs, exactly one first
  buy of 5 SOL, the right pool, fee claimer and leftover receiver);
- signs them locally and simulates the first one.

It prints the full plan: fees, market caps, the HERD you will receive, the minimum.

## Step 4: launch

```bash
npm run launch -- --send
```

Type `LAUNCH HERD` when asked. The script then:

1. Sends the **config** transaction, waits for it to be finalized, and checks the
   on-chain config has the agreed fee (3.30%), split, lock, migration and authorities.
2. Sends the **pool + first buy** transaction. The pool and the 5 SOL buy are one
   transaction, so nobody can buy before you.
3. Checks the pool, then prints the three lines the engine needs:

   ```
   HERD_MINT=...
   HERD_DBC_CONFIG=...
   HERD_LAUNCH_TIME=...
   ```

A receipt is saved to `~/.herd-launch-keys/launch-receipt.json` after every step.
Running the script again is safe: an existing config is checked and reused, an existing
pool stops it with "Already launched" (and prints the engine lines again). If a
transaction expires without landing, nothing changed; run it again.

Optional: `HERD_PRIORITY_MICROLAMPORTS` (default 200000) sets the priority fee.

## Step 5: start the engine

Start it right after the launch, so hold times are measured from the start.

### 5a. Dry run on your computer

```bash
cd mainnet
export HERD_RPC_URL='https://mainnet.helius-rpc.com/?api-key=YOUR_KEY'
export HERD_MINT=...  HERD_DBC_CONFIG=...  HERD_LAUNCH_TIME=...   # from the launch output
export HERD_SIGNER=turnkey                                        # see 5b
export TURNKEY_ORGANIZATION_ID=...  TURNKEY_API_PUBLIC_KEY=...  TURNKEY_API_PRIVATE_KEY=...
node engine.mjs
```

A dry run reads the chain, simulates the claim and every payment, and prints what it
would do. It writes nothing; it works on a throwaway copy of the state.

### 5b. Signing with Turnkey

The execution wallet `FdAch9...` lives in Turnkey. The engine never sees its key. It
asks Turnkey to sign each transaction with an API key, checks Turnkey returned exactly the
transaction it asked for with a valid signature, and only then sends it.

**The engine runs unattended, so its API user must be allowed to sign alone.** If the
Turnkey policy needs a second approver (a quorum), every round fails with "Turnkey did not
return a signed transaction". Give the engine its own API user with a policy that:

- allows signing **only** with the execution wallet `FdAch9AJ35ZkJ1EWRJxiwT5rJ6BpXSV6gp1HFLMeCneQ`;
- ideally allows **only** transactions that use these programs (Turnkey policies can
  match Solana program IDs; see Turnkey's policy docs for the exact syntax):
  - `11111111111111111111111111111111` (System: SOL payments)
  - `TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA` (Token: HERD transfers)
  - `ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL` (token accounts for airdrop recipients)
  - `ComputeBudget111111111111111111111111111111` (priority fees)
  - `dbcij3LWUppWqq96dh6gJWwBifmcGfLSB5D4DuSMaqN` (Meteora bonding curve: fee claims, buybacks)
  - `cpamdpZCGKUy5JxQXB4dcpGPiikHawvSWAd6mEn1sGG` (Meteora DAMM v2: fee claims, buybacks after graduation)

The wallet only holds the fees, so the most that is ever at risk is unpaid fees, plus the
fee float.

Without Turnkey: `HERD_SIGNER=file` with `HERD_EXECUTION_KEYPAIR=/path/to/key.json`.

### 5c. Run it on Railway

Create a **new service** in the same Railway project, from this repo:

| Setting | Value |
|---|---|
| Build command | `cd mainnet && npm ci` |
| Start command | `node mainnet/engine.mjs --live --loop` |
| Volume | Attach one, e.g. at `/data` (state goes to `/data/herd-engine`) |
| Replicas | **1**. Never run two engines for one token |
| Restart policy | On failure |
| Public domain | None |
| Variables | Everything from 5a, plus any settings below |

Keep the Turnkey private key and the RPC URL in Railway variables, never in the repo.

`--loop` runs one round every UTC quarter hour (+20 s). Logs show each claim, payment,
buyback and airdrop with its transaction signature, and a summary per round. On SIGTERM
(redeploy) it finishes the current step and stops; the next start picks up from the saved
state.

**Airdrop candidates on Railway:** Railway volumes belong to one service. The discovery
worker's database (`/data/mainnet-discovery/observations.sqlite`) lives on the existing
service's volume, so a separate engine service cannot read it. Either give the engine a
list (`HERD_AIRDROP_LIST`, a file with one wallet per line, e.g. on its own volume), or run
the engine in the same service as discovery. The engine always keeps its own record of who
received an airdrop, so nobody gets two either way.

**One service for both (recommended):** `mainnet/railway-service.mjs` runs the discovery
worker and the engine side by side on one volume, so the engine reads discovery's candidate
queue directly. Use these settings instead of the table above:

| Setting | Value |
|---|---|
| Build command | `cd mainnet && npm ci` |
| Start command | `node mainnet/railway-service.mjs` |
| Volume | One, at `/data` |
| Replicas | **1** |
| Restart policy | On failure |

- Discovery starts when `HERD_MAINNET_RPC_URL` is set (a mainnet Helius URL). Start it
  before the launch, so candidates are ready for the first airdrop.
- The engine starts only when `HERD_ENGINE_LIVE=1`. Set that after the launch, once
  `HERD_MINT`, `HERD_DBC_CONFIG`, `HERD_LAUNCH_TIME`, `HERD_RPC_URL` and the Turnkey
  variables are in place. Until then the service stays up and logs what it is waiting for.
- If the engine exits, the service exits too and Railway restarts it from the saved state.
  If discovery stops (three failed samples), the engine keeps running on the candidates
  already collected; check the logs, then redeploy.

### 5d. Check on it

```bash
node mainnet/engine.mjs --status     # what it has claimed, paid, owes, holds; last rounds
```

---

## How holder rewards work

Code: `holders.mjs` (pure functions, unit tested).

- Each round the engine reads every HERD token account and adds them up per wallet.
  Pools, programs and other off-curve owners are not holders. Neither are the excluded
  wallets (execution, treasury and, by default, the deployer).
- HERD a wallet adds becomes a **lot** stamped with the round it was first seen.
  - **Selling or sending away** removes HERD from the **oldest lots first**.
  - A wallet that drops to zero and buys again starts fresh.
- Each lot's weight = amount × the multiplier for its age. The ranks come from
  `analytics.mjs`:

  | Held for | Rank | Multiplier |
  |---|---|---|
  | under 15 min | (too new) | earns nothing |
  | 15 min | Scout | 1.00 |
  | 30 min | Gatherer | 1.25 |
  | 1 h | Herd Member | 1.50 |
  | 2 h | Stampede | 1.75 |
  | 4 h | Vanguard | 2.00 |
  | 8 h | Sentinel | 2.50 |
  | 16 h | Alpha | 3.00 |
  | 24 h | Herd Leader | 4.00 |

- The round's reward pot is shared by weight, to the lamport (largest remainder, nothing
  lost to rounding). If nobody qualifies yet, the pot carries over.
- Each wallet's share is added to what it is owed. It is **paid in SOL once it reaches
  `HERD_REWARD_MIN_SOL`** (default 0.001 SOL), up to 18 wallets per transaction.
- **HERD received from the engine's airdrops never earns rewards.** Only HERD a wallet
  bought (or received from someone else) does.
- The first snapshot after launch stamps everyone at the launch quarter hour when
  `HERD_LAUNCH_TIME` is set, so early buyers are not penalised if the engine starts a few
  minutes late.

## How buyback and airdrop work

- When the airdrop pot reaches `HERD_AIRDROP_MIN_SOL` (default 0.05 SOL) and there are
  candidates, the engine:
  1. sets aside rent for each recipient's new token account (about 0.002 SOL each);
  2. spends the rest of the pot buying HERD (with `HERD_BUYBACK_SLIPPAGE_BPS`, default 3%):
     on the bonding curve, or on the DAMM v2 pool after graduation;
  3. splits the HERD equally between up to `HERD_AIRDROP_WALLETS_PER_ROUND` (default 10)
     wallets.
- **Candidates** come from `HERD_AIRDROP_LIST` and/or the discovery worker's review queue
  (`HERD_DISCOVERY_DB`). The engine skips any wallet that:
  - is excluded;
  - already holds HERD;
  - was airdropped before;
  - is not an ordinary wallet (off the curve, not owned by the System Program);
  - has no SOL.
- Each delivery is recorded in the engine's database. When the discovery database is
  reachable, it is also written there as a `prior-delivery` exclusion.
- If there are no candidates, the pot waits.

## Safety design

- **Journal before send.** Every transaction is written to the database, with the money
  it reserves, before it is sent. After a crash, the engine looks each one up on chain
  first. If it landed, it is recorded once. If not, the money is put back. Nothing is paid
  twice. This is tested with simulated crashes (`engine.test.mjs`) and on the local
  network (`rehearse-local.mjs`).
- **Ledger check.** Every claimed lamport is in exactly one place: reward pot, owed to a
  holder, paid, airdrop pot, spent on buybacks, spent on rent, or in flight. The engine
  checks this after every live round and stops if it ever fails.
- **Solvency stop.** If the execution wallet holds less than the engine owes (for example
  someone moved SOL out), it stops and stays stopped until you fix it and run once with
  `--live --resume`.
- **The fee float.** Network fees and the one-time HERD token account (about 0.002 SOL)
  come from spare SOL in the execution wallet, never from holders' money.
  - Below 0.005 SOL spare, the engine claims nothing and pays nothing, and asks for a
    top-up.
  - Below `HERD_FEE_FLOAT_SOL` (default 0.05) spare, it claims but does not pay.
  - Keep about 0.1 SOL there.
- **Caps.** At most `HERD_MAX_ROUND_OUTFLOW_SOL` (default 25 SOL) leaves the wallet per
  round.
- **Right token only.** Every round checks:
  - the RPC's genesis hash;
  - that the pool belongs to `HERD_MINT` and `HERD_DBC_CONFIG`;
  - that the on-chain fee claimer is the execution wallet;
  - that fees are in SOL.

  The state file remembers which token and wallet it belongs to and refuses another.
- **One round per quarter hour.** A round that already ran is skipped, even after a restart.
- **Dry run by default.** Nothing is sent without `--live`.

## After graduation

- When the curve reaches the graduation threshold, the pool migrates to DAMM v2.
  Meteora normally triggers this itself. Anyone can trigger it; `rehearse-local.mjs`
  shows the call (`migrateToDammV2`).
- The engine notices on its next round, finds the locked DAMM v2 position owned by the
  execution wallet, and from then on claims fees from it and buys back on the DAMM v2
  pool. No settings change.
- Not automated, do these by hand if you want them:
  - **partner surplus**: SOL above the threshold at graduation, withdrawn by the fee
    claimer with the DBC SDK's `partnerWithdrawSurplus`;
  - **leftover tokens**: sent to the treasury with `withdrawLeftover`.

---

## Settings

### Engine (`mainnet/engine.mjs`)

| Variable | Required | Default | Meaning |
|---|---|---|---|
| `HERD_RPC_URL` | yes | | Mainnet RPC (https). Must allow `getProgramAccounts` |
| `HERD_MINT` | yes | | From the launch output |
| `HERD_DBC_CONFIG` | yes | | From the launch output |
| `HERD_LAUNCH_TIME` | recommended | | From the launch output (milliseconds) |
| `HERD_SIGNER` | | `file` | `turnkey` or `file` |
| `TURNKEY_ORGANIZATION_ID`, `TURNKEY_API_PUBLIC_KEY`, `TURNKEY_API_PRIVATE_KEY` | for Turnkey | | The engine's API user |
| `TURNKEY_API_BASE_URL` | | `https://api.turnkey.com` | |
| `HERD_EXECUTION_KEYPAIR` | for `file` | | Path to the execution key file |
| `HERD_STATE_DIR` | | `$RAILWAY_VOLUME_MOUNT_PATH/herd-engine`, else `./state` | Where the SQLite state lives. Back it up |
| `HERD_AIRDROP_LIST` | | | File of candidate wallets (one per line, or a JSON array) |
| `HERD_DISCOVERY_DB` | | `$RAILWAY_VOLUME_MOUNT_PATH/mainnet-discovery/observations.sqlite` if present | Discovery worker database |
| `HERD_EXCLUDE` | | | Extra wallets never rewarded or airdropped (comma separated) |
| `HERD_EXCLUDE_FILE` | | | Same, from a file |
| `HERD_REWARD_DEPLOYER` | | off | `1` lets the deployer earn rewards |
| `HERD_MIN_CLAIM_SOL` | | 0.01 | Claim fees once at least this much is waiting |
| `HERD_REWARD_MIN_SOL` | | 0.001 | Pay a holder once owed this much (minimum 0.00089088) |
| `HERD_AIRDROP_MIN_SOL` | | 0.05 | Buy back and airdrop once the pot reaches this |
| `HERD_AIRDROP_WALLETS_PER_ROUND` | | 10 | Recipients per round (1–50) |
| `HERD_BUYBACK_SLIPPAGE_BPS` | | 300 | Buyback slippage (300 = 3%) |
| `HERD_FEE_FLOAT_SOL` | | 0.05 | Spare SOL needed before paying |
| `HERD_MAX_ROUND_OUTFLOW_SOL` | | 25 | Cap per round |
| `HERD_PRIORITY_MICROLAMPORTS` | | 100000 | Priority fee |
| `HERD_REWARD_BATCH` / `HERD_AIRDROP_BATCH` | | 18 / 6 | Recipients per transaction |
| `HERD_CLUSTER` | | `mainnet` | `devnet` or `localnet` for tests |

### Launch (`launch-preflight/launch-mainnet.mjs`)

| Variable | Required | Meaning |
|---|---|---|
| `HERD_RPC_URL` | yes | Mainnet RPC (https) |
| `HERD_DEPLOYER_KEYPAIR` | yes | Path to the deployer key file |
| `HERD_SOL_USD` | yes | SOL price now; fixes the $33,000 graduation target in SOL |
| `HERD_LAUNCH_SLIPPAGE_BPS` | yes | 0–100; minimum HERD from the first buy |
| `HERD_METADATA_URI` | yes | https link to the metadata JSON, at most 200 characters |
| `HERD_LAUNCH_KEYS_DIR` | | Default `~/.herd-launch-keys` |
| `HERD_PRIORITY_MICROLAMPORTS` | | Default 200000 |

`HERD_CLUSTER`, `HERD_TEST_*` and `HERD_SKIP_METADATA_CHECK` exist only for test networks
and are ignored on mainnet.

---

## Decisions for you

The code picks a default for each of these. Change what you disagree with before launch.

1. **The deployer does not earn rewards** (it holds about 14% from the first buy and would
   take a large share). Set `HERD_REWARD_DEPLOYER=1` to change that.
2. **Sells come off the oldest HERD first**, so selling part of a bag lowers its rank.
   The alternative is newest-first.
3. **Airdropped HERD never earns rewards**, so recipients cannot farm rewards from free
   tokens.
4. **Unsolicited airdrops.** Sending tokens to wallets that never asked can look like spam
   in some wallets. Your discovery queue and opt-out exclusions are built for this; review
   who you target.
5. **The 5 SOL first buy is about 14% of supply** (141M HERD at $150/SOL), visible on
   chain from the first block.
6. **Metadata is immutable.** Name, ticker and image link can never change. Use a
   permanent host.
7. **The graduation target is fixed in SOL at launch** from `HERD_SOL_USD`. If SOL moves,
   graduation happens at a different dollar figure.
8. **Partner surplus and leftover tokens after graduation** are not handled by the
   engine; see "After graduation".
9. **Network fees come from the execution wallet's float**, not from the fees, so holders
   get exactly 1.44% and the buyback exactly 1.20%. Token account rent for airdrop
   recipients comes out of the airdrop pot.

## Rehearse on your own computer

Everything above can be run against a private Solana network with Meteora's real
programs, with throwaway wallets and pretend SOL. Install the Solana CLI (Agave), then:

```bash
solana-test-validator --reset --ledger /tmp/herd-ledger --rpc-port 8899 \
  --url https://api.mainnet-beta.solana.com \
  --clone-upgradeable-program dbcij3LWUppWqq96dh6gJWwBifmcGfLSB5D4DuSMaqN \
  --clone-upgradeable-program cpamdpZCGKUy5JxQXB4dcpGPiikHawvSWAd6mEn1sGG \
  --clone-upgradeable-program metaqbxxUerdq28cj1RbAWkYQm3ybzjb6a8bt518x1s \
  --clone A8gMrEPJkacWkcb3DGwtJwTe16HktSEfvwtuDh2MCtck
```

In another terminal:

```bash
cd mainnet && npm run rehearse
```

It ends with `REHEARSAL PASSED` after:
- the launch, through `launch-mainnet.mjs --send`;
- trading on the curve;
- a dry run, then live rounds (claim, 120/144 split, ranks, payments, buyback, airdrop);
- a simulated crash;
- graduation and migration to DAMM v2;
- trading on DAMM v2, a DAMM v2 fee claim, a buyback on the pool and a second airdrop;
- a ledger check after every step.

Throwaway keys go in `mainnet/rehearsal/`, which is git-ignored. The validator's data
grows by tens of MB a minute; stop it and delete `/tmp/herd-ledger` afterwards.

## Files

| File | What it does |
|---|---|
| `launch-preflight/launch-mainnet.mjs` | The launch: checks, builds, simulates, sends, verifies, prints engine settings |
| `launch-preflight/launch-mainnet.test.mjs` | Tests for its checks (settings, metadata, transaction and config verification) |
| `mainnet/engine.mjs` | The rounds: claim, split, rewards, buyback, airdrop, recovery, status, CLI |
| `mainnet/holders.mjs` | Holder lots, ranks, weights and allocation (pure functions) |
| `mainnet/store.mjs` | SQLite state: pots, owed, lots, deliveries, journal, ledger check |
| `mainnet/pool.mjs` | Meteora: finds the pool (curve or DAMM v2), builds claims and buybacks |
| `mainnet/chain.mjs` | RPC, Turnkey/file signing, sending and confirming, reading what a transaction did |
| `mainnet/settings.mjs` | Reads and checks every setting |
| `mainnet/engine.test.mjs`, `holders.test.mjs` | Accounting and rewards tests (fake chain, no network) |
| `mainnet/rehearse-local.mjs` | The full local rehearsal |

## Notes for maintainers (and AI assistants)

- Fee split: `POLICY=launchFeePolicy(0)` from `launch-preflight/fixture-planner/fee-policy.mjs`.
  `splitPolicyFee` gives 120/264 to airdrop and the remainder to rewards. Do not
  re-implement it.
- Money is `BigInt`. Never use floating point for lamports or HERD.
- `Engine.send()` reserves money and writes the journal in one database transaction,
  **after** signing and **before** sending. `settle()` applies the result.
  `recover()` handles anything left open. Keep that order.
- `Store.checkLedger()` must hold after every change: claimed = reward + airdrop + owed +
  paid + buyback + rent + in flight.
- A claim's amount is measured from the chain (`effects()`: SOL change plus the network
  fee), not from the quote.
- The engine creates the execution wallet's HERD token account once (`ensureTokenAccount`),
  so a fee claim never pays rent out of the claimed SOL.
- Only one engine per token and state directory. Railway replicas must stay at 1.
- Run `npm test` in `mainnet/` and `launch-preflight/`, and the rehearsal, after any change.
