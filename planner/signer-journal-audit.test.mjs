import test from 'node:test';import assert from 'node:assert/strict';
import {auditCompletedSignerJournal} from './signer-journal-audit.mjs';
// Mimics publicly reported journal shape with synthetic base58-shaped labels only.
const key=c=>c.repeat(32),sig=c=>c.repeat(80);
const expectedScope={address:key('A'),pool:key('B'),mint:key('C'),treasury:key('D')};
function setup(){
 const labels=['create','buy-a','buy-b','claim-1','buyback','airdrop','conversion','claim-2','reward'];
 const caps=[35000000,113000000,113000000,5000000,5000000,3000000,113000000,5000000,50000];
 const debit=[18406925,105518950,105518950,1513950,764475,764475,104764475,759475,10000];
 const fees=[15000,10000,10000,5000,10000,10000,10000,5000,10000];
 const steps=labels.map((label,i)=>({label,signature:sig('EFGHJKLMN'[i]),cap:caps[i],debit:debit[i],fee:fees[i],time:100000+i*1000,lastValidBlockHeight:1000+i,buyer:null,payments:null}));
 Object.assign(steps[1],{buyer:key('P'),tokens:'182315221355894'});
 Object.assign(steps[2],{buyer:key('Q'),tokens:'131464684392724'});
 Object.assign(steps[6],{buyer:key('R'),tokens:'99258880580280'});
 Object.assign(steps[3],{received:5280000,treasuryCredit:6034475,rentRefund:754475,claimVaultVerified:true});
 Object.assign(steps[7],{received:2642640,treasuryCredit:3397115,rentRefund:754475,claimVaultVerified:true});
 Object.assign(steps[8],{time:100000+275*60000,payments:[{wallet:key('R'),lamports:'1009654'},{wallet:key('P'),lamports:'1854497'},{wallet:key('Q'),lamports:'1337249'}]});
 return {expectedScope,status:{network:'devnet',...expectedScope,status:'complete',next:null,capLamports:500000000,balanceLamports:161978325,journal:{steps,spent:338021675}},snapshot:{network:'devnet',transactionsEnabled:false,transactions:15,unclassified:[],funding:[{type:'isolated-devnet-funding',signature:sig('S'),slot:1,time:99999,lamports:'500000000',recipient:expectedScope.address}]}};
}
test('synthetic complete journal reconciles capped debit, rent-adjusted claims and exact ranked payouts',()=>{
 const input=setup(),copy=structuredClone(input),r=auditCompletedSignerJournal(input);
 assert.deepEqual(input,copy);assert.equal(r.completedSteps,9);assert.equal(r.spentLamports,'338021675');assert.equal(r.remainingLamports,'161978325');assert.equal(r.feesLamports,'85000');
 assert.equal(r.claimedLamports,'7922640');assert.equal(r.rentRefundLamports,'1508950');assert.equal(r.rewardPaidLamports,'4201400');assert.equal(r.rewardRecipients,3);assert.equal(r.rawChainReceiptsIndependentlyVerified,false);assert.equal(r.transactionsSent,0);
});
test('reject changed network, cap, scope, missing step, duplicate signature and unrecognized history',()=>{
 for(const edit of [x=>x.status.network='mainnet-beta',x=>x.status.capLamports=600000000,x=>x.status.pool=key('Z'),x=>x.status.status='ready',x=>x.status.journal.steps.pop(),x=>x.status.journal.steps[1].signature=x.status.journal.steps[0].signature,x=>x.status.journal.steps[0].cap++,x=>x.snapshot.unclassified.push('unknown'),x=>x.snapshot.transactionsEnabled=true]){
  const x=setup();edit(x);assert.throws(()=>auditCompletedSignerJournal(x));
 }
});
test('reject cap overrun, debit/balance inconsistency, funding mismatch or wrong claim rent',()=>{
 for(const edit of [x=>x.status.journal.steps[0].debit=35000001,x=>x.status.balanceLamports++,x=>x.status.journal.spent++,x=>x.snapshot.funding[0].recipient=key('Z'),x=>x.snapshot.funding[0].lamports='499999999',x=>x.status.journal.steps[3].treasuryCredit++,x=>x.status.journal.steps[3].claimVaultVerified=false,x=>x.status.journal.steps[7].rentRefund=900000]){
  const x=setup();edit(x);assert.throws(()=>auditCompletedSignerJournal(x));
 }
});
test('reject accelerated or incorrect hold time, incorrect recipient or payout, and extra fee-payer debit',()=>{
 for(const edit of [x=>x.status.journal.steps[8].time=109000,x=>x.status.journal.steps[8].payments[0].lamports='1009655',x=>x.status.journal.steps[8].payments[0].wallet=key('Z'),x=>x.status.journal.steps[8].payments[1].wallet=x.status.journal.steps[8].payments[0].wallet,x=>x.status.journal.steps[8].debit=10001]){
  const x=setup();edit(x);assert.throws(()=>auditCompletedSignerJournal(x));
 }
});
