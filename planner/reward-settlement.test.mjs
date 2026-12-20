import test from 'node:test';import assert from 'node:assert/strict';
import {initialState,planRound,INTERVAL} from './planner.mjs';
import {prepareUnsignedRewardFixtures} from './unsigned-intents.mjs';
import {reconcileRewardSettlementFixtures} from './reward-settlement.mjs';
const campaign='fixture-campaign',treasury='fixture-treasury',feePayer='fixture-fee-payer';
function setup(){
 const a=planRound(initialState(campaign,0),{network:'devnet',mode:'fixture-only',campaign,boundary:INTERVAL,complete:true,unclassified:[],events:[{id:'buy1',type:'buy',wallet:'fixture-a',amount:'10',time:0,slot:1,order:0,finalized:true},{id:'buy2',type:'buy',wallet:'fixture-b',amount:'20',time:0,slot:1,order:1,finalized:true},{id:'fee',type:'fee',amount:'264000000',time:0,slot:1,order:2,finalized:true}],candidates:[],excluded:[treasury],rewardMin:'1000000',maxRewardBatch:2,maxAirdropBatch:2,airdropRoundCap:'1200000000'});
 const plannerInput={network:'devnet',mode:'fixture-only',campaign,roundId:a.round.id,state:a.state,asOf:INTERVAL+1,treasury,excludedWallets:[],feeBudgetLamports:'10000',quotes:[{batchId:a.round.rewardBatches[0].id,quoteId:'fixture-quote',issuedAt:INTERVAL,expiresAt:INTERVAL+1000,maxFeeLamports:'10000'}]};
 const i=prepareUnsignedRewardFixtures(plannerInput).intents[0];
 const r={signature:'fixture-reward',intentId:i.intentId,requestFingerprint:i.requestFingerprint,network:'devnet',mode:'fixture-only',treasury,feePayer,slot:2,order:0,executedAt:INTERVAL+2,finalized:true,execution:'succeeded',principalDebit:i.rewardLamports,fee:'5000',transfers:i.recipients};
 return {plannerInput,r,run:receipts=>reconcileRewardSettlementFixtures({plannerInput,feePayer,receipts,observedAt:INTERVAL+100})};
}
test('exact reward principal and separate fee source reconcile; no deductions or live settlement',()=>{
 const {run,r}=setup();assert.equal(run([]).batches[0].outstandingLamports,'140000000');
 const result=run([r]);assert.deepEqual(result.batches[0],{intentId:r.intentId,status:'settled-fixture-only',paidLamports:'140000000',outstandingLamports:'0',feeLamports:'5000',receipts:[r.signature],retryAuthorized:false});assert.equal(result.liveSettlementVerified,false);assert.equal(result.transactionsSent,0);
});
test('failed receipt retains full outstanding obligation and does not authorize retry',()=>{
 const {run,r}=setup(),failed={...r,execution:'failed',principalDebit:'0',transfers:[]};
 const result=run([failed]).batches[0];assert.equal(result.outstandingLamports,'140000000');assert.equal(result.paidLamports,'0');assert.equal(result.status,'halted-failed-fixture');assert.equal(result.feeLamports,'5000');assert.equal(result.retryAuthorized,false);
 assert.throws(()=>run([failed,{...r,signature:'fixture-retry',slot:3}]),/already resolved or halted/);
});
test('exact replay is idempotent; conflicting duplicate, distinct second receipt and reordered credits',()=>{
 const {run,r}=setup();assert.deepEqual(run([r,r]),run([r]));assert.deepEqual(run([{...r,transfers:[...r.transfers].reverse()}]),run([r]));
 assert.throws(()=>run([r,{...r,fee:'5001'}]),/Conflicting/);assert.throws(()=>run([r,{...r,signature:'fixture-second',slot:3}]),/already resolved/);
});
test('reject incorrect recipients, partial principal, extra transfers, excessive fee and uncertain evidence',()=>{
 const {run,r}=setup();
 for(const edit of [x=>x.transfers.pop(),x=>x.transfers[0].lamports='1',x=>x.transfers[0].wallet='fixture-other',x=>x.principalDebit='139999999',x=>x.fee='10001',x=>x.finalized=false,x=>x.execution='unknown',x=>x.execution='failed',x=>x.requestFingerprint='other',x=>x.executedAt=INTERVAL+1000,x=>x.feePayer=treasury,x=>x.network='mainnet-beta']){
  const raw=structuredClone(r);edit(raw);assert.throws(()=>run([raw]));
 }
});
test('fee payer may not be treasury or reward recipient',()=>{
 const {plannerInput}=setup();for(const payer of [treasury,'fixture-a'])assert.throws(()=>reconcileRewardSettlementFixtures({plannerInput,feePayer:payer,receipts:[],observedAt:INTERVAL+100}));
});
