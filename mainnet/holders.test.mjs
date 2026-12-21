import test from 'node:test';
import assert from 'node:assert/strict';
import {Keypair,PublicKey} from '@solana/web3.js';
import {aggregateHolders,updateLots,weightsAt,allocate,rankFor,INTERVAL} from './holders.mjs';

const w=()=>Keypair.generate().publicKey.toBase58();
const empty=()=>({wallets:new Map(),lots:[],credits:new Map()});
const MIN=60000;

test('ranks follow analytics.mjs: nothing before 15 minutes, x4 from 24 hours',()=>{
 assert.equal(rankFor(14*MIN),null);
 assert.equal(rankFor(15*MIN)[1],100);
 assert.equal(rankFor(60*MIN)[1],150);
 assert.equal(rankFor(1440*MIN)[1],400);
 assert.equal(rankFor(10*1440*MIN)[2],'Herd Leader');
});

test('pools and program accounts are not holders; excluded wallets are dropped; accounts add up per owner',()=>{
 const a=w(),b=w(),pda=PublicKey.findProgramAddressSync([Buffer.from('pool')],new PublicKey('dbcij3LWUppWqq96dh6gJWwBifmcGfLSB5D4DuSMaqN'))[0].toBase58();
 const m=aggregateHolders([{owner:a,amount:5n},{owner:a,amount:7n},{owner:b,amount:3n},{owner:pda,amount:1000n},{owner:w(),amount:0n}],new Set([b]));
 assert.deepEqual([...m],[[a,12n]]);
});

test('buys become lots, sells take the oldest lots first, airdropped tokens never earn',()=>{
 const a=w(),t0=0;
 let s=updateLots(empty(),new Map([[a,100n]]),t0);
 s=updateLots(s,new Map([[a,150n]]),t0+INTERVAL);
 assert.deepEqual(s.lots.map(l=>[l.time,l.amount]),[[0,100n],[INTERVAL,50n]]);
 s=updateLots(s,new Map([[a,120n]]),t0+2*INTERVAL);
 assert.deepEqual(s.lots.map(l=>[l.time,l.amount]),[[0,70n],[INTERVAL,50n]]);
 // airdrop of 40 recorded as a credit, then seen in the snapshot
 s.credits.set(a,40n);
 s=updateLots(s,new Map([[a,160n]]),t0+3*INTERVAL);
 assert.equal(s.lots.reduce((n,l)=>n+l.amount,0n),120n);
 assert.equal(s.wallets.get(a).unweighted,40n);
 assert.equal(s.credits.size,0);
 // selling 50: the 40 airdropped go first, then 10 from the oldest lot
 s=updateLots(s,new Map([[a,110n]]),t0+4*INTERVAL);
 assert.deepEqual(s.lots.map(l=>[l.time,l.amount]),[[0,60n],[INTERVAL,50n]]);
 assert.equal(s.wallets.get(a).unweighted,0n);
 // selling everything clears the wallet
 s=updateLots(s,new Map(),t0+5*INTERVAL);
 assert.equal(s.lots.length,0);assert.equal(s.wallets.size,0);
});

test('weights use each lot age; shares assign every lamport; bigger and older holders get more',()=>{
 const a=w(),b=w(),c=w();
 const lots=[{wallet:a,time:0,amount:1000n},{wallet:b,time:0,amount:1000n},{wallet:b,time:0,amount:0n},{wallet:c,time:23*60*MIN,amount:1000n}];
 const now=24*60*MIN;
 const weights=weightsAt(lots,now);
 assert.equal(weights.get(a),400000n);assert.equal(weights.get(c),150000n);
 const {shares,assigned}=allocate(1_000_001n,weights);
 assert.equal(assigned,1_000_001n);
 assert.equal([...shares.values()].reduce((x,y)=>x+y,0n),1_000_001n);
 assert.ok(shares.get(a)>shares.get(c));
 assert.equal(shares.get(a),shares.get(b)+(shares.get(a)-shares.get(b)));
 assert.deepEqual(allocate(5n,new Map()),{shares:new Map(),assigned:0n});
});

test('a wallet that sells and rebuys starts again at the lowest rank',()=>{
 const a=w();
 let s=updateLots(empty(),new Map([[a,100n]]),0);
 s=updateLots(s,new Map(),96*INTERVAL);
 s=updateLots(s,new Map([[a,100n]]),97*INTERVAL);
 assert.equal(weightsAt(s.lots,98*INTERVAL).get(a),100n*100n);
});
