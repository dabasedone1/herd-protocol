import test from 'node:test';
import assert from 'node:assert/strict';
import {compareObservedRewardBatch,compareReservedRewardCohort} from './reward-distribution-review.mjs';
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

const expected=(signature,payments,notBefore=900000)=>({kind:'reward',signature,payments,notBefore,expiresAt:notBefore+900000,maxFeeLamports:'6000'});
const firstId='S'.repeat(64),secondId='T'.repeat(64);
const splitInput=()=>{
 const first=expected(firstId,[row(A,3)]),second=expected(secondId,[row(B,2)],1800000);
 return {expectations:[first,second],payments:[payment(first.payments),{...payment(second.payments),signature:secondId,slot:6,time:1800000}],cohort:[A,B],firstReceiptState:{signature:firstId,wallets:[state(A,10n,1000n),state(B,10n,1000n)]}};
};
test('one frozen reference for split reward envelope principal; partial receipt does not change the reference or release ceilings',()=>{
 const input=splitInput(),full=compareReservedRewardCohort(input);
 assert.equal(full.reservedPrincipalLamports,'5');assert.equal(full.observedPaidLamports,'5');assert.equal(full.retainedFeeCeilingLamports,'12000');assert.equal(full.observedFeesLamports,'10000');
 assert.equal(full.comparison.reference.matchesReference,true);assert.equal(full.comparison.reference.referencePrincipalLamports,'5');
 // Per-receipt comparison would report two different incomplete allocations.
 for(const p of input.payments)assert.equal(compareObservedRewardBatch({payment:p,cohort:input.cohort,receiptState:{...input.firstReceiptState,signature:p.signature}}).reference.matchesReference,false);
 const partial=compareReservedRewardCohort({...input,payments:input.payments.slice(0,1)});
 assert.equal(partial.pendingPackets,1);assert.equal(partial.unmatchedRecipients,1);assert.equal(partial.unmatchedReservedPrincipalLamports,'2');assert.deepEqual(partial.comparison,full.comparison);assert.equal(partial.retainedFeeCeilingLamports,'12000');
 const pending=compareReservedRewardCohort({...input,payments:[],firstReceiptState:null});
 assert.equal(pending.pendingPackets,2);assert.equal(pending.unmatchedReservedPrincipalLamports,'5');assert.equal(pending.comparison,null);assert.equal(pending.referenceStatus,'no-observed-reward-reference-position');
 for(const r of [full,partial,pending]){assert.equal(r.entitlementVerified,false);assert.equal(r.reservationReleaseAuthorized,false);assert.equal(r.transactionsSent,0)}
});
test('untracked planned recipient blocks reference even before that packet settles; duplicate and altered receipts reject',()=>{
 const input=splitInput();input.expectations[1].payments[0].wallet=D;input.payments=input.payments.slice(0,1);
 const r=compareReservedRewardCohort(input);assert.equal(r.referenceStatus,'untracked-payment-recipient');assert.equal(r.comparison.untrackedReservedPrincipalLamports,'2');assert.equal(r.comparison.reference,null);
 for(const edit of [
  x=>x.expectations[1].payments[0].wallet=A,
  x=>x.payments[1].signature=firstId,
  x=>x.payments[1].payments[0].lamports='3',
  x=>x.payments[1].paidLamports='3',
  x=>x.payments[1].transactionFeeLamports='6001',
  x=>x.payments.reverse(),
  x=>x.firstReceiptState.signature=secondId,
  x=>x.payments[1].time=900000
 ]){const x=splitInput();edit(x);assert.throws(()=>compareReservedRewardCohort(x))}
});
