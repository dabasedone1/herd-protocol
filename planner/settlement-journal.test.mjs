import test from 'node:test';import assert from 'node:assert/strict';
import {mkdtemp,rm,readFile,writeFile,unlink} from 'node:fs/promises';import {tmpdir} from 'node:os';import {join} from 'node:path';
import {initialState,planRound,INTERVAL} from './planner.mjs';
import {prepareUnsignedRewardFixtures} from './unsigned-intents.mjs';
import {prepareAirdropIntentFixtures} from './airdrop-intents.mjs';
import {initializeSettlementJournal,appendSettlementFixtures,readSettlementJournal} from './settlement-journal.mjs';
const scope={network:'devnet',mode:'fixture-only',campaign:'fixture-herd'},treasury='fixture-treasury',feePayer='fixture-fee-payer',file='settlement-fixture-journal.json';
async function isolated(fn){const d=await mkdtemp(join(tmpdir(),'herd-settle-'));try{await fn(d)}finally{await rm(d,{recursive:true,force:true})}}
function setup(){
 const a=planRound(initialState(scope.campaign,0),{...scope,boundary:INTERVAL,complete:true,unclassified:[],events:[{id:'buy',type:'buy',wallet:'fixture-holder',amount:'10',time:0,slot:1,order:0,finalized:true},{id:'fee',type:'fee',amount:'264000000',time:0,slot:1,order:1,finalized:true}],candidates:[{wallet:'fixture-drop-target',cost:'10000000',tokenAmount:'10'}],excluded:[treasury],rewardMin:'1000000',maxRewardBatch:2,maxAirdropBatch:2,airdropRoundCap:'1200000000'});
 const plannerInput={...scope,roundId:a.round.id,state:a.state,asOf:INTERVAL+1,treasury,excludedWallets:[],feeBudgetLamports:'10000',quotes:[{batchId:a.round.rewardBatches[0].id,quoteId:'fixture-q',issuedAt:INTERVAL,expiresAt:INTERVAL+1000,maxFeeLamports:'10000'}]};
 const i=prepareUnsignedRewardFixtures(plannerInput).intents[0];
 const receipt={signature:'fixture-receipt',intentId:i.intentId,requestFingerprint:i.requestFingerprint,network:'devnet',mode:'fixture-only',treasury,feePayer,slot:2,order:0,executedAt:INTERVAL+2,finalized:true,execution:'succeeded',principalDebit:i.rewardLamports,fee:'5000',transfers:i.recipients};
 const input={...scope,kind:'reward',context:{plannerInput,feePayer},receipts:[],observedAt:INTERVAL+100};
 return {input,receipt};
}
test('durable pending then settled receipt, replay and reopening return identical result',()=>isolated(async d=>{
 const {input,receipt}=setup();await initializeSettlementJournal(d,scope);await appendSettlementFixtures(d,input);const settled=await appendSettlementFixtures(d,{...input,receipts:[receipt]});assert.equal(settled.result.batches[0].status,'settled-fixture-only');
 const frozen=await readFile(join(d,file),'utf8');assert.equal((await appendSettlementFixtures(d,{...input,receipts:[receipt,receipt]})).replayed,true);
 assert.equal(await readFile(join(d,file),'utf8'),frozen);const read=await readSettlementJournal(d,scope);assert.equal(read.receiptCount,1);assert.deepEqual(read.records[0].result,settled.result);
}));
test('invalid partial data and duplicate distinct signature leave durable record unchanged',()=>isolated(async d=>{
 const {input,receipt}=setup();await initializeSettlementJournal(d,scope);await appendSettlementFixtures(d,input);let old=await readFile(join(d,file),'utf8');
 await assert.rejects(appendSettlementFixtures(d,{...input,receipts:[{...receipt,principalDebit:'1'}]}));assert.equal(await readFile(join(d,file),'utf8'),old);
 await appendSettlementFixtures(d,{...input,receipts:[receipt]});old=await readFile(join(d,file),'utf8');
 await assert.rejects(appendSettlementFixtures(d,{...input,receipts:[{...receipt,signature:'fixture-second',slot:3}]}));assert.equal(await readFile(join(d,file),'utf8'),old);
 await assert.rejects(appendSettlementFixtures(d,{...input,receipts:[{...receipt,fee:'5001'}]}),/Conflicting/);
}));
test('frozen context forbids changing quote or treasury; missing/corrupted state and stale lock halt',()=>isolated(async d=>{
 const {input,receipt}=setup();await assert.rejects(appendSettlementFixtures(d,input),{code:'ENOENT'});
 await initializeSettlementJournal(d,scope);await appendSettlementFixtures(d,input);
 const changed=structuredClone(input);changed.context.plannerInput.quotes[0].maxFeeLamports='9000';
 await assert.rejects(appendSettlementFixtures(d,changed),/Frozen obligation/);
 await writeFile(join(d,'settlement-fixture.lock'),'stale');await assert.rejects(appendSettlementFixtures(d,{...input,receipts:[receipt]}),{code:'EEXIST'});await unlink(join(d,'settlement-fixture.lock'));
 const state=JSON.parse(await readFile(join(d,file),'utf8'));state.records[0].observedAt++;await writeFile(join(d,file),JSON.stringify(state));await assert.rejects(readSettlementJournal(d,scope),/checksum/);
}));
test('concurrent writes cannot both settle one obligation; failed record cannot automatically retry',()=>isolated(async d=>{
 const {input,receipt}=setup();await initializeSettlementJournal(d,scope);const failed={...receipt,execution:'failed',principalDebit:'0',transfers:[]};
 await appendSettlementFixtures(d,{...input,receipts:[failed]});
 const results=await Promise.allSettled([appendSettlementFixtures(d,{...input,receipts:[{...receipt,signature:'fixture-retry-a',slot:3}]}),appendSettlementFixtures(d,{...input,receipts:[{...receipt,signature:'fixture-retry-b',slot:3}]})]);assert.ok(results.every(x=>x.status==='rejected'));
 assert.equal((await readSettlementJournal(d,scope)).records[0].result.batches[0].status,'halted-failed-fixture');
}));
test('global receipt registry rejects cross-kind replay and restores both reward and airdrop records',()=>isolated(async d=>{
 const {input,receipt}=setup();await initializeSettlementJournal(d,scope);await appendSettlementFixtures(d,{...input,receipts:[receipt]});
 const reward=input.context.plannerInput,round=reward.state.rounds[0],mint='fixture-mint',pool='fixture-pool';
 const plannerInput={...scope,roundId:round.id,state:reward.state,asOf:reward.asOf,treasury,mint,pool,excludedWallets:[],quotes:[{batchId:round.airdropBatches[0].id,quoteId:'fixture-air-quote',mint,pool,issuedAt:INTERVAL,expiresAt:INTERVAL+1000,maxSwapInput:'1000000',maxSwapFee:'5000',maxTransferFee:'5000',maxAccountRent:'2000000',minTokenOut:'10'}]};
 const i=prepareAirdropIntentFixtures(plannerInput).intents[0];
 const air={...scope,kind:'airdrop',context:{plannerInput},receipts:[],observedAt:INTERVAL+100};
 const buy={signature:receipt.signature,intentId:i.intentId,requestFingerprint:i.requestFingerprint,network:'devnet',mode:'fixture-only',treasury,mint,pool,stage:'buyback',slot:3,order:0,executedAt:INTERVAL+3,finalized:true,execution:'succeeded',swapInput:'900000',fee:'5000',rent:'0',tokenCredit:'10',tokenDebit:'0',transfers:[]};
 await assert.rejects(appendSettlementFixtures(d,{...air,receipts:[buy]}),/cross-round/);
 await appendSettlementFixtures(d,{...air,receipts:[{...buy,signature:'fixture-fresh-buy'}]});
 const drop={...buy,signature:'fixture-fresh-drop',stage:'distribution',slot:4,executedAt:INTERVAL+4,swapInput:'0',rent:'2000000',tokenCredit:'0',tokenDebit:'10',transfers:[{wallet:'fixture-drop-target',tokenAmount:'10'}]};
 await appendSettlementFixtures(d,{...air,receipts:[drop]});
 const read=await readSettlementJournal(d,scope);assert.equal(read.receiptCount,3);assert.equal(read.records.length,2);assert.ok(read.records.every(x=>x.result.batches[0].status==='settled-fixture-only'));
}));
