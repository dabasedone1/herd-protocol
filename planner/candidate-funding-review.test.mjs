import test from 'node:test';
import assert from 'node:assert/strict';
import {compareObservedAcquisition} from './candidate-funding-review.mjs';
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
