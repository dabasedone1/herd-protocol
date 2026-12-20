// Reconcile synthetic finalized receipts against non-executable intent descriptions.
// No live chain data, signing, retry authorization, funds movement or payment state mutation.
import {prepareAirdropIntentFixtures} from './airdrop-intents.mjs';
const check=(ok,m)=>{if(!ok)throw Error(m)};
const label=x=>typeof x==='string'&&/^fixture-[A-Za-z0-9_-]{1,100}$/.test(x);
const nat=x=>Number.isSafeInteger(x)&&x>=0;
const keys=(x,ks)=>x&&typeof x==='object'&&!Array.isArray(x)&&Object.keys(x).length===ks.length&&ks.every(k=>Object.hasOwn(x,k));
function amount(x){
 check(typeof x==='string'&&/^(0|[1-9][0-9]{0,19})$/.test(x),'Invalid exact amount');
 const n=BigInt(x);check(n<=18446744073709551615n,'Amount exceeds u64');return n;
}
const sort=(a,b)=>a.wallet<b.wallet?-1:a.wallet>b.wallet?1:0;
function canonicalReceipt(r){
 check(keys(r,['signature','intentId','requestFingerprint','stage','network','mode','treasury','pool','mint','slot','order','executedAt','finalized','execution','swapInput','fee','rent','tokenCredit','tokenDebit','transfers'])&&label(r.signature)&&typeof r.intentId==='string'&&typeof r.requestFingerprint==='string'&&r.network==='devnet'&&r.mode==='fixture-only'&&[r.treasury,r.pool,r.mint].every(label)&&nat(r.slot)&&nat(r.order)&&nat(r.executedAt)&&r.finalized===true&&['succeeded','failed'].includes(r.execution)&&['buyback','distribution'].includes(r.stage),'Uncertain, invalid or unfinalized fixture receipt');
 check(Array.isArray(r.transfers),'Missing transfer evidence');
 const seen=new Set(),transfers=r.transfers.map(t=>{
  check(keys(t,['wallet','tokenAmount'])&&label(t.wallet)&&!seen.has(t.wallet),'Invalid or duplicate recipient evidence');
  seen.add(t.wallet);const n=amount(t.tokenAmount);check(n>0n,'Zero transfer');return {wallet:t.wallet,tokenAmount:String(n)};
 }).sort(sort);
 return {signature:r.signature,intentId:r.intentId,requestFingerprint:r.requestFingerprint,stage:r.stage,network:r.network,mode:r.mode,treasury:r.treasury,pool:r.pool,mint:r.mint,slot:r.slot,order:r.order,executedAt:r.executedAt,finalized:true,execution:r.execution,swapInput:String(amount(r.swapInput)),fee:String(amount(r.fee)),rent:String(amount(r.rent)),tokenCredit:String(amount(r.tokenCredit)),tokenDebit:String(amount(r.tokenDebit)),transfers};
}
export function reconcileAirdropSettlementFixtures({plannerInput,receipts,observedAt}){
 const plan=prepareAirdropIntentFixtures(plannerInput);
 check(nat(observedAt)&&observedAt>=plannerInput.asOf&&Array.isArray(receipts),'Missing fixture receipt observation');
 const batches=new Map(plan.intents.map(i=>[i.intentId,{intent:i,status:'awaiting-buyback-fixture',spent:0n,inventory:0n,distributed:0n,receipts:[]}]));
 const signatures=new Map();let lastSlot=-1,lastOrder=-1,lastTime=-1;
 for(const raw of receipts){
  const r=canonicalReceipt(raw),serialized=JSON.stringify(r),previous=signatures.get(r.signature);
  if(previous){check(previous===serialized,'Conflicting receipt replay');continue}
  const b=batches.get(r.intentId),i=b?.intent;
  check(i&&r.requestFingerprint===i.requestFingerprint&&r.treasury===i.treasury&&r.mint===i.mint&&r.pool===i.pool,'Receipt obligation or scope mismatch');
  check(r.executedAt>=plannerInput.asOf&&r.executedAt>=i.quote.issuedAt&&r.executedAt<i.quote.expiresAt&&r.executedAt<=observedAt,'Receipt outside fixture execution window');
  check((r.slot>lastSlot||(r.slot===lastSlot&&r.order>lastOrder))&&r.executedAt>=lastTime,'Ambiguous receipt order');
  lastSlot=r.slot;lastOrder=r.order;lastTime=r.executedAt;
  check((r.stage==='buyback'&&b.status==='awaiting-buyback-fixture')||(r.stage==='distribution'&&b.status==='awaiting-distribution-fixture'),'Unexpected or repeated settlement stage');
  const [swap,fee,rent,credit,debit]=['swapInput','fee','rent','tokenCredit','tokenDebit'].map(k=>BigInt(r[k]));
  const q=i.quote,maxFee=BigInt(r.stage==='buyback'?q.maxSwapFee:q.maxTransferFee);
  check(fee<=maxFee,'Receipt fee exceeds quote');
  if(r.execution==='failed'){
   check(swap===0n&&rent===0n&&credit===0n&&debit===0n&&r.transfers.length===0,'Failed receipt reports asset movement');
   b.status='halted-failed-fixture';
  }else if(r.stage==='buyback'){
   check(swap>0n&&swap<=BigInt(q.maxSwapInput)&&rent===0n&&credit>=BigInt(q.minTokenOut)&&debit===0n&&r.transfers.length===0,'Buyback receipt mismatch');
   b.inventory=credit;b.status='awaiting-distribution-fixture';
  }else{
   check(swap===0n&&credit===0n&&rent<=BigInt(q.maxAccountRent)&&debit===BigInt(i.tokenAmount)&&debit<=b.inventory,'Distribution inventory or cost mismatch');
   const expected=i.recipients.map(e=>({wallet:e.wallet,tokenAmount:e.tokenAmount})).sort(sort);
   check(JSON.stringify(r.transfers)===JSON.stringify(expected),'Missing or incorrect recipient transfers');
   b.inventory-=debit;b.distributed=debit;b.status='settled-fixture-only';
  }
  b.spent+=swap+fee+rent;check(b.spent<=BigInt(i.maxCost)&&b.spent<=BigInt(i.reservedCost),'Receipt cost exceeds reservation');
  b.receipts.push(r.signature);signatures.set(r.signature,serialized);
 }
 return {network:'devnet',status:'fixture-reconciliation-not-live-settlement',batches:[...batches.values()].map(b=>({intentId:b.intent.intentId,status:b.status,spentLamports:String(b.spent),remainingTokenInventory:String(b.inventory),distributedTokenAmount:String(b.distributed),receipts:b.receipts,retryAuthorized:false})),receiptCount:signatures.size,liveSettlementVerified:false,transactionsSent:0};
}
