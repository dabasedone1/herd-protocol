// Private devnet batch comparison. An observed batch is NOT a whole round,
// outstanding liability, or proof of a payment entitlement.
import {readAlignedObservationEvidence} from './aligned-observation-review.mjs';
import {replayClassifiedHolderLots} from './holder-lot-review.mjs';
const check=(ok,m)=>{if(!ok)throw Error(m)};
const nat=x=>Number.isSafeInteger(x)&&x>=0;
const hex=x=>typeof x==='string'&&/^[a-f0-9]{64}$/.test(x);
const amount=x=>{check(typeof x==='string'&&/^(0|[1-9][0-9]{0,24})$/.test(x),'Invalid observed reward amount');return BigInt(x)};
const u64=x=>{const n=amount(x);check(n<2n**64n,'Invalid u64 reward amount');return n};
const sum=xs=>xs.reduce((n,x)=>n+x,0n);
const abs=n=>n<0n?-n:n;
const safety={network:'devnet',mode:'read-only',status:'observed-batch-comparison-not-entitlement',completeHistoryVerified:false,rawReceiptSourceAuthenticated:false,holdingAgeVerified:false,roundAllocationVerified:false,holderEntitlementVerified:false,eligibleRecipients:0,spendableLamports:'0',transactionsSent:0};

function cohortWeights(cohort,receiptState){
 check(Array.isArray(cohort)&&cohort.length>0&&cohort.length<=31&&cohort.every(w=>typeof w==='string'&&w.length>0)&&new Set(cohort).size===cohort.length&&Array.isArray(receiptState?.wallets)&&receiptState.wallets.length===cohort.length,'Bounded tracked holder cohort required');
 const weights=new Map(),cohortSet=new Set(cohort);
 for(const r of receiptState.wallets){
  const h=r.observedHolderAtPayment;
  check(cohortSet.has(r.wallet)&&!weights.has(r.wallet)&&h&&h.holdingAgeVerified===false&&h.eligibleWeight==='0','Invalid observed cohort state');
  const balance=u64(h.observedBalanceAtomic),own=u64(h.observedSelfFundedAtomic),sponsored=u64(h.observedSponsoredAtomic),unaged=u64(h.unagedAtomic),weight=amount(h.observedSelfFundedWeightTimes100);
  check(balance===own+sponsored+unaged&&weight<=own*400n,'Observed holder weight or balance mismatch');
  weights.set(r.wallet,weight);
 }
 return weights;
}
function compareAllocation(weights,actual,paid){
 let untracked=0n,noWeight=0n,positive=0n,unknownRecipients=0,zeroWeightRecipients=0,positiveWeightRecipients=0;
 for(const [wallet,n] of actual){
  if(!weights.has(wallet)){untracked+=n;unknownRecipients++}
  else if(weights.get(wallet)===0n){noWeight+=n;zeroWeightRecipients++}
  else{positive+=n;positiveWeightRecipients++}
 }
 const total=sum([...weights.values()]);
 const positiveCohort=[...weights].filter(([,w])=>w>0n);
 let reference=null;
 // Never distribute an observed batch across a partial cohort when an actual
 // recipient is untracked; never invent a reference when no weight is seen.
 if(unknownRecipients===0&&total>0n){
  const parts=positiveCohort.map(([wallet,w])=>({wallet,n:paid*w/total,rem:paid*w%total})).sort((a,b)=>a.rem>b.rem?-1:a.rem<b.rem?1:a.wallet.localeCompare(b.wallet));
  let dust=paid-sum(parts.map(p=>p.n));
  for(const p of parts){if(dust>0n){p.n++;dust--}}
  check(dust===0n&&sum(parts.map(p=>p.n))===paid,'Reference distribution conservation mismatch');
  const expected=new Map(parts.map(p=>[p.wallet,p.n]));
  let discrepancy=0n,omitted=0n,referenceRecipients=0,omittedRecipients=0;
  for(const [wallet,w] of weights){
   const n=expected.get(wallet)??0n,a=actual.get(wallet)??0n;
   discrepancy+=abs(a-n);
   if(n>0n){referenceRecipients++;if(a===0n){omitted+=n;omittedRecipients++}}
  }
  check(discrepancy%2n===0n,'Reference reconciliation mismatch');
  reference={comparison:'hypothetical-observed-cohort-only',referenceRecipients,referencePrincipalLamports:String(paid),omittedReferenceRecipients:omittedRecipients,omittedReferenceLamports:String(omitted),differentAllocationLamports:String(discrepancy/2n),matchesReference:discrepancy===0n};
 }
 return {observedPositiveWeightOwners:positiveCohort.length,observedTotalWeightTimes100:String(total),untrackedRecipients:unknownRecipients,zeroObservedWeightRecipients:zeroWeightRecipients,positiveObservedWeightRecipients:positiveWeightRecipients,untrackedPaidLamports:String(untracked),zeroObservedWeightPaidLamports:String(noWeight),positiveObservedWeightPaidLamports:String(positive),referenceStatus:unknownRecipients?'untracked-payment-recipient':!total?'no-observed-self-funded-weight':'hypothetical-reference-computed',reference};
}

// Largest-remainder reference, with the same lexical wallet tie-break as the
// fixture planner. This uses only receipt-time observed self-funded weight
// across the bounded cohort and the actual batch principal, NOT round pots,
// prior owed balances, payout thresholds, or unobserved holder balances.
export function compareObservedRewardBatch({payment,cohort,receiptState}){
 check(Array.isArray(cohort)&&cohort.length>0&&cohort.length<=31&&cohort.every(w=>typeof w==='string'&&w.length>0)&&new Set(cohort).size===cohort.length&&payment.kind==='expected-reward'&&typeof payment.signature==='string'&&payment.signature===receiptState.signature&&payment.transactionsSent===0&&nat(payment.slot)&&nat(payment.order)&&nat(payment.time)&&Array.isArray(payment.payments)&&payment.payments.length>0&&payment.payments.length<=5000&&Array.isArray(receiptState.wallets)&&receiptState.wallets.length===cohort.length,'Bounded reward batch and cohort required');
 const weights=cohortWeights(cohort,receiptState);
 const paid=u64(payment.paidLamports),fee=u64(payment.transactionFeeLamports),actual=new Map();
 check(paid>0n&&fee>0n,'Invalid reward principal or network fee');
 for(const p of payment.payments){
  const n=u64(p.lamports);check(typeof p.wallet==='string'&&p.wallet.length>0&&n>0n&&!actual.has(p.wallet),'Invalid or duplicate observed payment recipient');actual.set(p.wallet,n);
 }
 check(sum([...actual.values()])===paid,'Observed batch principal mismatch');
 const comparison=compareAllocation(weights,actual,paid);
 return {receiptCount:1,observedPaidLamports:String(paid),observedFeeLamports:String(fee),trackedCohortSize:cohort.length,observedPaidRecipients:actual.size,...comparison,...safety};
}

// Internal read-only comparison over already validated reservation and paired
// receipt evidence. This is one cohort, even when payments span many packets.
// Never recompute the allocation independently for each partial packet.
export function compareReservedRewardCohort({expectations,payments,cohort,firstReceiptState}){
 check(Array.isArray(expectations)&&expectations.length<=10000&&Array.isArray(payments)&&payments.length<=expectations.length,'Bounded reserved reward cohort required');
 const plans=new Map(),all=new Map();
 let principal=0n,observed=0n,feeCeiling=0n,fees=0n;
 const parts=ps=>{
  check(Array.isArray(ps)&&ps.length>0&&ps.length<=5000,'Bounded reward packet recipients required');
  const m=new Map();
  for(const p of ps){const n=u64(p.lamports);check(typeof p.wallet==='string'&&p.wallet.length>0&&n>0n&&!m.has(p.wallet),'Invalid or duplicate reward packet recipient');m.set(p.wallet,n)}
  return m;
 };
 for(const e of expectations){
  check(e.kind==='reward'&&typeof e.signature==='string'&&e.signature.length>0&&!plans.has(e.signature)&&nat(e.notBefore)&&nat(e.expiresAt)&&e.expiresAt>e.notBefore,'Invalid or repeated reward expectation');
  const byWallet=parts(e.payments),fee=u64(e.maxFeeLamports);
  check(fee>0n,'Positive reward packet fee ceiling required');feeCeiling+=fee;
  plans.set(e.signature,{e,byWallet,fee});
  for(const [w,n] of byWallet){check(!all.has(w)&&all.size<100000,'Repeated or excessive reward cohort recipients');all.set(w,n);principal+=n}
 }
 const matched=new Set();let previous=null,matchedRecipients=0;
 for(const p of payments){
  const plan=plans.get(p.signature);
  check(plan&&!matched.has(p.signature)&&p.kind==='expected-reward'&&p.transactionsSent===0&&nat(p.slot)&&nat(p.order)&&nat(p.time)&&p.time>=plan.e.notBefore&&p.time<plan.e.expiresAt&&(!previous||(p.slot>previous.slot||p.slot===previous.slot&&p.order>previous.order)&&p.time>=previous.time),'Unmatched, repeated or unordered observed reward packet');
  const actual=parts(p.payments),n=sum([...actual.values()]),fee=u64(p.transactionFeeLamports);
  check(actual.size===plan.byWallet.size&&[...actual].every(([w,v])=>plan.byWallet.get(w)===v)&&n===u64(p.paidLamports)&&fee>0n&&fee<=plan.fee,'Reward packet differs from its reservation');
  matched.add(p.signature);matchedRecipients+=actual.size;observed+=n;fees+=fee;previous=p;
 }
 // A missing packet cannot create a reference point, imply a payout, or free
 // the reserved funds. The first observed payment is an exact historical
 // position, not the earlier (unproven) original reward allocation boundary.
 let comparison=null,referenceStatus=expectations.length?'no-observed-reward-reference-position':'no-reserved-rewards';
 if(payments.length){
  const first=payments[0];
  check(firstReceiptState?.signature===first.signature,'First reward receipt holder state required');
  const weights=cohortWeights(cohort,firstReceiptState);
  const c=compareAllocation(weights,all,principal);
  referenceStatus=c.referenceStatus;
  comparison={referencePosition:{slot:first.slot,order:first.order,time:first.time},trackedCohortSize:cohort.length,observedTotalWeightTimes100:c.observedTotalWeightTimes100,untrackedReservedPrincipalLamports:c.untrackedPaidLamports,zeroWeightReservedPrincipalLamports:c.zeroObservedWeightPaidLamports,positiveWeightReservedPrincipalLamports:c.positiveObservedWeightPaidLamports,reference:c.reference};
 }else check(firstReceiptState==null,'Unobserved reward cannot provide a receipt-time reference');
 return {status:'reserved-reward-cohort-comparison-not-entitlement',reservedPackets:plans.size,matchedPackets:matched.size,pendingPackets:plans.size-matched.size,reservedRecipients:all.size,matchedRecipients,unmatchedRecipients:all.size-matchedRecipients,reservedPrincipalLamports:String(principal),observedPaidLamports:String(observed),unmatchedReservedPrincipalLamports:String(principal-observed),retainedFeeCeilingLamports:String(feeCeiling),observedFeesLamports:String(fees),referenceStatus,comparison,entitlementVerified:false,reservationReleaseAuthorized:false,transactionsSent:0};
}

export function reviewCombinedRewardCohort({descriptor,mixed,holder}){
 const expectations=descriptor.rounds.flatMap(r=>r.manifest.reservations.map(x=>x.expectation).filter(e=>e.kind==='reward'));
 const payments=mixed.observations.filter(o=>o.kind==='expected-reward'),c=holder.config,cohort=c.trackedOwners;
 const first=payments[0];
 // One replay, one reference position, irrespective of the number of reward
 // packets. No wallet identities or holder state leave this helper.
 const checks=first?[{signature:first.signature,slot:first.slot,order:first.order,time:first.time,wallets:cohort}]:[];
 const state=first?replayClassifiedHolderLots({network:'devnet',mode:'read-only',opening:c.opening.accounts,closing:holder.checkpoint.accounts,observations:holder.observations,trackedOwners:cohort,asOf:holder.checkpoint.asOf,openingSlot:c.opening.slot,openingAsOf:c.opening.asOf,closingSlot:holder.checkpoint.slot,paymentChecks:checks}).paymentStates[0]:null;
 return compareReservedRewardCohort({expectations,payments,cohort,firstReceiptState:state});
}

export async function reviewPairedRewardDistribution({paired,expectedPair}){
 const scope=structuredClone(paired),pin=structuredClone(expectedPair);
 check(scope?.network==='devnet'&&scope.mode==='read-only'&&pin&&Object.keys(pin).length===4&&hex(pin.mixedChecksum)&&hex(pin.holderChecksum)&&nat(pin.watermark)&&nat(pin.asOf),'Explicit independently retained paired checkpoint required');
 const read=async()=>{
  const e=await readAlignedObservationEvidence(scope);
  check(e.mixed.checksum===pin.mixedChecksum&&e.holder.checksum===pin.holderChecksum&&e.report.watermark===pin.watermark&&e.report.asOf===pin.asOf,'Paired reward distribution checkpoint mismatch');
  return e;
 };
 const {mixed,holder,report}=await read(),c=holder.config,cohort=c.trackedOwners,payments=mixed.observations.filter(o=>o.kind==='expected-reward');
 const checks=payments.map(o=>({signature:o.signature,slot:o.slot,order:o.order,time:o.time,wallets:cohort}));
 const audit=replayClassifiedHolderLots({network:'devnet',mode:'read-only',opening:c.opening.accounts,closing:holder.checkpoint.accounts,observations:holder.observations,trackedOwners:cohort,asOf:holder.checkpoint.asOf,openingSlot:c.opening.slot,openingAsOf:c.opening.asOf,closingSlot:holder.checkpoint.slot,paymentChecks:checks});
 check(audit.paymentStates.length===payments.length,'Incomplete batch holder replay');
 const comparisons=payments.map((payment,i)=>compareObservedRewardBatch({payment,cohort,receiptState:audit.paymentStates[i]}));
 const totals=k=>sum(comparisons.map(r=>BigInt(r[k])));
 check(String(totals('observedPaidLamports'))===report.observedTotals.rewardPaidLamports&&String(totals('observedFeeLamports'))===report.observedTotals.rewardNetworkFeesLamports,'Paired reward distribution totals mismatch');
 await read();
 return {...safety,campaign:scope.campaign,...pin,observedBatches:comparisons.length,observedPaidLamports:String(totals('observedPaidLamports')),observedFeeLamports:String(totals('observedFeeLamports')),untrackedPaidLamports:String(totals('untrackedPaidLamports')),zeroObservedWeightPaidLamports:String(totals('zeroObservedWeightPaidLamports')),positiveObservedWeightPaidLamports:String(totals('positiveObservedWeightPaidLamports')),comparisonBatches:comparisons.filter(r=>r.reference!==null).length,matchingReferenceBatches:comparisons.filter(r=>r.reference?.matchesReference===true).length,untrackedRecipientBatches:comparisons.filter(r=>r.referenceStatus==='untracked-payment-recipient').length,zeroWeightBatches:comparisons.filter(r=>r.referenceStatus==='no-observed-self-funded-weight').length,comparisonDifferenceLamports:String(sum(comparisons.map(r=>BigInt(r.reference?.differentAllocationLamports??'0')))),publicFeedEligible:false};
}
