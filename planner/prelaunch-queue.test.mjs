import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {persistSample} from './pump-discovery.mjs';
import {screenObservedWallets} from './wallet-screen.mjs';
import {appendPositiveExclusions,reviewPrelaunchQueue} from './prelaunch-queue.mjs';
const now=Date.now(),account={owner:'11111111111111111111111111111111',executable:false,lamports:100,data:['','base64']};
test('review ranks funded fresh observations and conservatively excludes any positive exclusion; no payment authority',async()=>{
const dir=mkdtempSync(join(tmpdir(),'herd-review-'));try{
 const path=join(dir,'observations.sqlite');
 persistSample(path,{network:'mainnet-beta',mode:'read-only',snapshotSlot:100,asOf:now,sources:[],eligibleRecipients:0,transactionsSent:0,observations:['A','B','C','D'].map((c,i)=>({signature:c.repeat(64),wallet:c.repeat(32),time:now-i*1000}))});
 await screenObservedWallets({path,clock:()=>now,minContextSlot:100,call:async()=>({context:{slot:100},value:Array(4).fill(account)})});
 const event={wallet:'A'.repeat(32),reason:'opt-out',reference:'request-1',observedAt:now};
 assert.equal(appendPositiveExclusions(path,[event]).inserted,1);assert.equal(appendPositiveExclusions(path,[event]).inserted,0);
 assert.throws(()=>appendPositiveExclusions(path,[{...event,observedAt:now+1}]),/Conflicting/);
 const r=reviewPrelaunchQueue(path,{asOf:now,limit:2});assert.equal(r.reviewableCount,3);assert.deepEqual(r.candidates.map(x=>x.wallet),['B'.repeat(32),'C'.repeat(32)]);assert.equal(r.eligibleRecipients,0);assert.equal(r.holderExclusionsVerified,false);assert.equal(reviewPrelaunchQueue(path,{asOf:now+3600000}).reviewableCount,0);
}finally{rmSync(dir,{recursive:true,force:true})}});
