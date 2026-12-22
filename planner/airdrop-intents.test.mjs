import test from 'node:test';import assert from 'node:assert/strict';
import {initialState,planRound,INTERVAL} from './planner.mjs';
import {prepareAirdropIntentFixtures} from './airdrop-intents.mjs';
const campaign='fixture-campaign',treasury='fixture-treasury',pool='fixture-pool',mint='fixture-mint';
const request=(boundary,events,candidates)=>({network:'devnet',mode:'fixture-only',campaign,boundary,complete:true,unclassified:[],events,candidates,excluded:[treasury],rewardMin:'1000000',maxRewardBatch:2,maxAirdropBatch:2,airdropRoundCap:'1200000000'});
const candidate=wallet=>({wallet,cost:'10000000',tokenAmount:'30'});
function setup(){
 const a=planRound(initialState(campaign,0),request(INTERVAL,[{id:'fee-1',type:'fee',time:0,slot:1,order:0,amount:'264000000',finalized:true}],['fixture-a','fixture-b','fixture-c'].map(candidate)));
 const quotes=a.round.airdropBatches.map((b,i)=>({batchId:b.id,quoteId:'fixture-quote-'+i,pool,mint,issuedAt:INTERVAL,expiresAt:INTERVAL+1000,maxSwapInput:'3000000',maxSwapFee:'10000',maxTransferFee:'10000',maxAccountRent:'4000000',minTokenOut:String(b.entries.length*30)}));
 return {a,input:{network:'devnet',mode:'fixture-only',campaign,treasury,pool,mint,roundId:a.round.id,state:a.state,asOf:INTERVAL+1,excludedWallets:[],quotes}};
}
test('exact synthetic reservations cover swap and all distribution costs; no transaction is constructed',()=>{
 const {input}=setup(),copy=structuredClone(input),r=prepareAirdropIntentFixtures(input);
 assert.deepEqual(input,copy);assert.equal(r.intents.length,2);assert.equal(r.tokenAmount,'90');assert.equal(r.reservedCost,'30000000');assert.equal(r.maxCost,'14040000');assert.equal(r.transactionsSent,0);
 assert.ok(r.intents.every(i=>i.distributionPrerequisite==='independently-reconciled-finalized-buyback'&&!('transaction' in i)));
 assert.deepEqual(prepareAirdropIntentFixtures(input),r);
});
test('quote refresh retains obligation ID and content fingerprint, changes request fingerprint only',()=>{
 const {input}=setup(),a=prepareAirdropIntentFixtures(input);
 const b=prepareAirdropIntentFixtures({...input,quotes:input.quotes.map(q=>({...q,quoteId:q.quoteId+'-new',maxSwapInput:'4000000'}))});
 assert.deepEqual(a.intents.map(i=>i.intentId),b.intents.map(i=>i.intentId));assert.deepEqual(a.intents.map(i=>i.obligationFingerprint),b.intents.map(i=>i.obligationFingerprint));assert.notDeepEqual(a.intents.map(i=>i.requestFingerprint),b.intents.map(i=>i.requestFingerprint));
});
test('reject expired or incomplete quotes, insufficient token output, omitted rent, excessive costs and wrong pool/mint',()=>{
 for(const edit of [
  x=>x.quotes.pop(),x=>x.quotes[0].expiresAt=x.asOf,x=>x.quotes[0].minTokenOut='59',
  x=>delete x.quotes[0].maxAccountRent,x=>x.quotes[1].maxAccountRent='10000000',
  x=>x.quotes[0].pool='fixture-other',x=>x.quotes[0].mint='fixture-other',
  x=>x.quotes[1].quoteId=x.quotes[0].quoteId,x=>x.quotes[1].batchId=x.quotes[0].batchId,
  x=>x.quotes[0].issuedAt=x.asOf+1,x=>x.quotes[0].maxSwapFee='0',
  x=>x.quotes[0].blockhash='unexpected'
 ]){const {input}=setup();edit(input);assert.throws(()=>prepareAirdropIntentFixtures(input))}
});
test('reject modified or duplicated reservations, incorrect accounting, real-address-shaped scope and existing sent flags',()=>{
 for(const edit of [
  x=>x.state.dropReservations.pop(),x=>x.state.airdropReserved='0',x=>x.state.reward='0',
  x=>x.state.rounds[0].airdropBatches[0].entries[0].cost='1',
  x=>x.state.rounds[0].airdropBatches[1].entries[0].wallet='fixture-a',
  x=>x.state.rounds[0].transactionsSent=1,x=>x.excludedWallets=['fixture-a'],
  x=>x.network='mainnet-beta',x=>x.mint='A'.repeat(32),x=>x.treasury='fixture-a'
 ]){const {input}=setup();edit(input);assert.throws(()=>prepareAirdropIntentFixtures(input))}
});
test('previous-round reservations prevent duplicate airdrop intent in later round',()=>{
 const {a,input}=setup();
 const b=planRound(a.state,request(2*INTERVAL,[],[candidate('fixture-a'),candidate('fixture-d')]));
 assert.equal(b.round.airdropBatches.length,1);assert.equal(b.round.airdropBatches[0].entries[0].wallet,'fixture-d');
 const later={...input,state:b.state,roundId:b.round.id,asOf:2*INTERVAL+1,quotes:[{...input.quotes[0],batchId:b.round.airdropBatches[0].id,issuedAt:2*INTERVAL,expiresAt:2*INTERVAL+1000,minTokenOut:'30'}]};
 assert.equal(prepareAirdropIntentFixtures(later).intents[0].recipients[0].wallet,'fixture-d');
 assert.equal(prepareAirdropIntentFixtures(later).reservedCost,'10000000');
});
test('quote field order does not change fingerprints; blank later round yields no intent',()=>{
 const {a,input}=setup(),r=prepareAirdropIntentFixtures(input);
 assert.deepEqual(prepareAirdropIntentFixtures({...input,quotes:input.quotes.map(q=>Object.fromEntries(Object.entries(q).reverse()))}),r);
 const b=planRound(a.state,request(2*INTERVAL,[],[candidate('fixture-a')]));
 const empty=prepareAirdropIntentFixtures({...input,state:b.state,roundId:b.round.id,asOf:2*INTERVAL+1,quotes:[]});
 assert.equal(empty.intents.length,0);assert.equal(empty.maxCost,'0');assert.equal(empty.transactionsSent,0);
});

test('unsigned intent reconciliation rejects unannounced revisions and mutated historical fee policy',()=>{
 for(const edit of [
  x=>x.state.feePolicies.push({version:2,effectiveAt:INTERVAL,airdrop:60,reward:140,liquidity:60,reserve:4}),
  x=>x.state.rounds[0].feePolicy={...x.state.rounds[0].feePolicy,airdrop:60,liquidity:60},
  x=>x.state.rounds[0].scheduledFeePolicy={version:2,effectiveAt:0,airdrop:60,reward:140,liquidity:60,reserve:4}
 ]){const {input}=setup();edit(input);assert.throws(()=>prepareAirdropIntentFixtures(input),/fee policy|Fee policy/)}
});
