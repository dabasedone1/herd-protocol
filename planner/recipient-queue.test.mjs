import test from 'node:test';import assert from 'node:assert/strict';
import {rankRecipientFixtures} from './recipient-queue.mjs';
const asOf=20*86400000;
const sample=(id,extra={})=>({id,observedAt:asOf,balanceLamports:'20000000',screening:'clear',alreadyHolds:false,swaps:Array.from({length:5},(_,i)=>({id:id+'-swap'+i,venue:'meteora',time:asOf-i*1000,finalized:true,success:true})),...extra});
const request=(wallets,excludedWallets=[])=>({network:'devnet',mode:'fixture-only',asOf,complete:true,minBalanceLamports:'10000000',wallets,excludedWallets});
test('eligible queue prioritizes recent confirmed trading and removes held/excluded/stale/unknown/no-balance wallets',()=>{
 const wallets=[sample('clear'),sample('unknown',{screening:'unknown'}),sample('bot',{screening:'blocked'}),sample('held',{alreadyHolds:true}),sample('reserved'),sample('stale',{observedAt:asOf-3600001}),sample('no-sol',{balanceLamports:'0'}),sample('inactive',{swaps:[]})];
 const r=rankRecipientFixtures(request(wallets,['reserved']));
 assert.deepEqual(r.queue.map(x=>x.wallet),['clear']);assert.equal(Object.values(r.rejected).reduce((a,b)=>a+b,0),7);assert.equal(r.transactionsSent,0);assert.equal(r.liveWalletsVerified,false);
});
test('deduplicates wallet rows and swap observations without inflating trade counts; rejects conflicts',()=>{
 const a=sample('a');const few={...a,swaps:a.swaps.slice(0,2)};
 assert.equal(rankRecipientFixtures(request([few,few])).eligibleCount,0);
 const r=rankRecipientFixtures(request([a,a,{...a,swaps:a.swaps.slice(2)}]));
 assert.equal(r.uniqueWallets,1);assert.equal(r.queue[0].swaps7d,5);
 assert.throws(()=>rankRecipientFixtures(request([a,{...a,balanceLamports:'2'}])),/Conflicting wallet/);
 assert.throws(()=>rankRecipientFixtures(request([a,{...a,swaps:[{...a.swaps[0],time:asOf-1}]}])),/Conflicting swap/);
});
test('ignores failed, unfinalized, unsupported and aged trades; recent activity has its own gate',()=>{
 for(const edit of [s=>s.success=false,s=>s.finalized=false,s=>s.venue='unknown',s=>s.time=asOf-7*86400000-1]){
  const a=sample('a');edit(a.swaps[0]);assert.equal(rankRecipientFixtures(request([a])).eligibleCount,0);
 }
 const stale=sample('stale');for(const s of stale.swaps)s.time=asOf-3*86400000;
 assert.equal(rankRecipientFixtures(request([stale])).eligibleCount,0);
});
test('deterministic rank, repeated reads and refreshed exclusions never repeat a reserved wallet in a queue',()=>{
 const a=sample('a'),b=sample('b'),c=sample('c');c.swaps.forEach(s=>s.time-=1000);
 const first=rankRecipientFixtures(request([b,c,a]));
 assert.deepEqual(first.queue.map(x=>x.wallet),['a','b','c']);
 assert.deepEqual(first,rankRecipientFixtures(request([c,a,b])));
 assert.deepEqual(rankRecipientFixtures(request([a,b,c,sample('d')],['a','b'])).queue.map(x=>x.wallet),['d','c']);
});
test('fail closed for wrong network, incomplete snapshot, negative/overflow amounts and future activity',()=>{
 const r=request([sample('a')]);
 for(const edit of [x=>x.network='mainnet-beta',x=>x.complete=false,x=>x.wallets[0].balanceLamports='-1',x=>x.wallets[0].balanceLamports='18446744073709551616',x=>x.wallets[0].swaps[0].time=asOf+1]){
  const f=structuredClone(r);edit(f);assert.throws(()=>rankRecipientFixtures(f));
 }
});
test('100,000 synthetic wallet stress test, 500,000 distinct swap observations and 49,998 eligible candidates',()=>{
 const wallets=Array.from({length:100000},(_,i)=>sample('fixture-'+String(i).padStart(6,'0'),{screening:i%2?'blocked':'clear'}));
 const excluded=['fixture-000000','fixture-000002'];
 // Duplicate a full source row without accidentally creating another recipient.
 wallets.push(wallets[4]);
 const r=rankRecipientFixtures(request(wallets,excluded));
 assert.equal(r.uniqueWallets,100000);assert.equal(r.eligibleCount,49998);
 assert.equal(r.queue[0].wallet,'fixture-000004');assert.equal(new Set(r.queue.map(x=>x.wallet)).size,49998);
 assert.equal(r.rejected.screening,50000);assert.equal(r.rejected.previousOrExcluded,2);
 assert.equal(r.transactionsSent,0);
});
