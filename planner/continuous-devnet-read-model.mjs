// Private devnet observation projection and durable publication watermark.
// No RPC, live payment, public server, production credentials or signing.
import {createHash} from 'node:crypto';
import {mkdir,lstat,open,readFile,rename,unlink,realpath} from 'node:fs/promises';
import {join} from 'node:path';
import {readAlignedObservationEvidence} from './aligned-observation-review.mjs';
import {replayClassifiedHolderLots} from './holder-lot-review.mjs';
import {devnetTransactionLink,readFixedDevnetPage} from './devnet-read-model.mjs';

const check=(v,m)=>{if(!v)throw Error(m)};
const canonical=x=>Array.isArray(x)?x.map(canonical):x&&typeof x==='object'?Object.fromEntries(Object.keys(x).sort().map(k=>[k,canonical(x[k])])):x;
const hash=x=>createHash('sha256').update(JSON.stringify(canonical(x))).digest('hex');
const digest=x=>typeof x==='string'&&/^[a-f0-9]{64}$/.test(x);
const nat=x=>Number.isSafeInteger(x)&&x>=0;
const address=x=>typeof x==='string'&&/^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(x);
const sum=(xs,k)=>xs.reduce((n,x)=>n+BigInt(x[k]),0n).toString();
const decimal=raw=>{const n=BigInt(raw);check(n>=0n,'Negative observed balance');const s=n.toString().padStart(7,'0');return s.slice(0,-6)+'.'+s.slice(-6)};
const ref=o=>({signature:o.signature,slot:o.slot,order:o.order,time:o.time,...(o.signedMessageDigest?{signedMessageDigest:o.signedMessageDigest}:{}),transactionUrl:devnetTransactionLink(o.signature)});
const newest=rows=>rows.sort((a,b)=>b.slot-a.slot||b.order-a.order||a.signature.localeCompare(b.signature)||String(a.wallet??'').localeCompare(String(b.wallet??'')));
const page=rows=>readFixedDevnetPage(rows).rows;
const FILE='private-devnet-read-model-checkpoint.json';
const HISTORY_LIMIT=100000;

// Internal projection; callers must enforce their own durable checkpoint.
export async function derivePairedDevnetProjection(input){
 const {mixed:m,holder:h,report:r}=await readAlignedObservationEvidence(input);
 const histories={receipts:[],buybacks:[],airdrops:[],payouts:[],ledger:[],custodyCredits:[],observedBuys:[],observedPaymentBatches:[]};
 const walletRows=new Map(h.summary.holders.map(x=>[x.wallet,{holder:x,payouts:[],airdrops:[],observedBuys:[]}]));
 const wallet=w=>{if(!walletRows.has(w)){check(walletRows.size<HISTORY_LIMIT,'Read-model wallet bound');walletRows.set(w,{holder:null,payouts:[],airdrops:[],observedBuys:[]})}return walletRows.get(w)};
 const drops=new Map(),converted=new Set();
 // Reconcile receipt-time holder observations in one chronological replay.
 // An absent owner is not a zero balance; the holder cohort is bounded.
 const paymentChecks=m.observations.filter(o=>o.kind==='expected-reward').map(o=>({signature:o.signature,slot:o.slot,order:o.order,time:o.time,wallets:o.payments.map(p=>p.wallet)}));
 const paymentAudit=replayClassifiedHolderLots({network:'devnet',mode:'read-only',opening:h.config.opening.accounts,closing:h.checkpoint.accounts,observations:h.observations,trackedOwners:h.config.trackedOwners,asOf:h.checkpoint.asOf,openingSlot:h.config.opening.slot,openingAsOf:h.config.opening.asOf,closingSlot:h.checkpoint.slot,paymentChecks});
 const paymentStates=new Map(paymentAudit.paymentStates.map(p=>[p.signature,new Map(p.wallets.map(w=>[w.wallet,w.observedHolderAtPayment]))]));
 let count=0;
 const add=(key,x)=>{check(++count<=HISTORY_LIMIT,'Read-model history bound');histories[key].push(x);return x};
 for(const o of m.observations){
  const base=ref(o),activity=(kind,lamports,tokens)=>add('ledger',{...base,kind,lamports,tokens});
  if(o.kind==='self-paid-claim'){
   add('receipts',{...base,lamports:o.observedFeeLamports,networkFeeLamports:o.transactionFeeLamports,acquisitionLamports:null,rewardLamports:null,round:null});
   activity('fee',o.observedFeeLamports,null);
  }else if(o.kind==='expected-delivery'){
   for(const p of o.recipients){
    const row=add('airdrops',{...base,wallet:p.wallet,tokens:'10.000000'});
    wallet(p.wallet).airdrops.push(row);if(!drops.has(p.wallet))drops.set(p.wallet,o);
   }
   activity('airdrop',null,decimal(o.deliveredTokenAtomic));
   activity('delivery fee',String(BigInt(o.transactionFeeLamports)+BigInt(o.rentLamports)),null);
  }else if(o.kind==='expected-reward'){
   for(const p of o.payments){const row=add('payouts',{...base,round:null,wallet:p.wallet,lamports:p.lamports,observedHolderAtPayment:paymentStates.get(o.signature).get(p.wallet)});wallet(p.wallet).payouts.push(row)}
   add('observedPaymentBatches',{...base,number:null,paidLamports:o.paidLamports,wallets:o.payments.length});
   activity('payout',o.paidLamports,null);
  }else if(o.kind==='fixed-external-custody-proof'){
   // Not revenue or a protocol fee. Never include in the fee ledger.
   add('custodyCredits',{...base,lamports:o.observedExternalCreditLamports});
  }else{
   check(['self-funded-buy','sponsored-buy','treasury-buyback'].includes(o.kind),'Unsupported read-model observation');
   const row=add('observedBuys',{...base,kind:o.kind,wallet:o.wallet,lamports:o.swapInputLamports,tokens:decimal(o.tokenCredit)});
   if(o.kind==='treasury-buyback'){add('buybacks',{...base,lamports:o.swapInputLamports,tokens:decimal(o.tokenCredit)});activity('buyback',o.swapInputLamports,decimal(o.tokenCredit))}
   else{
    wallet(o.wallet).observedBuys.push(row);
    // Only a later observed self-funded buy; sponsored buys are not genuine
    // conversion evidence. This is an observed window, never a global cohort.
    if(o.kind==='self-funded-buy'&&drops.has(o.wallet))converted.add(o.wallet);
   }
  }
 }
 const totals=r.observedTotals;
 check(sum(histories.receipts,'lamports')===totals.grossClaimLamports&&sum(histories.payouts,'lamports')===totals.rewardPaidLamports&&BigInt(histories.airdrops.length)*10000000n===BigInt(totals.deliveredAtomic)&&sum(histories.custodyCredits,'lamports')===(totals.externalCustodyCreditLamports??'0')&&String(histories.observedBuys.length)===totals.buyReceipts,'Projected history total mismatch');
 for(const rows of Object.values(histories))newest(rows);
 const envelope={schemaVersion:1,network:'devnet',commitment:'finalized',mode:'private-paired-observation',campaign:r.campaign,mint:h.config.mint,pools:m.config.claimScopes.map(x=>x.pool),slot:r.watermark,observedThrough:r.asOf,openingSlot:m.config.opening.slot,updatedAt:null,...(r.signedMessageReviewMode?{signedMessageReviewMode:true,signedMessagesMatched:r.signedMessagesMatched}:{}),rawReceiptSourceAuthenticated:false,completeHistoryVerified:false,holdingAgeVerified:false,publicFeedEligible:false,transactionsEnabled:false,transactionsSent:0};
 const analytics={...envelope,
  metrics:{walletsReached:null,convertedBuyers:null,conversionRate:null,retention24h:null,averageHoldMs:null,paidLamports:null,roundPot:null,walletsEarning:null,volumeLamports:null,nextRoundAt:null,rounds:null,leaderboard:null,groups:null,
   observedWalletsReached:drops.size,observedSelfFundedConversions:converted.size,observedPaidLamports:totals.rewardPaidLamports,observedSwapInputLamports:sum(histories.observedBuys,'lamports'),observedPaymentBatches:page(histories.observedPaymentBatches),activity:page(histories.ledger)},
  treasury:{claimedLamports:null,buybacks:null,spentLamports:null,airdroppedTokens:null,acquisitionLamports:null,vaultLamports:null,owedLamports:null,pendingLamports:null,reserveLamports:null,carryLamports:null,
   observedClaimedLamports:totals.grossClaimLamports,observedBuybacks:histories.buybacks.length,observedBuybackInputLamports:sum(histories.buybacks,'lamports'),observedAirdroppedTokens:decimal(totals.deliveredAtomic),observedTreasuryLamports:r.observedTreasuryLamports,observedInventoryTokens:decimal(r.observedInventoryAtomic),observedExternalCreditLamports:totals.externalCustodyCreditLamports??'0',observedClaimNetworkFeesLamports:totals.claimNetworkFeesLamports,observedRewardNetworkFeesLamports:totals.rewardNetworkFeesLamports,observedDeliveryNetworkFeesLamports:totals.deliveryNetworkFeesLamports,observedDeliveryRentLamports:totals.deliveryRentLamports},
  history:Object.fromEntries(Object.entries(histories).map(([k,x])=>[k,page(x)])),
  historyCounts:Object.fromEntries(Object.entries(histories).map(([k,x])=>[k,x.length]))};
 const wallets=new Map();
 for(const [w,row] of walletRows){
  const x=row.holder;
  // Lot age is observed from reviewed opening onward. No inferred signature
  // where loss/partial lot consumption makes attribution ambiguous.
  wallets.set(w,{...envelope,address:w,records:{balance:null,rank:null,power:null,earnedLamports:null,
   observedClosingBalance:x?decimal(x.observedClosingAtomic):null,observedPaidLamports:sum(row.payouts,'lamports'),observedLots:x?x.lots.map(l=>({purchaseTime:l.purchaseTime,tokens:decimal(l.atomicAmount),observedRank:l.observedRank,kind:l.kind})):null,
   payouts:newest(row.payouts),airdrops:newest(row.airdrops),observedBuys:newest(row.observedBuys),holdingAgeVerified:false,eligibleTraderVerified:false}});
 }
 const endpoint=e=>({index:e.lineage.length-1,opening:e.lineage[0],head:e.checksum});
 const metadata={version:1,network:'devnet',mode:'read-only',campaign:r.campaign,mint:h.config.mint,pools:envelope.pools,slot:r.watermark,observedThrough:r.asOf,mixed:endpoint(m),holder:endpoint(h),viewDigest:hash({analytics,histories,wallets:[...wallets]})};
 return {metadata,lineages:{mixed:m.lineage,holder:h.lineage},analytics,histories,wallets};
}
function record(meta){return {...meta,checksum:hash(meta)}}
async function readCheckpoint(dir){
 const p=join(dir,FILE),s=await lstat(p);
 check(s.isFile()&&(s.mode&0o077)===0&&s.size<=8192,'Private checkpoint required');
 const {checksum,...body}=JSON.parse(await readFile(p,'utf8'));
 check(digest(checksum)&&checksum===hash(body)&&body.version===1&&body.network==='devnet'&&body.mode==='read-only'&&nat(body.slot)&&nat(body.observedThrough)&&digest(body.viewDigest),'Invalid checkpoint checksum or scope');
 for(const k of ['mixed','holder'])check(nat(body[k]?.index)&&digest(body[k]?.opening)&&digest(body[k]?.head),'Invalid checkpoint lineage');
 return body;
}
async function absent(p,msg){try{await lstat(p);throw Error(msg)}catch(e){if(e.code!=='ENOENT')throw e}}
async function persist(dir,meta){
 const tmp=join(dir,FILE+'.tmp'),fd=await open(tmp,'wx',0o600);
 try{await fd.writeFile(JSON.stringify(record(meta)));await fd.sync()}finally{await fd.close()}
 await rename(tmp,join(dir,FILE));const parent=await open(dir,'r');try{await parent.sync()}finally{await parent.close()}
}
async function checkDir(dir,input,create=false){
 check(input?.network==='devnet'&&input.mode==='read-only','Devnet read model only');
 if(create)await mkdir(dir,{recursive:true,mode:0o700});
 const s=await lstat(dir);check(s.isDirectory()&&(s.mode&0o077)===0,'Private read-model directory required');
 const resolved=await realpath(dir);
 check(resolved!==await realpath(input.mixedDir)&&resolved!==await realpath(input.holderDir),'Separate read-model directory required');
}
async function locked(dir,fn){
 const lock=join(dir,FILE+'.lock'),fd=await open(lock,'wx',0o600);
 try{await absent(join(dir,FILE+'.tmp'),'Interrupted read-model checkpoint requires review');return await fn()}
 finally{await fd.close();await unlink(lock)}
}
export function assertDevnetProjectionAdvance(old,next){
 const n=next.metadata;
 check(old.campaign===n.campaign&&old.mint===n.mint&&hash(old.pools)===hash(n.pools),'Read-model campaign scope mismatch');
 check(n.slot>=old.slot&&n.observedThrough>=old.observedThrough,'Read-model watermark regressed');
 for(const k of ['mixed','holder'])check(old[k].opening===n[k].opening&&next.lineages[k][old[k].index]===old[k].head,'Read-model journal lineage fork or rollback');
 if(n.slot===old.slot)check(hash(old)===hash(n),'Conflicting same-slot read model');
}
const result=(m,status)=>({network:'devnet',status,slot:m.slot,observedThrough:m.observedThrough,viewDigest:m.viewDigest,publicFeedEligible:false,transactionsSent:0});
export async function initializeDevnetReadModel(dir,input){
 await checkDir(dir,input,true);
 return locked(dir,async()=>{await absent(join(dir,FILE),'Read-model checkpoint already exists');const next=await derivePairedDevnetProjection(input);await persist(dir,next.metadata);return result(next.metadata,'initialized-private-observation')});
}
export async function advanceDevnetReadModel(dir,input){
 await checkDir(dir,input);
 return locked(dir,async()=>{const old=await readCheckpoint(dir),next=await derivePairedDevnetProjection(input);assertDevnetProjectionAdvance(old,next);
  if(old.slot===next.metadata.slot)return result(old,'unchanged-private-observation');
  await persist(dir,next.metadata);return result(next.metadata,'advanced-private-observation');
 });
}
export async function readDevnetReadModel(dir,input){
 await checkDir(dir,input);await absent(join(dir,FILE+'.lock'),'Read-model checkpoint busy');await absent(join(dir,FILE+'.tmp'),'Interrupted read-model checkpoint requires review');
 const old=await readCheckpoint(dir),next=await derivePairedDevnetProjection(input);assertDevnetProjectionAdvance(old,next);
 check(hash(old)===hash(next.metadata),'Read-model checkpoint behind journals; explicit read-only advance required');
 // Detect a checkpoint changed during reconstruction. No live time is stamped.
 check(hash(old)===hash(await readCheckpoint(dir)),'Read-model checkpoint changed during read');
 return Object.freeze({
  readAnalytics:()=>structuredClone({...next.analytics,viewDigest:old.viewDigest}),
  readHistory:(kind,opts)=>{check(Object.hasOwn(next.histories,kind),'Unknown history');return {...readFixedDevnetPage(next.histories[kind],opts),viewDigest:old.viewDigest}},
  readWallet(w){check(address(w),'Invalid wallet');const row=next.wallets.get(w);if(!row)return null;
   const {records,...base}=row;const {payouts,airdrops,observedBuys,observedLots,...fields}=records;
   return structuredClone({...base,viewDigest:old.viewDigest,records:{...fields,payouts:page(payouts),airdrops:page(airdrops),observedBuys:page(observedBuys),observedLots:observedLots===null?null:page(observedLots)}});
  },
  readWalletHistory(w,kind,opts){check(address(w)&&['payouts','airdrops','observedBuys','observedLots'].includes(kind),'Invalid wallet history');const rows=next.wallets.get(w)?.records[kind];return Array.isArray(rows)?{...readFixedDevnetPage(rows,opts),viewDigest:old.viewDigest}:null}
 });
}
