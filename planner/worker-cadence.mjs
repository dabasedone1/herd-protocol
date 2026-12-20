// Devnet-only unsigned scheduling decisions. Not a worker, RPC client or payment executor.
// MAGNET observed claim bursts ~60s apart and variable airdrop batches ~2 min apart.
// These are target checks, not unconditional actions or exact source automation settings.
import {INTERVAL} from './planner.mjs';
import {prepareAirdropIntentFixtures} from './airdrop-intents.mjs';
import {reconcileAirdropSettlementFixtures} from './airdrop-settlement.mjs';
export const CLAIM_CHECK_MS=60_000;
export const DROP_TOKENS=10n;
export const AIRDROP_CHECK_MS=120_000;
export const AIRDROP_BATCH_TARGET=30; // existing planner fixture ceiling, not a proven transaction size
const check=(ok,m)=>{if(!ok)throw Error(m)};
const nat=x=>Number.isSafeInteger(x)&&x>=0;
const boundary=(t,interval)=>Math.floor(t/interval)*interval;
const aligned=(v,interval,now)=>v===null||(nat(v)&&v%interval===0&&v<=now);
const elapsed=(last,now)=>last===null||(nat(last)&&last<=now);
const amount=x=>{check(typeof x==='string'&&/^(0|[1-9][0-9]{0,19})$/.test(x),'Invalid integer');const n=BigInt(x);check(n<=18446744073709551615n,'Amount exceeds u64');return n};
export function inspectCadence({network,mode,now,lastClaimCheck,lastRewardBoundary,lastAirdropCheck,lastAirdropSettlementAt,historyComplete,unclassified,pendingOperation}){
 check(network==='devnet'&&mode==='fixture-only','Devnet fixture scheduler only');
 check(nat(now)&&aligned(lastClaimCheck,CLAIM_CHECK_MS,now)&&aligned(lastRewardBoundary,INTERVAL,now)&&elapsed(lastAirdropCheck,now)&&elapsed(lastAirdropSettlementAt,now),'Invalid cadence state');
 check(typeof historyComplete==='boolean'&&Array.isArray(unclassified)&&typeof pendingOperation==='boolean','Missing evidence state');
 const claimBoundary=boundary(now,CLAIM_CHECK_MS),rewardBoundary=boundary(now,INTERVAL);
 const ready=historyComplete&&unclassified.length===0&&!pendingOperation;
 // A skipped check is not owed. A skipped reward boundary requires reconciliation first.
 const rewardGap=lastRewardBoundary===null||rewardBoundary-lastRewardBoundary>INTERVAL;
 return {network:'devnet',mode:'fixture-only',status:ready?'read-only-checks':'blocked',claimBoundary,rewardBoundary,claimCheckDue:ready&&(lastClaimCheck===null||claimBoundary>lastClaimCheck),airdropCheckDue:ready&&(lastAirdropCheck===null||now-lastAirdropCheck>=AIRDROP_CHECK_MS||(lastAirdropSettlementAt!==null&&lastAirdropSettlementAt>lastAirdropCheck)),rewardPlanningDue:ready&&!rewardGap&&rewardBoundary>lastRewardBoundary,rewardBackfillRequired:rewardGap,transactionsSent:0};
}
// Growth mode uses the existing fixture ceiling, subject to lower existing budgets/caps.
// Existing plan reservations and the quote/settlement layer determine all costs.
export function inspectAirdropReadiness({network,mode,plannerInput,receipts,observedAt,mintDecimals,lastAirdropDeliveryAt,historyComplete,unclassified,pendingOperation}){
 check(network==='devnet'&&mode==='fixture-only'&&plannerInput?.network===network&&plannerInput.mode===mode,'Devnet fixture scheduler only');
 check(nat(observedAt)&&elapsed(lastAirdropDeliveryAt,observedAt),'Missing or invalid last delivery time');
 check(Number.isInteger(mintDecimals)&&mintDecimals>=0&&mintDecimals<=9,'Invalid mint decimals');
 check(typeof historyComplete==='boolean'&&Array.isArray(unclassified)&&typeof pendingOperation==='boolean','Missing evidence state');
 const plan=prepareAirdropIntentFixtures(plannerInput),perWallet=DROP_TOKENS*10n**BigInt(mintDecimals);
 for(const intent of plan.intents){
  check(intent.recipients.length<=AIRDROP_BATCH_TARGET,'Airdrop batch exceeds existing fixture ceiling');
  check(intent.recipients.every(r=>amount(r.tokenAmount)===perWallet),'Unexpected airdrop amount');
 }
 const result=reconcileAirdropSettlementFixtures({plannerInput,receipts,observedAt});
 const latestDelivery=receipts.filter(r=>r.stage==='distribution'&&r.execution==='succeeded').reduce((latest,r)=>Math.max(latest,r.executedAt),lastAirdropDeliveryAt??-1);
 const due=latestDelivery<=observedAt; // no fixed delay after successful finalized settlement
 const inFlight=result.batches.filter(b=>b.status==='awaiting-distribution-fixture');
 const blocked=!historyComplete||unclassified.length>0||pendingOperation||inFlight.length>1||result.batches.some(b=>b.status==='halted-failed-fixture');
 const quotes=new Map(plan.intents.map(i=>[i.intentId,i.quote]));
 // Only one unresolved batch is reviewable; acquired inventory takes priority.
 const selected=inFlight.length===1?inFlight[0]:inFlight.length===0?result.batches.find(b=>b.status==='awaiting-buyback-fixture'):null;
 const batches=result.batches.map(b=>{
  const fresh=observedAt<quotes.get(b.intentId).expiresAt;
  return {intentId:b.intentId,status:b.status,readiness:!blocked&&due&&fresh&&b===selected&&b.status==='awaiting-distribution-fixture'?'review-finalized-inventory-fixture':!blocked&&due&&fresh&&b===selected&&b.status==='awaiting-buyback-fixture'?'review-buyback-fixture':'no-action'};
 });
 return {network:'devnet',status:'unsigned-fixture-readiness-only',tokenAmountPerWallet:String(perWallet),batches,blocked,idleAirdropCheckIntervalMs:AIRDROP_CHECK_MS,airdropTargetMaxRecipients:AIRDROP_BATCH_TARGET,airdropIntervalVerified:false,deliveryDue:due,transactionsSent:0};
}
