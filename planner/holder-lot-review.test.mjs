import {test} from 'node:test';
import assert from 'node:assert/strict';
import {replayClassifiedHolderLots,reviewHolderLotHistory} from './holder-lot-review.mjs';
import {makeReceipt,scope,opening as rawOpening,source,dest,owner,recipient,payer,mint} from './mint-ledger-fixture.mjs';
const A='A'.repeat(32),B='B'.repeat(32),V='C'.repeat(32),T='D'.repeat(32),a1='E'.repeat(32),a2='F'.repeat(32),b1='G'.repeat(32),v1='H'.repeat(32),t1='J'.repeat(32);
const row=(account,owner,n)=>({account,owner,atomicAmount:String(n)});
const m=(source,destination,sourceOwner,destinationOwner,n)=>({source,destination,sourceOwner,destinationOwner,atomicAmount:String(n)});
const ev=(letter,slot,time,kind,moves,wallet)=>({signature:letter.repeat(64),slot,order:0,time,classification:{kind,wallet},moves});
const input={network:'devnet',mode:'fixture-only',opening:[row(a1,A,20),row(a2,A,0),row(b1,B,0)],closing:[row(a1,A,30),row(a2,A,45),row(b1,B,10)],trackedOwners:[A,B],asOf:60*60000,
 observations:[
  ev('K',1,0,'self-funded-buy',[m(v1,a1,V,A,30)],A),
  ev('L',2,30*60000,'self-funded-buy',[m(v1,a1,V,A,40)],A),
  ev('M',3,30*60000,'treasury-delivery',[m(t1,a1,T,A,10)]),
  ev('N',4,31*60000,'direct-transfer',[m(a1,a2,A,A,45)]),
  ev('P',5,32*60000,'direct-transfer',[m(a1,b1,A,B,10)]),
  ev('Q',6,33*60000,'sell-fixture',[m(a1,v1,A,V,15)],A)
 ]};
test('owner-wide same-owner transfer preserves purchase ages; sale and gift remove oldest lots; incoming gift never earns',()=>{
 const r=replayClassifiedHolderLots(input),[a,b]=r.holders;
 assert.equal(a.observedClosingAtomic,'75');assert.equal(a.observedSelfFundedAtomic,'45');assert.equal(a.unagedAtomic,'30');
 assert.deepEqual(a.lots.map(l=>[l.atomicAmount,l.observedMultiplierHundredths]),[['5',150],['40',125]]);
 assert.equal(a.observedWeightTimes100,'5750');assert.equal(b.unagedAtomic,'10');assert.equal(b.observedWeightTimes100,'0');assert.equal(a.eligibleWeight,'0');assert.equal(r.transactionsSent,0);
});
test('age boundaries: 15m begins observed rank, 30m steps up, 24h caps at 4x; sponsored balance is distinguished',()=>{
 const obs=[ev('K',1,0,'sponsored-buy',[m(v1,a1,V,A,10)],A)],base={...input,observations:obs,opening:[],closing:[row(a1,A,10)],trackedOwners:[A]};
 for(const [asOf,weight] of [[899999,'0'],[900000,'1000'],[1800000,'1250'],[86400000,'4000'],[172800000,'4000']]){
  const a=replayClassifiedHolderLots({...base,asOf}).holders[0];assert.equal(a.observedWeightTimes100,weight);assert.equal(a.observedSelfFundedWeightTimes100,'0');assert.equal(a.observedSponsoredAtomic,'10');assert.equal(a.eligibleWeight,'0');
 }
});
test('omitted, repeated, regressed, misclassified and overdrawn holder observations fail closed',()=>{
 for(const edit of [
  f=>f.observations.pop(),f=>f.observations[1].signature=f.observations[0].signature,f=>f.observations[2].time=1,f=>f.closing[1].atomicAmount='44',f=>f.observations[5].moves[0].atomicAmount='999',f=>f.observations[0].classification.wallet=B,f=>f.observations[4].classification.kind='non-holder',f=>f.mode='read-only',f=>f.closing.push(f.closing[0]),f=>f.asOf=0
 ]){const f=structuredClone(input);edit(f);assert.throws(()=>replayClassifiedHolderLots(f))}
});
test('narrow raw existing-account direct transfer is reconciled and never creates purchase age',()=>{
 const receipt=makeReceipt(),msg=receipt.tx.transaction.message,m=receipt.tx.meta;
 msg.accountKeys.find(k=>k.pubkey===owner)||msg.accountKeys.push({pubkey:owner,signer:true,writable:false});
 // mint-ledger-fixture has payer and token accounts; append owner signer and
 // balance vector consistently without changing any token indexes.
 receipt.tx.transaction.signatures.push('R'.repeat(64));
 m.preBalances.push(1000000);m.postBalances.push(1000000);m.fee=5000;m.postBalances[0]-=5000;
 const base={...scope,opening:rawOpening,openingSlot:9,receipts:[receipt],trackedOwners:[owner,recipient],asOf:receipt.time+86400000,treasury:payer,buyScopes:[{network:'devnet',mode:'read-only',route:'dbc',decimals:6,mint,treasury:payer}]};
 const r=reviewHolderLotHistory(base);assert.equal(r.classifiedHolderReceipts,1);assert.equal(r.holders[0].observedClosingAtomic,'70000000');assert.equal(r.holders[1].unagedAtomic,'30000000');assert.equal(r.holders[1].observedWeightTimes100,'0');
 const bad=structuredClone(receipt);bad.tx.meta.postBalances[0]--;assert.throws(()=>reviewHolderLotHistory({...base,receipts:[bad]}),/Unclassified holder-affecting/);
});

test('payment observation uses only prior purchases, excludes gifts and sponsored weight, and distinguishes untracked owners',()=>{
 const paymentChecks=[
  {signature:'R'.repeat(64),slot:2,order:1,time:30*60000,wallets:[A,B,T]},
  {signature:'S'.repeat(64),slot:5,order:1,time:32*60000,wallets:[A]},
  {signature:'U'.repeat(64),slot:7,order:0,time:60*60000,wallets:[A]}
 ];
 const config={...input,paymentChecks,openingSlot:0,openingAsOf:0,closingSlot:7};
 const r=replayClassifiedHolderLots(config);
 const a=r.paymentStates[0].wallets;
 assert.deepEqual(a[0].observedHolderAtPayment,{observedBalanceAtomic:'90',observedSelfFundedAtomic:'70',observedSponsoredAtomic:'0',unagedAtomic:'20',observedSelfFundedWeightTimes100:'3750',holdingAgeVerified:false,eligibleWeight:'0'});
 assert.equal(a[1].observedHolderAtPayment.observedBalanceAtomic,'0');
 assert.equal(a[2].observedHolderAtPayment,null);
 assert.equal(r.paymentStates[1].wallets[0].observedHolderAtPayment.observedSelfFundedAtomic,'60');
 assert.equal(r.paymentStates[1].wallets[0].observedHolderAtPayment.unagedAtomic,'30');
 assert.equal(r.paymentStates[2].wallets[0].observedHolderAtPayment.observedSelfFundedWeightTimes100,'5750');
 assert.equal(r.holders[0].eligibleWeight,'0');assert.equal(r.transactionsSent,0);
 for(const mutate of [
  f=>f.paymentChecks[1].signature=f.paymentChecks[0].signature,
  f=>f.paymentChecks[0].wallets.push(A),
  f=>f.paymentChecks.reverse(),
  f=>f.paymentChecks[0].order=0,
  f=>f.paymentChecks[0].signature=f.observations[0].signature,
  f=>f.paymentChecks[1].time++,
  f=>f.paymentChecks[2].slot=8,
  f=>f.paymentChecks[0].slot=0
 ]){const f=structuredClone(config);mutate(f);assert.throws(()=>replayClassifiedHolderLots(f))}
 const sponsored=structuredClone(config);sponsored.observations[1].classification.kind='sponsored-buy';
 const c=replayClassifiedHolderLots(sponsored).paymentStates[0].wallets[0].observedHolderAtPayment;
 assert.equal(c.observedSponsoredAtomic,'40');assert.equal(c.observedSelfFundedAtomic,'30');assert.equal(c.observedSelfFundedWeightTimes100,'3750');
});
