import test from 'node:test';import assert from 'node:assert/strict';
import {mkdtemp,rm,readFile,writeFile,unlink} from 'node:fs/promises';
import {tmpdir} from 'node:os';import {join} from 'node:path';
import {initializeInventoryReservations,readInventoryReservations,reserveRankedInventoryFixtures} from './inventory-reservation-journal.mjs';
const s={network:'devnet',mode:'fixture-only',campaign:'fixture-herd'},now=20*86400000;
const opening={...s,openingId:'fixture-stock',openingAt:now,historyComplete:true,inventoryReconciled:true,inventoryAtomic:'50000000',airdropBudgetLamports:'25',spendCapLamports:'30',mintDecimals:6,maxBatchSize:2,minBalanceLamports:'10000000',excludedWallets:['fixture-excluded'],previousRecipients:['fixture-previous']};
function wallet(id,at,extra={}){return {id:'fixture-'+id,observedAt:at,balanceLamports:'20000000',screening:'clear',alreadyHolds:false,swaps:Array.from({length:5},(_,i)=>({id:'swap'+i,venue:'meteora',time:at-i*1000,finalized:true,success:true})),...extra}}
function request(planId,names,at=now){const wallets=names.map(x=>wallet(x,at));return {...s,planId:'fixture-'+planId,activity:{asOf:at,complete:true,wallets},quote:{issuedAt:at-1,expiresAt:at+1000,maxBatchFeeLamports:'3',costs:wallets.map(w=>({wallet:w.id,maxAdditionalLamports:'2'}))}}}
const file='inventory-reservation-fixture.json';
async function isolated(fn){const dir=await mkdtemp(join(tmpdir(),'herd-inventory-'));try{await fn(dir)}finally{await rm(dir,{recursive:true,force:true})}}
test('rank and reserve bounded inventory/SOL atomically; reopen and never reserve old wallets twice',()=>isolated(async dir=>{
 await initializeInventoryReservations(dir,opening);
 const first=request('one',['a','b','previous','excluded','inactive']);first.activity.wallets.at(-1).swaps=[];
 const r=await reserveRankedInventoryFixtures(dir,first);assert.deepEqual(r.batches.map(b=>b.wallets),[['fixture-a','fixture-b']]);assert.equal(r.remainingInventoryAtomic,'30000000');assert.equal(r.remainingAirdropBudgetLamports,'18');
 const second=request('two',['a','b','c','d','e','f'],now+1);const t=await reserveRankedInventoryFixtures(dir,second);
 assert.deepEqual(t.batches.map(b=>b.wallets),[['fixture-c','fixture-d'],['fixture-e']]);assert.equal(t.remainingInventoryAtomic,'0');assert.equal(t.remainingAirdropBudgetLamports,'6');assert.equal(t.newRecipients,5);assert.equal(t.transactionsSent,0);
 assert.equal((await readInventoryReservations(dir,s)).remainingInventoryAtomic,'0');const before=await readFile(join(dir,file),'utf8');assert.equal((await reserveRankedInventoryFixtures(dir,first)).replayed,true);assert.equal(await readFile(join(dir,file),'utf8'),before);assert.deepEqual((await reserveRankedInventoryFixtures(dir,request('three',['g'],now+2))).batches,[]);
}));
test('individual cost coverage, spending cap, duplicate candidates and lower batch cap are preserved',()=>isolated(async dir=>{
 await initializeInventoryReservations(dir,{...opening,spendCapLamports:'7'});const r=request('one',['a','b','c']);
 r.activity.wallets.push(r.activity.wallets[0]);r.quote.costs=r.quote.costs.filter(x=>x.wallet!=='fixture-a');
 const t=await reserveRankedInventoryFixtures(dir,r);assert.deepEqual(t.batches.map(b=>b.wallets),[['fixture-b','fixture-c']]);assert.equal(t.remainingSpendCapLamports,'0');assert.equal(t.remainingInventoryAtomic,'30000000');
}));
test('incomplete history, changed replay, expired quote, regressed timestamp, wrong scope or tampering fail closed',()=>isolated(async dir=>{
 await initializeInventoryReservations(dir,opening);const r=request('one',['a'],now+5);await reserveRankedInventoryFixtures(dir,r);const before=await readFile(join(dir,file),'utf8');
 const conflict=request('one',['b'],now+5);await assert.rejects(reserveRankedInventoryFixtures(dir,conflict),/Conflicting/);
 await assert.rejects(reserveRankedInventoryFixtures(dir,request('old',['b'])),/regressed/);
 const expired=request('expired',['b'],now+6);expired.quote.expiresAt=expired.activity.asOf;await assert.rejects(reserveRankedInventoryFixtures(dir,expired),/Expired/);
 const incomplete=request('inc',['b'],now+6);incomplete.activity.complete=false;await assert.rejects(reserveRankedInventoryFixtures(dir,incomplete));
 await assert.rejects(reserveRankedInventoryFixtures(dir,{...request('other',['b'],now+6),campaign:'fixture-other'}),/mismatch/);
 assert.equal(await readFile(join(dir,file),'utf8'),before);const state=JSON.parse(before);state.records[0].batches[0].wallets[0]='fixture-b';await writeFile(join(dir,file),JSON.stringify(state));await assert.rejects(readInventoryReservations(dir,s),/record mismatch/);
}));
test('concurrent attempts cannot both consume inventory and missing or stale journal stops',()=>isolated(async dir=>{
 await assert.rejects(reserveRankedInventoryFixtures(dir,request('one',['a'])),{code:'ENOENT'});await initializeInventoryReservations(dir,opening);
 const results=await Promise.allSettled([reserveRankedInventoryFixtures(dir,request('one',['a'])),reserveRankedInventoryFixtures(dir,request('two',['a']))]);assert.equal(results.filter(x=>x.status==='fulfilled').length,1);
 assert.equal((await readInventoryReservations(dir,s)).newRecipients,1);await writeFile(join(dir,'inventory-reservation-fixture.lock'),'stale');await assert.rejects(reserveRankedInventoryFixtures(dir,request('three',['b'])),{code:'EEXIST'});await unlink(join(dir,'inventory-reservation-fixture.lock'));await unlink(join(dir,file));await assert.rejects(reserveRankedInventoryFixtures(dir,request('three',['b'])),{code:'ENOENT'});
}));
test('50,000 active synthetic trader reservations survive a single atomic commit and reopen without extra consumption',()=>isolated(async dir=>{
 const n=50000,stock={...opening,inventoryAtomic:String(BigInt(n)*10000000n),airdropBudgetLamports:'1000000',spendCapLamports:'1000000',maxBatchSize:30};
 await initializeInventoryReservations(dir,stock);const r=request('large',Array.from({length:n},(_,i)=>'trader-'+i));
 const t=await reserveRankedInventoryFixtures(dir,r);assert.equal(t.newRecipients,n);assert.equal(t.batches.length,1667);assert.equal(t.remainingInventoryAtomic,'0');assert.equal(new Set(t.batches.flatMap(b=>b.wallets)).size,n);
 const restored=await readInventoryReservations(dir,s);assert.equal(restored.newRecipients,n);assert.equal(restored.remainingInventoryAtomic,'0');assert.equal(restored.transactionsSent,0);
}));
