// Synthetic descriptive buyback/airdrop obligations only. No on-chain transaction data.
import {createHash} from 'node:crypto';
import {INTERVAL} from './planner.mjs';
import {auditFixtureFeeTimeline} from './fee-policy.mjs';
const check=(ok,m)=>{if(!ok)throw Error(m)};
const label=x=>typeof x==='string'&&/^fixture-[A-Za-z0-9_-]{1,100}$/.test(x);
const nat=x=>Number.isSafeInteger(x)&&x>=0;
const keys=(x,ks)=>x&&typeof x==='object'&&!Array.isArray(x)&&Object.keys(x).length===ks.length&&ks.every(k=>Object.hasOwn(x,k));
const hash=x=>createHash('sha256').update(JSON.stringify(x)).digest('hex');
const total=xs=>xs.reduce((a,b)=>a+b,0n);
function amount(x){
 check(typeof x==='string'&&/^(0|[1-9][0-9]{0,19})$/.test(x),'Invalid exact integer');
 const n=BigInt(x);check(n<=18446744073709551615n,'Amount exceeds u64');return n;
}
function reconcile(state,campaign){
 check(state?.version===2&&state.network==='devnet'&&state.mode==='fixture-only'&&state.campaign===campaign&&Array.isArray(state.rounds)&&state.rounds.length>0,'Invalid planner scope');
 auditFixtureFeeTimeline(state);
 check(Array.isArray(state.dropReservations)&&state.dropReservations.every(label)&&new Set(state.dropReservations).size===state.dropReservations.length,'Invalid recipient reservation history');
 const reserved=new Set(state.dropReservations),seen=new Set(),rounds=new Map();
 let last=null,cost=0n;
 for(const r of state.rounds){
  check(nat(r.boundary)&&r.boundary%INTERVAL===0&&(last===null||r.boundary===last+INTERVAL)&&r.id===campaign+':'+r.boundary&&!rounds.has(r.id)&&r.network==='devnet'&&r.status==='planned-not-sent'&&r.transactionsSent===0&&typeof r.fingerprint==='string'&&/^[a-f0-9]{64}$/.test(r.fingerprint),'Invalid round history');
  last=r.boundary;
  check(Array.isArray(r.airdropBatches),'Missing airdrop batches');
  const batches=[];
  for(const [i,b] of r.airdropBatches.entries()){
   check(keys(b,['id','status','entries'])&&b.id===r.id+':airdrop:'+i&&b.status==='planned-not-sent'&&Array.isArray(b.entries)&&b.entries.length>=1&&b.entries.length<=30,'Invalid airdrop batch');
   let batchCost=0n,tokens=0n;const entries=[];
   for(const e of b.entries){
    check(keys(e,['wallet','cost','tokenAmount'])&&label(e.wallet)&&reserved.has(e.wallet)&&!seen.has(e.wallet),'Unreserved or duplicate synthetic recipient');
    const c=amount(e.cost),t=amount(e.tokenAmount);check(c>0n&&t>0n,'Zero reserved cost or token quantity');
    seen.add(e.wallet);batchCost+=c;tokens+=t;entries.push({wallet:e.wallet,cost:e.cost,tokenAmount:e.tokenAmount});
   }
   cost+=batchCost;batches.push({id:b.id,entries,reservedCost:batchCost,tokenAmount:tokens});
  }
  rounds.set(r.id,{r,batches});
 }
 check(last===state.boundary&&cost===amount(state.airdropReserved),'Airdrop reservation total mismatch');
 check(Array.isArray(state.owed),'Missing accrued rewards');const creditors=new Set();
 const owed=state.owed.map(w=>{check(keys(w,['wallet','amount'])&&label(w.wallet)&&!creditors.has(w.wallet),'Invalid owed reward record');creditors.add(w.wallet);return amount(w.amount)});
 check(amount(state.fees)===total(['airdrop','reward','reserve','liquidity','rewardReserved','airdropReserved'].map(k=>amount(state[k])))+total(owed),'Fee conservation mismatch');
 return rounds;
}
export function prepareAirdropIntentFixtures(input){
 check(keys(input,['network','mode','campaign','roundId','state','asOf','treasury','mint','pool','excludedWallets','quotes'])&&input.network==='devnet'&&input.mode==='fixture-only'&&[input.campaign,input.treasury,input.mint,input.pool].every(label)&&new Set([input.treasury,input.mint,input.pool]).size===3,'Devnet synthetic fixtures only');
 check(nat(input.asOf)&&Array.isArray(input.excludedWallets)&&input.excludedWallets.every(label)&&Array.isArray(input.quotes),'Invalid intent input');
 const selected=reconcile(input.state,input.campaign).get(input.roundId);
 check(selected&&selected.r.boundary<=input.asOf,'Unknown or future round');
 check(input.quotes.length===selected.batches.length,'Quote coverage mismatch');
 const quotes=new Map(),quoteIds=new Set();
 for(const q of input.quotes){
  check(keys(q,['batchId','quoteId','pool','mint','issuedAt','expiresAt','maxSwapInput','maxSwapFee','maxTransferFee','maxAccountRent','minTokenOut'])&&typeof q.batchId==='string'&&label(q.quoteId)&&!quotes.has(q.batchId)&&!quoteIds.has(q.quoteId)&&q.pool===input.pool&&q.mint===input.mint&&nat(q.issuedAt)&&nat(q.expiresAt)&&q.issuedAt>=selected.r.boundary&&q.issuedAt<=input.asOf&&input.asOf<q.expiresAt,'Invalid, mismatched or expired quote');
  quoteIds.add(q.quoteId);quotes.set(q.batchId,q);
 }
 const excluded=new Set([input.treasury,input.pool,input.mint,...input.excludedWallets]),intents=[];
 for(const b of selected.batches){
  const q=quotes.get(b.id);check(q,'Missing quote for batch');
  const [swap,swapFee,transferFee,rent,out]=['maxSwapInput','maxSwapFee','maxTransferFee','maxAccountRent','minTokenOut'].map(k=>amount(q[k]));
  check(swap>0n&&swapFee>0n&&transferFee>0n&&out>=b.tokenAmount,'Insufficient quoted output or missing costs');
  const maxCost=swap+swapFee+transferFee+rent;
  check(maxCost<=b.reservedCost,'Quote exceeds reserved airdrop budget');
  check(b.entries.every(e=>!excluded.has(e.wallet)),'Excluded recipient');
  const obligation={network:'devnet',mode:'fixture-only',campaign:input.campaign,roundId:selected.r.id,batchId:b.id,planFingerprint:selected.r.fingerprint,treasury:input.treasury,pool:input.pool,mint:input.mint,recipients:b.entries,reservedCost:String(b.reservedCost),tokenAmount:String(b.tokenAmount)};
  const intentId=hash({campaign:input.campaign,batchId:b.id});
  const obligationFingerprint=hash(obligation),quote={batchId:q.batchId,quoteId:q.quoteId,pool:q.pool,mint:q.mint,issuedAt:q.issuedAt,expiresAt:q.expiresAt,maxSwapInput:String(swap),maxSwapFee:String(swapFee),maxTransferFee:String(transferFee),maxAccountRent:String(rent),minTokenOut:String(out)};
  intents.push({...obligation,intentId,obligationFingerprint,quote,requestFingerprint:hash({obligation,quote}),maxCost:String(maxCost),status:'unsigned-fixture-intent-not-executable',distributionPrerequisite:'independently-reconciled-finalized-buyback',transactionsSent:0});
 }
 return {network:'devnet',status:'unsigned-airdrop-fixtures-not-executable',roundId:selected.r.id,intents,tokenAmount:String(total(intents.map(i=>BigInt(i.tokenAmount)))),reservedCost:String(total(intents.map(i=>BigInt(i.reservedCost)))),maxCost:String(total(intents.map(i=>BigInt(i.maxCost)))),transactionsSent:0};
}
