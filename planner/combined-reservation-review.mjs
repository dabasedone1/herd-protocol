// Historical devnet-only join. Full original ceilings remain held even after
// matching signed receipts. Neither opening custody nor a later claim creates
// revenue for an earlier acquisition. No signer, quote, retry or payment API.
import {reviewPairedBuybackReservation} from './buyback-reservation-review.mjs';
import {reviewReservedPairedObservations} from './reserved-paired-review.mjs';
import {reservedCampaignDigest} from './reserved-campaign-review.mjs';
import {readAlignedObservationEvidence} from './aligned-observation-review.mjs';
import {reviewCombinedRewardCohort} from './reward-distribution-review.mjs';
import {compareClaimAllocationScenario,compareLaunchReservationCeilings} from './claim-allocation-scenario.mjs';
import {baselineFeePolicy,launchFeePolicy,splitPolicyFee} from './fee-policy.mjs';
const check=(ok,msg)=>{if(!ok)throw Error(msg)};
const amount=s=>{check(typeof s==='string'&&/^(0|[1-9][0-9]{0,19})$/.test(s)&&BigInt(s)<2n**64n,'Invalid combined amount');return BigInt(s)};
const max0=n=>n>0n?n:0n;

// Only called with the two reservation reviewers and a pinned mixed journal.
// One isolated acquisition and a bounded sequence of settlement packet windows.
// Every ceiling across the sequence is charged to the same prior claim pool;
// no fresh funding, release, duplicate reward or second acquisition is implied.
export async function reviewCombinedHistoricalReservation({paired,expectedPair,acquisition,reservation,launchScenario}){
 const input=structuredClone({paired,expectedPair,acquisition,reservation,launchScenario});
 const p=input.expectedPair,m=input.acquisition.manifest,d=input.reservation.descriptor;
 check(Array.isArray(d.rounds)&&d.rounds.length>0&&d.rounds.length<=128&&d.priorReceiptSignatures.length===0&&d.priorDeliveredWallets.length===0&&d.openingAt<=m.notBefore,'Isolated acquisition and bounded settlement windows required');
 check(reservedCampaignDigest(d)===input.reservation.expectedDigest,'Independent campaign descriptor pin mismatch');
 // These are packet windows for ONE funded cohort, not new recurring reward
 // entitlements. The campaign validator already checks full separate budgets,
 // per-window 5000 bound, delivery history, exact receipts and window ordering.
 // Additionally reject cross-window reward repetitions or unsigned message
 // reuse even under a different expected signature and a freshly pinned plan.
 const messages=new Set([m.expectedMessageDigest]),rewardWallets=new Set();
 for(const {manifest} of d.rounds)for(const r of manifest.reservations){
  check(r.expectation.notBefore>=m.expiresAt,'Settlement reservation starts before isolated acquisition window closes');
  check(!messages.has(r.expectedMessageDigest),'Repeated unsigned message across acquisition settlement windows');messages.add(r.expectedMessageDigest);
  if(r.expectation.kind==='reward')for(const payment of r.expectation.payments){
   check(!rewardWallets.has(payment.wallet),'Repeated reward recipient across one funded settlement cohort');rewardWallets.add(payment.wallet);
  }
 }
 const a=await reviewPairedBuybackReservation({...input.acquisition,paired:input.paired,expectedPair:p});
 const s=await reviewReservedPairedObservations({reservation:input.reservation,paired:input.paired,expectedPair:p});
 check(s.pairedUnsignedEnvelopeReview&&s.reservedDeliveryRecipients>0&&s.reservedDeliveryRecipients<=5000,'Full unsigned delivery reservations within the 5000-recipient cohort cap required');
 const {reserved:r}=s,inventory=amount(r.inventoryRaw),delivery=amount(r.airdropDeliveryLamports),reward=amount(r.rewardPrincipalLamports),rewardFee=amount(r.rewardFeeLamports);
 const acquisitionHeld=amount(a.retainedFullCeilingLamports),protectedDelivery=amount(a.protectedDeliveryReserveLamports);
 check(inventory===10000000n*BigInt(s.reservedDeliveryRecipients)&&delivery<=protectedDelivery,'Inventory shape or protected delivery reserve shortfall');
 const read=async()=>{
  const out=await readAlignedObservationEvidence(input.paired);
  check(out.mixed.checksum===p.mixedChecksum&&out.holder.checksum===p.holderChecksum&&out.report.watermark===p.watermark&&out.report.asOf===p.asOf,'Combined reservation checkpoint changed');
  return out;
 };
 const {mixed,holder}=await read(),rows=mixed.observations,buy=rows.find(o=>o.kind==='treasury-buyback'),position=buy?rows.indexOf(buy):-1;
 // Require funding before the reservation starts, not merely before the
 // eventual buy. Same-time claims cannot prove prior reservation funding.
 const prior=rows.filter(o=>o.time<m.notBefore);
 const payment=o=>o.kind==='expected-delivery'||o.kind==='expected-reward';
 check(!(buy?rows.slice(0,position):rows).some(payment),'Settlement precedes acquisition or acquisition unresolved');
 check(!rows.some(o=>payment(o)&&o.time<d.openingAt),'Prior settlement not covered by isolated acquisition campaign');
 let gross=0n,air=0n,rewards=0n,reserve=0n,claimFees=0n,claimCount=0,launchGrowth=0n,launchReward=0n;
 for(const o of prior)if(o.kind==='self-paid-claim'){
  const n=amount(o.observedFeeLamports),fee=amount(o.transactionFeeLamports);
  check(n>0n&&fee>0n&&amount(o.observedNetTreasuryIncreaseLamports)===n-fee,'Invalid prior claim accounting');
  const split=splitPolicyFee(String(n),baselineFeePolicy(0));
  const launch=splitPolicyFee(String(n),launchFeePolicy(0));launchGrowth+=amount(launch.airdrop);launchReward+=amount(launch.reward);
  gross+=n;air+=amount(split.airdrop);rewards+=amount(split.reward);reserve+=amount(split.reserve);claimFees+=fee;claimCount++;
 }
 // Delivery is inside the acquisition review's protected growth ceiling,
 // not an additional charge on top of that protected amount.
 const growthHold=acquisitionHeld+protectedDelivery,totalHold=growthHold+reward+rewardFee;
 const priorGrowth=max0(air-claimFees);
 check(growthHold<=priorGrowth&&reward<=rewards&&rewardFee<=reserve&&totalHold<=gross-claimFees,'Prior historical claim allocation does not cover all retained ceilings');
 const before=buy?amount(buy.balanceEvidence.before.inventoryRaw):null,credit=amount(a.observedTokenCredit),delivered=amount(s.observed.inventoryRaw);
 if(buy){
  check(amount(buy.balanceEvidence.before.treasuryLamports)>=totalHold,'Observed prior native custody below combined full ceilings');
  check(credit>=inventory&&credit>=delivered,'Observed acquisition credit insufficient for full reserved delivery inventory');
 }
 const shortfall=before===null?null:max0(inventory-before);
 // Compare the same held ceilings with the user-defined launch split without
 // reclassifying any historical receipt or treating later claims as funding.
 const ceilings={acquisitionLamports:String(acquisitionHeld),protectedDeliveryLamports:String(protectedDelivery),rewardPrincipalLamports:String(reward),rewardFeeLamports:String(rewardFee)};
 const launchReference=compareLaunchReservationCeilings({ceilings,allocation:{claims:claimCount,gross:String(gross),fee:String(claimFees),net:String(gross-claimFees),airdrop:String(launchGrowth),reward:String(launchReward),liquidity:'0',reserve:'0'}});
 let launchScenarioReference=null;
 if(input.launchScenario!==undefined){
  const q=input.launchScenario;
  check(q&&Object.keys(q).length===2&&Object.hasOwn(q,'proposal')&&Object.hasOwn(q,'expectedDigest')&&q.proposal?.campaign===mixed.config.campaign&&q.proposal.mint===holder.config.mint&&q.proposal.treasury===holder.config.treasury&&JSON.stringify([...q.proposal.pools].sort())===JSON.stringify(mixed.config.claimScopes.map(s=>s.pool).sort()),'Pinned launch scenario scope mismatch');
  const scenario=compareClaimAllocationScenario({...q,observations:prior,openingSlot:mixed.config.opening.slot,throughSlot:p.watermark,asOf:Math.min(p.asOf,m.notBefore-1)});
  check(scenario.historicalPerClaimReference.gross===String(gross)&&scenario.historicalPerClaimReference.fee===String(claimFees),'Prior scenario claim accounting mismatch');
  launchScenarioReference={scenarioDigest:scenario.scenarioDigest,observationDigest:scenario.observationDigest,excludedPreLaunchClaims:scenario.beforeHypotheticalLaunch.claims,versions:scenario.versions,coverage:compareLaunchReservationCeilings({allocation:scenario.hypotheticalLaunchAllocation,ceilings})};
 }
 const rewardCohort=reviewCombinedRewardCohort({descriptor:d,mixed,holder});
 check(rewardCohort.reservedPrincipalLamports===r.rewardPrincipalLamports&&rewardCohort.retainedFeeCeilingLamports===r.rewardFeeLamports&&rewardCohort.observedPaidLamports===s.observed.rewardPrincipalLamports&&rewardCohort.observedFeesLamports===s.observed.rewardFeeLamports,'Reward cohort and reservation totals mismatch');
 await read();
 return {network:'devnet',mode:'read-only',status:!buy?'unresolved-acquisition-full-ceilings-retained':s.unresolvedReservationCount?'unresolved-settlement-full-ceilings-retained':'historical-combined-ceilings-covered-not-authorization',...p,acquisitionReservationDigest:a.reservationDigest,reservationCampaignDigest:s.campaignDigest,
  priorClaimCount:claimCount,priorObservedClaimLamports:String(gross),priorClaimNetworkFeesLamports:String(claimFees),historicalGrowthReferenceLamports:String(priorGrowth),historicalRewardReferenceLamports:String(rewards),historicalReserveReferenceLamports:String(reserve),
  retainedAcquisitionLamports:String(acquisitionHeld),protectedDeliveryLamports:String(protectedDelivery),reservedDeliveryLamports:String(delivery),retainedRewardPrincipalLamports:String(reward),retainedRewardFeeLamports:String(rewardFee),combinedRetainedNativeLamports:String(totalHold),
  reservedInventoryRaw:String(inventory),observedAcquisitionCreditRaw:String(credit),observedDeliveredRaw:String(delivered),observedAcquisitionSurplusRaw:String(max0(credit-delivered)),observedPreAcquisitionInventoryRaw:before===null?null:String(before),observedInventoryShortfallRaw:shortfall===null?null:String(shortfall),inventoryAlreadyCovered:shortfall===null?null:shortfall===0n,
  matchedAcquisitionReceipts:a.matchedReceiptCount,matchedSettlementReceipts:s.pairedMatchedPaymentReceipts,settlementWindowCount:s.roundCount,completedSettlementWindowCount:s.completedRoundCount,uniqueReservedRewardRecipients:rewardWallets.size,reservedDeliveryRecipients:s.reservedDeliveryRecipients,unresolvedSettlementReservations:s.unresolvedReservationCount,
  rewardCohort, launchReference, launchScenarioReference, fundingProvenanceVerified:false,inventoryFirstPurchaseVerified:false,holderEntitlementVerified:false,feeQuoteVerified:false,blockhashFreshnessVerified:false,rawReceiptSourceAuthenticated:false,finalityIndependentlyVerified:false,completeHistoryVerified:false,publicFeedEligible:false,reservationReleaseAuthorized:false,retryAuthorized:false,eligibleRecipients:0,spendableLamports:'0',spendableTokenAmount:'0',transactionsSent:0};
}
