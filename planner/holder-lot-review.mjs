// Read-only holder purchase-lot reconstruction from narrow observed receipt shapes.
// This is a conservative observation review, NOT a payout entitlement or live cursor.
import {RANKS,TESTNET} from '../analytics.mjs';
import {replayMintObservations} from './mint-observation-ledger.mjs';
import {inspectDbcBuyEvidence,inspectDammBuyEvidence,inspectDbcSellFixtureLayout,inspectDammSellFixtureLayout} from './dbc-buy-evidence.mjs';
import {auditDropPacket} from './drop-receipt-evidence.mjs';
import {inspectFixedBundle} from './fixed-receipt-reconcile.mjs';
import {MANIFEST} from './export-known-devnet-receipts.mjs';
const TOKEN='TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA',CB='ComputeBudget111111111111111111111111111111';
const ABC='123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';
const check=(ok,m)=>{if(!ok)throw Error(m)};
const nat=x=>Number.isSafeInteger(x)&&x>=0;
const addr=x=>typeof x==='string'&&/^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(x);
const sig=x=>typeof x==='string'&&/^[1-9A-HJ-NP-Za-km-z]{64,88}$/.test(x);
const sum=xs=>xs.reduce((a,b)=>a+b,0n);
function amount(x){check(typeof x==='string'&&/^(0|[1-9][0-9]{0,19})$/.test(x),'Invalid token amount');const n=BigInt(x);check(n<2n**64n,'Amount overflow');return n}
function native(x){check(nat(x)||typeof x==='string','Invalid native amount');return amount(String(x))}
function budget(ix){
 check(typeof ix.data==='string'&&ix.data.length<=16&&ix.accounts?.length===0&&!ix.parsed,'Invalid compute budget');
 let n=0n;for(const c of ix.data){const i=ABC.indexOf(c);check(i>=0,'Invalid base58');n=n*58n+BigInt(i)}
 const b=[];while(n){b.unshift(Number(n&255n));n>>=8n}for(const c of ix.data){if(c!=='1')break;b.unshift(0)}
 check((b[0]===2&&b.length===5)||(b[0]===3&&b.length===9),'Unknown compute selector');return b[0];
}
// One simple direct transfer between existing legacy token accounts only.
// New recipient-account token deliveries are supported separately via auditDropPacket.
function directTransfer(r,move,mint){
 const t=r.tx,m=t.meta,msg=t.transaction.message,keys=msg.accountKeys,names=keys.map(k=>k.pubkey);
 const payer=names[0],sourceOwner=move.sourceOwner;
 check(keys[0].signer&&keys[0].writable&&keys.find(k=>k.pubkey===sourceOwner)?.signer===true&&keys.every(k=>!k.signer||k.pubkey===payer||k.pubkey===sourceOwner)&&t.transaction.signatures.length===keys.filter(k=>k.signer).length&&t.transaction.signatures.every(sig),'Transfer signer mismatch');
 check(Array.isArray(m.innerInstructions)&&m.innerInstructions.length===0,'Unclassified transfer CPI');
 const seen=new Set();let transfer=null;
 for(const ix of msg.instructions){
  if(ix.programId===CB){const op=budget(ix);check(!transfer&&!seen.has(op),'Unexpected compute instruction');seen.add(op);continue}
  const q=ix.parsed?.info;
  check(!transfer&&ix.programId===TOKEN&&ix.parsed?.type==='transferChecked'&&q.mint===mint&&q.authority===sourceOwner&&q.source===move.source&&q.destination===move.destination&&q.tokenAmount?.decimals===6&&q.tokenAmount.amount===move.atomicAmount,'Unclassified transfer instruction');
  transfer=ix;
 }
 check(transfer&&[move.source,move.destination].every(a=>keys.find(k=>k.pubkey===a)?.writable===true),'Missing transfer');
 const expected=new Set([move.source,move.destination]);
 for(const list of [m.preTokenBalances,m.postTokenBalances])check(list.length===2&&new Set(list.map(x=>names[x.accountIndex])).size===2&&list.every(x=>expected.has(names[x.accountIndex])&&x.mint===mint),'Unexpected transfer token accounts');
 const fee=native(m.fee);check(fee>0n,'Missing transfer fee');
 for(const [i,k] of names.entries())check(native(m.postBalances[i])-native(m.preBalances[i])===(k===payer?-fee:0n),'Unrelated native transfer activity');
 return {kind:'direct-transfer'};
}
function classification({receipt,observation,scopes,treasury,mint,fixtureMode}){
 const moves=observation.moves;
 if(moves.length===1){
  const m=moves[0];
  for(const s of scopes){
   try{
    const b=(s.route==='dbc'?inspectDbcBuyEvidence:inspectDammBuyEvidence)(receipt,s);
    check(m.source===s.baseVault&&m.destination===b.baseAccount&&m.destinationOwner===b.wallet&&m.atomicAmount===b.tokenCredit,'Buy movement mismatch');
    return {kind:b.kind,wallet:b.wallet};
   }catch{}
   if(fixtureMode)try{
    const b=(s.route==='dbc'?inspectDbcSellFixtureLayout:inspectDammSellFixtureLayout)(receipt,s);
    check(m.destination===s.baseVault&&m.source===b.baseAccount&&m.sourceOwner===b.wallet&&m.atomicAmount===b.tokenDebit,'Sell movement mismatch');
    return {kind:'sell-fixture',wallet:b.wallet};
   }catch{}
  }
  try{return directTransfer(receipt,m,mint)}catch{}
 }
 // Delivery-only batches may include wallets outside the reviewed holder cohort.
 // Every transfer in the packet must match the frozen 10-token shape.
 if(moves.length>0&&moves.every(m=>m.sourceOwner===treasury&&m.source===moves[0].source&&m.atomicAmount==='10000000')){
  try{
   auditDropPacket({network:'devnet',receipt:receipt.tx,scope:{payer:receipt.tx.transaction.message.accountKeys[0].pubkey,treasury,source:moves[0].source,mint,recipients:moves.map(m=>({wallet:m.destinationOwner,destination:m.destination}))}});
   return {kind:'treasury-delivery'};
  }catch{}
 }
 throw Error('Unclassified holder-affecting movement; reviewed sale/transfer history required');
}
// Internal arithmetic over already classified, reconciled observations. Synthetic
// callers may exercise this function, but its output can never authorize rewards.
export function replayClassifiedHolderLots({network,mode,opening,closing,observations,trackedOwners,asOf,paymentChecks,openingSlot,openingAsOf,closingSlot}){
 check(network==='devnet'&&['read-only','fixture-only'].includes(mode)&&nat(asOf)&&Array.isArray(opening)&&Array.isArray(closing)&&Array.isArray(observations)&&Array.isArray(trackedOwners)&&trackedOwners.length>0&&trackedOwners.length<=200000&&trackedOwners.every(addr)&&new Set(trackedOwners).size===trackedOwners.length,'Invalid holder review scope');
 for(const rows of [opening,closing]){
  const accounts=new Set();for(const a of rows){check(addr(a.account)&&addr(a.owner)&&!accounts.has(a.account),'Invalid or duplicate holder account');accounts.add(a.account);amount(a.atomicAmount)}
 }
 const states=new Map(trackedOwners.map(w=>[w,{wallet:w,lots:[],head:0,unaged:0n,receivedUnaged:0n,outgoing:0n}]));
 for(const a of opening){const s=states.get(a.owner);if(s)s.unaged+=amount(a.atomicAmount)}
 // Optional audit of holder state immediately BEFORE each observed payment.
 // This does not validate the obligation, eligibility, or payout amount.
 const checks=paymentChecks??[],paymentStates=[];
 check(Array.isArray(checks)&&checks.length<=10000,'Payment checkpoint bound');
 if(paymentChecks!==undefined)check(nat(openingSlot)&&nat(openingAsOf)&&nat(closingSlot)&&closingSlot>=openingSlot&&openingAsOf<=asOf,'Missing payment checkpoint interval');
 let previous=null,checkIndex=0,work=0;
 const compare=(a,b)=>a.slot-b.slot||a.order-b.order;
 const paymentIds=new Set();
 for(const p of checks){
  check(sig(p.signature)&&nat(p.slot)&&nat(p.order)&&nat(p.time)&&p.slot>openingSlot&&p.slot<=closingSlot&&p.time>=openingAsOf&&p.time<=asOf&&(!previous||(compare(previous,p)<0&&previous.time<=p.time&&(previous.slot!==p.slot||previous.time===p.time)))&&!paymentIds.has(p.signature)&&Array.isArray(p.wallets)&&p.wallets.length>0&&p.wallets.length<=5000&&p.wallets.every(addr)&&new Set(p.wallets).size===p.wallets.length,'Invalid or unordered payment checkpoint');
  paymentIds.add(p.signature);previous=p;
 }
 const capture=p=>{
  const wallets=p.wallets.map(wallet=>{
   check(++work<=1000000,'Payment holder audit work bound');
   const s=states.get(wallet);if(!s)return {wallet,observedHolderAtPayment:null};
   let self=0n,sponsored=0n,weight=0n;
   for(let i=s.head;i<s.lots.length;i++){
    check(++work<=1000000,'Payment holder audit work bound');
    const l=s.lots[i];check(l.time<=p.time,'Payment predates observed purchase');
    if(l.kind==='self-funded-buy'){
     self+=l.amount;weight+=l.amount*BigInt(RANKS.filter(r=>p.time-l.time>=r[0]*60000).at(-1)?.[1]??0);
    }else sponsored+=l.amount;
   }
   return {wallet,observedHolderAtPayment:{observedBalanceAtomic:String(self+sponsored+s.unaged),observedSelfFundedAtomic:String(self),observedSponsoredAtomic:String(sponsored),unagedAtomic:String(s.unaged),observedSelfFundedWeightTimes100:String(weight),holdingAgeVerified:false,eligibleWeight:'0'}};
  });
  paymentStates.push({signature:p.signature,wallets});
 };
 let lastSlot=-1,lastOrder=-1,lastTime=-1;
 const seen=new Set();
 function remove(s,n){
  // Conservative rule: oldest observed purchases consumed before unaged
  // inventory. Incoming gifts cannot preserve previously earned purchase age.
  s.outgoing+=n;
  while(n>0n&&s.head<s.lots.length){
   const l=s.lots[s.head],take=n<l.amount?n:l.amount;l.amount-=take;n-=take;
   if(!l.amount)s.head++;
  }
  check(n<=s.unaged,'Holder debit exceeds reconciled ownership');s.unaged-=n;
 }
 for(const o of observations){
  check(sig(o.signature)&&!seen.has(o.signature)&&nat(o.slot)&&nat(o.order)&&nat(o.time)&&o.time>=lastTime&&o.time<=asOf&&(o.slot>lastSlot||(o.slot===lastSlot&&o.order>lastOrder))&&Array.isArray(o.moves),'Duplicate or unordered holder observation');
  while(checkIndex<checks.length&&compare(checks[checkIndex],o)<=0){
   const p=checks[checkIndex++],same=compare(p,o)===0;
   check(p.time>=lastTime&&p.time<=o.time&&(p.slot!==lastSlot||p.time===lastTime)&&(p.slot!==o.slot||p.time===o.time)&&(!same||(p.signature===o.signature&&o.moves.length===0)),'Conflicting payment/holder receipt ordering');
   capture(p);
  }
  // If both journals contain a signature, they must agree on its position;
  // a payment cannot also have a holder-affecting token movement.
  if(paymentIds.has(o.signature))check(paymentStates.at(-1)?.signature===o.signature&&o.moves.length===0&&compare(checks[checkIndex-1],o)===0,'Conflicting payment holder receipt');
  seen.add(o.signature);lastSlot=o.slot;lastOrder=o.order;lastTime=o.time;
  const c=o.classification;
  check(c&&['self-funded-buy','sponsored-buy','treasury-buyback','sell-fixture','direct-transfer','treasury-delivery','non-holder'].includes(c.kind)&&(c.kind!=='sell-fixture'||mode==='fixture-only'),'Unclassified or unsupported holder event');
  if(['self-funded-buy','sponsored-buy','treasury-buyback','sell-fixture'].includes(c.kind))check(o.moves.length===1&&c.wallet===(c.kind==='sell-fixture'?o.moves[0].sourceOwner:o.moves[0].destinationOwner),'Swap classification mismatch');
  for(const m of o.moves){
   const debit=states.get(m.sourceOwner),credit=states.get(m.destinationOwner),n=amount(m.atomicAmount);
   check(n>0n&&addr(m.sourceOwner)&&addr(m.destinationOwner)&&addr(m.source)&&addr(m.destination),'Invalid holder movement');
   if(c.kind==='non-holder'){check(!debit&&!credit,'Ignored holder movement');continue}
   if(debit&&credit&&debit===credit){check(c.kind==='direct-transfer','Unexpected same-owner movement');continue}
   if(debit)remove(debit,n);
   if(credit){
    if((c.kind==='self-funded-buy'||c.kind==='sponsored-buy')&&credit.wallet===c.wallet)credit.lots.push({time:o.time,amount:n,kind:c.kind});
    else{credit.unaged+=n;credit.receivedUnaged+=n}
   }
  }
 }
 while(checkIndex<checks.length){
  const p=checks[checkIndex++];check(p.time>=lastTime&&(p.slot!==lastSlot||p.time===lastTime),'Conflicting payment/holder receipt ordering');capture(p);
 }
 // Every closing balance is compared to observed lot and non-purchase inventory.
 const totals=new Map();for(const a of closing)totals.set(a.owner,(totals.get(a.owner)??0n)+amount(a.atomicAmount));
 const holders=[...states.values()].map(s=>{
  const active=s.lots.slice(s.head),held=sum(active.map(l=>l.amount)),closingAmount=totals.get(s.wallet)??0n;
  check(held+s.unaged===closingAmount,'Observed lot/closing balance mismatch');
  let power=0n,selfPower=0n,sponsored=0n,self=0n;
  const lots=active.map(l=>{
   const rank=RANKS.filter(r=>asOf-l.time>=r[0]*60000).at(-1),weight=l.amount*BigInt(rank?.[1]??0);
   power+=weight;if(l.kind==='self-funded-buy'){self+=l.amount;selfPower+=weight}else sponsored+=l.amount;
   return {purchaseTime:l.time,atomicAmount:String(l.amount),kind:l.kind,observedRank:rank?.[2]??'Under 15 minutes',observedMultiplierHundredths:rank?.[1]??0};
  });
  return {wallet:s.wallet,observedClosingAtomic:String(closingAmount),observedSelfFundedAtomic:String(self),observedSponsoredAtomic:String(sponsored),unagedAtomic:String(s.unaged),receivedUnagedAtomic:String(s.receivedUnaged),outgoingAtomic:String(s.outgoing),observedWeightTimes100:String(power),observedSelfFundedWeightTimes100:String(selfPower),eligibleWeight:'0',holdingAgeVerified:false,eligibleTraderVerified:false,lots};
 });
 return {network,mode,status:'observed-lots-consistent-not-eligibility',asOf,observedReceiptCount:seen.size,holders,...(paymentChecks!==undefined?{paymentStates}:{}),completeHistoryVerified:false,rawReceiptSourceAuthenticated:false,spendableTokenAmount:'0',cursorCommitted:false,transactionsSent:0};
}
export function reviewHolderLotHistory({network,mode,mint,supplyAtomic,opening,openingSlot,receipts,genesis=false,trackedOwners,buyScopes,treasury,asOf,includeObservations=false}){
 check(network==='devnet'&&['read-only','fixture-only'].includes(mode)&&addr(treasury)&&Array.isArray(trackedOwners)&&!trackedOwners.includes(treasury)&&Array.isArray(buyScopes)&&buyScopes.length>0&&buyScopes.length<=2&&buyScopes.every(s=>['dbc','damm'].includes(s.route)&&s.network===network&&s.mode==='read-only'&&s.mint===mint&&s.treasury===treasury&&s.decimals===6)&&new Set(buyScopes.map(s=>s.route)).size===buyScopes.length,'Invalid pinned holder review scope');
 const tracked=new Set(trackedOwners);
 const ledger=replayMintObservations({network,mode:'read-only',mint,supplyAtomic,opening,openingSlot,receipts,genesis});
 const bySig=new Map(receipts.map(r=>[r.signature,r]));
 const observations=ledger.observations.map(o=>{
  const affected=o.moves.some(m=>tracked.has(m.sourceOwner)||tracked.has(m.destinationOwner));
  const c=affected?classification({receipt:{...bySig.get(o.signature),status:'unclassified'},observation:o,scopes:buyScopes,treasury,mint,fixtureMode:mode==='fixture-only'}):{kind:'non-holder'};
  return {...o,classification:c};
 });
 return {...replayClassifiedHolderLots({network,mode,opening,closing:ledger.accounts,observations,trackedOwners,asOf}),classifiedHolderReceipts:observations.filter(o=>o.classification.kind!=='non-holder').length,...(includeObservations?{classifiedObservations:observations}: {})};
}
export function auditFixedHolderLots(bundle){
 const {txs,digest}=inspectFixedBundle(bundle);
 check(digest==='dcf6bc94b32a11a83b8612d06711feed1813f08446f181db20c6f76d129fed41','Unexpected fixed export');
 const base={network:'devnet',mode:'read-only',decimals:6,mint:TESTNET.mint,treasury:TESTNET.treasury};
 const dbc={...base,route:'dbc',pool:TESTNET.dbc,config:'4AaEZSrNYzWtWXpBtTXTyzmHfxTBWq7zNqSkES8PidwW',baseVault:'FCgF2Jx8bXoL4LRxYqWXCAjAVPGpYvFL45HxxbC1e5vB',quoteVault:'DpwDPPqTJr5gM5C5g8wkfpiArDWdSGE2bRbtnxgHTMG',eventAuthority:'8Ks12pbrD6PXxfty1hVQiE9sc289zgU1zHkvXhrSdriF'};
 const damm={...base,route:'damm',pool:TESTNET.damm,baseVault:'2oLiX9hva18JABmQjeHg9nisHpS3yfDgN22D2224Bfvv',quoteVault:'3MZxEK4uMivhMRzPaxa4wYto91Sqh6wVQpgn3H2UF9uy',eventAuthority:'3rmHSu74h1ZcmAisVcWerTCiRDQbUrBKmcwptYGjHfet'};
 const receipts=MANIFEST.filter(r=>r.campaign==='analytics').map(r=>{const t=txs.get(r.signature);return {signature:r.signature,slot:t.slot,order:0,time:t.blockTime*1000,tx:t}}).sort((a,b)=>a.slot-b.slot);
 check(new Set(receipts.map(r=>r.slot)).size===receipts.length,'Missing historical block order');
 return {...reviewHolderLotHistory({...base,supplyAtomic:'1000000000000000',genesis:true,opening:[],openingSlot:receipts[0].slot-1,receipts,trackedOwners:TESTNET.holders,buyScopes:[dbc,damm],asOf:receipts.at(-1).time}),digest};
}
