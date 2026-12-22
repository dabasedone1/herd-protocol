// Non-executable reward intent fixtures. Deliberately no Solana addresses, instructions,
// blockhashes, serialized transactions, signer, RPC or broadcast capabilities.
import {createHash} from 'node:crypto';
import {INTERVAL} from './planner.mjs';
import {auditFixtureFeeTimeline} from './fee-policy.mjs';
const require=(ok,message)=>{if(!ok)throw Error(message)};
const fixtureId=x=>typeof x==='string'&&/^fixture-[A-Za-z0-9_-]{1,100}$/.test(x);
const digest=x=>createHash('sha256').update(JSON.stringify(x)).digest('hex');
const hex=x=>typeof x==='string'&&/^[a-f0-9]{64}$/.test(x);
const time=x=>Number.isSafeInteger(x)&&x>=0;
const sum=xs=>xs.reduce((a,b)=>a+b,0n);
function amount(x){
 require(typeof x==='string'&&/^(0|[1-9][0-9]{0,19})$/.test(x),'Invalid exact lamports');
 const n=BigInt(x);require(n<=18446744073709551615n,'Lamports exceed u64');return n;
}
const keys=(x,expected)=>x&&typeof x==='object'&&!Array.isArray(x)&&Object.keys(x).length===expected.length&&expected.every(k=>Object.hasOwn(x,k));
function rows(list,amtKey){
 require(Array.isArray(list),'Missing reward records');
 const result=new Map();
 for(const row of list){
  require(keys(row,['wallet',amtKey])&&fixtureId(row.wallet)&&!result.has(row.wallet),'Invalid or duplicate synthetic reward wallet');
  const n=amount(row[amtKey]);require(n>0n,'Zero reward entry');result.set(row.wallet,n);
 }
 return result;
}
// Independently replay the planner's historical allocations against its reserved payouts.
// This proves internal fixture accounting consistency, not on-chain ownership or eligibility.
function reconcileRewards(state,campaign){
 require(state?.version===2&&state.network==='devnet'&&state.mode==='fixture-only'&&state.campaign===campaign&&Array.isArray(state.rounds)&&state.rounds.length>0,'Planner fixture scope mismatch');
 auditFixtureFeeTimeline(state);
 const owed=new Map(),rounds=new Map();let reserved=0n,lastBoundary=null;
 for(const round of state.rounds){
  require(time(round.boundary)&&round.boundary%INTERVAL===0&&(lastBoundary===null||round.boundary===lastBoundary+INTERVAL)&&round.id===campaign+':'+round.boundary&&!rounds.has(round.id)&&hex(round.fingerprint)&&round.network==='devnet'&&round.status==='planned-not-sent'&&round.transactionsSent===0,'Invalid round history');
  lastBoundary=round.boundary;
  for(const [wallet,n] of rows(round.allocations,'lamports'))owed.set(wallet,(owed.get(wallet)??0n)+n);
  require(Array.isArray(round.rewardBatches),'Missing reward batches');
  const paidInRound=new Set(),batches=[];
  for(const [i,b] of round.rewardBatches.entries()){
   require(keys(b,['id','status','entries'])&&b.id===round.id+':reward:'+i&&b.status==='planned-not-sent'&&Array.isArray(b.entries)&&b.entries.length>0&&b.entries.length<=30,'Invalid reward batch');
   const entries=[];
   for(const [wallet,n] of rows(b.entries,'lamports')){
    require(!paidInRound.has(wallet)&&owed.get(wallet)===n,'Reward reservation does not match accrued liability');
    paidInRound.add(wallet);owed.delete(wallet);reserved+=n;entries.push({wallet,lamports:String(n)});
   }
   batches.push({id:b.id,entries,lamports:String(sum(entries.map(x=>BigInt(x.lamports))))});
  }
  rounds.set(round.id,{round,batches});
 }
 require(lastBoundary===state.boundary,'Planner boundary mismatch');
 const recordedOwed=rows(state.owed,'amount');
 require(recordedOwed.size===owed.size&&[...owed].every(([wallet,n])=>recordedOwed.get(wallet)===n),'Accrued reward balance mismatch');
 require(reserved===amount(state.rewardReserved),'Reward reservation total mismatch');
 const totals=['airdrop','reward','reserve','liquidity','rewardReserved','airdropReserved'].map(k=>amount(state[k]));
 require(amount(state.fees)===sum(totals)+sum([...owed.values()]),'Planner fee conservation mismatch');
 return rounds;
}
export function prepareUnsignedRewardFixtures(input){
 require(keys(input,['network','mode','campaign','treasury','roundId','state','asOf','excludedWallets','feeBudgetLamports','quotes'])&&input.network==='devnet'&&input.mode==='fixture-only'&&fixtureId(input.campaign)&&fixtureId(input.treasury),'Devnet synthetic intent only');
 require(time(input.asOf)&&typeof input.roundId==='string','Invalid intent time or round');
 const rounds=reconcileRewards(input.state,input.campaign),selected=rounds.get(input.roundId);
 require(selected&&selected.round.boundary<=input.asOf,'Unknown or future round');
 require(Array.isArray(input.excludedWallets)&&input.excludedWallets.every(fixtureId)&&Array.isArray(input.quotes),'Missing fixture exclusions or quotes');
 const excluded=new Set([input.treasury,...input.excludedWallets]),budget=amount(input.feeBudgetLamports);
 require(input.quotes.length===selected.batches.length,'Fee quote coverage mismatch');
 const quotes=new Map();
 for(const q of input.quotes){
  require(keys(q,['batchId','quoteId','issuedAt','expiresAt','maxFeeLamports'])&&typeof q.batchId==='string'&&fixtureId(q.quoteId)&&!quotes.has(q.batchId)&&time(q.issuedAt)&&time(q.expiresAt)&&q.issuedAt>=selected.round.boundary&&q.issuedAt<=input.asOf&&input.asOf<q.expiresAt&&q.expiresAt>q.issuedAt,'Invalid or expired fee quote');
  const fee=amount(q.maxFeeLamports);require(fee>0n,'Missing positive fee estimate');
  quotes.set(q.batchId,{quoteId:q.quoteId,issuedAt:q.issuedAt,expiresAt:q.expiresAt,maxFeeLamports:String(fee)});
 }
 const usedQuoteIds=new Set(),intents=[];let fees=0n;
 for(const batch of selected.batches){
  const quote=quotes.get(batch.id);require(quote&&!usedQuoteIds.has(quote.quoteId),'Missing or repeated fixture quote');usedQuoteIds.add(quote.quoteId);
  require(batch.entries.every(x=>!excluded.has(x.wallet)),'Excluded reward destination');
  fees+=BigInt(quote.maxFeeLamports);require(fees<=budget,'Independent fixture fee budget exceeded');
  const obligation={network:'devnet',mode:'fixture-only',campaign:input.campaign,roundId:selected.round.id,batchId:batch.id,planFingerprint:selected.round.fingerprint,treasury:input.treasury,recipients:batch.entries,rewardLamports:batch.lamports};
  // The stable obligation identifier does not change when a fee quote refreshes.
  const intentId=digest({campaign:input.campaign,batchId:batch.id});
  intents.push({...obligation,intentId,obligationFingerprint:digest(obligation),quote,requestFingerprint:digest({obligation,quote}),status:'unsigned-fixture-intent-not-executable',transactionsSent:0});
 }
 return {network:'devnet',status:'unsigned-fixtures-not-executable',roundId:selected.round.id,intents,rewardLamports:String(sum(intents.map(i=>BigInt(i.rewardLamports)))),maxFeeLamports:String(fees),feeBudgetRemaining:String(budget-fees),transactionsSent:0};
}
