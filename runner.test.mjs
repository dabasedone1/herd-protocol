import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,writeFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {runReadOnlyRound,nextBoundary} from './runner.mjs';
test('UTC quarter-hour boundary and no drift',()=>{assert.equal(nextBoundary(899999),900000);assert.equal(nextBoundary(900000),1800000);assert.equal(nextBoundary(900001),1800000)});
test('same boundary restart is a no-op; overlap lock fails closed',async()=>{const directory=await mkdtemp(join(tmpdir(),'herd-runner-'));try{
 await writeFile(join(directory,'snapshot.json'),JSON.stringify({tick:{boundary:900000,status:'dry-run only'}}));
 let calls=0;const call=async()=>{calls++;throw Error('unexpected RPC')};
 assert.equal((await runReadOnlyRound({directory,call,now:900100})).status,'already processed');assert.equal(calls,0);
 await writeFile(join(directory,'round.lock'),'existing');assert.equal((await runReadOnlyRound({directory,call,now:1800000})).status,'locked');assert.equal(calls,0);
 }finally{await rm(directory,{recursive:true,force:true})}});
