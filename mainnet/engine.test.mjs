// Engine accounting against a fake chain: every lamport claimed must end up in
// exactly one place, failures put money back, and a crash never pays twice.
import test from 'node:test';
import assert from 'node:assert/strict';
import {Keypair,Transaction} from '@solana/web3.js';
import {Engine} from './engine.mjs';
import {Store} from './store.mjs';
import {INTERVAL} from './holders.mjs';

const SOL=1_000_000_000n,RENT=2039280n,FEE=5000n;
const T0=Date.UTC(2027,0,5,12,0,0);
const addr=()=>Keypair.generate().publicKey.toBase58();

function fakeTx(fx){const t=new Transaction();t._fake=fx;return t}

// Reads the SOL and HERD that the engine's own transactions move.
function effectsOf(tx){
 if(tx._fake)return {sol:tx._fake.sol,herd:tx._fake.herd??0n,moves:[]};
 let sol=0n,herd=0n;const moves=[];
 for(const ix of tx.instructions){
  const d=Buffer.from(ix.data),program=String(ix.programId);
  if(program==='11111111111111111111111111111111'&&d.readUInt32LE(0)===2){const n=d.readBigUInt64LE(4);sol-=n;moves.push({sol:n,to:String(ix.keys[1].pubkey)})}
  else if(program==='ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL')sol-=RENT;
  else if(program==='TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA'&&d[0]===12){const n=d.readBigUInt64LE(1);herd-=n;moves.push({herd:n,ataOwner:tx._owners?.shift()})}
 }
 return {sol,herd,moves};
}

class FakeChain{
 constructor(world){this.w=world;this.n=0;this.fx=new Map();this.outcomes=new Map();this.next=[];this.connection={getAccountInfo:async()=>({})};this.sent=[]}
 async checkCluster(){}
 async budget(){}
 async balance(){return this.w.balance}
 async rentExempt(){return RENT}
 async accounts(list){return list.map(()=>({owner:'11111111111111111111111111111111',lamports:1}))}
 async tokenHolders(){return [...this.w.holders].map(([owner,amount])=>({owner,amount}))}
 land(sig,tx){
  const e=effectsOf(tx);
  this.w.balance+=e.sol-FEE;
  for(const m of e.moves){if(m.sol)this.w.paid.set(m.to,(this.w.paid.get(m.to)??0n)+m.sol)}
  if(tx._fake?.onLand)tx._fake.onLand();
  if(tx._airdrop)for(const [w,a] of tx._airdrop)this.w.holders.set(w,(this.w.holders.get(w)??0n)+a);
  this.fx.set(sig,{fee:FEE,solDelta:e.sol-FEE,tokenDelta:e.herd});
  this.outcomes.set(sig,{status:'confirmed'});
 }
 async execute(tx,signer,label,onSigned){
  const sig='sig'+(++this.n);onSigned(sig,1000);this.sent.push(label);
  const mode=this.next.shift()??'confirm';
  if(mode==='fail'){this.outcomes.set(sig,{status:'failed',error:'test'});return {status:'failed',signature:sig,error:'test'}}
  if(mode==='crash-landed'){this.land(sig,tx);throw Error('connection lost after sending')}
  if(mode==='crash-lost'){this.outcomes.set(sig,{status:'expired'});throw Error('connection lost after sending')}
  this.land(sig,tx);return {status:'confirmed',signature:sig};
 }
 async outcome(sig){return this.outcomes.get(sig)}
 async effects(sig){return this.fx.get(sig)}
}

class FakeMarket{
 constructor(world){this.w=world;this.graduated=false}
 async load(){return this}
 async claimTransactions(min){
  const total=this.w.unclaimed;
  const transactions=total>0n&&total>=min?[{kind:'claim-curve',estimate:total,tx:fakeTx({sol:total,onLand:()=>{this.w.unclaimed=0n}})}]:[];
  return {unclaimed:{curve:total,pool:0n,total},transactions};
 }
 async buyback(lamports){const herd=lamports;return {venue:'curve',expected:herd,minimum:herd,tx:fakeTx({sol:-lamports,herd})}}
}

function setup({balance=SOL/10n,holders=[],airdropList=[]}={}){
 const execution=addr(),mint=addr();
 const world={balance,unclaimed:0n,holders:new Map(holders),paid:new Map()};
 const s={cluster:'localnet',mint,dbcConfig:addr(),execution,excluded:new Set([execution]),airdropList,launchTime:null,discoveryDb:null,
  minClaim:SOL/100n,rewardMin:SOL/1000n,feeFloat:SOL/20n,maxRoundOutflow:25n*SOL,rewardBatch:18,airdropBatch:6,airdropMin:SOL/20n,airdropWallets:10,buybackSlippageBps:300};
 const chain=new FakeChain(world),market=new FakeMarket(world),store=new Store(':memory:');
 const engine=new Engine(s,{store,chain,market,signer:{publicKey:execution},dry:false,log:()=>{}});
 // The engine builds real airdrop transactions; tell the fake chain who receives HERD.
 const origSend=engine.send.bind(engine);
 engine.send=(kind,tx,r,label)=>{if(kind==='airdrop')tx._airdrop=r.entries.map(e=>[e.wallet,e.amount]);return origSend(kind,tx,r,label)};
 return {engine,world,store,chain,s};
}

test('a claim is split 120/144, holders are paid by size and rank, the airdrop pot buys and airdrops', async () => {
 const a=addr(),b=addr(),c=addr();
 const {engine,world,store}=setup({holders:[[a,1_000_000n*1_000_000n],[b,3_000_000n*1_000_000n]],airdropList:[c]});
 world.unclaimed=264_000_000n;

 const r1=await engine.round(T0);
 assert.equal(store.pot('claimed'),264_000_000n);
 assert.equal(r1.earningHolders,0,'nobody has held 15 minutes yet');
 assert.equal(store.pot('reward'),144_000_000n,'144/264 waits in the reward pot');
 assert.equal(store.pot('buyback'),120_000_000n-RENT,'120/264 bought HERD, keeping rent for one new token account');
 assert.equal(store.pot('rent'),RENT);
 assert.equal(store.pot('airdrop'),0n);
 assert.equal(world.holders.get(c),10_000_000n,'newcomer received exactly 10 HERD');
 assert.ok(store.pot('inventory')>0n,'surplus inventory remains for later recipients');
 assert.ok(store.delivered(c));

 const r2=await engine.round(T0+INTERVAL);
 assert.equal(r2.earningHolders,2,'the airdropped wallet does not earn');
 assert.equal(world.paid.get(a),36_000_000n);
 assert.equal(world.paid.get(b),108_000_000n);
 assert.equal(world.paid.get(c),undefined);
 assert.equal(store.pot('paid'),144_000_000n);
 assert.equal(store.owedTotal(),0n);
 assert.ok(store.checkLedger());

 const r3=await engine.round(T0+INTERVAL);
 assert.equal(r3.skipped,true,'the same quarter hour never runs twice');
});

test('a failed payment puts the money back and the next round pays it', async () => {
 const a=addr();
 const {engine,world,store,chain}=setup({holders:[[a,5n*1_000_000n]]});
 world.unclaimed=264_000_000n;
 await engine.round(T0); // claim; too new to earn
 chain.next.push('fail');
 await engine.round(T0+INTERVAL);
 assert.equal(world.paid.get(a),undefined);
 assert.equal(store.owed().get(a),144_000_000n,'owed again after the failure');
 assert.ok(store.checkLedger());
 await engine.round(T0+2*INTERVAL);
 assert.equal(world.paid.get(a),144_000_000n);
 assert.equal(store.owedTotal(),0n);
 assert.ok(store.checkLedger());
});

test('a crash after a payment landed: recovery records it once and never pays again', async () => {
 const a=addr();
 const {engine,world,store,chain}=setup({holders:[[a,5n*1_000_000n]]});
 world.unclaimed=264_000_000n;
 await engine.round(T0);
 chain.next.push('crash-landed');
 await assert.rejects(engine.round(T0+INTERVAL),/connection lost/);
 assert.equal(world.paid.get(a),144_000_000n,'the payment landed on chain');
 assert.equal(store.journalOpen().length,1,'and is still open in the journal');
 assert.ok(store.checkLedger(),'held as in flight, not lost');
 await engine.round(T0+2*INTERVAL);
 assert.equal(store.journalOpen().length,0);
 assert.equal(world.paid.get(a),144_000_000n,'paid exactly once');
 assert.equal(store.pot('paid'),144_000_000n);
 assert.equal(store.owedTotal(),0n);
 assert.ok(store.checkLedger());
});

test('a crash where the payment never landed: recovery puts it back and pays it once', async () => {
 const a=addr();
 const {engine,world,store,chain}=setup({holders:[[a,5n*1_000_000n]]});
 world.unclaimed=264_000_000n;
 await engine.round(T0);
 chain.next.push('crash-lost');
 await assert.rejects(engine.round(T0+INTERVAL),/connection lost/);
 assert.equal(world.paid.get(a),undefined);
 await engine.round(T0+2*INTERVAL);
 assert.equal(world.paid.get(a),144_000_000n);
 assert.equal(store.owedTotal(),0n);
 assert.ok(store.checkLedger());
});

test('if the wallet holds less than the engine owes, it stops and stays stopped', async () => {
 const a=addr();
 const {engine,world,store,chain}=setup({holders:[[a,5n*1_000_000n]]});
 world.unclaimed=264_000_000n;
 await engine.round(T0);
 world.balance=1_000_000n; // someone moved SOL out of the execution wallet
 const sentBefore=chain.sent.length;
 const r=await engine.round(T0+INTERVAL);
 assert.match(r.halted,/owes/);
 const again=await engine.round(T0+2*INTERVAL);
 assert.match(again.halted,/owes/);
 assert.equal(chain.sent.length,sentBefore,'nothing sent while stopped');
 assert.equal(world.paid.get(a),undefined);
});

test('with no spare SOL for network fees, the engine waits (no claim, no stop) until topped up', async () => {
 const a=addr();
 const {engine,world,store,chain}=setup({balance:0n,holders:[[a,5n*1_000_000n]]});
 world.unclaimed=264_000_000n;
 const r1=await engine.round(T0);
 assert.equal(r1.waitingForFeeFloat,true);
 assert.equal(chain.sent.length,0,'nothing sent');
 assert.equal(store.pot('claimed'),0n);
 world.balance=SOL/1000n; // a little, but less than the 0.005 SOL reserve
 const r2=await engine.round(T0+INTERVAL);
 assert.equal(r2.waitingForFeeFloat,true);
 assert.equal(r2.halted,undefined);
 world.balance=SOL/10n; // owner tops up the float
 await engine.round(T0+2*INTERVAL);
 assert.equal(store.pot('claimed'),264_000_000n);
 assert.equal(world.paid.get(a),144_000_000n,'held 30 minutes, so paid as soon as fees were claimed');
 assert.ok(store.checkLedger());
});

test('excluded wallets earn nothing; dust holders stay owed until they reach the minimum', async () => {
 const a=addr(),big=addr();
 const {engine,world,store,s}=setup({holders:[[a,1n],[big,10_000_000n*1_000_000n]]});
 world.holders.set(s.execution,900_000_000n*1_000_000n); // the engine's own wallet holds HERD too
 world.unclaimed=264_000_000n;
 await engine.round(T0);
 const r=await engine.round(T0+INTERVAL);
 assert.equal(r.holders,2,'the execution wallet is not a holder');
 assert.equal(world.paid.get(s.execution),undefined);
 assert.equal(world.paid.get(a),undefined,'a dust holder is not paid yet');
 assert.ok((store.owed().get(a)??0n)<s.rewardMin);
 assert.equal(world.paid.get(big)+(store.owed().get(a)??0n),144_000_000n,'the whole pot went to real holders');
 assert.ok(store.checkLedger());
});


test('unknown outcome cannot release funds or close an open payment', async()=>{
 const a=addr(),{engine,world,store,chain}=setup({holders:[[a,5n*1_000_000n]]});
 world.unclaimed=264_000_000n;await engine.round(T0);
 chain.next.push('crash-lost');await assert.rejects(engine.round(T0+INTERVAL),/connection lost/);
 const j=store.journalOpen()[0];chain.outcomes.set(j.signature,{status:'unknown'});
 const before=chain.sent.length;
 await assert.rejects(engine.round(T0+2*INTERVAL),/Unresolved settlement/);
 assert.equal(chain.sent.length,before);assert.equal(store.journalOpen().length,1);
 assert.equal(store.owedTotal(),0n);assert.ok(store.checkLedger());
});
