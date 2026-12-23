import test from 'node:test';
import assert from 'node:assert/strict';
import {deriveLaunchBudgetWitness} from './launch-budget-progress.mjs';
import {capLaunchCandidateCoverage,readLaunchCandidateGuard} from './launch-candidate-coverage.mjs';
import {compareCandidateDeliveryCoverage} from './candidate-delivery-review.mjs';
const hex=c=>c.repeat(64);
const pair={mixedChecksum:hex('a'),holderChecksum:hex('b'),watermark:2,asOf:2000};
const safety={network:'devnet',mode:'read-only',spendableLamports:'0',spendableTokenAmount:'0',eligibleRecipients:0,transactionsSent:0};
const funding={...safety,status:'aligned-acquisition-observations-not-authorization',candidateCheckpointVerified:true,reservationCheckpointVerified:true,...pair,remainingAccountingLamports:'900',remainingObservedAcquiredRaw:'60000000',observationTokenCeiling:6,observedTreasuryLamports:'1000',closingInventoryRaw:'100000000',retainedDeliveryCeilingLamports:'100',retainedInventoryCeilingRaw:'10000000',unresolvedReservationCount:0};
const base={...safety,status:'hypothetical-launch-budget-observations-only',scenarioDigest:hex('c'),throughSlot:pair.watermark,asOf:pair.asOf,observations:1,mixedChecksum:pair.mixedChecksum,holderChecksum:pair.holderChecksum,signedMessageReviewMode:true,publicFeedEligible:false,actualAllocationVerified:false,fundingProvenanceVerified:false,reservationReleaseAuthorized:false,retryAuthorized:false,growthAccountingResidualLamports:'700',rewardAccountingResidualLamports:'200',protectedLiquidityLamports:'100',remainingLinkedAcquiredRaw:'40000000',maximumGrowthShortfallLamports:'0',maximumRewardShortfallLamports:'0',maximumNativeProtectionShortfallLamports:'0',maximumInventoryShortfallRaw:'0',unlinkedDeliveryRaw:'0',separateRewardFeeFundingRequiredLamports:'0'};
function progress(review=base){
 const journal=checksum=>({config:{network:'devnet',mode:'read-only',requireSignedMessages:true},checkpoint:{slot:2},checksum,lineage:[hex('d'),checksum],observations:[{slot:2}]});
 const {witness}=deriveLaunchBudgetWitness({review,mixed:journal(pair.mixedChecksum),holder:journal(pair.holderChecksum),pair,expectedScenarioDigest:review.scenarioDigest});
 return {review,witness};
}
const cap=(f=funding,p=progress())=>capLaunchCandidateCoverage({funding:f,progress:p,expectedCurrentDigest:p.witness.digest});
test('launch guard only narrows prior accounting caps, retains reward/LP/reserve and composes with delivery reserve',()=>{
 const r=cap({...funding,watermark:pair.watermark});
 assert.equal(r.remainingAccountingLamports,'600');assert.equal(r.remainingObservedAcquiredRaw,'30000000');assert.equal(r.observationTokenCeiling,3);
 assert.equal(r.reservationReleaseAuthorized,false);assert.equal(r.launchBudgetProgressVerified,true);
 const d=compareCandidateDeliveryCoverage({funding:r,observedNoAccountCount:10,rentLamports:150,assumedFeePerWalletLamports:'100',treasuryLamports:'1000',inventoryRaw:'100000000'});
 assert.equal(d.illustrativeWalletCeiling,2);assert.equal(d.illustrativeDeliveryReserveLamports,'500');assert.equal(d.eligibleRecipients,0);assert.equal(d.transactionsSent,0);
 const smaller=cap({...funding,remainingAccountingLamports:'1',remainingObservedAcquiredRaw:'10000000',observationTokenCeiling:1});
 assert.equal(smaller.remainingAccountingLamports,'1');assert.equal(smaller.remainingObservedAcquiredRaw,'10000000');assert.equal(smaller.observationTokenCeiling,1);
});
test('all previous shortfalls and unverified fee funding retain zero coverage; earlier reservations never release',()=>{
 for(const k of ['maximumGrowthShortfallLamports','maximumRewardShortfallLamports','maximumNativeProtectionShortfallLamports','maximumInventoryShortfallRaw','unlinkedDeliveryRaw','separateRewardFeeFundingRequiredLamports']){
  const result=cap(funding,progress({...base,[k]:'1'}));assert.equal(result.observationTokenCeiling,0);assert.equal(result.remainingAccountingLamports,'0');assert.equal(result.spendableLamports,'0');
 }
 for(const k of ['combinedAcquisitionReview','unresolvedReservationCount','historicalRewardReferenceGap','observedRepeatDeliveries']){
  assert.equal(cap({...funding,[k]:true}).observationTokenCeiling,0);
 }
 assert.equal(cap({...funding,remainingAccountingLamports:'0'}).observationTokenCeiling,0);
 assert.equal(cap({...funding,retainedDeliveryCeilingLamports:'900'}).observationTokenCeiling,0);
});
test('tampered launch comparisons, mismatched paired pins and unreviewed candidates fail closed',async()=>{
 const p=progress();p.review={...p.review,growthAccountingResidualLamports:'9999'};
 assert.throws(()=>cap(funding,p),/differs from witness/);
 assert.throws(()=>cap({...funding,mixedChecksum:hex('f')}),/checkpoint mismatch/);
 assert.throws(()=>cap({...funding,reservationCheckpointVerified:false}),/retained reservations/);
 assert.throws(()=>cap({...funding,network:'mainnet-beta'}));
 await assert.rejects(readLaunchCandidateGuard({guard:{},paired:safety,expectedPair:pair}),/pins/);
});
