import {TESTNET} from '../analytics.mjs';
import {planAirdrop} from '../airdrop-plan.mjs';
import {createDevnetReadRpc} from './read-only-rpc.mjs';

const tokenProgram = 'TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA';
const requireValid = (ok, label) => { if (!ok) throw Error(label); };
const natural = n => Number.isSafeInteger(n) && n >= 0;
const units = n => typeof n === 'bigint' && n >= 0n && n < 2n ** 64n;

// Single read-only preview. Always budget creation for every destination.
// The acquisition limits must already exclude rewards and all open reservations.
// Fee ceilings must include signatures, priority fees, and any service overhead.
// Quotes must be for this mint, for exact output, inclusive of slippage.
export async function previewDevnetAirdrop({
  pending, acquisitionLamports, inventoryLimitRaw, deliveryFeeCeilingPerWallet,
  buyFeeCeiling, quoteExactOut, rpc = createDevnetReadRpc({
    url:'https://api.devnet.solana.com', maxCalls:5
  })
}) {
  requireValid(Array.isArray(pending) && units(acquisitionLamports) &&
    units(inventoryLimitRaw) && units(deliveryFeeCeilingPerWallet) &&
    deliveryFeeCeilingPerWallet > 0n && units(buyFeeCeiling) && buyFeeCeiling > 0n,
    'Missing acquisition, inventory or fee bounds');
  const queue = pending.slice();
  const {mint, treasury, genesis} = TESTNET;
  requireValid(await rpc('getGenesisHash',[]) === genesis,'Wrong network');
  const finalized = {commitment:'finalized'};
  const rent = await rpc('getMinimumBalanceForRentExemption',[165,finalized]);
  requireValid(natural(rent) && rent > 0,'Invalid rent');
  const info = await rpc('getAccountInfo',[mint,{...finalized,encoding:'jsonParsed'}]);
  const parsed = info?.value?.data?.parsed;
  requireValid(natural(info?.context?.slot) && info.value?.owner === tokenProgram &&
    parsed?.type === 'mint' && parsed.info.isInitialized === true &&
    parsed.info.decimals === 6 && parsed.info.freezeAuthority === null,'Unexpected mint');
  const balance = await rpc('getBalance',[treasury,{...finalized,minContextSlot:info.context.slot}]);
  requireValid(natural(balance?.value) && natural(balance.context?.slot) &&
    balance.context.slot >= info.context.slot,'Invalid treasury balance');
  const tokens = await rpc('getTokenAccountsByOwner',[treasury,{mint},
    {...finalized,encoding:'jsonParsed',minContextSlot:balance.context.slot}]);
  requireValid(natural(tokens?.context?.slot) && tokens.context.slot >= balance.context.slot &&
    Array.isArray(tokens.value),'Invalid inventory response');
  // Do not aggregate multiple accounts without an explicit source-selection policy.
  requireValid(tokens.value.length <= 1,'Ambiguous inventory');
  let raw = 0n;
  if (tokens.value.length) {
    const account = tokens.value[0].account;
    const p = account.data?.parsed;
    const t = p?.info;
    requireValid(account.owner === tokenProgram && p?.type === 'account' &&
      t?.mint === mint && t.owner === treasury && t.state === 'initialized' &&
      !t.delegate && t.tokenAmount?.decimals === 6 &&
      typeof t.tokenAmount.amount === 'string' && /^(0|[1-9][0-9]{0,19})$/.test(t.tokenAmount.amount),
      'Invalid treasury inventory');
    raw = BigInt(t.tokenAmount.amount);
  }
  requireValid(units(raw) && inventoryLimitRaw <= raw &&
    acquisitionLamports <= BigInt(balance.value),'Allocation exceeds observed balance');
  const bounds = new Map();
  const result = await planAirdrop({pending:queue, decimals:6,
    walletLamports:acquisitionLamports, availableRaw:inventoryLimitRaw,
    estimateReserve: (keys, swap) => BigInt(keys.length) *
      (BigInt(rent) + deliveryFeeCeilingPerWallet) + (swap ? buyFeeCeiling : 0n),
    quoteExactOut: async outRaw => {
      requireValid(typeof quoteExactOut === 'function','Missing exact-output provider');
      const q = await quoteExactOut({mint,outRaw,network:'devnet',inputMint:TESTNET.quote});
      const now = Date.now();
      requireValid(q?.inputMint === TESTNET.quote && natural(q.issuedAt) &&
        natural(q.expiresAt) && q.issuedAt <= now && now < q.expiresAt,'Invalid or expired quote');
      bounds.set(outRaw,q.expiresAt);
      requireValid(q?.mint === mint && q.network === 'devnet' && q.outRaw === outRaw,
        'Quote mismatch');
      return {outRaw,maxInLamports:q.maxInLamports};
    }
  });
  const expiresAt = bounds.get(result.deficit) ?? null;
  if (result.maxSwapLamports > 0n)
    requireValid(expiresAt !== null && Date.now() < expiresAt,'Selected quote expired');
  return {...result,expiresAt,network:'devnet',previewOnly:true,rentLamports:BigInt(rent),
    balanceSlot:balance.context.slot,inventorySlot:tokens.context.slot};
}
