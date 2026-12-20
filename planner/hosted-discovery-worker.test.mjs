import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {openBudget,reserveTick,runHostedTick,INTERVAL,DAILY_CAP} from './hosted-discovery-worker.mjs';
const now=Date.now(),slot=100;
const sig='A'.repeat(64),wallet='B'.repeat(32),mint='C'.repeat(32);
const call=async m=>{assert.equal(m,'getSlot');return slot};
const head=async({call})=>({slot:await call('getSlot')});
const screen=async()=>({status:'fixture',eligibleRecipients:0});
const scan=async({program})=>({network:'mainnet-beta',mode:'read-only',eligibleRecipients:0,transactionsSent:0,examined:1,rejected:0,providerWindowExhausted:false,observations:[{signature:program.startsWith('6')?sig:'D'.repeat(64),slot,time:now,wallet,mint,venue:program.startsWith('6')?'pump':'pumpswap',side:'buy',baseDeltaRaw:'10'}]});
test('persistent samples deduplicate across restart/buckets; no eligibility',async()=>{const d=mkdtempSync(join(tmpdir(),'herd-hosted-'));try{
const a=await runHostedTick({directory:d,call,head,screen,scan,clock:()=>now});assert.equal(a.inserted,2);assert.equal(a.uniqueObservedWallets90d,1);assert.equal(a.eligibleRecipients,0);
const b=await runHostedTick({directory:d,head,screen,call:()=>{throw Error('must not call')},clock:()=>now});assert.equal(b.status,'already-attempted');
const c=await runHostedTick({directory:d,call,head,screen,scan,clock:()=>now+INTERVAL});assert.equal(c.inserted,0);assert.equal(c.uniqueObservedWallets90d,1);
}finally{rmSync(d,{recursive:true,force:true})}});
test('failed RPC reserves bucket and prevents immediate retry after restart',async()=>{const d=mkdtempSync(join(tmpdir(),'herd-hosted-'));try{await assert.rejects(runHostedTick({directory:d,head,screen,call:async()=>{throw Error('failed')},clock:()=>now}),/failed/);const r=await runHostedTick({directory:d,head,screen,call:()=>{throw Error('must not call')},clock:()=>now});assert.equal(r.status,'already-attempted')}finally{rmSync(d,{recursive:true,force:true})}});
test('daily cap and atomic bucket deduplication',()=>{const d=mkdtempSync(join(tmpdir(),'herd-hosted-'));try{const db=openBudget(d);const day=Math.floor(now/86400000)*86400000;for(let i=0;i<DAILY_CAP;i++)assert.equal(reserveTick(db,day+i*INTERVAL).status,'reserved');assert.equal(reserveTick(db,day+1).status,'already-attempted');assert.equal(reserveTick(db,day+86400000).status,'reserved');db.close()}finally{rmSync(d,{recursive:true,force:true})}});
test('real screening plus review integrates; configured custody exclusions never become recipients',async()=>{
 const d=mkdtempSync(join(tmpdir(),'herd-hosted-'));
 try{
 const rpc=async(m,args)=>{if(m==='getSlot')return slot;assert.equal(m,'getMultipleAccounts');return {context:{slot},value:args[0].map(()=>({lamports:1,executable:false,owner:'11111111111111111111111111111111',data:['','base64']}))}};
 const a=await runHostedTick({directory:d,call:rpc,head,scan,clock:()=>now});
 assert.equal(a.queue.status,'prelaunch-candidates-not-eligible');assert.equal(a.queue.reviewableCount,1);assert.equal(a.eligibleRecipients,0);
 const b=await runHostedTick({directory:d,call:rpc,head,scan,clock:()=>now+INTERVAL,custody:{status:'fixture',exclusions:[{wallet,reason:'treasury',reference:'test',observedAt:0}]}});
 assert.equal(b.queue.reviewableCount,0);assert.equal(b.transactionsSent,0);
 }finally{rmSync(d,{recursive:true,force:true})}
});
