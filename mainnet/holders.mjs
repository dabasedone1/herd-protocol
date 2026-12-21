// Holder rewards maths. Pure functions, no network, no keys.
//
// The rules follow the existing design in analytics.mjs (RANKS) and
// launch-preflight/fixture-planner/planner.mjs:
//   - Tokens a wallet adds become a "lot" stamped with the round it was first seen.
//   - Selling or sending tokens away removes them from the oldest lots first.
//   - Tokens that the engine itself airdropped never earn holder rewards.
//   - Each round, a lot's weight = amount x rank multiplier for its age
//     (15 min x1.00 ... 24 h x4.00). Lots younger than 15 minutes earn nothing.
//   - The round's reward pot is shared in proportion to weight, to the lamport,
//     using largest remainders so nothing is lost to rounding.
import {PublicKey} from '@solana/web3.js';
import {RANKS} from '../analytics.mjs';

export {RANKS};
export const INTERVAL=900000;

export function rankFor(ageMs){return RANKS.filter(r=>ageMs>=r[0]*60000).at(-1)||null}

// accounts: [{owner, amount}] from the token program, one per token account.
// Returns Map(wallet -> total atomic HERD) for ordinary wallets only: owners that
// are programs or pools (off the ed25519 curve) and excluded wallets are dropped.
export function aggregateHolders(accounts,excluded=new Set()){
 const totals=new Map();
 for(const {owner,amount} of accounts){
  if(amount<=0n||excluded.has(owner))continue;
  if(!PublicKey.isOnCurve(new PublicKey(owner).toBytes()))continue;
  totals.set(owner,(totals.get(owner)??0n)+amount);
 }
 return totals;
}

// state: {wallets: Map(wallet -> {last, unweighted}), lots: [{wallet,time,amount}], credits: Map(wallet -> airdropped amount not yet seen)}
// snapshot: Map(wallet -> balance). Returns a new state; the input is not changed.
export function updateLots(state,snapshot,boundary){
 const wallets=new Map([...state.wallets].map(([w,v])=>[w,{...v}]));
 const lots=state.lots.map(l=>({...l}));
 const credits=new Map(state.credits);
 const all=new Set([...wallets.keys(),...snapshot.keys()]);
 for(const wallet of [...all].sort()){
  const before=wallets.get(wallet)??{last:0n,unweighted:0n};
  const now=snapshot.get(wallet)??0n;
  if(now>before.last){
   let added=now-before.last;
   const credit=credits.get(wallet)??0n;
   const fromAirdrop=credit<added?credit:added;
   if(fromAirdrop>0n){credits.set(wallet,credit-fromAirdrop);before.unweighted+=fromAirdrop;added-=fromAirdrop}
   if(added>0n)lots.push({wallet,time:boundary,amount:added});
  }else if(now<before.last){
   // Airdropped (unweighted) tokens go first, then the oldest lots.
   let removed=before.last-now;
   const u=before.unweighted<removed?before.unweighted:removed;
   before.unweighted-=u;removed-=u;
   for(const lot of lots){
    if(removed===0n)break;
    if(lot.wallet!==wallet||lot.amount===0n)continue;
    const take=lot.amount<removed?lot.amount:removed;
    lot.amount-=take;removed-=take;
   }
  }
  before.last=now;
  if(now===0n)wallets.delete(wallet);else wallets.set(wallet,before);
 }
 for(const [w,c] of credits)if(c===0n)credits.delete(w);
 return {wallets,lots:lots.filter(l=>l.amount>0n),credits};
}

export function weightsAt(lots,boundary,excluded=new Set()){
 const weights=new Map();
 for(const lot of lots){
  if(excluded.has(lot.wallet))continue;
  const r=rankFor(boundary-lot.time);
  if(!r)continue;
  weights.set(lot.wallet,(weights.get(lot.wallet)??0n)+lot.amount*BigInt(r[1]));
 }
 return weights;
}

// Shares pot (lamports) by weight. Every lamport is assigned when any weight exists.
export function allocate(pot,weights){
 const total=[...weights.values()].reduce((a,b)=>a+b,0n);
 const shares=new Map();
 if(pot<=0n||total===0n)return {shares,assigned:0n};
 const rows=[...weights].map(([wallet,w])=>({wallet,n:pot*w/total,rem:pot*w%total}))
  .sort((a,b)=>a.rem>b.rem?-1:a.rem<b.rem?1:a.wallet.localeCompare(b.wallet));
 let dust=pot-rows.reduce((a,r)=>a+r.n,0n);
 for(const r of rows){
  const n=r.n+(dust>0n?1n:0n);if(dust>0n)dust--;
  if(n>0n)shares.set(r.wallet,n);
 }
 return {shares,assigned:pot};
}

export function rankSummary(lots,boundary){
 const by=new Map();
 for(const lot of lots){const r=rankFor(boundary-lot.time);const name=r?r[2]:'Too new';by.set(name,(by.get(name)??0)+1)}
 return Object.fromEntries(by);
}
