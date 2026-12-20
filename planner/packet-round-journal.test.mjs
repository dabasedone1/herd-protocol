import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,rm,readFile,writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {planAirdrop} from '../airdrop-plan.mjs';
import {initializePacketRound,readPacketRound,appendPacketEvent} from './packet-round-journal.mjs';
const scope={network:'devnet',mode:'fixture-only',campaign:'fixture-herdtest',roundId:'fixture-round'};
const config=(overrides={})=>({...scope,asOf:100,expiresAt:900,
 openingInventory:'10000000',walletLamports:'1000',
 recipients:['fixture-a','fixture-b','fixture-c'],
 maxSwapInput:'500',maxSwapFee:'50',
 windows:[{start:0,end:2,bytes:1000,maxFee:'40',maxRent:'100'},
 {start:2,end:3,bytes:620,maxFee:'40',maxRent:'50'}],...overrides});
async function dir(t){const d=await mkdtemp(join(tmpdir(),'herd-packet-'));t.after(()=>rm(d,{recursive:true,force:true}));return d}
const begin=(name,operation,at)=>({type:'begin',eventId:'fixture-'+name,operation,at});
const receipt=(name,beginId,at,slot,overrides={})=>({type:'finalized',eventId:'fixture-'+name,beginId:'fixture-'+beginId,signature:'fixture-sig-'+name,at,slot,execution:'succeeded',swapInput:'0',fee:'10',rent:'0',tokenCredit:'0',tokenDebit:'0',transfers:[],...overrides});
const delivery=(name,beginId,at,slot,wallets,overrides={})=>receipt(name,beginId,at,slot,{tokenDebit:String(BigInt(wallets.length)*10000000n),rent:'20',transfers:wallets.map(wallet=>({wallet,tokenAmount:'10000000'})),...overrides});
const buy=receipt('buy','buy-start',120,10,{swapInput:'400',fee:'25',tokenCredit:'20000000'});
const add=(d,e)=>appendPacketEvent(d,scope,e);
test('restart after acquisition and each packet; buy once, deliver each recipient once, preserve unspent SOL',async t=>{
 const d=await dir(t);
 let s=await initializePacketRound(d,config());
 assert.equal(s.nextOperation,'buyback');assert.equal(s.reservedLamports,'780');
 const b=begin('buy-start','buyback',110);
 await add(d,b);
 assert.equal((await readPacketRound(d,scope)).status,'awaiting-finality-fixture');
 assert.equal((await add(d,b)).replayed,true);
 await assert.rejects(add(d,begin('another-buy','buyback',111)),/Blocked/);
 await add(d,buy);
 assert.equal((await readPacketRound(d,scope)).nextOperation,'delivery:0');
 const p0=begin('p0','delivery:0',130);await add(d,p0);
 await assert.rejects(add(d,begin('p1-too-early','delivery:1',131)),/Blocked/);
 const r0=delivery('d0','p0',140,11,['fixture-a','fixture-b']);await add(d,r0);
 s=await readPacketRound(d,scope);assert.equal(s.deliveredRecipients,2);assert.equal(s.nextOperation,'delivery:1');assert.equal(s.remainingInventoryRaw,'10000000');
 assert.equal((await add(d,r0)).replayed,true);
 await assert.rejects(add(d,{...r0,rent:'21'}),/Conflicting/);
 await assert.rejects(add(d,begin('rebuy','buyback',150)),/Blocked/);
 await add(d,begin('p1','delivery:1',150));s=await add(d,delivery('d1','p1',160,12,['fixture-c']));
 assert.equal(s.status,'settled-fixture-only');assert.equal(s.deliveredRecipients,3);
 assert.equal(s.boughtRaw,'20000000');assert.equal(s.remainingInventoryRaw,'0');
 assert.equal(s.spentLamports,'485');assert.equal(s.unspentLamports,'515');
 assert.equal(s.receiptCount,3);assert.equal(s.transactionsSent,0);assert.equal(s.retryAuthorized,false);
 await assert.rejects(add(d,begin('after','delivery:1',170)),/Blocked/);
 await assert.rejects(initializePacketRound(d,config()),/already exists/);
});
test('inventory-first only, no swap, delivery reservation includes every packet',async t=>{
 const d=await dir(t);const c=config({openingInventory:'30000000',maxSwapInput:'0',maxSwapFee:'0',walletLamports:'230'});
 const s=await initializePacketRound(d,c);assert.equal(s.nextOperation,'delivery:0');assert.equal(s.reservedLamports,'230');
 await assert.rejects(add(d,begin('buy','buyback',110)),/Blocked/);
 for(const bad of [config({openingInventory:'30000000'}),config({walletLamports:'779'}),{...c,walletLamports:'229'}]){
  await assert.rejects(initializePacketRound(await dir(t),bad),/shortfall|exceeds/);
 }
});
test('reject oversized, incomplete, duplicate and out-of-order windows before any reservation',async t=>{
 for(const bad of [
  config({recipients:['fixture-a','fixture-a','fixture-c']}),
  config({windows:[{start:0,end:3,bytes:1233,maxFee:'50',maxRent:'50'}]}),
  config({windows:[{start:1,end:3,bytes:1232,maxFee:'50',maxRent:'50'}]}),
  config({windows:[{start:0,end:2,bytes:1232,maxFee:'50',maxRent:'50'}]}),
  config({network:'mainnet'}), config({mode:'live'})
 ])await assert.rejects(initializePacketRound(await dir(t),bad));
});
test('uncertain or failed operation halts on restart without releasing reservation or retrying',async t=>{
 for(const failed of [false,true]){
  const d=await dir(t);await initializePacketRound(d,config());await add(d,begin('buy-start','buyback',110));
  if(failed)await add(d,receipt('failed','buy-start',130,10,{execution:'failed'}));
  else await add(d,{type:'uncertain',eventId:'fixture-timeout',at:130,beginId:'fixture-buy-start'});
  const s=await readPacketRound(d,scope);
  assert.equal(s.status,'halted-review-required');assert.equal(s.nextOperation,null);assert.equal(s.reservedRecipientCount,3);assert.equal(s.reservedLamports,'780');assert.equal(s.transactionsSent,0);
  await assert.rejects(add(d,begin('try-again','buyback',140)),/Halted/);
  await assert.rejects(add(d,{...buy,at:150}),/Halted/);
 }
});
test('reject bad amount, altered destinations, reused signatures, slot regression and fee/rent overrun',async t=>{
 const d=await dir(t);await initializePacketRound(d,config());await add(d,begin('buy-start','buyback',110));
 await assert.rejects(add(d,{...buy,tokenCredit:'19999999'}),/shortfall/);
 await add(d,buy);await add(d,begin('p0','delivery:0',130));
 const good=delivery('d0','p0',140,11,['fixture-a','fixture-b']);
 for(const bad of [{...good,slot:10},{...good,signature:buy.signature},{...good,fee:'41'},{...good,rent:'101'},{...good,tokenDebit:'19999999'},{...good,transfers:[good.transfers[0],{wallet:'fixture-c',tokenAmount:'10000000'}]}])await assert.rejects(add(d,bad));
 assert.equal((await readPacketRound(d,scope)).status,'awaiting-finality-fixture');
 await add(d,good);
});
test('expiry blocks only new operations; late finalized evidence is still recognized',async t=>{
 const d=await dir(t);await initializePacketRound(d,config());
 await add(d,begin('buy-start','buyback',110));
 assert.equal((await readPacketRound(d,scope,{asOf:950})).status,'awaiting-finality-fixture');
 await add(d,{...buy,at:950});
 assert.equal((await readPacketRound(d,scope,{asOf:950})).status,'expired-review-required');
 await assert.rejects(add(d,begin('late','delivery:0',950)),/expired/);
});
test('concurrent begins exclude each other; checksum corruption fails closed',async t=>{
 const d=await dir(t);await initializePacketRound(d,config());
 const rs=await Promise.allSettled([add(d,begin('a','buyback',110)),add(d,begin('b','buyback',110))]);
 assert.equal(rs.filter(x=>x.status==='fulfilled').length,1);
 const path=join(d,'packet-round-fixture.json'),state=JSON.parse(await readFile(path,'utf8'));
 state.events[0].event.at=111;await writeFile(path,JSON.stringify(state));
 await assert.rejects(readPacketRound(d,scope),/Invalid packet event journal/);
});
test('5000 recipients, ordered independent packet reserves; no 5001st wallet',async t=>{
 const count=5000,recipients=Array.from({length:count},(_,i)=>'fixture-wallet-'+i);
 const windows=Array.from({length:500},(_,i)=>({start:i*10,end:i*10+10,bytes:1200,maxFee:'20',maxRent:'80'}));
 const c=config({recipients,windows,openingInventory:'50000000000',walletLamports:'50000',maxSwapInput:'0',maxSwapFee:'0'});
 const d=await dir(t),s=await initializePacketRound(d,c);
 assert.equal(s.packetCount,500);assert.equal(s.reservedRecipientCount,5000);assert.equal(s.reservedLamports,'50000');
 await assert.rejects(initializePacketRound(await dir(t),{...c,recipients:[...recipients,'fixture-extra']}),/recipients/);
});

test('adaptive prefix and frozen windows preserve identical shortfall and delivery reserve',async t=>{
 const pending=Array.from({length:20},(_,i)=>'fixture-candidate-'+i);
 const cost=n=>BigInt(n)*100n+BigInt(Math.ceil(n/3))*20n;
 const preview=await planAirdrop({pending,decimals:6,availableRaw:20000000n,walletLamports:1170n,estimateReserve:(keys,swap)=>cost(keys.length)+(swap?30n:0n),quoteExactOut:async raw=>({outRaw:raw,maxInLamports:raw/100000n})});
 assert.equal(preview.recipients.length,6);
 const windows=Array.from({length:Math.ceil(preview.recipients.length/3)},(_,i)=>{
  const start=i*3,end=Math.min(start+3,preview.recipients.length);
  return {start,end,bytes:1000,maxFee:'20',maxRent:String((end-start)*100)};
 });
 const d=await dir(t),s=await initializePacketRound(d,config({recipients:preview.recipients,openingInventory:'20000000',walletLamports:'1170',windows,maxSwapInput:String(preview.maxSwapLamports),maxSwapFee:'30'}));
 assert.equal(s.reservedRecipientCount,preview.recipients.length);
 assert.equal(s.reservedLamports,String(preview.maxSwapLamports+preview.deliveryAndFeeReserve));
 assert.equal(s.nextOperation,'buyback');assert.equal(preview.deferredCount,14);
});
