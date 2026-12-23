// Private receipt-backed acquisition accounting, never a spend authorization.
// All positive quantities are accounting observations, not spendable assets.
import {readCandidateInventory,readCandidatePage,readAuditedCandidateQueue} from './candidate-inventory.mjs';
import {readDeliveryExclusions,auditDeliveryExclusionCoverage} from './delivery-exclusion-index.mjs';
import {readAlignedObservationEvidence} from './aligned-observation-review.mjs';
import {auditFixedAnalyticsBuys} from './fixed-analytics-buy-audit.mjs';
import {auditFixedSelfPaidClaims} from './fixed-self-paid-claims.mjs';
import {auditFixedPacketCosts,auditFixedDeliveryPairs,readFixedDeliveryObservation} from './buyback-delivery-evidence.mjs';
import {baselineFeePolicy,splitPolicyFee} from './fee-policy.mjs';
import {MAX_RECIPIENTS,planAirdrop} from '../airdrop-plan.mjs';
import {TESTNET} from '../analytics.mjs';
import {reviewReservedPairedObservations} from './reserved-paired-review.mjs';
import {reviewCombinedHistoricalReservation} from './combined-reservation-review.mjs';
import {reviewCombinedProgress} from './combined-progress-review.mjs';
import {readCombinedProgressStore} from './combined-progress-store.mjs';
import {readLaunchCandidateGuard,capLaunchCandidateCoverage} from './launch-candidate-coverage.mjs';

const check=(ok,m)=>{if(!ok)throw Error(m)};
const nat=x=>Number.isSafeInteger(x)&&x>=0;
const amount=x=>{check(typeof x==='string'&&/^(0|[1-9][0-9]{0,19})$/.test(x),'Invalid observed amount');const n=BigInt(x);check(n<2n**64n,'Observed amount overflow');return n};
const tokenPerWallet=10000000n;
const min=(a,b)=>a<b?a:b;
const max0=x=>x>0n?x:0n;
const safety={network:'devnet',mode:'read-only',completeHistoryVerified:false,rawReceiptSourceAuthenticated:false,fundingProvenanceVerified:false,eligibleRecipients:0,spendableLamports:'0',spendableTokenAmount:'0',transactionsSent:0};

// Historical HERDTEST policy only. Floor each claim's historical 120/264 share
// (never increases the aggregate allocation); deduct all observed claim fees
// as a conservative comparison, not a reclassification of historical fees.
// No opening inventory, external credits, holder buys or reward funds count.
export function compareObservedAcquisition({network,mode,observations,closingInventoryRaw}){
 check(network==='devnet'&&mode==='read-only'&&Array.isArray(observations)&&observations.length<=10000,'Devnet observed acquisition review only');
 const closing=amount(closingInventoryRaw),seen=new Set(),delivered=new Set();
 let lastSlot=-1,lastOrder=-1,lastTime=-1,allocated=0n,claimed=0n,costs=0n,bought=0n,observedDelivered=0n,unlinked=0n,unused=0n,unfunded=false,buyCount=0,deliveryCount=0;
 for(const row of observations){
  check(typeof row.signature==='string'&&row.signature.length>0&&!seen.has(row.signature)&&nat(row.slot)&&nat(row.order)&&nat(row.time)&&row.time>=lastTime&&(row.slot>lastSlot||row.slot===lastSlot&&row.order>lastOrder)&&row.transactionsSent===0,'Invalid ordered acquisition observation');
  seen.add(row.signature);lastSlot=row.slot;lastOrder=row.order;lastTime=row.time;
  if(row.kind==='self-paid-claim'){
   const n=amount(row.observedFeeLamports),fee=amount(row.transactionFeeLamports);
   check(n>0n&&fee>0n,'Invalid claim evidence');
   claimed+=n;allocated+=amount(splitPolicyFee(String(n),baselineFeePolicy(0)).airdrop);costs+=fee;
  }else if(row.kind==='treasury-buyback'){
   const n=amount(row.tokenCredit),input=amount(row.swapInputLamports),fee=amount(row.transactionFeeLamports),rent=amount(row.baseAccountFundingLamports);
   check(n>0n&&input>0n&&fee>0n&&row.sponsorFundingLamports==='0','Invalid self-funded scoped acquisition');
   if(row.balanceEvidence)check(amount(row.balanceEvidence.after.inventoryRaw)-amount(row.balanceEvidence.before.inventoryRaw)===n&&amount(row.balanceEvidence.before.treasuryLamports)-amount(row.balanceEvidence.after.treasuryLamports)===input+fee+rent,'Buyback inventory or native cost mismatch');
   bought+=n;unused+=n;costs+=input+fee+rent;buyCount++;
  }else if(row.kind==='expected-delivery'){
   const n=amount(row.deliveredTokenAtomic),fee=amount(row.transactionFeeLamports),rent=amount(row.rentLamports);
   check(Array.isArray(row.recipients)&&row.recipients.length>0&&row.recipients.length<=MAX_RECIPIENTS&&n===BigInt(row.recipients.length)*tokenPerWallet&&fee>0n,'Invalid delivery evidence');
   const inPacket=new Set();
   for(const p of row.recipients){check(typeof p.wallet==='string'&&p.wallet.length&&!inPacket.has(p.wallet),'Duplicate delivery wallet');inPacket.add(p.wallet);delivered.add(p.wallet)}
   if(row.balanceEvidence)check(amount(row.balanceEvidence.before.inventoryRaw)-amount(row.balanceEvidence.after.inventoryRaw)===n&&amount(row.balanceEvidence.before.treasuryLamports)-amount(row.balanceEvidence.after.treasuryLamports)===fee+rent,'Delivery inventory or native cost mismatch');
   // All delivery debits are assigned to observed acquired credit first. Opening
   // balances are never used to certify funds, even if the account had enough.
   unlinked+=max0(n-unused);unused=max0(unused-n);observedDelivered+=n;costs+=fee+rent;deliveryCount++;
  }else if(['fixed-external-custody-proof','expected-reward','self-funded-buy','sponsored-buy'].includes(row.kind)){
   // Explicitly not acquisition revenue or inventory.
  }else throw Error('Unsupported acquisition observation');
  if(costs>allocated)unfunded=true;
 }
 // A later claim cannot retroactively resolve an observed funding gap.
 const boundedInventory=min(unused,closing);
 const observedCoverage={observedClaimLamports:String(claimed),historicalAirdropConservativeAllocationLamports:String(allocated),observedClaimBuybackDeliveryCostLamports:String(costs),observedBuybackRaw:String(bought),observedDeliveredRaw:String(observedDelivered),unlinkedDeliveryRaw:String(unlinked),closingInventoryRaw:String(closing),observedBuybackCount:buyCount,observedDeliveryCount:deliveryCount,uniqueObservedRecipients:delivered.size,observedRepeatDeliveries:Number(observedDelivered/tokenPerWallet)-delivered.size,interimFundingGap:unfunded,remainingAccountingLamports:String(unfunded?0n:max0(allocated-costs)),remainingObservedAcquiredRaw:String(unfunded||unlinked?0n:boundedInventory)};
 return {...safety,...observedCoverage,observedDeliveryWallets:[...delivered].sort()};
}

// Historical reference comparison over the validated paired observation order.
// Aggregate floor is a conservative upper reference for still-unpaid principal
// when the exact original round boundaries are unavailable. Never interpret it
// as holder entitlement, a launch fee policy, or proof of actual funding.
export function compareObservedRewardReference({network,mode,observations}){
 check(network==='devnet'&&mode==='read-only'&&Array.isArray(observations)&&observations.length<=10000,'Devnet historical reward comparison only');
 let gross=0n,principal=0n,claimFees=0n,rewardFees=0n,lastSlot=-1,lastOrder=-1,lastTime=-1,gap=false;
 const seen=new Set();
 for(const row of observations){
  check(typeof row.signature==='string'&&row.signature.length>0&&!seen.has(row.signature)&&nat(row.slot)&&nat(row.order)&&nat(row.time)&&row.time>=lastTime&&(row.slot>lastSlot||row.slot===lastSlot&&row.order>lastOrder)&&row.transactionsSent===0,'Invalid ordered reward observation');
  seen.add(row.signature);lastSlot=row.slot;lastOrder=row.order;lastTime=row.time;
  if(row.kind==='self-paid-claim'){
   const claim=amount(row.observedFeeLamports),fee=amount(row.transactionFeeLamports);
   check(claim>0n&&fee>0n&&claim>=fee&&amount(row.observedNetTreasuryIncreaseLamports)===claim-fee,'Invalid observed claim funding');
   gross+=claim;claimFees+=fee;
  }else if(row.kind==='expected-reward'){
   const paid=amount(row.paidLamports),fee=amount(row.transactionFeeLamports);
   check(paid>0n&&fee>0n&&Array.isArray(row.payments)&&row.payments.length>0&&row.payments.length<=5000,'Invalid observed reward batch');
   const wallets=new Set();let total=0n;for(const p of row.payments){
    check(typeof p.wallet==='string'&&p.wallet.length>0&&!wallets.has(p.wallet)&&amount(p.lamports)>0n,'Duplicate or invalid observed reward recipient');
    wallets.add(p.wallet);total+=amount(p.lamports);
   }
   check(total===paid,'Observed reward amount mismatch');
   if(row.balanceEvidence)check(amount(row.balanceEvidence.before.treasuryLamports)-amount(row.balanceEvidence.after.treasuryLamports)===paid+fee,'Observed reward native debit mismatch');
   principal+=paid;rewardFees+=fee;
   if(principal>gross*140n/264n)gap=true;
  }else check(['fixed-external-custody-proof','treasury-buyback','expected-delivery','self-funded-buy','sponsored-buy'].includes(row.kind),'Unsupported reward observation');
 }
 const allocated=gross*140n/264n;
 return {historicalRewardReferenceAllocatedLamports:String(allocated),observedRewardPrincipalPaidLamports:String(principal),observedRewardNetworkFeesLamports:String(rewardFees),observedClaimNetworkFeesForRewardReviewLamports:String(claimFees),
  retainedHistoricalRewardReferenceLamports:String(max0(allocated-principal)),historicalRewardReferenceGap:gap,holderEntitlementVerified:false,rawReceiptSourceAuthenticated:false,fundingProvenanceVerified:false,transactionsSent:0};
}
// Both acquisition and reward comparisons are based on the *same* validated
// paired history. Reserve the unpaid historical reference before illustration
// of delivery coverage. Later claims cannot erase an earlier funding gap.
export function capObservedRewardReference(funding,reference){
 const hold=amount(reference.retainedHistoricalRewardReferenceLamports);
 check(typeof reference.historicalRewardReferenceGap==='boolean'&&reference.transactionsSent===0&&reference.holderEntitlementVerified===false&&reference.fundingProvenanceVerified===false,'Historical reward reference required');
 const budget=min(amount(funding.remainingAccountingLamports),max0(amount(funding.observedTreasuryLamports)-hold));
 const blocked=reference.historicalRewardReferenceGap||budget===0n;
 return {...funding,...reference,remainingAccountingLamports:String(blocked?0n:budget),remainingObservedAcquiredRaw:blocked?'0':funding.remainingObservedAcquiredRaw,observationTokenCeiling:blocked?0:funding.observationTokenCeiling};
}

// Read the same private candidate revision through bounded pages. Require every
// observed finalized recipient to appear in the existing exclusion index.
// Never return the candidate addresses in this aggregate review.
function compareQueue({inventoryPath,inventoryScope,deliveryPath,deliveryScope,candidateCheckpoint},review,requireCheckpoint=false,deliveryAudit=null){
 const audited=requireCheckpoint?readAuditedCandidateQueue(inventoryPath,inventoryScope,candidateCheckpoint):null;
 const readDelivery=()=>deliveryAudit?auditDeliveryExclusionCoverage(deliveryPath,deliveryScope,deliveryAudit):readDeliveryExclusions(deliveryPath,deliveryScope);
 const before=audited?.status??readCandidateInventory(inventoryPath,inventoryScope),d=readDelivery(),blocked=new Set(d.excludedWallets);
 check(before.revision!==null,'Missing private candidate revision');
 const missing=review.observedDeliveryWallets.filter(w=>!blocked.has(w)).length;
 let count=0,excluded=0,afterRank=0;
 if(audited){count=audited.rows.length;excluded=audited.rows.filter(x=>blocked.has(x.wallet)).length;}else do{
  const page=readCandidatePage(inventoryPath,inventoryScope,{limit:5000,afterRank,revision:before.revision,exclusionRevision:before.exclusionRevision});
  count+=page.rows.length;excluded+=page.rows.filter(x=>blocked.has(x.wallet)).length;afterRank=page.nextRank;
 }while(afterRank!==null);
 const end=readDelivery();
 check(count===before.pendingCandidates&&(audited||JSON.stringify(before)===JSON.stringify(readCandidateInventory(inventoryPath,inventoryScope)))&&JSON.stringify(d)===JSON.stringify(end),'Candidate or delivery review changed');
 const {observedDeliveryWallets,...facts}=review;
 const maxByTokens=amount(review.remainingObservedAcquiredRaw)/tokenPerWallet;
 return {...facts,candidateCheckpointVerified:!!audited,candidateExclusionDigest:audited?.exclusionDigest??null,candidateRevision:before.revision,candidateDigest:before.digest,candidateExclusionRevision:before.exclusionRevision,importedCandidates:before.candidates,locallyExcludedCandidates:before.excluded,alreadyObservedDeliveredCandidates:excluded,remainingResearchCandidates:count-excluded,missingDeliveryExclusions:missing,deliveryIndexRevision:d.revision,
  // This is only a historical/accounting upper bound, not a batch to send.
  observationTokenCeiling:missing||d.repeatDeliveryCount||review.observedRepeatDeliveries?0:Number(min(min(maxByTokens,BigInt(count-excluded)),BigInt(MAX_RECIPIENTS))),observedDeliveryIndexRepeats:d.repeatDeliveryCount,...safety};
}

// Conservative count-only arithmetic over already reviewed pair evidence.
// Never add credits from campaign opening balances. The acquisition review
// already subtracts actually observed charges: retain only the *difference*
// to the original reservation in that ledger, avoiding double subtraction.
// Additionally protect the full remaining reward allocation in native custody.
export function capReservationCoverage(funding,reservation){
 check(funding?.status==='aligned-acquisition-observations-not-authorization'&&funding.network==='devnet'&&funding.mode==='read-only'&&funding.eligibleRecipients===0&&funding.transactionsSent===0&&funding.spendableLamports==='0'&&funding.spendableTokenAmount==='0'&&reservation?.network==='devnet'&&reservation.mode==='read-only'&&['paired-unresolved-reservations-retained','paired-reservation-observations-matched-not-authorization'].includes(reservation.status)&&reservation.reservationReleaseAuthorized===false&&reservation.retryAuthorized===false&&reservation.transactionsSent===0&&reservation.eligibleRecipients===0&&reservation.spendableLamports==='0'&&reservation.spendableTokenAmount==='0','Reviewed paired reservation coverage required');
 check(funding.watermark===reservation.pairedWatermark&&funding.asOf===reservation.pairedAsOf&&funding.mixedChecksum===reservation.mixedChecksum&&funding.holderChecksum===reservation.holderChecksum,'Funding and reservation pair checkpoint mismatch');
 const fields=['rewardPrincipalLamports','rewardFeeLamports','airdropDeliveryLamports','inventoryRaw'],balances={};
 for(const k of fields){
  const opening=amount(reservation.opening[k]),original=amount(reservation.reserved[k]),spent=amount(reservation.observed[k]),unreserved=amount(reservation.unreservedAccounting[k]);
  check(spent<=original&&original+unreserved===opening,'Reservation accounting mismatch');
  balances[k]={opening,original,spent,unreserved,held:original-spent};
 }
 const d=balances.airdropDeliveryLamports,i=balances.inventoryRaw;
 const rewardHold=balances.rewardPrincipalLamports.opening-balances.rewardPrincipalLamports.spent+balances.rewardFeeLamports.opening-balances.rewardFeeLamports.spent;
 const budget=min(min(max0(amount(funding.remainingAccountingLamports)-d.held),d.unreserved),max0(amount(funding.observedTreasuryLamports)-rewardHold-d.held));
 const acquired=min(min(max0(amount(funding.remainingObservedAcquiredRaw)-i.held),i.unreserved),max0(amount(funding.closingInventoryRaw)-i.held));
 check(nat(reservation.unresolvedReservationCount)&&nat(reservation.nextWindowNotBefore)&&nat(funding.observationTokenCeiling)&&funding.observationTokenCeiling<=MAX_RECIPIENTS&&((reservation.unresolvedReservationCount>0)===(reservation.status==='paired-unresolved-reservations-retained')),'Invalid reservation coverage extent');
 const blocked=reservation.unresolvedReservationCount>0||reservation.nextWindowNotBefore>reservation.pairedAsOf;
 return {...funding,reservationCheckpointVerified:true,reservationCampaignDigest:reservation.campaignDigest,reservationCoverageStatus:reservation.unresolvedReservationCount?'unresolved-reservations-retained':blocked?'previous-reservation-window-not-closed':'bounded-by-original-reservations',unresolvedReservationCount:reservation.unresolvedReservationCount,
  ...(reservation.pairedUnsignedEnvelopeReview?{pairedUnsignedEnvelopeReview:true,pairedUnsignedPacketCount:reservation.pairedUnsignedPacketCount,pairedUnsignedMaxPacketBytes:reservation.pairedUnsignedMaxPacketBytes,feeQuoteVerified:false,pairedReservedAtaDerivationVerified:reservation.pairedReservedAtaDerivationVerified===true,blockhashFreshnessVerified:false}:{}),
  retainedDeliveryCeilingLamports:String(d.held),retainedInventoryCeilingRaw:String(i.held),retainedRewardBudgetLamports:String(rewardHold),
  remainingAccountingLamports:String(blocked?0n:budget),remainingObservedAcquiredRaw:String(blocked?0n:acquired),
  observationTokenCeiling:blocked||budget===0n?0:Number(min(BigInt(funding.observationTokenCeiling),acquired/tokenPerWallet)),...safety};
}
function reservationInput(input){
 const guard=structuredClone(input.reservationReview);
 check(guard&&Object.keys(guard).length===3&&guard.reservation&&guard.expectedPair&&typeof guard.expectedDeliveryRevision==='string'&&/^[a-f0-9]{64}$/.test(guard.expectedDeliveryRevision)&&input.deliveryScope?.campaign===input.campaign,'Independent reservation, paired and delivery exclusion pins required');
 const paired={network:input.network,mode:input.mode,campaign:input.campaign,mixedDir:input.mixedDir,holderDir:input.holderDir};
 return {guard,paired,read:()=>reviewReservedPairedObservations({reservation:guard.reservation,paired,expectedPair:guard.expectedPair})};
}
export async function reviewReservedAlignedCandidateFunding(input){
 check(input?.reservationReview!==undefined,'Independent reservation coverage required');
 return reviewAlignedCandidateFunding(input);
}
export async function reviewAlignedCandidateFunding(input){
 check(input?.network==='devnet'&&input.mode==='read-only'&&nat(input.asOf),'Devnet aligned candidate review only');
 input={...input,candidateCheckpoint:structuredClone(input.candidateCheckpoint),reservationReview:structuredClone(input.reservationReview),acquisitionReview:structuredClone(input.acquisitionReview),combinedProgressReview:structuredClone(input.combinedProgressReview),combinedProgressStore:structuredClone(input.combinedProgressStore),launchBudgetProgressStore:structuredClone(input.launchBudgetProgressStore)};
 const reserved=input.reservationReview===undefined?null:reservationInput(input);
 const reservation=reserved?await reserved.read():null;
 const reviewedAcquisitionSignatures=structuredClone(input.reviewedAcquisitionSignatures);
 const {mixed,holder,report}=await readAlignedObservationEvidence(input);
 const source=mixed.config.claimScopes[0].baseReceiver,treasury=holder.config.treasury,mint=holder.config.mint,d=input.deliveryScope;
 check(mint===TESTNET.mint&&treasury===TESTNET.treasury&&d?.network==='devnet'&&d.mode==='read-only'&&d.mint===mint&&d.treasury===treasury&&d.source===source&&d.payer===treasury,'Candidate funding/delivery scope mismatch');
 check(mixed.config.requireSignedMessages===d.requireSignedMessages,'Paired delivery signed-message mode mismatch');
 if(mixed.config.requireSignedMessages)check(reserved,'Strict delivery coverage requires independent reservation and exclusion pins');
 check(report.asOf<=input.asOf&&input.asOf-report.asOf<=300000,'Stale aligned funding observation');
 const launchGuard=input.launchBudgetProgressStore;
 if(launchGuard!==undefined)check(mixed.config.requireSignedMessages===true&&reserved,'Launch budget candidate guard requires strict paired reservation coverage');
 const readLaunch=launchGuard===undefined?null:()=>readLaunchCandidateGuard({guard:launchGuard,paired:reserved.paired,expectedPair:reserved.guard.expectedPair});
 const launchBudget=readLaunch?await readLaunch():null;
 const acquisitions=mixed.observations.filter(x=>x.kind==='treasury-buyback');
 check(Array.isArray(reviewedAcquisitionSignatures)&&reviewedAcquisitionSignatures.length===acquisitions.length&&new Set(reviewedAcquisitionSignatures).size===acquisitions.length&&acquisitions.every(o=>reviewedAcquisitionSignatures.includes(o.signature)&&o.baseAccount===source&&o.wallet===treasury),'Unreviewed treasury purchase or unpinned buyback inventory');
 // A list of known signatures is not a reviewed acquisition intent. Strict
 // acquisition history needs the exact independent zero-signature envelope
 // and the settlement reservation coverage against the same pair. Unsupported
 // multi-acquisition histories fail closed rather than borrow historical funds.
 const strict=mixed.config.requireSignedMessages===true,guard=input.acquisitionReview;
 check(strict||guard===undefined,'Acquisition reservation requires strict paired evidence');
 const needsAcquisition=strict&&(acquisitions.length>0||guard!==undefined);
 if(needsAcquisition)check(acquisitions.length<=1&&reserved&&guard&&Object.keys(guard).length===3&&['manifest','expectedDigest','envelope'].every(k=>Object.hasOwn(guard,k)),'Strict funding requires independent acquisition reservation and envelope');
 const progress=input.combinedProgressReview,progressStore=input.combinedProgressStore;
 if(progressStore!==undefined)check(needsAcquisition&&progress===undefined&&progressStore&&Object.keys(progressStore).length===3&&['directory','expectedPlanDigest','expectedCurrentDigest'].every(k=>Object.hasOwn(progressStore,k))&&typeof progressStore.directory==='string'&&progressStore.directory.length>0,'Explicit independent progress store pins required; do not mix progress guard forms');
 if(progress!==undefined)check(needsAcquisition&&progress&&Object.keys(progress).length===4&&['expectedPlanDigest','prior','expectedPriorDigest','expectedCurrentDigest'].every(k=>Object.hasOwn(progress,k))&&typeof progress.expectedCurrentDigest==='string'&&/^[a-f0-9]{64}$/.test(progress.expectedCurrentDigest),'Explicit independent combined progress pins required');
 const readCombined=needsAcquisition?async()=>{
  const reviewInput={paired:reserved.paired,expectedPair:reserved.guard.expectedPair,acquisition:guard,reservation:reserved.guard.reservation};
  if(progressStore!==undefined){
   const {directory,...pins}=progressStore,r=await readCombinedProgressStore(directory,{reviewInput,...pins});
   return {...r.review,combinedProgressDigest:r.witness.digest,combinedProgressPlanDigest:r.witness.planDigest,combinedProgressStoreVerified:true};
  }
  if(progress===undefined)return reviewCombinedHistoricalReservation(reviewInput);
  const {expectedCurrentDigest,...pins}=progress,result=await reviewCombinedProgress({reviewInput,...pins});
  check(result.witness.digest===expectedCurrentDigest,'Independent current combined progress digest mismatch');
  return {...result.review,combinedProgressDigest:result.witness.digest,combinedProgressPlanDigest:result.witness.planDigest};
 }:null;
 const combined=readCombined?await readCombined():null;
 if(combined)check(combined.matchedAcquisitionReceipts===acquisitions.length&&combined.reservationCampaignDigest===reservation.campaignDigest&&combined.acquisitionReservationDigest===guard.expectedDigest,'Combined funding reservation mismatch');
 const reviewed=compareObservedAcquisition({...safety,observations:mixed.observations,closingInventoryRaw:report.observedInventoryAtomic});
 const deliveryAudit=reserved?{expectedRevision:reserved.guard.expectedDeliveryRevision,observations:mixed.observations.filter(x=>x.kind==='expected-delivery'),priorDeliveredWallets:reserved.guard.reservation.descriptor.priorDeliveredWallets}:null;
 if(reservation)check(mixed.checksum===reservation.mixedChecksum&&holder.checksum===reservation.holderChecksum&&report.watermark===reservation.pairedWatermark&&report.asOf===reservation.pairedAsOf,'Reservation and acquisition observation checkpoint mismatch');
 const result=compareQueue(input,reviewed,true,deliveryAudit);
 const end=await readAlignedObservationEvidence(input);
 check(end.mixed.checksum===mixed.checksum&&end.holder.checksum===holder.checksum,'Aligned acquisition history advanced during review');
 // Candidate/receipt snapshots may change while the async journal reads run.
 if(reserved)check(JSON.stringify(await reserved.read())===JSON.stringify(reservation),'Reservation coverage changed during funding review');
 if(readCombined)check(JSON.stringify(await readCombined())===JSON.stringify(combined),'Combined acquisition coverage changed during funding review');
 if(readLaunch)check(JSON.stringify(await readLaunch())===JSON.stringify(launchBudget),'Launch budget progress changed during funding review');
 const final=compareQueue(input,reviewed,true,deliveryAudit);check(JSON.stringify(result)===JSON.stringify(final),'Candidate funding review changed');
 const funding=capObservedRewardReference({...result,status:'aligned-acquisition-observations-not-authorization',watermark:report.watermark,asOf:report.asOf,observedTreasuryLamports:report.observedTreasuryLamports,observedSupplyAtomic:mixed.config.supplyAtomic,mixedChecksum:mixed.checksum,holderChecksum:holder.checksum},compareObservedRewardReference({...safety,observations:mixed.observations}));
 const capped=reservation?capReservationCoverage(funding,reservation):funding;
 // Combined review deliberately retains full ceilings, including any surplus
 // acquired inventory and temporary rent budget. Never use the historical
 // accounting remainder to screen a second batch until an independent future
 // release/reconciliation mechanism exists. This deliberately blocks even a
 // fully observed settlement from being re-used as new planning capacity.
 const combinedCapped=combined?{...capped,combinedAcquisitionReview:true,acquisitionReservationDigest:combined.acquisitionReservationDigest,
  combinedReservationStatus:combined.status,retainedCombinedNativeCeilingLamports:combined.combinedRetainedNativeLamports,
  retainedAcquisitionCeilingLamports:combined.retainedAcquisitionLamports,protectedAcquisitionDeliveryLamports:combined.protectedDeliveryLamports,
  observedAcquisitionSurplusRaw:combined.observedAcquisitionSurplusRaw,combinedMatchedAcquisitionReceipts:combined.matchedAcquisitionReceipts,combinedSettlementWindowCount:combined.settlementWindowCount,combinedCompletedSettlementWindowCount:combined.completedSettlementWindowCount,combinedRewardCohort:combined.rewardCohort,combinedLaunchReference:combined.launchReference,...(combined.combinedProgressDigest?{combinedProgressDigest:combined.combinedProgressDigest,combinedProgressPlanDigest:combined.combinedProgressPlanDigest,combinedProgressStoreVerified:combined.combinedProgressStoreVerified===true}:{}),
  reservationCoverageStatus:'combined-acquisition-full-ceilings-retained',remainingAccountingLamports:'0',remainingObservedAcquiredRaw:'0',observationTokenCeiling:0,
  reservationReleaseAuthorized:false,retryAuthorized:false,...safety}:capped;
 return launchBudget?capLaunchCandidateCoverage({funding:combinedCapped,progress:launchBudget,expectedCurrentDigest:launchGuard.expectedCurrentDigest}):combinedCapped;
}

// Exact historical operator export; opt-in local receipt exclusion import.
// Neither the old purchase nor receipt totals establish a current balance.
export function reviewFixedImportedFunding(input,bundle){
 check(input?.network==='devnet'&&input.mode==='read-only','Fixed devnet acquisition review only');
 const fixed=readFixedDeliveryObservation(bundle,'analytics'),d=input.deliveryScope;
 check(['network','mode','campaign','mint','source','treasury','payer'].every(k=>d?.[k]===fixed.scope[k]),'Fixed delivery scope mismatch');
 const buys=auditFixedAnalyticsBuys(bundle).buys.filter(o=>o.kind==='treasury-buyback'&&o.historicalLabel==='buyback');
 check(buys.length===1&&buys[0].baseAccount===d.source&&buys[0].wallet===d.treasury,'Fixed acquisition scope mismatch');
 const packet=auditFixedPacketCosts(bundle).packets.find(p=>p.campaign==='analytics');
 const r=fixed.receipt,recipient=TESTNET.holders[0],pair=auditFixedDeliveryPairs(bundle).pairs.find(p=>p.campaign==='analytics'),n=amount(pair.observedRemainingAccountTokens);
 check(pair.buySignature===buys[0].signature&&pair.dropSignature===r.signature&&amount(buys[0].postTokenAmount)-tokenPerWallet===n,'Invalid historical inventory');
 const rows=[...auditFixedSelfPaidClaims(bundle).observations,...buys,{kind:'expected-delivery',signature:r.signature,slot:r.slot,time:r.time,recipients:[{wallet:recipient}],deliveredTokenAtomic:'10000000',transactionFeeLamports:packet.feeLamports,rentLamports:packet.rentLamports,transactionsSent:0}].sort((a,b)=>a.slot-b.slot).map(o=>({...o,order:0}));
 const review=compareObservedAcquisition({...safety,observations:rows,closingInventoryRaw:String(n)});
 const result=compareQueue(input,review,input.candidateCheckpoint!==undefined);
 const cost=amount(packet.feeLamports)+amount(packet.rentLamports);
 const byHistoricalCost=amount(result.remainingAccountingLamports)/cost;
 const count=Math.min(result.observationTokenCeiling,Number(min(byHistoricalCost,BigInt(MAX_RECIPIENTS))));
 // Exercise the existing inventory-first planner using synthetic placeholders
 // only. A historical receipt's rent/fee is NOT a current cost quote.
 const rehearsal=planAirdrop({pending:Array.from({length:count},(_,i)=>'historical-fixture-'+i),decimals:6,availableRaw:amount(result.remainingObservedAcquiredRaw),walletLamports:amount(result.remainingAccountingLamports),deliveryAndFeeReserve:BigInt(count)*cost});
 check(rehearsal.status===(count?'inventory-ready':'idle')&&rehearsal.deficit===0n&&rehearsal.maxSwapLamports===0n&&rehearsal.transactionsSent===0,'Historical delivery-only rehearsal mismatch');
 return {...result,status:'historical-cost-comparison-not-current-budget',inventoryAtHistoricalDropSlot:r.slot,claimsThroughHistoricalSlot:rows.at(-1).slot,currentQuoteVerified:false,observedOneWalletHistoricalDeliveryCostLamports:String(cost),illustrativeWalletCeilingAtHistoricalCost:count,historicalFixtureOnly:true,historicalFixtureDeliveryReserveLamports:String(BigInt(count)*cost),historicalFixtureBuybackRequired:false};
}
