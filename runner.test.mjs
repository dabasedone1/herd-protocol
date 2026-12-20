import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,writeFile,rm,readFile,stat} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {runReadOnlyRound,nextBoundary} from './runner.mjs';
test('UTC quarter-hour boundary and no drift',()=>{assert.equal(nextBoundary(899999),900000);assert.equal(nextBoundary(900000),1800000);assert.equal(nextBoundary(900001),1800000)});
test('same boundary restart is a no-op; overlap lock fails closed',async()=>{const directory=await mkdtemp(join(tmpdir(),'herd-runner-'));try{
 await writeFile(join(directory,'snapshot.json'),JSON.stringify({tick:{boundary:900000,status:'dry-run only',transactionsSent:0},snapshot:{network:'devnet',transactionsEnabled:false,transactions:15,unclassified:[]}}));
 let calls=0;const call=async()=>{calls++;throw Error('unexpected RPC')};
 assert.equal((await runReadOnlyRound({directory,call,now:900100})).status,'already processed');assert.equal(calls,0);
 await writeFile(join(directory,'round.lock'),'existing');assert.equal((await runReadOnlyRound({directory,call,now:1800000})).status,'locked');assert.equal(calls,0);
 }finally{await rm(directory,{recursive:true,force:true})}});

import {TESTNET,TEST_RECEIPTS} from './analytics.mjs';
const unknown='U'.repeat(64);
const fakePrior=()=>{
 const activity=TEST_RECEIPTS.map(([type,signature],i)=>({type,signature,slot:i+1,time:1000+i,volume:'0',claimed:'0',airdropped:'0',purchases:[],payments:[]}));
 activity.find(x=>x.type==='claim').claimed='27828931';
 activity.find(x=>x.type==='ranked-reward').payments=[{wallet:TESTNET.holders[0],lamports:'14757766'}];
 const purchases=activity.filter(x=>['conversion','holder-buy'].includes(x.type));
 for(const [i,wallet] of TESTNET.holders.entries())purchases[i].purchases=[{wallet,atomicAmount:'10000000'}];
 return {snapshot:{network:'devnet',transactionsEnabled:false,transactions:15,unclassified:[],updatedAt:900001,activity},tick:{boundary:900000,status:'dry-run only',transactionsSent:0}};
};
async function local(t){const dir=await mkdtemp(join(tmpdir(),'herd-runner-incident-'));t.after(()=>rm(dir,{recursive:true,force:true}));return dir}
const mockRead=({unknownReceipt=false}={})=>{
 const calls=[];
 const call=async(method,params)=>{
  calls.push(method);
  if(method==='getGenesisHash')return TESTNET.genesis;
  if(method==='getSignaturesForAddress')return params[0]===TESTNET.treasury?[...TEST_RECEIPTS.map(([,signature])=>({signature,confirmationStatus:'finalized',err:null})),...(unknownReceipt?[{signature:unknown,confirmationStatus:'finalized',err:null}]:[])]:[];
  if(method==='getTransaction'){assert.equal(params[0],unknown);return null}
  if(method==='getBalance')return {value:100};
  if(method==='getTokenAccountsByOwner')return {value:[]};
  throw Error('Unexpected RPC');
 };
 return {call,calls};
};
test('unclassified activity creates durable incident and blocked snapshot; restart never rereads or clears',async t=>{
 const directory=await local(t),snapshotPath=join(directory,'snapshot.json'),incidentPath=join(directory,'incident.json');
 await writeFile(snapshotPath,JSON.stringify(fakePrior()));
 const f=mockRead({unknownReceipt:true}),now=1800001,r=await runReadOnlyRound({directory,call:f.call,now});
 assert.equal(r.status,'blocked');assert.equal(r.reason,'unclassified-activity');assert.equal(r.receipts,15);assert.deepEqual(r.unclassified,[unknown]);assert.equal(r.transactionsSent,0);assert.equal(r.incidentObservedAt,now);
 assert.equal((await stat(incidentPath)).mode&0o777,0o600);
 const saved=await readFile(incidentPath,'utf8'),snapshot=await readFile(snapshotPath,'utf8');
 assert.deepEqual(JSON.parse(snapshot).snapshot.unclassified,[unknown]);
 assert.equal(JSON.parse(snapshot).tick.status,'blocked');
 const next=mockRead();assert.deepEqual(await runReadOnlyRound({directory,call:next.call,now:2700001}),r);assert.equal(next.calls.length,0);
 assert.equal(await readFile(snapshotPath,'utf8'),snapshot);assert.equal(await readFile(incidentPath,'utf8'),saved);
});
test('a healthy quarter still advances exactly once; legacy blocked snapshot latches without RPC',async t=>{
 const directory=await local(t),p=join(directory,'snapshot.json');await writeFile(p,JSON.stringify(fakePrior()));
 const f=mockRead();const r=await runReadOnlyRound({directory,call:f.call,now:1800000});
 assert.equal(r.status,'dry-run only');assert.equal(r.receipts,15);assert.deepEqual(r.unclassified,[]);
 assert.equal((await runReadOnlyRound({directory,call:()=>{throw Error('no read')},now:1800001})).status,'already processed');
 const legacy=JSON.parse(await readFile(p,'utf8'));legacy.snapshot.unclassified=[unknown];legacy.snapshot.updatedAt=1800000;legacy.tick.status='blocked';legacy.tick.boundary=null;
 await writeFile(p,JSON.stringify(legacy));
 const retry=mockRead(),x=await runReadOnlyRound({directory,call:retry.call,now:2700000});assert.equal(x.status,'blocked');assert.equal(x.incidentObservedAt,1800000);assert.deepEqual(x.unclassified,[unknown]);assert.equal(retry.calls.length,0);
});
test('transport exception latches once, preserves last good snapshot, and redacts error details',async t=>{
 const directory=await local(t),p=join(directory,'snapshot.json');const before=JSON.stringify(fakePrior());await writeFile(p,before);
 let reads=0;const call=async()=>{reads++;throw Error('private endpoint or API key must not appear')};
 const r=await runReadOnlyRound({directory,call,now:1800000});assert.equal(r.status,'blocked');assert.equal(r.reason,'read-failed');assert.equal(reads,1);assert.equal(r.detail,'Unexpected read-only error (details withheld)');assert.equal(await readFile(p,'utf8'),before);
 const raw=await readFile(join(directory,'incident.json'),'utf8');assert(!raw.includes('private endpoint'));
 assert.deepEqual(await runReadOnlyRound({directory,call,now:2700000}),r);assert.equal(reads,1);
});
test('malformed incident, invalid previous state and interrupted temp files halt before RPC and preserve bytes',async t=>{
 for(const [name,contents] of [['incident.json','corrupt'],['snapshot.tmp','old write'],['snapshot.json.tmp','pending write'],['incident.json.tmp','pending incident'],['snapshot.json','null'],['snapshot.json',JSON.stringify({...fakePrior(),snapshot:{network:'mainnet-beta'}})]]){
  const directory=await local(t),path=join(directory,name);await writeFile(path,contents);const f=mockRead();
  const r=await runReadOnlyRound({directory,call:f.call,now:1800000});assert.equal(r.status,'blocked');assert.equal(r.transactionsSent,0);assert.equal(f.calls.length,0);assert.equal(await readFile(path,'utf8'),contents);
 }
});
test('failed incident persistence keeps the exclusive lock rather than permitting restart retry',async t=>{
 // Simulate a partial incident temp created while the read is in flight.
 const directory=await local(t);let reads=0;
 await assert.rejects(runReadOnlyRound({directory,now:1800000,call:async()=>{reads++;await writeFile(join(directory,'incident.json.tmp'),'partial',{flag:'wx'});throw Error('transport failure')}}),/EEXIST/);
 assert.equal(reads,1);
 assert.equal((await runReadOnlyRound({directory,now:2700000,call:async()=>{reads++;throw Error('unexpected retry')}})).status,'locked');
 assert.equal(reads,1);assert.equal(await readFile(join(directory,'incident.json.tmp'),'utf8'),'partial');
});
