import test from 'node:test';
import assert from 'node:assert/strict';
import {compareObservedRewardBatch} from './reward-distribution-review.mjs';
const A='A'.repeat(32),B='B'.repeat(32),C='C'.repeat(32),D='D'.repeat(32);
const state=(wallet,own,weight,sponsored=0n,unaged=0n)=>({wallet,observedHolderAtPayment:{observedBalanceAtomic:String(own+sponsored+unaged),observedSelfFundedAtomic:String(own),observedSponsoredAtomic:String(sponsored),unagedAtomic:String(unaged),observedSelfFundedWeightTimes100:String(weight),holdingAgeVerified:false,eligibleWeight:'0'}});
const row=(wallet,lamports)=>({wallet,lamports:String(lamports)});
const payment=(payments)=>({kind:'expected-reward',signature:'S'.repeat(64),slot:5,order:0,time:900000,transactionsSent:0,paidLamports:String(payments.reduce((n,p)=>n+BigInt(p.lamports),0n)),transactionFeeLamports:'5000',payments});
const review=(payments,wallets=[state(A,10n,1000n),state(B,10n,1000n),state(C,0n,0n,20n,30n)])=>compareObservedRewardBatch({payment:payment(payments),cohort:wallets.map(r=>r.wallet),receiptState:{signature:'S'.repeat(64),wallets}});
test('whole observed cohort, not just actual payment recipients; exact dust and omitted reference',()=>{
 const result=review([row(A,3),row(C,2)]);
 assert.equal(result.observedPaidLamports,'5');assert.equal(result.observedFeeLamports,'5000');
 assert.equal(result.zeroObservedWeightPaidLamports,'2');assert.equal(result.positiveObservedWeightPaidLamports,'3');
 assert.equal(result.reference.omittedReferenceRecipients,1);assert.equal(result.reference.omittedReferenceLamports,'2');
 assert.equal(result.reference.differentAllocationLamports,'2');assert.equal(result.reference.matchesReference,false);
 const match=review([row(B,2),row(A,3)]);
 assert.equal(match.reference.matchesReference,true);assert.equal(match.reference.differentAllocationLamports,'0');
 assert.equal(match.eligibleRecipients,0);assert.equal(match.holderEntitlementVerified,false);assert.equal(match.roundAllocationVerified,false);
});
test('untracked recipient is unknown and sponsored/unaged/small immature holdings never create weight',()=>{
 const untracked=review([row(A,2),row(D,5)]);
 assert.equal(untracked.untrackedPaidLamports,'5');assert.equal(untracked.reference,null);assert.equal(untracked.referenceStatus,'untracked-payment-recipient');
 const zero=review([row(C,7)],[state(C,5n,0n,10n,100n)]);
 assert.equal(zero.reference,null);assert.equal(zero.zeroObservedWeightPaidLamports,'7');assert.equal(zero.referenceStatus,'no-observed-self-funded-weight');
});
test('large amounts retain exact lamports and deterministic largest remainder',()=>{
 const n=18446744073709551615n,x=n/2n;
 const a=review([row(A,x+1n),row(B,x)],[state(A,10n,1000n),state(B,10n,1000n)]);
 assert.equal(a.reference.matchesReference,true);assert.equal(a.reference.referencePrincipalLamports,String(n));
 const reverse=review([row(A,x+1n),row(B,x)],[state(B,10n,1000n),state(A,10n,1000n)]);
 assert.deepEqual(reverse,a);
});
test('invalid payment principal, duplicate recipient, missing cohort or inconsistent observation rejects',()=>{
 const valid={payment:payment([row(A,2),row(B,2)]),cohort:[A,B],receiptState:{signature:'S'.repeat(64),wallets:[state(A,10n,1000n),state(B,10n,1000n)]}};
 for(const edit of [
  f=>f.payment.paidLamports='3',f=>f.payment.payments[1].wallet=A,f=>f.payment.transactionsSent=1,
  f=>f.receiptState.signature='T'.repeat(64),f=>f.receiptState.wallets.pop(),f=>f.cohort[1]=A,
  f=>f.receiptState.wallets[0].observedHolderAtPayment.observedBalanceAtomic='11',
  f=>f.receiptState.wallets[0].observedHolderAtPayment.observedSelfFundedWeightTimes100='4001',
  f=>f.receiptState.wallets[0].observedHolderAtPayment.eligibleWeight='1'
 ]){const f=structuredClone(valid);edit(f);assert.throws(()=>compareObservedRewardBatch(f))}
});
