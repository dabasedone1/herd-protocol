import test from 'node:test';
import assert from 'node:assert/strict';
import {reviewDevnetRuntimeWindow} from './runtime-recovery-review.mjs';
const I=900000,b=100*I,to=b+10000;
const row=(observedAt,attributes,message='')=>({observedAt,attributes,message});
const success=(boundary,delay=5000)=>row(boundary+delay,{status:'dry-run only',boundary,receipts:15,unclassified:[],transactionsSent:0});
const fault=(observedAt)=>row(observedAt,{status:'blocked',boundary:null,receipts:15,unclassified:['unclassified'],transactionsSent:0});
const run=(rows,extra={})=>reviewDevnetRuntimeWindow({network:'devnet',mode:'read-only',from:b-5*I,to,now:to+1000,rows,hasMore:{older:false,newer:false},...extra});
test('structured incident resets consecutive clean rounds; duplicate, unrelated discovery and restart do not add rounds',()=>{
 const pre=[success(b-4*I),success(b-3*I),success(b-2*I),fault(b-I+2000)];
 const recovery=[success(b-I,3000),success(b-I,4000),row(b-I+6000,{status:'already processed',transactionsSent:0}),success(b)];
 const other=row(b+7000,{component:'mainnet-discovery',network:'mainnet-beta',status:'sample-indexed',eligibleRecipients:0,transactionsSent:0});
 const v=run([...pre,...recovery,other].reverse());
 assert.equal(v.status,'blocked-insufficient-consecutive-rounds');assert.equal(v.consecutiveCleanRounds,2);assert.equal(v.reportedFaultEvents,1);assert.equal(v.unclassifiedReportEntries,1);assert.equal(v.latestCleanBoundary,b);assert.equal(v.transactionsSent,0);
 const four=run([success(b-3*I),success(b-2*I),success(b-I),success(b)]);
 assert.equal(four.status,'current-consecutive-reported-rounds');assert.equal(four.consecutiveCleanRounds,4);assert.equal(four.completeHistoryVerified,false);
 const missing=run([success(b-4*I),success(b-3*I),success(b-I),success(b)]);assert.equal(missing.consecutiveCleanRounds,2);
 const sameTime=run([success(b-3*I),success(b-2*I),success(b-I),success(b),fault(b+5000)]);assert.equal(sameTime.consecutiveCleanRounds,0);
});
test('unsafe reports, worker faults, incomplete pages, stale windows and wrong scopes cannot pass',()=>{
 const rows=[success(b-3*I),success(b-2*I),success(b-I),success(b)];
 const unsafe=structuredClone(rows);unsafe[0].attributes.transactionsSent=1;
 assert.equal(run(unsafe).status,'blocked-unsafe-round-report');
 const wrong=structuredClone(rows);wrong[1].attributes.receipts=14;
 assert.equal(run(wrong).consecutiveCleanRounds,2);
 for(const f of [row(b+7000,{component:'supervisor',child:'analytics',event:'exited',code:2}),row(b+7000,{},'Read-only tick failed: fixture')])assert.equal(run([...rows,f]).consecutiveCleanRounds,0);
 assert.equal(run(rows,{now:to+60001}).status,'blocked-log-window-stale');
 assert.throws(()=>run(rows,{hasMore:{older:true,newer:false}}),/Incomplete log window/);
 assert.throws(()=>run(rows,{network:'mainnet-beta'}),/Invalid bounded devnet/);
 assert.throws(()=>run([...rows,row(to+1,{})]),/Invalid structured/);
});
test('new supervisor degraded state cannot conceal stopped analytics behind a running discovery worker',()=>{
 const rows=[success(b-3*I),success(b-2*I),success(b-I),success(b)];
 const event=(child,event,extra={})=>row(b+6000,{component:'supervisor',child,event,transactionsSent:0,...extra});
 for(const stopped of [
  event('analytics','spawn-error'),
  event('analytics','read-only-child-stopped',{degraded:true,analyticsStopped:true,discoveryStopped:false}),
  event('discovery','read-only-child-stopped',{degraded:true,analyticsStopped:true,discoveryStopped:true}),
  event('supervisor','stopping',{reason:'all-children-stopped'})
 ]){
  const v=run([...rows,stopped,row(b+7000,{component:'mainnet-discovery',status:'sample-indexed',transactionsSent:0})]);
  assert.equal(v.consecutiveCleanRounds,0);assert.equal(v.status,'blocked-insufficient-consecutive-rounds');
 }
 assert.equal(run([...rows,event('discovery','read-only-child-stopped',{degraded:true,analyticsStopped:false,discoveryStopped:true})]).consecutiveCleanRounds,4);
});
