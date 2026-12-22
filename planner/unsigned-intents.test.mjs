import test from 'node:test';import assert from 'node:assert/strict';
import {initialState,planRound,INTERVAL} from './planner.mjs';
import {prepareUnsignedRewardFixtures} from './unsigned-intents.mjs';
const campaign='fixture-rewards',treasury='fixture-treasury';
const request=(boundary,events)=>({network:'devnet',mode:'fixture-only',campaign,boundary,complete:true,unclassified:[],events,candidates:[],excluded:[treasury],rewardMin:'1000000',maxRewardBatch:1,maxAirdropBatch:2,airdropRoundCap:'1200000000'});
const event=(id,type,amount,wallet,order=0,time=0)=>({id,type,amount,wallet,time,slot:1,order,finalized:true});
function setup(){
 const first=planRound(initialState(campaign,0),request(INTERVAL,[event('buy-a','buy','10','fixture-alice',0),event('buy-b','buy','20','fixture-bob',1),event('fee','fee','264000000',undefined,2)]));
 return {...first,input:{network:'devnet',mode:'fixture-only',campaign,treasury,roundId:first.round.id,state:first.state,asOf:INTERVAL+100,excludedWallets:[],feeBudgetLamports:'20000',quotes:first.round.rewardBatches.map((b,i)=>({batchId:b.id,quoteId:'fixture-quote-'+i,issuedAt:INTERVAL,expiresAt:INTERVAL+30000,maxFeeLamports:'5000'}))}};
}
test('derive exact reward intents from planner reservations, with distinct fees not deducted from holders',()=>{
 const {input}=setup(),before=structuredClone(input),r=prepareUnsignedRewardFixtures(input);
 assert.deepEqual(input,before);assert.equal(r.rewardLamports,'140000000');assert.equal(r.maxFeeLamports,'10000');assert.equal(r.feeBudgetRemaining,'10000');
 assert.equal(r.intents.length,2);assert.equal(r.transactionsSent,0);
 assert.equal(r.intents[0].recipients[0].lamports,'46666667');assert.equal(r.intents[1].recipients[0].lamports,'93333333');
 assert.ok(r.intents.every(i=>i.status==='unsigned-fixture-intent-not-executable'&&i.transactionsSent===0&&!('transaction' in i)));
 assert.deepEqual(prepareUnsignedRewardFixtures(input),r);
});
test('refreshing quotes retains stable obligation identity without creating a new payment obligation',()=>{
 const {input}=setup(),a=prepareUnsignedRewardFixtures(input);
 const b=prepareUnsignedRewardFixtures({...input,quotes:input.quotes.map(q=>({...q,quoteId:q.quoteId+'-new',maxFeeLamports:'6000'}))});
 assert.deepEqual(a.intents.map(i=>i.intentId),b.intents.map(i=>i.intentId));
 assert.deepEqual(a.intents.map(i=>i.obligationFingerprint),b.intents.map(i=>i.obligationFingerprint));
 assert.notDeepEqual(a.intents.map(i=>i.requestFingerprint),b.intents.map(i=>i.requestFingerprint));
});
test('accrual from a previous round is replayed exactly and only the requested round is returned',()=>{
 const a=planRound(initialState(campaign,0),request(INTERVAL,[event('a','buy','10','fixture-alice'),event('tiny','fee','1320000',undefined,1)]));
 assert.equal(a.state.owed[0].amount,'700000');
 const b=planRound(a.state,request(2*INTERVAL,[event('fee-two','fee','2640000',undefined,0,INTERVAL)]));
 const input={network:'devnet',mode:'fixture-only',campaign,treasury,roundId:b.round.id,state:b.state,asOf:2*INTERVAL+1,excludedWallets:[],feeBudgetLamports:'5000',quotes:[{batchId:b.round.rewardBatches[0].id,quoteId:'fixture-later',issuedAt:2*INTERVAL,expiresAt:2*INTERVAL+100,maxFeeLamports:'5000'}]};
 assert.equal(prepareUnsignedRewardFixtures(input).rewardLamports,'2100000');
 assert.equal(prepareUnsignedRewardFixtures({...input,roundId:a.round.id,quotes:[]}).intents.length,0);
});
test('reject missing, expired, duplicate or out-of-scope quotes and inadequate external fee budget',()=>{
 for(const edit of [x=>x.quotes.pop(),x=>x.quotes[0].expiresAt=x.asOf,x=>x.quotes[0].issuedAt=x.asOf+1,x=>x.quotes[1].quoteId=x.quotes[0].quoteId,x=>x.quotes[0].batchId='unknown',x=>x.feeBudgetLamports='9999',x=>x.quotes[0].maxFeeLamports='0',x=>x.quotes[0].blockhash='unexpected']){
  const {input}=setup();edit(input);assert.throws(()=>prepareUnsignedRewardFixtures(input));
 }
});
test('reject modified liability, duplicate/missing batches, forged balances, excluded destinations and non-fixture scope',()=>{
 for(const edit of [
  x=>x.state.rounds[0].rewardBatches[0].entries[0].lamports='1',
  x=>x.state.rounds[0].rewardBatches.pop(),
  x=>x.state.rounds[0].rewardBatches[1].entries[0].wallet='fixture-alice',
  x=>x.state.rewardReserved='0',
  x=>x.state.reserve='0',
  x=>x.state.owed.push({wallet:'fixture-other',amount:'1'}),
  x=>x.state.rounds[0].transactionsSent=1,
  x=>x.excludedWallets.push('fixture-alice'),
  x=>x.treasury='fixture-alice',
  x=>x.treasury='A'.repeat(32),
  x=>x.network='mainnet-beta',
  x=>x.state.mode='live',
  x=>x.blockhash='unexpected'
 ]){const {input}=setup();edit(input);assert.throws(()=>prepareUnsignedRewardFixtures(input))}
});

test('changed obligation content under an existing batch ID is detectable as a conflict by a future journal',()=>{
 const {input}=setup(),original=prepareUnsignedRewardFixtures(input);
 const modified=prepareUnsignedRewardFixtures({...input,treasury:'fixture-another-treasury'});
 assert.deepEqual(original.intents.map(i=>i.intentId),modified.intents.map(i=>i.intentId));
 assert.notDeepEqual(original.intents.map(i=>i.obligationFingerprint),modified.intents.map(i=>i.obligationFingerprint));
});

test('unsigned intent reconciliation rejects unannounced revisions and mutated historical fee policy',()=>{
 for(const edit of [
  x=>x.state.feePolicies.push({version:2,effectiveAt:INTERVAL,airdrop:60,reward:140,liquidity:60,reserve:4}),
  x=>x.state.rounds[0].feePolicy={...x.state.rounds[0].feePolicy,airdrop:60,liquidity:60},
  x=>x.state.rounds[0].scheduledFeePolicy={version:2,effectiveAt:0,airdrop:60,reward:140,liquidity:60,reserve:4}
 ]){const {input}=setup();edit(input);assert.throws(()=>prepareUnsignedRewardFixtures(input),/fee policy|Fee policy/)}
});
