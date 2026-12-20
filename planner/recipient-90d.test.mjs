import test from 'node:test';
import assert from 'node:assert/strict';
import {rankActive90dFixtures,rankRecipientFixtures} from './recipient-queue.mjs';
const day=86400000,asOf=120*day;
const swap=(id,time=asOf,venue='meteora',transactionId=id)=>({id,time,venue,transactionId,finalized:true,success:true});
const wallet=(id,swaps,extra={})=>({id,observedAt:asOf,balanceLamports:'10000000',screening:'clear',alreadyHolds:false,swaps,...extra});
const req=(wallets,excludedWallets=[])=>({network:'devnet',mode:'fixture-only',asOf,complete:true,minBalanceLamports:'1',wallets,excludedWallets});
test('90-day inclusive boundary, one supported successful trade; legacy 7-day policy unchanged',()=>{
 const wallets=[wallet('recent',[swap('r')]),wallet('older',[swap('o',asOf-80*day)]),wallet('boundary',[swap('b',asOf-90*day)]),wallet('expired',[swap('e',asOf-90*day-1)]),wallet('inactive',[])];
 const r=rankActive90dFixtures(req(wallets));
 assert.deepEqual(r.queue.map(x=>x.wallet),['recent','older','boundary']);assert.equal(r.eligibilityPolicy,'active-90d-v1');
 assert.equal(rankRecipientFixtures(req(wallets)).eligibleCount,0);
 assert.equal(r.liveWalletsVerified,false);assert.equal(r.transactionsSent,0);
});
test('multi-venue and duplicate legs in one transaction count once, not twice',()=>{
 const w=wallet('w',[swap('leg-a',asOf,'jupiter','tx1'),swap('leg-b',asOf,'meteora','tx1'),swap('leg-c',asOf,'unknown','tx1'),swap('leg-d',asOf-1,'raydium','tx2')]);
 const r=rankActive90dFixtures(req([w,w]));assert.equal(r.queue[0].swaps90d,2);
 assert.throws(()=>rankActive90dFixtures(req([{...w,swaps:[...w.swaps,swap('leg-e',asOf-1,'meteora','tx1')]}])),/Conflicting transaction/);
 assert.throws(()=>rankActive90dFixtures(req([wallet('w',[{...swap('a'),transactionId:undefined}])])),/transaction identity/);
});
test('failed, unfinalized, unsupported, excluded, held and unknown wallets are not made eligible',()=>{
 const list=[wallet('failed',[{...swap('f'),success:false}]),wallet('unfinalized',[{...swap('u'),finalized:false}]),wallet('unsupported',[swap('x',asOf,'unknown')]),wallet('excluded',[swap('e')]),wallet('held',[swap('h')],{alreadyHolds:true}),wallet('unknown',[swap('k')],{screening:'unknown'})];
 assert.equal(rankActive90dFixtures(req(list,['excluded'])).eligibleCount,0);
 assert.throws(()=>rankActive90dFixtures({...req(list),complete:false}),/incomplete/);
 assert.throws(()=>rankActive90dFixtures({...req(list),network:'mainnet'}),/Devnet/);
});
test('60,000 90-day synthetic wallets, deduped and ranked; no previous recipients',()=>{
 const wallets=Array.from({length:60000},(_,i)=>wallet('fixture-'+String(i).padStart(6,'0'),[swap('leg-a',asOf-(i%90)*day,'jupiter','tx-'+i),swap('leg-b',asOf-(i%90)*day,'meteora','tx-'+i)]));
 const r=rankActive90dFixtures(req([...wallets,wallets[100]],['fixture-000000']));
 assert.equal(r.uniqueWallets,60000);assert.equal(r.eligibleCount,59999);
 assert(r.queue.every(x=>x.swaps90d===1));assert.equal(new Set(r.queue.map(x=>x.wallet)).size,59999);
 assert.equal(r.transactionsSent,0);
});
