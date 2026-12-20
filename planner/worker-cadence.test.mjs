import test from 'node:test';import assert from 'node:assert/strict';
import {inspectCadence,inspectAirdropReadiness,CLAIM_CHECK_MS,AIRDROP_CHECK_MS,AIRDROP_BATCH_TARGET} from './worker-cadence.mjs';
import {initialState,planRound,INTERVAL} from './planner.mjs';
import {prepareAirdropIntentFixtures} from './airdrop-intents.mjs';
const base={network:'devnet',mode:'fixture-only',now:INTERVAL+60_000,lastClaimCheck:INTERVAL,lastRewardBoundary:INTERVAL,lastAirdropCheck:INTERVAL,lastAirdropSettlementAt:null,historyComplete:true,unclassified:[],pendingOperation:false};
test('claim checks can run every minute without changing quarter-hour reward cadence',()=>{assert.equal(CLAIM_CHECK_MS,60000);const out=inspectCadence(base);assert.equal(out.claimCheckDue,true);assert.equal(out.rewardPlanningDue,false);assert.equal(out.transactionsSent,0);assert.equal(inspectCadence({...base,lastClaimCheck:out.claimBoundary}).claimCheckDue,false);const r=inspectCadence({...base,now:2*INTERVAL});assert.equal(r.claimCheckDue,true);assert.equal(r.rewardPlanningDue,true)});
test('no catchup claims and no skipped reward allocation; unknown and pending block',()=>{const r=inspectCadence({...base,now:4*INTERVAL});assert.equal(r.claimBoundary,4*INTERVAL);assert.equal(r.rewardBackfillRequired,true);assert.equal(r.rewardPlanningDue,false);for(const change of [{historyComplete:false},{unclassified:['unknown']},{pendingOperation:true}]){const x=inspectCadence({...base,...change});assert.equal(x.claimCheckDue,false);assert.equal(x.rewardPlanningDue,false)}for(const change of [{network:'mainnet'},{mode:'live'},{lastClaimCheck:1},{lastRewardBoundary:2*INTERVAL}])assert.throws(()=>inspectCadence({...base,...change}));});
function setup(tokenAmount='10000000',walletCount=1,batchSize=2){
 const campaign='fixture-campaign',treasury='fixture-treasury',pool='fixture-pool',mint='fixture-mint';
 const a=planRound(initialState(campaign,INTERVAL),{...base,campaign,boundary:2*INTERVAL,complete:true,events:[{id:'fee1',type:'fee',time:INTERVAL,slot:1,order:0,amount:'264000000',finalized:true}],candidates:Array.from({length:walletCount},(_,i)=>({wallet:'fixture-'+String.fromCharCode(97+i),cost:'10000000',tokenAmount})),excluded:[treasury],rewardMin:'1000000',maxRewardBatch:2,maxAirdropBatch:batchSize,airdropRoundCap:String(10_000_000*walletCount)});
 const now=2*INTERVAL+1,plannerInput={network:'devnet',mode:'fixture-only',campaign,roundId:a.round.id,state:a.state,asOf:now,treasury,pool,mint,excludedWallets:[],quotes:a.round.airdropBatches.map((b,j)=>({batchId:b.id,quoteId:'fixture-q'+j,pool,mint,issuedAt:2*INTERVAL,expiresAt:now+1000,maxSwapInput:'3000000',maxSwapFee:'10000',maxTransferFee:'10000',maxAccountRent:'4000000',minTokenOut:String(10_000_000*b.entries.length)}))};
 const {intentId,requestFingerprint}=prepareAirdropIntentFixtures(plannerInput).intents[0];
 const b={intentId,requestFingerprint,network:'devnet',mode:'fixture-only',treasury,pool,mint,finalized:true,execution:'succeeded',swapInput:'0',fee:'5000',rent:'0',tokenCredit:'0',tokenDebit:'0',transfers:[]};
 const buy={...b,signature:'fixture-buy',stage:'buyback',slot:2,order:0,executedAt:now+1,swapInput:'2900000',tokenCredit:'12000000'};
 const drop={...b,signature:'fixture-drop',stage:'distribution',slot:3,order:0,executedAt:now+2,rent:'3000000',tokenDebit:'10000000',transfers:[{wallet:'fixture-a',tokenAmount:'10000000'}]};
 const i={network:'devnet',mode:'fixture-only',plannerInput,receipts:[],observedAt:now+10,mintDecimals:6,lastAirdropDeliveryAt:null,historyComplete:true,unclassified:[],pendingOperation:false};return {i,buy,drop};
}
test('10 whole tokens per wallet at six decimals; buyback precedes distribution; completed batches never recur',()=>{const {i,buy,drop}=setup();const initial=inspectAirdropReadiness(i);assert.equal(initial.tokenAmountPerWallet,'10000000');assert.equal(initial.batches[0].readiness,'review-buyback-fixture');assert.equal(initial.airdropIntervalVerified,false);assert.equal(initial.idleAirdropCheckIntervalMs,120000);assert.equal(initial.airdropTargetMaxRecipients,30);const acquired=inspectAirdropReadiness({...i,receipts:[buy]});assert.equal(acquired.batches[0].readiness,'review-finalized-inventory-fixture');const paid=inspectAirdropReadiness({...i,receipts:[buy,drop,buy,drop]});assert.equal(paid.batches[0].readiness,'no-action');assert.equal(paid.transactionsSent,0);assert.throws(()=>inspectAirdropReadiness({...i,receipts:[drop]}));assert.throws(()=>inspectAirdropReadiness(setup('9999999').i),/Unexpected airdrop amount/)});
test('no reviewable actions with expired quote, incomplete history, unresolved or failed receipts',()=>{const {i,buy,drop}=setup();for(const change of [{observedAt:i.observedAt+2000},{historyComplete:false},{unclassified:['unknown']},{pendingOperation:true}])assert.equal(inspectAirdropReadiness({...i,receipts:[buy],...change}).batches[0].readiness,'no-action');const failed={...drop,execution:'failed',rent:'0',tokenDebit:'0',transfers:[]};assert.equal(inspectAirdropReadiness({...i,receipts:[buy,failed]}).blocked,true);assert.throws(()=>inspectAirdropReadiness({...i,receipts:[{...buy,finalized:false}]}));assert.throws(()=>inspectAirdropReadiness({...i,network:'mainnet'}));});

test('two-minute airdrop clock is independent of claims and rewards and does not catch up',()=>{
 assert.equal(AIRDROP_CHECK_MS,120000);assert.equal(AIRDROP_BATCH_TARGET,30);
 assert.equal(inspectCadence(base).airdropCheckDue,false);
 assert.equal(inspectCadence({...base,now:INTERVAL+119999}).airdropCheckDue,false);
 assert.equal(inspectCadence({...base,now:INTERVAL+120000}).airdropCheckDue,true);
 assert.equal(inspectCadence({...base,now:5*INTERVAL,lastAirdropCheck:5*INTERVAL}).airdropCheckDue,false);
 assert.equal(inspectCadence({...base,now:INTERVAL+120000,pendingOperation:true}).airdropCheckDue,false);
 assert.throws(()=>inspectCadence({...base,lastAirdropCheck:undefined}));
});
test('no time throttle after delivery; completed obligation stays closed',()=>{
 const {i,buy,drop}=setup();
 assert.equal(inspectAirdropReadiness({...i,lastAirdropDeliveryAt:i.observedAt-119999}).batches[0].readiness,'review-buyback-fixture');
 assert.equal(inspectAirdropReadiness({...i,lastAirdropDeliveryAt:i.observedAt-120000}).batches[0].readiness,'review-buyback-fixture');
 assert.equal(inspectAirdropReadiness({...i,receipts:[buy,drop]}).deliveryDue,true);
 assert.throws(()=>inspectAirdropReadiness({...i,lastAirdropDeliveryAt:undefined}));
});

test('larger batches retain existing lower batch caps and only one batch can be reviewed at a time',()=>{
 const seven=setup('10000000',7,7).i;
 assert.equal(inspectAirdropReadiness(seven).batches[0].readiness,'review-buyback-fixture');
 assert.equal(inspectAirdropReadiness(setup('10000000',8,8).i).batches[0].readiness,'review-buyback-fixture');
 const {i,buy,drop}=setup('10000000',2,1);
 const r=inspectAirdropReadiness(i);assert.equal(r.batches.length,2);assert.equal(r.batches.filter(b=>b.readiness==='review-buyback-fixture').length,1);
 const acquired=inspectAirdropReadiness({...i,receipts:[buy]});assert.deepEqual(acquired.batches.map(b=>b.readiness),['review-finalized-inventory-fixture','no-action']);
 const completed=inspectAirdropReadiness({...i,receipts:[buy,drop]});assert.deepEqual(completed.batches.map(b=>b.readiness),['no-action','review-buyback-fixture']);
});

test('new finalized settlement wakes the read-only check immediately, but repeated observation does not',()=>{
 const now=INTERVAL+100;
 assert.equal(inspectCadence({...base,now,lastAirdropSettlementAt:now}).airdropCheckDue,true);
 assert.equal(inspectCadence({...base,now,lastAirdropSettlementAt:now,lastAirdropCheck:now}).airdropCheckDue,false);
 assert.equal(inspectCadence({...base,now,lastAirdropSettlementAt:now,pendingOperation:true}).airdropCheckDue,false);
});
