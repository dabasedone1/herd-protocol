import {test} from 'node:test';
import assert from 'node:assert/strict';
import {reconcileHolderLots,reviewDevnetRecipients,classifyHolderReceipt} from './live-recipient-review.mjs';
const e=(signature,slot,time,before,after,kind)=>({signature,slot,time,before,after,kind});
const review=(events,currentAtomic,chainTime,extra={})=>reconcileHolderLots({events,currentAtomic,chainTime,completeHistoryVerified:true,...extra});
test('only purchased, matured token lots receive rank weight; free tokens do not',()=>{
 const events=[e('gift',1,0,'0','100','airdrop'),e('buy',2,100,'100','1100','buy'),e('gift2',3,200,'1100','1200','nonpurchase-credit')];
 assert.equal(review(events,'1200',999).weightHundredths,'0');
 const r=review(events,'1200',1000);assert.equal(r.maturePurchasedAtomic,'1000');assert.equal(r.weightHundredths,'100000');assert.equal(r.everDelivered,true);assert.equal(r.repeatAirdropExcluded,true);assert.equal(r.mainnetEligible,false);
 assert.equal(review(events,'1200',86500).weightHundredths,'400000');
});
test('sell or transfer reduces purchased lots first; re-entry starts a new holding period',()=>{
 const events=[e('buy',1,0,'0','1000','buy'),e('gift',2,1,'1000','1500','nonpurchase-credit'),e('sell',3,1000,'1500','900','outflow'),e('rebuy',4,1100,'900','1400','buy')];
 const r=review(events,'1400',1800);assert.equal(r.retainedPurchasedAtomic,'900');assert.equal(r.maturePurchasedAtomic,'400');assert.equal(r.weightHundredths,'50000');assert.equal(review(events,'1400',2000).weightHundredths,'100000');
});
test('airdrop only never earns reward and repeat delivery blocked even after balance reaches zero',()=>{
 const events=[e('drop',1,1,'0','10000000','airdrop'),e('transfer',2,2,'10000000','0','outflow')];
 const r=review(events,'0',90000);assert.equal(r.repeatAirdropExcluded,true);assert.equal(r.holderRewardCandidate,false);assert.equal(r.everDelivered,true);
});
test('fail closed on incomplete history, unknown delta, duplicate or same slot, mismatch and future events',()=>{
 const a=e('buy',1,1,'0','10','buy'),b=e('sell',2,2,'10','8','outflow');
 assert.throws(()=>review([a,b],'8',1000,{completeHistoryVerified:false}));
 assert.throws(()=>review([a,b],'9',1000));
 assert.throws(()=>review([a,{...b,before:'11'}],'8',1000));
 assert.throws(()=>review([a,{...b,signature:'buy'}],'8',1000));
 assert.throws(()=>review([a,{...b,slot:1}],'8',1000));
 assert.throws(()=>review([a,{...b,kind:'buy'}],'8',1000));
 assert.throws(()=>review([a,b],'8',1));
});
test('excluded wallets never score or qualify and empty history alone is not mainnet eligibility',()=>{
 assert.equal(review([e('buy',1,0,'0','100','buy')],'100',1000,{excluded:true}).weightHundredths,'0');
 assert.equal(review([],'0',1000).mainnetEligible,false);
});
test('wrong network and non-final receipt are blocked',async()=>{
 const r=await reviewDevnetRecipients({getGenesisHash:async()=> 'wrong'});assert.equal(r.status,'recipient-review-blocked');assert.equal(r.eligibleRecipients,0);
 assert.throws(()=>classifyHolderReceipt({}, {confirmationStatus:'confirmed'},'a','b'),/unverified holder transaction/);
});
