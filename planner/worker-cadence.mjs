// Devnet-only unsigned scheduling decisions. Not a worker, RPC client or payment executor.
// Observed MAGNET claim bursts ~60s apart; threshold and airdrop timing are not verified.
import {INTERVAL} from './planner.mjs';
import {prepareAirdropIntentFixtures} from './airdrop-intents.mjs';
import {reconcileAirdropSettlementFixtures} from './airdrop-settlement.mjs';
export const CLAIM_CHECK_MS=60_000;
export const DROP_TOKENS=10n;
const check=(ok,m)=>{if(!ok)throw Error(m)};
const nat=x=>Number.isSafeInteger(x)&&x>=0;
const boundary=(t,interval)=>Math.floor(t/interval)*interval;
const aligned=(v,interval,now)=>v===null||(nat(v)&&v%interval===0&&v<=now);
const amount=x=>{check(typeof x==='string'&&/^(0|[1-9][0-9]{0,19})$/.test(x),'Invalid integer');const n=BigInt(x);check(n<=18446744073709551615n,'Amount exceeds u64');return n};
export function inspectCadence({network,mode,now,lastClaimCheck,lastRewardBoundary,historyComplete,unclassified,pendingOperation}){
 check(network==='devnet'&&mode==='fixture-only','Devnet fixture scheduler only');
 check(nat(now)&&aligned(lastClaimCheck,CLAIM_CHECK_MS,now)&&aligned(lastRewardBoundary,INTERVAL,now),'Invalid cadence state');
 check(typeof historyComplete==='boolean'&&Array.isArray(unclassified)&&typeof pendingOperation==='boolean','Missing evidence state');
 const claimBoundary=boundary(now,CLAIM_CHECK_MS),rewardBoundary=boundary(now,INTERVAL);
 const ready=historyComplete&&unclassified.length===0&&!pendingOperation;
 // A skipped check is not owed. A skipped reward boundary requires reconciliation first.
 const rewardGap=lastRewardBoundary===null||rewardBoundary-lastRewardBoundary>INTERVAL;
 return {network:'devnet',mode:'fixture-only',status:ready?'read-only-checks':'blocked',claimBoundary,rewardBoundary,claimCheckDue:ready&&(lastClaimCheck===null||claimBoundary>lastClaimCheck),rewardPlanningDue:ready&&!rewardGap&&rewardBoundary>lastRewardBoundary,rewardBackfillRequired:rewardGap,transactionsSent:0};
}
// Airdrop amount follows MAGNET's published mechanic, not a verified batch cadence.
// Existing plan reservations and the quote/settlement layer determine all budgets and batch caps.
export function inspectAirdropReadiness({network,mode,plannerInput,receipts,observedAt,mintDecimals,historyComplete,unclassified,pendingOperation}){
 check(network==='devnet'&&mode==='fixture-only'&&plannerInput?.network===network&&plannerInput.mode===mode,'Devnet fixture scheduler only');
 check(Number.isInteger(mintDecimals)&&mintDecimals>=0&&mintDecimals<=9,'Invalid mint decimals');
 check(typeof historyComplete==='boolean'&&Array.isArray(unclassified)&&typeof pendingOperation==='boolean','Missing evidence state');
 const plan=prepareAirdropIntentFixtures(plannerInput),perWallet=DROP_TOKENS*10n**BigInt(mintDecimals);
 for(const intent of plan.intents)check(intent.recipients.every(r=>amount(r.tokenAmount)===perWallet),'Unexpected airdrop amount');
 const result=reconcileAirdropSettlementFixtures({plannerInput,receipts,observedAt});
 const blocked=!historyComplete||unclassified.length>0||pendingOperation||result.batches.some(b=>b.status==='halted-failed-fixture');
 const quotes=new Map(plan.intents.map(i=>[i.intentId,i.quote]));
 const batches=result.batches.map(b=>{
  const fresh=observedAt<quotes.get(b.intentId).expiresAt;
  return {intentId:b.intentId,status:b.status,readiness:!blocked&&fresh&&b.status==='awaiting-distribution-fixture'?'review-finalized-inventory-fixture':!blocked&&fresh&&b.status==='awaiting-buyback-fixture'?'review-buyback-fixture':'no-action'};
 });
 return {network:'devnet',status:'unsigned-fixture-readiness-only',tokenAmountPerWallet:String(perWallet),batches,blocked,airdropIntervalVerified:false,transactionsSent:0};
}
