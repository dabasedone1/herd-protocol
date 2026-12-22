import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync,statSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {initializeDiscoveryIndex,ingestDiscoveryFixture,readDiscoveryRanking,previewDiscoveryFixtureBatch,deriveDiscoveryIndexCheckpoint,ingestCheckpointBoundDiscoveryFixture} from './discovery-index.mjs';
import {DAY} from './trader-discovery.mjs';
import {DatabaseSync} from 'node:sqlite';
const asOf=120*DAY;
const setup=(t,ids=['a','b'])=>{
 const dir=mkdtempSync(join(tmpdir(),'herd-discovery-'));t.after(()=>rmSync(dir,{recursive:true,force:true}));
 const path=join(dir,'observation.sqlite'),config={network:'devnet',mode:'fixture-only',sources:ids.map(id=>({id,watermark:0}))};
 initializeDiscoveryIndex(path,config);return {path,config};
};
const wallet=i=>'fixture-wallet-'+String(i).padStart(6,'0');
const obs=(i,slot,extra={})=>({signature:'fixture-tx-'+i,wallet:wallet(i),slot,time:asOf-(i%91)*DAY,order:i,...extra});
const window=(prior,watermark,observations,at=asOf)=>({priorWatermark:prior,proposedWatermark:watermark,asOf:at,observations});
test('durable database indexes 60,000 synthetic wallets and 120,000 source observations; budgeted batch caps at 5,000 after restart',async t=>{
 const {path,config}=setup(t);
 for(const id of ['a','b'])for(let k=0;k<12;k++){
  const rows=Array.from({length:5000},(_,j)=>obs(k*5000+j,k+1));
  const r=ingestDiscoveryFixture(path,config,id,window(k,k+1,rows));
  assert.equal(r.inserted,id==='a'?5000:0);
 }
 assert.equal(statSync(path).mode&0o777,0o600);
 const expectedCheckpoint=deriveDiscoveryIndexCheckpoint(path,config);
 assert.equal(expectedCheckpoint.tradeCount,60000);assert.equal(expectedCheckpoint.linkCount,120000);assert.equal(expectedCheckpoint.windowCount,24);
 const results=readDiscoveryRanking(path,config,{asOf,excludedWallets:[wallet(0)],expectedCheckpoint});
 assert.deepEqual(results.indexCheckpoint,expectedCheckpoint);
 assert.equal(results.uniqueWallets,60000);assert.equal(results.queue.length,59999);
 assert.equal(results.queue[0].wallet,wallet(91));
 assert(results.queue.every(r=>r.swaps90d===1));assert.equal(results.transactionsSent,0);
 assert.equal(results.eligibleRecipients,0);
 const screening=new Map(results.queue.map(({wallet})=>[wallet,{screening:'clear',alreadyHolds:false,observedAt:asOf,balanceLamports:1000n}]));
 const plan=await previewDiscoveryFixtureBatch(path,config,{asOf,excludedWallets:[wallet(0)],screening,minBalanceLamports:1n,availableRaw:50_000_000_000n,walletLamports:600000n,estimateReserve:p=>100n*BigInt(p.length),quoteExactOut:()=>{throw Error('inventory suffices')}});
 assert.equal(plan.screenedFixtureCount,59999);assert.equal(plan.recipients.length,5000);assert.equal(plan.deficit,0n);assert.equal(plan.remainingLamports,100000n);assert.equal(plan.eligibleRecipients,0);assert.equal(plan.transactionsSent,0);
 assert.equal(readDiscoveryRanking(path,config,{asOf:asOf+1}).uniqueWallets,60000-Math.floor((59999-90)/91)-1);
});
test('atomic rollback on conflicting cross-source attribution, stale windows, replay and config mismatch',t=>{
 const {path,config}=setup(t);
 const a=window(0,1,[obs(1,1),obs(2,1)]);
 assert.equal(ingestDiscoveryFixture(path,config,'a',a).inserted,2);
 assert.equal(ingestDiscoveryFixture(path,config,'a',a).status,'already-indexed');
 assert.throws(()=>ingestDiscoveryFixture(path,config,'a',window(0,1,[obs(3,1)])),/Conflicting window replay/);
 const conflicting=window(0,1,[obs(0,1),obs(1,1,{wallet:'other'})]);
 assert.throws(()=>ingestDiscoveryFixture(path,config,'b',conflicting),/Conflicting transaction attribution/);
 assert.deepEqual(readDiscoveryRanking(path,config,{asOf}).checkpoints.map(s=>s.watermark),[1,0]);
 assert.equal(readDiscoveryRanking(path,config,{asOf}).uniqueWallets,2);
 assert.equal(ingestDiscoveryFixture(path,config,'b',a).inserted,0);
 assert.throws(()=>ingestDiscoveryFixture(path,config,'a',window(0,2,[obs(3,2)])),/Stale/);
 assert.throws(()=>ingestDiscoveryFixture(path,config,'a',window(1,2,[obs(3,2),obs(3,2)])),/Duplicate/);
 assert.throws(()=>readDiscoveryRanking(path,{...config,network:'mainnet'},{asOf}),/Devnet/);
 assert.throws(()=>readDiscoveryRanking(path,{...config,sources:[{id:'z',watermark:0}]},{asOf}),/configuration mismatch/);
 assert.throws(()=>readDiscoveryRanking(path,config,{asOf:asOf-1}),/precedes/);
 assert.equal(ingestDiscoveryFixture(path,config,'a',window(1,1,[])).status,'no-new-finalized-slot');
 assert.throws(()=>initializeDiscoveryIndex(path,config),/EEXIST/);
});
test('fresh screening, exclusion and exact inventory shortfall preserve SOL and shrink affordable prefix',async t=>{
 const {path,config}=setup(t,['a']);
 const rows=Array.from({length:12},(_,i)=>obs(i,1,{time:asOf}));
 ingestDiscoveryFixture(path,config,'a',window(0,1,rows));
 const screening=new Map(rows.map(r=>[r.wallet,{screening:'clear',alreadyHolds:false,observedAt:asOf,balanceLamports:1000n}]));
 screening.delete(wallet(6));
 screening.get(wallet(7)).screening='unknown';
 screening.get(wallet(8)).alreadyHolds=true;
 screening.get(wallet(9)).observedAt=asOf-3600001;
 screening.get(wallet(10)).balanceLamports=0n;
 const plan=await previewDiscoveryFixtureBatch(path,config,{asOf,excludedWallets:[wallet(11)],screening,minBalanceLamports:1n,availableRaw:10_000_000n,walletLamports:1000n,estimateReserve:(p,buy)=>100n*BigInt(p.length)+(buy?30n:0n),quoteExactOut:outRaw=>({outRaw,maxInLamports:outRaw/100_000n})});
 assert.equal(plan.screenedFixtureCount,6);assert.deepEqual(plan.recipients,Array.from({length:5},(_,i)=>wallet(i)));assert.equal(plan.deficit,40_000_000n);assert.equal(plan.maxSwapLamports,400n);assert.equal(plan.remainingLamports,70n);assert.equal(plan.transactionsSent,0);
 const empty=await previewDiscoveryFixtureBatch(path,config,{asOf,screening:new Map(),minBalanceLamports:1n,availableRaw:0n,walletLamports:0n,estimateReserve:()=>{throw Error('no recipients')},quoteExactOut:()=>{throw Error('no recipients')}});
 assert.equal(empty.status,'idle');
});

test('discovery audit pins full deduplicated rows, source links and monotonic window lineage, not merely counts or ranking',t=>{
 const {path,config}=setup(t);
 ingestDiscoveryFixture(path,config,'a',window(0,1,[obs(1,1),obs(2,1)]));
 ingestDiscoveryFixture(path,config,'b',window(0,1,[obs(1,1)]));
 const pin=deriveDiscoveryIndexCheckpoint(path,config),read=()=>readDiscoveryRanking(path,config,{asOf,expectedCheckpoint:pin});
 const ranking=read();assert.equal(pin.tradeCount,2);assert.equal(pin.linkCount,3);assert.equal(pin.windowCount,2);
 const db=new DatabaseSync(path);t.after(()=>db.close());
 // Position is not reflected by the ranking, but changes exact receipt
 // attribution; altering a source link also cannot preserve the pin.
 db.exec("UPDATE trades SET position=99 WHERE signature='fixture-tx-1'");
 assert.deepEqual(readDiscoveryRanking(path,config,{asOf}).queue,ranking.queue);
 assert.throws(read,/Independent discovery index checkpoint mismatch/);
 db.exec("UPDATE trades SET position=1 WHERE signature='fixture-tx-1'");
 assert.deepEqual(read(),ranking);
 db.exec("DELETE FROM trade_sources WHERE source_id='b'");
 assert.throws(read,/Independent discovery index checkpoint mismatch/);
 db.exec("INSERT INTO trade_sources VALUES('fixture-tx-1','b')");
 db.exec("DELETE FROM windows WHERE source_id='b'");
 assert.throws(read,/lineage incomplete/);
 db.exec("UPDATE sources SET watermark=0,observed_at=NULL WHERE id='b'");
 assert.throws(read,/source membership/);
});

test('checkpoint-bound writer rolls back wrong next and stale prior, accepts a separately built witness and exact restart replay',t=>{
 const first=setup(t),witness=setup(t),w=window(0,1,[obs(1,1),obs(2,1)]);
 const prior=deriveDiscoveryIndexCheckpoint(first.path,first.config);
 ingestDiscoveryFixture(witness.path,witness.config,'a',w);
 const next=deriveDiscoveryIndexCheckpoint(witness.path,witness.config);
 const commit=pins=>ingestCheckpointBoundDiscoveryFixture(first.path,first.config,'a',w,pins);
 assert.throws(()=>commit({prior,next:{...next,contentDigest:'0'.repeat(64)}}),/Independent discovery index checkpoint mismatch/);
 assert.deepEqual(deriveDiscoveryIndexCheckpoint(first.path,first.config),prior);
 const result=commit({prior,next});assert.equal(result.checkpointTransitionVerified,true);assert.equal(result.inserted,2);
 assert.deepEqual(deriveDiscoveryIndexCheckpoint(first.path,first.config),next);
 assert.throws(()=>commit({prior,next}),/Independent discovery index checkpoint mismatch/);
 assert.equal(commit({prior:next,next}).status,'already-indexed');
 assert.deepEqual(deriveDiscoveryIndexCheckpoint(first.path,first.config),next);
});
