import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,readFile,rm} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {initialState,planRound,persistRound,INTERVAL} from './planner.mjs';
import {baselineFeePolicy,feePolicyAt,scheduleFeePolicy,splitPolicyFee,validateSchedule} from './fee-policy.mjs';
import {splitFees} from '../analytics.mjs';
const start=()=>initialState('fee-fixture',0);
const proposal=(extra={})=>({version:2,effectiveAt:INTERVAL,airdrop:60,reward:140,liquidity:60,reserve:4,...extra});
const fee=(i,time,amount='2640000000')=>({id:'fee'+i,type:'fee',time,slot:i,order:1,amount,finalized:true});
const request=(boundary,events=[],extra={})=>({network:'devnet',mode:'fixture-only',campaign:'fee-fixture',boundary,complete:true,unclassified:[],events,candidates:[],excluded:['treasury'],rewardMin:'1000000',maxRewardBatch:2,maxAirdropBatch:2,airdropRoundCap:'1200000000',...extra});

test('baseline split exactly matches live read-only arithmetic; configured split conserves all lamports',()=>{
 const base=baselineFeePolicy(0),next=proposal();
 const amounts=['0','1','2','3','263','264','265','5280000','2640000000','18446744073709551615'];
 for(const amount of amounts){
  assert.deepEqual(splitPolicyFee(amount,base),{...splitFees(amount),liquidity:'0'});
  const split=splitPolicyFee(amount,next);
  assert.equal(Object.values(split).reduce((n,v)=>n+BigInt(v),0n),BigInt(amount));
  assert.equal(split.airdrop,split.liquidity);
  assert.equal(split.reward,splitFees(amount).reward);
 }
 assert.deepEqual(splitPolicyFee('264',next),{airdrop:'60',reward:'140',liquidity:'60',reserve:'4'});
});
test('closing round preserves original fees; new allocation applies prospectively; liquidity cannot fund payout or airdrop',()=>{
 const input=request(INTERVAL,[fee(1,INTERVAL-1,'264000000')],{nextFeePolicy:proposal()});
 const a=planRound(start(),input);
 assert.equal(a.round.feePolicy.version,1);assert.equal(a.state.airdrop,'120000000');assert.equal(a.state.liquidity,'0');
 assert.equal(a.state.reward,'140000000');assert.deepEqual(a.round.scheduledFeePolicy,proposal());
 const b=planRound(a.state,request(2*INTERVAL,[fee(2,INTERVAL,'264000000')],{candidates:[{wallet:'unfunded',cost:'190000000',tokenAmount:'10'}]}));
 assert.equal(b.round.feePolicy.version,2);assert.equal(b.state.airdrop,'180000000');assert.equal(b.state.liquidity,'60000000');
 assert.equal(b.state.reward,'280000000');assert.equal(b.state.reserve,'8000000');
 assert.equal(b.state.airdropReserved,'0');assert.equal(b.state.rewardReserved,'0');assert.equal(b.round.airdropBatches.length,0);
 assert.equal(b.round.rewardBatches.length,0);assert.equal(b.round.transactionsSent,0);
 assert.equal(a.state.feePolicies.length,2);assert.equal(a.state.liquidity,'0');
});
test('existing accrued rewards and already reserved airdrops are unchanged when a new policy activates',()=>{
 const a=planRound(start(),request(INTERVAL,[
 {id:'tiny-buy',type:'buy',wallet:'holder',time:0,slot:0,order:1,amount:'10',finalized:true},
 fee(1,0,'132000000')
 ],{rewardMin:'100000000',nextFeePolicy:proposal(),candidates:[{wallet:'old-recipient',cost:'50000000',tokenAmount:'10'}]}));
 assert.equal(a.state.airdropReserved,'50000000');assert.deepEqual(a.state.owed,[{wallet:'holder',amount:'70000000'}]);
 const b=planRound(a.state,request(2*INTERVAL,[],{rewardMin:'100000000',candidates:[{wallet:'old-recipient',cost:'1',tokenAmount:'10'}]}));
 assert.equal(b.round.feePolicy.version,2);assert.deepEqual(b.state.owed,a.state.owed);
 assert.equal(b.state.airdropReserved,a.state.airdropReserved);assert.equal(b.state.airdrop,a.state.airdrop);
 assert.equal(b.round.airdropBatches.length,0);assert.equal(b.state.liquidity,'0');
});
test('future schedule is append-only and strictly versioned; malformed and retroactive changes fail closed',()=>{
 const base=[baselineFeePolicy(0)],future=proposal({effectiveAt:3*INTERVAL});
 const h=scheduleFeePolicy(base,future,INTERVAL);
 assert.equal(feePolicyAt(h,INTERVAL).version,1);assert.equal(feePolicyAt(h,2*INTERVAL).version,1);assert.equal(feePolicyAt(h,3*INTERVAL).version,2);
 assert.equal(base.length,1);
 for(const change of [proposal({effectiveAt:0}),proposal({effectiveAt:1}),proposal({version:3}),proposal({airdrop:61}),proposal({airdrop:60.5,liquidity:59.5}),proposal({airdrop:-1,liquidity:121}),proposal({reward:139,liquidity:61}),proposal({reserve:3,liquidity:61}),{...proposal(),destination:'wallet'}])assert.throws(()=>scheduleFeePolicy(base,change,INTERVAL));
 assert.throws(()=>scheduleFeePolicy(h,proposal({version:3,effectiveAt:3*INTERVAL}),2*INTERVAL),/Retroactive/);
 assert.throws(()=>validateSchedule([proposal({version:1,effectiveAt:0})]),/original/);
 assert.throws(()=>validateSchedule([base[0],proposal({version:4})]),/history/);
 const before=start();
 assert.throws(()=>planRound(before,request(INTERVAL,[fee(1,0)],{nextFeePolicy:proposal({effectiveAt:0})})),/Retroactive/);
 assert.equal(before.fees,'0');assert.equal(before.feePolicies.length,1);
 assert.throws(()=>planRound({...before,version:1},request(INTERVAL)),/Scope mismatch/);
});
test('atomic scheduling, restart, exact replay and conflicting update leave history unchanged',async()=>{
 const dir=await mkdtemp(join(tmpdir(),'herd-fee-schedule-'));
 try{
  const a=request(INTERVAL,[fee(1,0)],{nextFeePolicy:proposal()});
  const first=await persistRound(dir,start(),a);
  const path=join(dir,'planner-state.json'),original=await readFile(path,'utf8');
  assert.equal((await persistRound(dir,start(),a)).replayed,true);
  await assert.rejects(persistRound(dir,start(),{...a,nextFeePolicy:proposal({airdrop:70,liquidity:50})}),/Conflicting round replay/);
  await assert.rejects(persistRound(dir,start(),request(2*INTERVAL,[fee(2,INTERVAL)],{nextFeePolicy:proposal({version:3,effectiveAt:INTERVAL})})),/Retroactive/);
  assert.equal(await readFile(path,'utf8'),original);
  const next=await persistRound(dir,start(),request(2*INTERVAL,[fee(2,INTERVAL)]));
  assert.equal(next.round.feePolicy.version,2);assert.equal(next.state.liquidity,'600000000');assert.equal(next.round.transactionsSent,0);
  const before=await readFile(path,'utf8');assert.equal((await persistRound(dir,start(),a)).replayed,true);
  assert.equal(await readFile(path,'utf8'),before);assert.equal(first.state.liquidity,'0');
 }finally{await rm(dir,{recursive:true,force:true})}
});

import {initialLaunchState} from './planner.mjs';
import {LAUNCH_BPS,launchFeePolicy} from './fee-policy.mjs';
test('launch fees match website and do not change historical campaigns',()=>{
 const p=launchFeePolicy(0);
 assert.equal(LAUNCH_BPS.gross,LAUNCH_BPS.meteora+p.airdrop+p.reward);
 const s=initialLaunchState('fee-fixture',0);
 const {state}=planRound(s,request(INTERVAL,[fee(1,1,'2640000000')]));
 assert.deepEqual([state.airdrop,state.reward,state.reserve,state.liquidity],['1200000000','1440000000','0','0']);
 assert.throws(()=>scheduleFeePolicy([p],proposal(),INTERVAL));
 for(const n of [0n,1n,263n,264n,265n,18446744073709551615n]){
  const f=splitPolicyFee(String(n),p);
  assert.equal(BigInt(f.airdrop),n*120n/264n);
  assert.equal(BigInt(f.reward)+BigInt(f.airdrop),n);
  assert.equal(f.reserve,'0');
 }
});

test('prospective launch-family revisions conserve the same reward percentage and rounding at every amount',()=>{
 const base=launchFeePolicy(0),v2={version:2,effectiveAt:2*INTERVAL,airdrop:60,reward:144,liquidity:60,reserve:0};
 const v3={...base,version:3,effectiveAt:4*INTERVAL};
 const history=scheduleFeePolicy([base],v2,INTERVAL),full=scheduleFeePolicy(history,v3,3*INTERVAL);
 assert.equal(feePolicyAt(full,INTERVAL).version,1);
 assert.equal(feePolicyAt(full,2*INTERVAL).version,2);
 assert.equal(feePolicyAt(full,3*INTERVAL).version,2);
 assert.equal(feePolicyAt(full,4*INTERVAL).version,3);
 for(const n of [...Array.from({length:528},(_,i)=>BigInt(i)),7920000n,18446744073709551615n]){
  const original=splitPolicyFee(String(n),base),split=splitPolicyFee(String(n),v2);
  assert.equal(split.reward,original.reward);assert.equal(split.reserve,'0');
  assert.equal(BigInt(split.airdrop)+BigInt(split.liquidity),BigInt(original.airdrop));
  assert.equal(BigInt(split.airdrop),n*60n/264n);
  assert.equal(Object.values(split).reduce((a,b)=>a+BigInt(b),0n),n);
 }
 assert.deepEqual(splitPolicyFee('264',v2),{airdrop:'60',reward:'144',liquidity:'60',reserve:'0'});
 assert.deepEqual(splitPolicyFee('264',v3),splitPolicyFee('264',base));
 for(const bad of [{...v2,version:1},{...v2,effectiveAt:0},{...v2,reward:140,reserve:4},{...v2,airdrop:61},{...v2,liquidity:59,reward:145}]){
  assert.throws(()=>scheduleFeePolicy([base],bad,INTERVAL));
 }
 assert.throws(()=>validateSchedule([{...v2,version:1,effectiveAt:0}]),/original/);
 assert.throws(()=>scheduleFeePolicy([baselineFeePolicy(0)],v2,INTERVAL),/Cannot mix/);
 assert.equal(history.length,2);assert.deepEqual(history[0],base);
});

test('planner rejects an internally plausible but unannounced or retroactive launch policy history before replay',()=>{
 const base=initialLaunchState('fee-fixture',0),p={version:2,effectiveAt:INTERVAL,airdrop:60,reward:144,liquidity:60,reserve:0};
 const i=request(INTERVAL,[fee(1,0)],{nextFeePolicy:p}),a=planRound(base,i);
 for(const change of [
  x=>x.rounds[0].scheduledFeePolicy=null,
  x=>x.rounds[0].feePolicy=p,
  x=>x.feePolicies.push({...p,version:3,effectiveAt:2*INTERVAL}),
  x=>{x.feePolicies[1].effectiveAt=0;x.rounds[0].scheduledFeePolicy.effectiveAt=0}
 ]){
  const b=structuredClone(a.state);change(b);assert.throws(()=>planRound(b,i));
 }
 assert.equal(planRound(a.state,i).replayed,true);
 assert.equal(planRound(a.state,request(2*INTERVAL)).round.feePolicy.version,2);
});
