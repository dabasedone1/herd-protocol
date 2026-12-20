// Synthetic SOL reward receipt reconciliation. No RPC, wallet keys or executable transaction.
import {prepareUnsignedRewardFixtures} from './unsigned-intents.mjs';
const check=(ok,m)=>{if(!ok)throw Error(m)};
const label=x=>typeof x==='string'&&/^fixture-[A-Za-z0-9_-]{1,100}$/.test(x);
const nat=x=>Number.isSafeInteger(x)&&x>=0;
const keys=(x,ks)=>x&&typeof x==='object'&&!Array.isArray(x)&&Object.keys(x).length===ks.length&&ks.every(k=>Object.hasOwn(x,k));
const sort=(a,b)=>a.wallet<b.wallet?-1:a.wallet>b.wallet?1:0;
function amount(x){check(typeof x==='string'&&/^(0|[1-9][0-9]{0,19})$/.test(x),'Invalid exact amount');const n=BigInt(x);check(n<=18446744073709551615n,'Amount exceeds u64');return n}
function canonical(r){
 check(keys(r,['signature','intentId','requestFingerprint','network','mode','treasury','feePayer','slot','order','executedAt','finalized','execution','principalDebit','fee','transfers'])&&label(r.signature)&&typeof r.intentId==='string'&&typeof r.requestFingerprint==='string'&&r.network==='devnet'&&r.mode==='fixture-only'&&label(r.treasury)&&label(r.feePayer)&&nat(r.slot)&&nat(r.order)&&nat(r.executedAt)&&r.finalized===true&&['succeeded','failed'].includes(r.execution),'Invalid or uncertain reward receipt');
 check(Array.isArray(r.transfers),'Missing reward recipients');
 const seen=new Set(),transfers=r.transfers.map(t=>{check(keys(t,['wallet','lamports'])&&label(t.wallet)&&!seen.has(t.wallet),'Invalid or duplicate reward destination');seen.add(t.wallet);const n=amount(t.lamports);check(n>0n,'Zero reward');return {wallet:t.wallet,lamports:String(n)}}).sort(sort);
 return {signature:r.signature,intentId:r.intentId,requestFingerprint:r.requestFingerprint,network:'devnet',mode:'fixture-only',treasury:r.treasury,feePayer:r.feePayer,slot:r.slot,order:r.order,executedAt:r.executedAt,finalized:true,execution:r.execution,principalDebit:String(amount(r.principalDebit)),fee:String(amount(r.fee)),transfers};
}
export function reconcileRewardSettlementFixtures(input){
 check(keys(input,['plannerInput','feePayer','receipts','observedAt'])&&label(input.feePayer)&&nat(input.observedAt)&&Array.isArray(input.receipts),'Invalid reward reconciliation input');
 const {plannerInput,feePayer,receipts,observedAt}=input,plan=prepareUnsignedRewardFixtures(plannerInput);
 check(feePayer!==plannerInput.treasury&&observedAt>=plannerInput.asOf,'Separate synthetic fee payer required');
 const batches=new Map(plan.intents.map(i=>{check(i.recipients.every(r=>r.wallet!==feePayer),'Fee payer is a reward recipient');return [i.intentId,{i,status:'awaiting-reward-fixture',paid:0n,fees:0n,receipts:[]}]}));
 const seen=new Map();let slot=-1,order=-1,time=-1;
 for(const raw of receipts){
  const r=canonical(raw),fingerprint=JSON.stringify(r);
  if(seen.has(r.signature)){check(seen.get(r.signature)===fingerprint,'Conflicting reward receipt replay');continue}
  const b=batches.get(r.intentId),i=b?.i;
  check(i&&r.requestFingerprint===i.requestFingerprint&&r.treasury===i.treasury&&r.feePayer===feePayer,'Reward receipt scope mismatch');
  check(r.executedAt>=plannerInput.asOf&&r.executedAt>=i.quote.issuedAt&&r.executedAt<i.quote.expiresAt&&r.executedAt<=observedAt,'Reward receipt outside fixture window');
  check((r.slot>slot||(r.slot===slot&&r.order>order))&&r.executedAt>=time,'Ambiguous reward receipt order');
  slot=r.slot;order=r.order;time=r.executedAt;
  check(b.status==='awaiting-reward-fixture','Reward obligation already resolved or halted');
  const fee=BigInt(r.fee),principal=BigInt(r.principalDebit);
  check(fee<=BigInt(i.quote.maxFeeLamports),'Reward fee exceeds quote');
  if(r.execution==='failed'){
   check(principal===0n&&r.transfers.length===0,'Failed reward receipt reports principal movement');
   b.status='halted-failed-fixture';
  }else{
   check(principal===BigInt(i.rewardLamports)&&JSON.stringify(r.transfers)===JSON.stringify([...i.recipients].sort(sort)),'Reward recipient or principal mismatch');
   b.paid=principal;b.status='settled-fixture-only';
  }
  b.fees=fee;b.receipts.push(r.signature);seen.set(r.signature,fingerprint);
 }
 return {network:'devnet',status:'fixture-reward-reconciliation-not-live-settlement',batches:[...batches.values()].map(b=>({intentId:b.i.intentId,status:b.status,paidLamports:String(b.paid),outstandingLamports:String(BigInt(b.i.rewardLamports)-b.paid),feeLamports:String(b.fees),receipts:b.receipts,retryAuthorized:false})),receiptCount:seen.size,liveSettlementVerified:false,transactionsSent:0};
}
