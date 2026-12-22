import test from 'node:test';
import assert from 'node:assert/strict';
import {compareObservedAcquisition,capReservationCoverage} from './candidate-funding-review.mjs';
const at=(slot,type,rest={})=>({signature:'fixture-'+slot,slot,time:slot*1000,order:0,kind:type,transactionsSent:0,...rest});
const claim=slot=>at(slot,'self-paid-claim',{observedFeeLamports:'2640000',transactionFeeLamports:'5000'});
const buy=slot=>at(slot,'treasury-buyback',{tokenCredit:'50000000',swapInputLamports:'100000',transactionFeeLamports:'5000',baseAccountFundingLamports:'0',sponsorFundingLamports:'0',balanceEvidence:{before:{inventoryRaw:'100000000',treasuryLamports:'2000000'},after:{inventoryRaw:'150000000',treasuryLamports:'1895000'}}});
const drop=slot=>at(slot,'expected-delivery',{deliveredTokenAtomic:'10000000',recipients:[{wallet:'fixture-wallet'}],transactionFeeLamports:'5000',rentLamports:'750000',balanceEvidence:{before:{inventoryRaw:'150000000',treasuryLamports:'1895000'},after:{inventoryRaw:'140000000',treasuryLamports:'1140000'}}});
const review=observations=>compareObservedAcquisition({network:'devnet',mode:'read-only',observations,closingInventoryRaw:'140000000'});
test('only finalized observation accounting credit; opening custody, external transfers, holder buys and rewards are not acquisition funding',()=>{
 const r=review([at(1,'fixed-external-custody-proof',{observedExternalCreditLamports:'5000000000'}),claim(2),buy(3),drop(4),at(5,'sponsored-buy',{tokenCredit:'100000000'}),at(6,'expected-reward',{paidLamports:'100000'})]);
 assert.equal(r.remainingObservedAcquiredRaw,'40000000');assert.equal(r.remainingAccountingLamports,'335000');assert.equal(r.observedBuybackCount,1);assert.equal(r.spendableTokenAmount,'0');assert.equal(r.eligibleRecipients,0);
 assert.equal(r.observedDeliveryCount,1);assert.equal(r.transactionsSent,0);
 const cap=compareObservedAcquisition({network:'devnet',mode:'read-only',observations:[claim(2),buy(3),drop(4)],closingInventoryRaw:'10000000'});
 assert.equal(cap.remainingObservedAcquiredRaw,'10000000');
});
test('earlier unfunded purchase or unlinked delivery cannot be cured retroactively by new claims or opening balance',()=>{
 const r=review([buy(1),claim(2)]);assert.equal(r.interimFundingGap,true);assert.equal(r.remainingAccountingLamports,'0');assert.equal(r.remainingObservedAcquiredRaw,'0');
 const u=review([claim(1),drop(2),buy(3)]);assert.equal(u.unlinkedDeliveryRaw,'10000000');assert.equal(u.remainingObservedAcquiredRaw,'0');
});
test('reject duplicate histories, bad order, spoofed cost, nonzero sends or extra packet recipients',()=>{
 const rows=[claim(1),buy(2),drop(3)];
 for(const edit of [x=>x[1].signature=x[0].signature,x=>x[1].slot=0,x=>x[1].balanceEvidence.after.inventoryRaw='150000001',x=>x[1].transactionFeeLamports='1',x=>x[1].sponsorFundingLamports='100',x=>x[2].transactionsSent=1,x=>x[2].recipients.push({wallet:'fixture-wallet'}),x=>x[2].balanceEvidence.after.treasuryLamports='1140001']){const v=structuredClone(rows);edit(v);assert.throws(()=>review(v))}
});

test('paired reservation ceilings retain unused fees, inventory and untouched reward funding without authorizing retries',()=>{
 const safe={network:'devnet',mode:'read-only',eligibleRecipients:0,transactionsSent:0,spendableLamports:'0',spendableTokenAmount:'0'};
 const pins={mixedChecksum:'a'.repeat(64),holderChecksum:'b'.repeat(64)};
 const f={...safe,...pins,status:'aligned-acquisition-observations-not-authorization',watermark:10,asOf:1000,observationTokenCeiling:5,remainingAccountingLamports:'5000000',remainingObservedAcquiredRaw:'50000000',observedTreasuryLamports:'4000000',closingInventoryRaw:'60000000'};
 const r={...safe,...pins,status:'paired-reservation-observations-matched-not-authorization',pairedWatermark:10,pairedAsOf:1000,opening:{rewardPrincipalLamports:'2000000',rewardFeeLamports:'10000',airdropDeliveryLamports:'4000000',inventoryRaw:'50000000'},reserved:{rewardPrincipalLamports:'1000000',rewardFeeLamports:'7000',airdropDeliveryLamports:'1000000',inventoryRaw:'10000000'},observed:{rewardPrincipalLamports:'1000000',rewardFeeLamports:'5000',airdropDeliveryLamports:'760875',inventoryRaw:'10000000'},unreservedAccounting:{rewardPrincipalLamports:'1000000',rewardFeeLamports:'3000',airdropDeliveryLamports:'3000000',inventoryRaw:'40000000'},unresolvedReservationCount:0,nextWindowNotBefore:1000,reservationReleaseAuthorized:false,retryAuthorized:false,campaignDigest:'c'.repeat(64)};
 const v=capReservationCoverage(f,r);
 assert.equal(v.remainingAccountingLamports,'2755875');assert.equal(v.remainingObservedAcquiredRaw,'40000000');assert.equal(v.observationTokenCeiling,4);
 assert.equal(v.retainedDeliveryCeilingLamports,'239125');assert.equal(v.retainedRewardBudgetLamports,'1005000');assert.equal(v.spendableLamports,'0');assert.equal(v.transactionsSent,0);
 for(const blocked of [{...r,nextWindowNotBefore:1001},{...r,status:'paired-unresolved-reservations-retained',unresolvedReservationCount:1}]){
  const q=capReservationCoverage(f,blocked);assert.equal(q.observationTokenCeiling,0);assert.equal(q.remainingAccountingLamports,'0');assert.equal(q.remainingObservedAcquiredRaw,'0');
 }
 for(const patch of [{pairedWatermark:11},{holderChecksum:'d'.repeat(64)},{retryAuthorized:true},{observed:{...r.observed,airdropDeliveryLamports:'1000001'}},{unreservedAccounting:{...r.unreservedAccounting,inventoryRaw:'40000001'}}])assert.throws(()=>capReservationCoverage(f,{...r,...patch}));
 assert.equal(capReservationCoverage({...f,observedTreasuryLamports:'1'},r).observationTokenCeiling,0);
});
