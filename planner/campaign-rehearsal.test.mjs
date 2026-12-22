import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,rm,readFile,writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {INTERVAL} from './planner.mjs';
import {initializeCampaignRehearsal,readCampaignRehearsal,appendCampaignEvent} from './campaign-rehearsal.mjs';

const start=120*86400000,scope={network:'devnet',mode:'fixture-only',campaign:'fixture-herd'};
const opening={...scope,openingAt:start,inventoryRaw:'10000000',rewardFeeBudget:'1000',treasury:'fixture-treasury',feePayer:'fixture-fees',excludedWallets:[],previousRecipients:['fixture-old'],minBalanceLamports:'1'};
const event=(name,type,n,time,slot,wallet)=>({id:'fixture-'+name,type,amount:String(n),time,slot,order:0,finalized:true,...(wallet?{wallet}:{})});
const trader=(wallet,at,extra={})=>({id:'fixture-'+wallet,observedAt:at,balanceLamports:'100000',screening:'clear',alreadyHolds:false,swaps:[{id:'fixture-leg',transactionId:'fixture-trade-'+wallet,time:at-100,venue:'meteora',finalized:true,success:true}],...extra});
const prices={maxRecipientsPerPacket:2,packetBytesUpperBound:1050,maxPacketFee:'20',maxRecipientRent:'50',maxSwapFee:'30',maxInputPerWholeToken:'10'};
function cycle(i,events,wallets,rewardBatches=1,extra={}){
 const boundary=start+i*INTERVAL,expiresAt=boundary+60000;
 return {type:'cycle',eventId:'fixture-cycle-event-'+i,at:boundary,input:{planner:{...scope,boundary,complete:true,unclassified:[],events,candidates:[],excluded:['fixture-fees','fixture-treasury'],rewardMin:'1',maxRewardBatch:2,maxAirdropBatch:1,airdropRoundCap:'0'},activity:{asOf:boundary,complete:true,wallets:wallets.map(w=>typeof w==='string'?trader(w,boundary):w)},pricing:prices,rewardQuotes:Array.from({length:rewardBatches},(_,j)=>({batchId:scope.campaign+':'+boundary+':reward:'+j,quoteId:'fixture-quote-'+i+'-'+j,issuedAt:boundary,expiresAt,maxFeeLamports:'25'})),expiresAt,...extra}};
}
const first=()=>cycle(1,[event('holder-buy','buy',100,start,1,'fixture-holder'),event('claim-one','fee',1320,start,2)],['a','b','c','d','e','holder','old']);
async function dir(t,config=opening){const d=await mkdtemp(join(tmpdir(),'herd-campaign-'));t.after(()=>rm(d,{recursive:true,force:true}));await initializeCampaignRehearsal(d,config);return d}
const add=(d,e)=>appendCampaignEvent(d,scope,e);
const read=(d,opts)=>readCampaignRehearsal(d,scope,opts);
const pkt=(type,name,at,body)=>({type:'packet',eventId:'fixture-'+name,at,event:{type,eventId:'fixture-'+name,at,...body}});
const begin=(name,at,operation)=>pkt('begin',name,at,{operation});
const receipt=(name,beginName,at,slot,extra={})=>pkt('finalized',name,at,{beginId:'fixture-'+beginName,signature:'fixture-sig-'+name,slot,execution:'succeeded',swapInput:'0',fee:'10',rent:'0',tokenCredit:'0',tokenDebit:'0',transfers:[],...extra});
const delivery=(name,b,at,slot,wallets)=>receipt(name,b,at,slot,{rent:String(wallets.length*10),tokenDebit:String(BigInt(wallets.length)*10000000n),transfers:wallets.map(wallet=>({wallet,tokenAmount:'10000000'}))});
const rBegin=(name,at,i)=>({type:'reward-begin',eventId:'fixture-'+name,at,intentId:i.intentId});
const rReceipt=(name,b,at,slot,i,overrides={})=>({type:'reward-finalized',eventId:'fixture-'+name,at,beginId:'fixture-'+b,receipt:{signature:'fixture-sig-'+name,intentId:i.intentId,requestFingerprint:i.requestFingerprint,network:'devnet',mode:'fixture-only',treasury:opening.treasury,feePayer:opening.feePayer,slot,order:0,executedAt:at,finalized:true,execution:'succeeded',principalDebit:i.rewardLamports,fee:'10',transfers:i.recipients,...overrides}});
test('two complete consecutive synthetic cycles reuse unspent SOL and inventory, not recipients or rewards',async t=>{
 const d=await dir(t),at=start+INTERVAL;
 let s=await add(d,first());
 assert.equal(s.airdropAllocationLamports,'600');assert.equal(s.rewardReservedLamports,'720');
 assert.deepEqual(s.selectedRecipients,['fixture-a','fixture-b','fixture-c','fixture-d']);
 assert.equal(s.airdropReservedLamports,'570');assert.equal(s.deferredCount,1);assert.equal(s.nextOperation,'buyback');
 const buy=begin('buy-start',at+1,'buyback');await add(d,buy);
 assert.equal((await read(d)).status,'awaiting-finality-fixture');assert.equal((await add(d,buy)).replayed,true);
 const nextRound=cycle(2,[event('claim-two','fee',1320,at,20)],['a','b','c','d','e','f']);
 await assert.rejects(add(d,nextRound),/Unresolved previous/);
 await add(d,receipt('buy','buy-start',at+2,10,{swapInput:'270',tokenCredit:'40000000'}));
 // Existing inventory plus extra acquired tokens leave 10 tokens for the next cycle.
 await add(d,begin('d0-start',at+3,'delivery:0'));
 await add(d,delivery('d0','d0-start',at+4,11,['fixture-a','fixture-b']));
 await add(d,begin('d1-start',at+5,'delivery:1'));
 s=await add(d,delivery('d1','d1-start',at+6,12,['fixture-c','fixture-d']));
 assert.equal(s.inventoryRaw,'10000000');assert.equal(s.airdropSpentLamports,'340');assert.equal(s.airdropAvailableLamports,'260');
 const reward=s.rewardIntents[0];assert.equal(reward.rewardLamports,'720');
 await add(d,rBegin('reward-start',at+7,reward));
 await assert.rejects(add(d,nextRound),/Unresolved previous/);
 const paid=rReceipt('paid','reward-start',at+8,13,reward);
 s=await add(d,paid);assert.equal(s.status,'ready-next-boundary-fixture');assert.equal(s.rewardPaidLamports,'720');
 assert.equal((await add(d,paid)).replayed,true);assert.equal((await read(d)).rewardFeeRemainingLamports,'990');
 s=await add(d,nextRound);
 assert.deepEqual(s.selectedRecipients,['fixture-e','fixture-f']);assert.equal(s.airdropRemainingLamports,'860');
 assert.equal(s.packet.reservedLamports,'250');assert.equal(s.rewardOutstandingLamports,'720');
 const at2=at+INTERVAL;await add(d,begin('buy2-start',at2+1,'buyback'));
 await add(d,receipt('buy2','buy2-start',at2+2,21,{swapInput:'90',tokenCredit:'10000000'}));
 await add(d,begin('d2-start',at2+3,'delivery:0'));
 s=await add(d,delivery('d2','d2-start',at2+4,22,['fixture-e','fixture-f']));
 const r2=s.rewardIntents[0];await add(d,rBegin('reward2-start',at2+5,r2));
 s=await add(d,rReceipt('paid2','reward2-start',at2+6,23,r2));
 assert.equal(s.status,'ready-next-boundary-fixture');assert.equal(s.rewardPaidLamports,'1440');assert.equal(s.inventoryRaw,'0');assert.equal(s.reservedOrServedRecipients,6);assert.equal(s.transactionsSent,0);
 assert.equal(s.airdropSpentLamports,'470');assert.equal(s.airdropAvailableLamports,'730');assert.equal(s.rewardOutstandingLamports,'0');
});
test('ambiguous delivery or reward fails closed and preserves obligations after restart',async t=>{
 for(const reward of [false,true]){
  const d=await dir(t),at=start+INTERVAL;
  if(reward){
   const s=await add(d,cycle(1,[event('buy','buy',100,start,1,'fixture-holder'),event('claim','fee',1320,start,2)],[]));
   await add(d,rBegin('reward-start',at+1,s.rewardIntents[0]));
   await add(d,{type:'reward-uncertain',eventId:'fixture-timeout',at:at+2,beginId:'fixture-reward-start'});
  }else{
   await add(d,first());await add(d,begin('buy-start',at+1,'buyback'));
   await add(d,pkt('uncertain','timeout',at+2,{beginId:'fixture-buy-start'}));
  }
  const s=await read(d);assert.equal(s.status,'halted-review-required');assert.equal(s.rewardOutstandingLamports,'720');assert.equal(s.nextOperation,null);assert.equal(s.transactionsSent,0);
  if(!reward){assert.equal(s.airdropReservedLamports,'570');assert.equal(s.reservedOrServedRecipients,4)}
  await assert.rejects(add(d,cycle(2,[],[],0)),/Unresolved previous/);
 }
});
test('inventory-only, idle, expiry, fee isolation, and strict scoped input',async t=>{
 const d=await dir(t,{...opening,inventoryRaw:'100000000',rewardFeeBudget:'0'});
 const at=start+INTERVAL;
 const c=cycle(1,[event('claim','fee',1320,start,1)],['a'],0);
 const s=await add(d,c);assert.equal(s.nextOperation,'delivery:0');assert.equal(s.airdropReservedLamports,'70');assert.equal(s.rewardPaidLamports,'0');
 await assert.rejects(add(d,begin('unneeded-buy',at+1,'buyback')),/Blocked/);
 assert.equal((await read(d,{asOf:at+60000})).status,'expired-review-required');
 await assert.rejects(add(d,begin('late',at+60000,'delivery:0')),/expired/);
 const d2=await dir(t,{...opening,rewardFeeBudget:'0'});
 await assert.rejects(add(d2,first()),/fee budget exceeded/);
 assert.equal((await read(d2)).feesCollectedLamports,'0');
 const d3=await dir(t);
 const idle=await add(d3,cycle(1,[],['a'],0));
 assert.equal(idle.nextOperation,null);assert.equal(idle.status,'ready-next-boundary-fixture');assert.equal(idle.inventoryRaw,opening.inventoryRaw);
 const bad=cycle(2,[],[],0);bad.input.planner.network='mainnet';
 await assert.rejects(add(d3,bad),/launch scope/);
});
test('reject cross-operation receipt reuse, tampered journal and conflicting event replays',async t=>{
 const d=await dir(t),at=start+INTERVAL;
 const c=cycle(1,[event('holder','buy',100,start,1,'fixture-holder'),event('claim','fee',1320,start,2)],['a']);
 let s=await add(d,c);
 await assert.rejects(add(d,{...c,input:{...c.input,expiresAt:c.input.expiresAt-1}}),/Conflicting/);
 await add(d,begin('d-start',at+1,'delivery:0'));
 s=await add(d,delivery('d','d-start',at+2,5,['fixture-a']));
 const i=s.rewardIntents[0];await add(d,rBegin('r-start',at+3,i));
 await assert.rejects(add(d,rReceipt('r','r-start',at+4,6,i,{signature:'fixture-sig-d'})),/Repeated or out-of-order/);
 await assert.rejects(add(d,rReceipt('r','r-start',at+4,5,i)),/Repeated or out-of-order/);
 assert.equal((await read(d)).status,'awaiting-finality-fixture');
 await add(d,rReceipt('r','r-start',at+4,6,i));
 const path=join(d,'campaign-rehearsal.json'),data=JSON.parse(await readFile(path,'utf8'));
 data.records[0].event.at++;await writeFile(path,JSON.stringify(data));
 await assert.rejects(read(d),/checksum mismatch/);
});
test('concurrent cycle append only commits one record',async t=>{
 const d=await dir(t),c=first();
 const res=await Promise.allSettled([add(d,c),add(d,c)]);
 assert.equal(res.filter(r=>r.status==='fulfilled').length,1);
 assert.equal((await add(d,c)).replayed,true);
 assert.equal((await read(d)).feesCollectedLamports,'1320');
});
test('large ranked queue is capped at 5000 only at acquisition, with reserve for all 500 packets',async t=>{
 const d=await dir(t,{...opening,inventoryRaw:'50000000000'});
 const c=cycle(1,[event('large-claim','fee',2640000,start,1)],Array.from({length:6100},(_,i)=>'wallet-'+String(i).padStart(5,'0')),0);
 c.input.pricing={...prices,maxRecipientsPerPacket:10,packetBytesUpperBound:1200};
 const s=await add(d,c);
 assert.equal(s.eligibleCount,6100);assert.equal(s.selectedRecipients.length,5000);assert.equal(s.deferredCount,1100);
 assert.equal(s.packet.packetCount,500);assert.equal(s.nextOperation,'delivery:0');
 assert.equal(s.airdropReservedLamports,'260000');assert.equal(s.airdropAvailableLamports,'940000');
 assert.equal((await read(d)).selectedRecipients.length,5000);
});
test('failed finalized reward retains unpaid principal and charges only fee, no automatic retry',async t=>{
 const d=await dir(t),at=start+INTERVAL;
 let s=await add(d,cycle(1,[event('buy','buy',100,start,1,'fixture-holder'),event('claim','fee',1320,start,2)],[]));
 const i=s.rewardIntents[0];await add(d,rBegin('r-start',at+1,i));
 s=await add(d,rReceipt('r-failed','r-start',at+2,3,i,{execution:'failed',principalDebit:'0',transfers:[]}));
 assert.equal(s.status,'halted-review-required');assert.equal(s.rewardOutstandingLamports,'720');assert.equal(s.rewardFeeRemainingLamports,'990');assert.equal(s.rewardPaidLamports,'0');
 await assert.rejects(add(d,rBegin('retry',at+3,i)),/halted/);
});

test('review-only launch policy timeline survives payout settlement and restart without funding delivery from liquidity',async t=>{
 const d=await dir(t),at=start+INTERVAL;
 const c=cycle(1,[event('policy-holder','buy',100,start,1,'fixture-holder'),event('policy-claim1','fee',264,start,2)],['a']);
 const proposal={version:2,effectiveAt:at,airdrop:60,reward:144,liquidity:60,reserve:0};
 c.input.planner.nextFeePolicy=proposal;
 let s=await add(d,c);
 assert.equal(s.feePolicyVersion,1);assert.equal(s.scheduledFeePolicyVersion,2);
 assert.equal(s.airdropAllocationLamports,'120');assert.equal(s.liquidityAllocationLamports,'0');
 assert.equal(s.rewardReservedLamports,'144');assert.equal(s.nextOperation,'delivery:0');
 const conflict=structuredClone(c);conflict.input.planner.nextFeePolicy={...proposal,airdrop:80,liquidity:40};
 await assert.rejects(add(d,conflict),/Conflicting/);
 const next=cycle(2,[event('policy-claim2','fee',264,at,10)],['a','b']);
 next.input.pricing={...prices,maxInputPerWholeToken:'3'};
 next.input.planner.nextFeePolicy={version:3,effectiveAt:at+INTERVAL,airdrop:120,reward:144,liquidity:0,reserve:0};
 await assert.rejects(add(d,next),/Unresolved previous/);
 await add(d,begin('policy-d-start',at+1,'delivery:0'));
 s=await add(d,delivery('policy-d','policy-d-start',at+2,3,['fixture-a']));
 // Actual fixture delivery spends 20; use a larger cost below so leftover
 // airdrop budget alone cannot fund the next shortfall + full delivery reserve.
 assert.equal(s.airdropSpentLamports,'20');
 const r=s.rewardIntents[0];await add(d,rBegin('policy-r-start',at+3,r));
 s=await add(d,rReceipt('policy-r','policy-r-start',at+4,4,r));
 assert.equal(s.rewardPaidLamports,'144');assert.equal(s.status,'ready-next-boundary-fixture');
 // New growth budget is only 60, giving 160 total. Required shortfall cost
 // 70 + 30 swap fee + 70 delivery reserve = 170; 60 liquidity is inaccessible.
 next.input.pricing.maxInputPerWholeToken='7';
 s=await add(d,next);
 assert.equal(s.feePolicyVersion,2);assert.equal(s.scheduledFeePolicyVersion,3);
 assert.equal(s.airdropAllocationLamports,'180');assert.equal(s.airdropRemainingLamports,'160');
 assert.equal(s.liquidityAllocationLamports,'60');assert.equal(s.rewardOutstandingLamports,'144');
 assert.deepEqual(s.selectedRecipients,[]);assert.equal(s.packet,null);assert.equal(s.nextOperation,s.rewardIntents[0].intentId);
 assert.equal((await add(d,next)).replayed,true);
 assert.equal((await read(d)).liquidityAllocationLamports,'60');
 const at2=at+INTERVAL,r2=s.rewardIntents[0];
 await add(d,rBegin('policy-r2-start',at2+1,r2));
 s=await add(d,rReceipt('policy-r2','policy-r2-start',at2+2,11,r2));
 assert.equal(s.rewardPaidLamports,'288');
 const third=cycle(3,[event('policy-claim3','fee',264,at2,12)],['a','b']);
 third.input.pricing={...prices,maxInputPerWholeToken:'7'};
 s=await add(d,third);
 assert.equal(s.feePolicyVersion,3);assert.equal(s.airdropAllocationLamports,'300');
 assert.equal(s.liquidityAllocationLamports,'60');assert.equal(s.rewardOutstandingLamports,'144');
 assert.deepEqual(s.selectedRecipients,['fixture-b']);assert.equal(s.nextOperation,'buyback');
 assert.equal(s.packet.reservedLamports,'170');assert.equal(s.transactionsSent,0);
 const after=await read(d);assert.equal(after.airdropReservedLamports,'170');assert.equal(after.feePolicyVersion,3);
});
