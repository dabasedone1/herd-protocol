// Historical devnet-only join. Full original ceilings remain held even after
// matching signed receipts. Neither opening custody nor a later claim creates
// revenue for an earlier acquisition. No signer, quote, retry or payment API.
import {reviewPairedBuybackReservation} from './buyback-reservation-review.mjs';
import {reviewReservedPairedObservations} from './reserved-paired-review.mjs';
import {readAlignedObservationEvidence} from './aligned-observation-review.mjs';
import {baselineFeePolicy,splitPolicyFee} from './fee-policy.mjs';
const check=(ok,msg)=>{if(!ok)throw Error(msg)};
const amount=s=>{check(typeof s==='string'&&/^(0|[1-9][0-9]{0,19})$/.test(s)&&BigInt(s)<2n**64n,'Invalid combined amount');return BigInt(s)};
const max0=n=>n>0n?n:0n;

// Only called with the two reservation reviewers and a pinned mixed journal.
// One acquisition and one settlement round; further rounds need their own
// independently reconciled opening and protection against reuse of claims.
export async function reviewCombinedHistoricalReservation({paired,expectedPair,acquisition,reservation}){
 const input=structuredClone({paired,expectedPair,acquisition,reservation});
 const p=input.expectedPair,m=input.acquisition.manifest,d=input.reservation.descriptor;
 check(d.rounds.length===1&&d.priorReceiptSignatures.length===0&&d.priorDeliveredWallets.length===0&&d.openingAt<=m.notBefore,'Single isolated acquisition and settlement round required');
 const a=await reviewPairedBuybackReservation({...input.acquisition,paired:input.paired,expectedPair:p});
 const s=await reviewReservedPairedObservations({reservation:input.reservation,paired:input.paired,expectedPair:p});
 check(s.pairedUnsignedEnvelopeReview&&s.reservedDeliveryRecipients>0&&s.reservedDeliveryRecipients<=5000,'Full unsigned delivery reservations required');
 const {reserved:r}=s,inventory=amount(r.inventoryRaw),delivery=amount(r.airdropDeliveryLamports),reward=amount(r.rewardPrincipalLamports),rewardFee=amount(r.rewardFeeLamports);
 const acquisitionHeld=amount(a.retainedFullCeilingLamports),protectedDelivery=amount(a.protectedDeliveryReserveLamports);
 check(inventory===10000000n*BigInt(s.reservedDeliveryRecipients)&&delivery<=protectedDelivery,'Inventory shape or protected delivery reserve shortfall');
 const read=async()=>{
  const out=await readAlignedObservationEvidence(input.paired);
  check(out.mixed.checksum===p.mixedChecksum&&out.holder.checksum===p.holderChecksum&&out.report.watermark===p.watermark&&out.report.asOf===p.asOf,'Combined reservation checkpoint changed');
  return out;
 };
 const {mixed}=await read(),rows=mixed.observations,buy=rows.find(o=>o.kind==='treasury-buyback'),position=buy?rows.indexOf(buy):-1;
 // Require funding before the reservation starts, not merely before the
 // eventual buy. Same-time claims cannot prove prior reservation funding.
 const prior=rows.filter(o=>o.time<m.notBefore);
 const payment=o=>o.kind==='expected-delivery'||o.kind==='expected-reward';
 check(!(buy?rows.slice(0,position):rows).some(payment),'Settlement precedes acquisition or acquisition unresolved');
 check(!rows.some(o=>payment(o)&&o.time<d.openingAt),'Prior settlement not covered by isolated round');
 let gross=0n,air=0n,rewards=0n,reserve=0n,claimFees=0n,claimCount=0;
 for(const o of prior)if(o.kind==='self-paid-claim'){
  const n=amount(o.observedFeeLamports),fee=amount(o.transactionFeeLamports);
  check(n>0n&&fee>0n&&amount(o.observedNetTreasuryIncreaseLamports)===n-fee,'Invalid prior claim accounting');
  const split=splitPolicyFee(String(n),baselineFeePolicy(0));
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
  check(before+credit>=inventory&&credit>=delivered,'Acquisition credit or observed inventory insufficient for reserved delivery');
 }
 const shortfall=before===null?null:max0(inventory-before);
 await read();
 return {network:'devnet',mode:'read-only',status:!buy?'unresolved-acquisition-full-ceilings-retained':s.unresolvedReservationCount?'unresolved-settlement-full-ceilings-retained':'historical-combined-ceilings-covered-not-authorization',...p,acquisitionReservationDigest:a.reservationDigest,reservationCampaignDigest:s.campaignDigest,
  priorClaimCount:claimCount,priorObservedClaimLamports:String(gross),priorClaimNetworkFeesLamports:String(claimFees),historicalGrowthReferenceLamports:String(priorGrowth),historicalRewardReferenceLamports:String(rewards),historicalReserveReferenceLamports:String(reserve),
  retainedAcquisitionLamports:String(acquisitionHeld),protectedDeliveryLamports:String(protectedDelivery),reservedDeliveryLamports:String(delivery),retainedRewardPrincipalLamports:String(reward),retainedRewardFeeLamports:String(rewardFee),combinedRetainedNativeLamports:String(totalHold),
  reservedInventoryRaw:String(inventory),observedAcquisitionCreditRaw:String(credit),observedDeliveredRaw:String(delivered),observedAcquisitionSurplusRaw:String(max0(credit-delivered)),observedPreAcquisitionInventoryRaw:before===null?null:String(before),observedInventoryShortfallRaw:shortfall===null?null:String(shortfall),inventoryAlreadyCovered:shortfall===null?null:shortfall===0n,
  matchedAcquisitionReceipts:a.matchedReceiptCount,matchedSettlementReceipts:s.pairedMatchedPaymentReceipts,unresolvedSettlementReservations:s.unresolvedReservationCount,
  fundingProvenanceVerified:false,inventoryFirstPurchaseVerified:false,holderEntitlementVerified:false,feeQuoteVerified:false,blockhashFreshnessVerified:false,rawReceiptSourceAuthenticated:false,finalityIndependentlyVerified:false,completeHistoryVerified:false,publicFeedEligible:false,reservationReleaseAuthorized:false,retryAuthorized:false,eligibleRecipients:0,spendableLamports:'0',spendableTokenAmount:'0',transactionsSent:0};
}
