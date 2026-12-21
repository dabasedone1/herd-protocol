import test from 'node:test';
import assert from 'node:assert/strict';
import {compareCandidateDeliveryCoverage} from './candidate-delivery-review.mjs';
const funding={network:'devnet',mode:'read-only',status:'aligned-acquisition-observations-not-authorization',observationTokenCeiling:5000,eligibleRecipients:0,transactionsSent:0,spendableLamports:'0',spendableTokenAmount:'0',remainingAccountingLamports:'15000000',remainingObservedAcquiredRaw:'100000000',observedTreasuryLamports:'10000000',closingInventoryRaw:'200000000'};
const opts={funding,observedNoAccountCount:100,rentLamports:2039280,assumedFeePerWalletLamports:'5000',treasuryLamports:'10000000',inventoryRaw:'200000000'};
test('candidate delivery comparison retains full rent and fee per wallet; never authorizes or spends',()=>{
 const r=compareCandidateDeliveryCoverage(opts);
 assert.equal(r.illustrativeWalletCeiling,4);assert.equal(r.illustrativeDeliveryReserveLamports,'8177120');
 for(const k of ['eligibleRecipients','transactionsSent'])assert.equal(r[k],0);
 assert.equal(r.spendableLamports,'0');assert.equal(r.spendableTokenAmount,'0');assert.equal(r.buybackRequested,false);
 assert.equal(compareCandidateDeliveryCoverage({...opts,funding:{...funding,remainingAccountingLamports:'2044279'}}).illustrativeWalletCeiling,0);
 assert.equal(compareCandidateDeliveryCoverage({...opts,funding:{...funding,remainingObservedAcquiredRaw:'19000000'}}).illustrativeWalletCeiling,1);
 assert.equal(compareCandidateDeliveryCoverage({...opts,observedNoAccountCount:1}).illustrativeWalletCeiling,1);
 for(const key of ['interimFundingGap','missingDeliveryExclusions','observedDeliveryIndexRepeats','observedRepeatDeliveries'])assert.equal(compareCandidateDeliveryCoverage({...opts,funding:{...funding,[key]:1}}).illustrativeWalletCeiling,0);
 for(const change of [{treasuryLamports:'9999999'},{inventoryRaw:'200000001'},{rentLamports:0},{assumedFeePerWalletLamports:'0'},{observedNoAccountCount:5001},{funding:{...funding,network:'mainnet'}},{funding:{...funding,spendableLamports:'1'}}])assert.throws(()=>compareCandidateDeliveryCoverage({...opts,...change}));
});
