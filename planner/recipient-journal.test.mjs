import test from 'node:test';import assert from 'node:assert/strict';
import {mkdtemp,rm,readFile,writeFile,unlink} from 'node:fs/promises';
import {tmpdir} from 'node:os';import {join} from 'node:path';
import {initializeRecipientJournal,readRecipientExclusions,reserveRecipientFixtureBatch} from './recipient-journal.mjs';
const scope={network:'devnet',mode:'fixture-only',campaign:'synthetic-herd'};
const batch=(batchId,wallets)=>({...scope,batchId,wallets});
const file='recipient-fixture-journal.json';
async function isolated(fn){const dir=await mkdtemp(join(tmpdir(),'herd-recipient-'));try{await fn(dir)}finally{await rm(dir,{recursive:true,force:true})}}
test('explicit journal init, durable reservation, restart readback and deterministic exact replay',()=>isolated(async dir=>{
 await initializeRecipientJournal(dir,scope);const res=await reserveRecipientFixtureBatch(dir,batch('one',['b','a']));
 assert.equal(res.replayed,false);assert.equal(res.transactionsSent,0);assert.deepEqual(res.wallets,['a','b']);
 const before=await readFile(join(dir,file),'utf8');
 const restarted=await readRecipientExclusions(dir,scope);assert.deepEqual(restarted.excludedWallets,['a','b']);
 assert.equal((await reserveRecipientFixtureBatch(dir,batch('one',['a','b']))).replayed,true);
 assert.equal(await readFile(join(dir,file),'utf8'),before);
 await assert.rejects(initializeRecipientJournal(dir,scope),/already exists/);
}));
test('overlap across batches, conflicting replay and duplicate in same batch leave state unchanged',()=>isolated(async dir=>{
 await initializeRecipientJournal(dir,scope);await reserveRecipientFixtureBatch(dir,batch('one',['a']));
 const before=await readFile(join(dir,file),'utf8');
 await assert.rejects(reserveRecipientFixtureBatch(dir,batch('two',['new','a'])),/already reserved/);
 await assert.rejects(reserveRecipientFixtureBatch(dir,batch('one',['new'])),/Conflicting/);
 await assert.rejects(reserveRecipientFixtureBatch(dir,batch('three',['c','c'])),/Duplicate/);
 assert.equal(await readFile(join(dir,file),'utf8'),before);
 await reserveRecipientFixtureBatch(dir,batch('two',['new']));assert.deepEqual((await readRecipientExclusions(dir,scope)).excludedWallets,['a','new']);
}));
test('concurrent requests cannot both reserve one wallet; stale locks halt rather than self-clear',()=>isolated(async dir=>{
 await initializeRecipientJournal(dir,scope);
 const results=await Promise.allSettled([reserveRecipientFixtureBatch(dir,batch('a',['same'])),reserveRecipientFixtureBatch(dir,batch('b',['same']))]);
 assert.equal(results.filter(x=>x.status==='fulfilled').length,1);
 assert.deepEqual((await readRecipientExclusions(dir,scope)).excludedWallets,['same']);
 await writeFile(join(dir,'recipient-fixture.lock'),'stale');
 await assert.rejects(reserveRecipientFixtureBatch(dir,batch('c',['other'])),{code:'EEXIST'});
 assert.equal(await readFile(join(dir,'recipient-fixture.lock'),'utf8'),'stale');
}));
test('missing, corrupted, wrong-campaign and wrong-network journal fail closed',()=>isolated(async dir=>{
 await assert.rejects(reserveRecipientFixtureBatch(dir,batch('a',['w'])),{code:'ENOENT'});
 await initializeRecipientJournal(dir,scope);
 await assert.rejects(reserveRecipientFixtureBatch(dir,{...batch('a',['w']),network:'mainnet-beta'}),/Devnet/);
 await assert.rejects(reserveRecipientFixtureBatch(dir,{...batch('a',['w']),campaign:'other'}),/scope/);
 await reserveRecipientFixtureBatch(dir,batch('a',['w']));
 const state=JSON.parse(await readFile(join(dir,file),'utf8'));state.batches[0].wallets[0]='changed';
 await writeFile(join(dir,file),JSON.stringify(state));
 await assert.rejects(reserveRecipientFixtureBatch(dir,batch('b',['next'])),/record mismatch/);
 await unlink(join(dir,file));await assert.rejects(reserveRecipientFixtureBatch(dir,batch('b',['next'])),{code:'ENOENT'});
}));
test('reject oversized batches and stale temporary files without advancing state',()=>isolated(async dir=>{
 await initializeRecipientJournal(dir,scope);
 const before=await readFile(join(dir,file),'utf8');
 await assert.rejects(reserveRecipientFixtureBatch(dir,batch('big',Array.from({length:31},(_,i)=>'wallet-'+i))),/Invalid reservation batch/);
 await writeFile(join(dir,file+'.tmp'),'stale');
 await assert.rejects(reserveRecipientFixtureBatch(dir,batch('a',['other'])),{code:'EEXIST'});
 assert.equal(await readFile(join(dir,file),'utf8'),before);
}));

test('queue refresh across journal reopen excludes reserved batches and admits newly observed traders',()=>isolated(async dir=>{
 const {rankRecipientFixtures}=await import('./recipient-queue.mjs');
 const asOf=20*86400000;
 const wallet=id=>({id,observedAt:asOf,screening:'clear',alreadyHolds:false,balanceLamports:'20000000',
  swaps:Array.from({length:5},(_,i)=>({id:id+'-s'+i,venue:'meteora',time:asOf-i*1000,finalized:true,success:true}))});
 const candidates=Array.from({length:80},(_,i)=>wallet('w-'+String(i).padStart(3,'0')));
 const queue=async rows=>rankRecipientFixtures({network:'devnet',mode:'fixture-only',asOf,complete:true,minBalanceLamports:'10000000',wallets:rows,excludedWallets:(await readRecipientExclusions(dir,scope)).excludedWallets}).queue.map(x=>x.wallet);
 await initializeRecipientJournal(dir,scope);
 const first=(await queue(candidates)).slice(0,30);await reserveRecipientFixtureBatch(dir,batch('first',first));
 const next=await queue([...candidates,wallet('new-trader')]);assert.equal(next.length,51);assert.ok(next.includes('new-trader'));
 assert.ok(first.every(x=>!next.includes(x)));
 await reserveRecipientFixtureBatch(dir,batch('second',next.slice(0,30)));
 assert.equal((await queue([...candidates,wallet('new-trader')])).length,21);
 assert.equal((await readRecipientExclusions(dir,scope)).excludedWallets.length,60);
}));
