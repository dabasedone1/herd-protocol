import test from 'node:test';
import assert from 'node:assert/strict';
import {reviewReservedPacketCoverage} from './reserved-packet-coverage.mjs';
import {compareCandidateDeliveryCoverage} from './candidate-delivery-review.mjs';
const safe={network:'devnet',mode:'read-only',eligibleRecipients:0,transactionsSent:0,spendableLamports:'0',spendableTokenAmount:'0'};
const f={...safe,status:'aligned-acquisition-observations-not-authorization',reservationCheckpointVerified:true,reservationCoverageStatus:'bounded-by-original-reservations',unresolvedReservationCount:0,observationTokenCeiling:5000,remainingAccountingLamports:'4000000000',remainingObservedAcquiredRaw:'50000000000',observedTreasuryLamports:'4000000000',closingInventoryRaw:'50000000000'};
const coverage=n=>compareCandidateDeliveryCoverage({funding:f,observedNoAccountCount:n,rentLamports:754475,assumedFeePerWalletLamports:'6400',treasuryLamports:f.observedTreasuryLamports,inventoryRaw:f.closingInventoryRaw});
test('reservation-backed aggregate packet sizing checks full original costs for 5000 wallets without addresses, swaps, rewards or executable messages',()=>{
 for(const n of [0,1,10,11,4999,5000]){
  const c=coverage(n),r=reviewReservedPacketCoverage({funding:f,coverage:c,asOf:1});
  assert.equal(r.wallets,n);assert.equal(r.packetCount,Math.ceil(n/10));assert.equal(r.maxPacketBytes,n===0?0:296+91*Math.min(10,n));
  assert.equal(r.tokenRaw,String(BigInt(n)*10000000n));assert.equal(r.deliveryReserveLamports,String(BigInt(n)*760875n));
  assert.equal(r.recipientMappingCreated,false);assert.equal(r.actualMessageSizeVerified,false);assert.equal(r.fixtureMessageSizeVerified,n>0);assert.equal(r.eligibleRecipients,0);assert.equal(r.transactionsSent,0);
 }
});
test('packet coverage rejects altered amounts, unresolved reservation, missing pin, nonzero authorization or mainnet scope',()=>{
 const c=coverage(11),args={funding:f,coverage:c,asOf:1};
 for(const p of [{remainingAccountingLamports:'1'},{remainingObservedAcquiredRaw:'1'},{reservationCheckpointVerified:false},{unresolvedReservationCount:1},{reservationCoverageStatus:'previous-reservation-window-not-closed'},{network:'mainnet-beta'},{spendableLamports:'1'}])assert.throws(()=>reviewReservedPacketCoverage({...args,funding:{...f,...p}}));
 for(const p of [{illustrativeWalletCeiling:5001},{observedNoAccountCount:10},{illustrativeDeliveryReserveLamports:'1'},{paymentAuthorized:true},{buybackRequested:true}])assert.throws(()=>reviewReservedPacketCoverage({...args,coverage:{...c,...p}}));
});
