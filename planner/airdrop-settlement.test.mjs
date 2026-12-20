import test from 'node:test';import assert from 'node:assert/strict';
import {initialState,planRound,INTERVAL} from './planner.mjs';
import {prepareAirdropIntentFixtures} from './airdrop-intents.mjs';
import {reconcileAirdropSettlementFixtures} from './airdrop-settlement.mjs';
const campaign='fixture-campaign',treasury='fixture-treasury',mint='fixture-mint',pool='fixture-pool';
function setup(){
 const a=planRound(initialState(campaign,0),{network:'devnet',mode:'fixture-only',campaign,boundary:INTERVAL,complete:true,unclassified:[],events:[{id:'fee1',type:'fee',time:0,slot:1,order:0,amount:'264000000',finalized:true}],candidates:[{wallet:'fixture-a',cost:'10000000',tokenAmount:'30'},{wallet:'fixture-b',cost:'10000000',tokenAmount:'30'}],excluded:[treasury],rewardMin:'1000000',maxRewardBatch:2,maxAirdropBatch:2,airdropRoundCap:'1200000000'});
 const plannerInput={network:'devnet',mode:'fixture-only',campaign,roundId:a.round.id,state:a.state,asOf:INTERVAL+1,treasury,mint,pool,excludedWallets:[],quotes:[{batchId:a.round.airdropBatches[0].id,quoteId:'fixture-q',pool,mint,issuedAt:INTERVAL,expiresAt:INTERVAL+1000,maxSwapInput:'3000000',maxSwapFee:'10000',maxTransferFee:'10000',maxAccountRent:'4000000',minTokenOut:'60'}]};
 const {intentId,requestFingerprint}=prepareAirdropIntentFixtures(plannerInput).intents[0];
 const base={intentId,requestFingerprint,network:'devnet',mode:'fixture-only',treasury,pool,mint,finalized:true,execution:'succeeded',swapInput:'0',fee:'5000',rent:'0',tokenCredit:'0',tokenDebit:'0',transfers:[]};
 const buy={...base,signature:'fixture-buy',stage:'buyback',slot:2,order:0,executedAt:INTERVAL+2,swapInput:'2900000',tokenCredit:'65'};
 const drop={...base,signature:'fixture-drop',stage:'distribution',slot:3,order:0,executedAt:INTERVAL+3,rent:'3000000',tokenDebit:'60',transfers:[{wallet:'fixture-a',tokenAmount:'30'},{wallet:'fixture-b',tokenAmount:'30'}]};
 return {plannerInput,buy,drop,run:receipts=>reconcileAirdropSettlementFixtures({plannerInput,receipts,observedAt:INTERVAL+100})};
}
test('buyback inventory must be observed first, exact final delivery retains surplus and never authorizes retries',()=>{
 const {run,buy,drop}=setup();
 assert.equal(run([]).batches[0].status,'awaiting-buyback-fixture');assert.equal(run([buy]).batches[0].remainingTokenInventory,'65');
 const out=run([buy,drop]);assert.deepEqual(out.batches[0],{intentId:buy.intentId,status:'settled-fixture-only',spentLamports:'5910000',remainingTokenInventory:'5',distributedTokenAmount:'60',receipts:[buy.signature,drop.signature],retryAuthorized:false});
 assert.equal(out.liveSettlementVerified,false);assert.equal(out.transactionsSent,0);
});
test('identical receipt replay is a no-op, conflicting evidence or repeated stage halts',()=>{
 const {run,buy,drop}=setup();assert.deepEqual(run([buy,drop,buy,drop]),run([buy,drop]));
 assert.throws(()=>run([buy,{...buy,fee:'5001'}]),/Conflicting receipt replay/);
 assert.throws(()=>run([buy,drop,{...drop,signature:'fixture-second',slot:4}]),/Unexpected or repeated/);
});
test('failed distribution preserves acquired inventory, counts only the bounded fee, cannot automatically retry',()=>{
 const {run,buy,drop}=setup();const failed={...drop,execution:'failed',rent:'0',tokenDebit:'0',transfers:[]};
 const r=run([buy,failed]).batches[0];assert.equal(r.status,'halted-failed-fixture');assert.equal(r.remainingTokenInventory,'65');assert.equal(r.spentLamports,'2910000');assert.equal(r.retryAuthorized,false);
 assert.throws(()=>run([buy,failed,{...drop,signature:'fixture-retry',slot:4}]),/Unexpected or repeated/);
 const failedBuy={...buy,execution:'failed',swapInput:'0',tokenCredit:'0'};assert.equal(run([failedBuy]).batches[0].status,'halted-failed-fixture');
 assert.throws(()=>run([failedBuy,drop]),/Unexpected or repeated/);
});
test('reject partial, unfinalized, uncertain and mismatched receipts without inferring success',()=>{
 const {run,buy,drop}=setup();
 assert.throws(()=>run([drop]),/Unexpected or repeated/);
 for(const edit of [
  x=>x.finalized=false,x=>x.execution='unknown',x=>x.tokenDebit='30',x=>x.transfers.pop(),
  x=>x.transfers[0].wallet='fixture-other',x=>x.fee='10001',x=>x.rent='4000001',
  x=>x.mint='fixture-other',x=>x.requestFingerprint='unknown',x=>x.slot=1,
  x=>x.executedAt=INTERVAL+1000,x=>x.execution='failed'
 ]){const x=structuredClone(drop);edit(x);assert.throws(()=>run([buy,x]))}
 assert.throws(()=>run([{...buy,tokenCredit:'59'}]),/Buyback receipt mismatch/);
 assert.throws(()=>run([{...buy,swapInput:'3000001'}]),/Buyback receipt mismatch/);
});
test('reordered recipient evidence is canonical and receipt observation after quote expiry is allowed for an earlier execution',()=>{
 const {plannerInput,buy,drop,run}=setup();
 const r=reconcileAirdropSettlementFixtures({plannerInput,receipts:[buy,{...drop,transfers:[...drop.transfers].reverse()}],observedAt:INTERVAL+5000});
 assert.deepEqual(r,run([buy,drop]));
});
