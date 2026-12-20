import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {PROGRAMS,inspectPumpTrade,observePumpSample,persistSample,makeReadRpc} from './pump-discovery.mjs';
const alphabet='123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';
const encode=(b)=>{let n=BigInt('0x'+b.toString('hex')),out='';while(n){out=alphabet[Number(n%58n)]+out;n/=58n}for(const c of b){if(c!==0)break;out='1'+out}return out};
const [pump,amm]=PROGRAMS,now=Date.now(),time=Math.floor(now/1000),wallet='A'.repeat(32),mint='B'.repeat(32),ata='C'.repeat(32),sol='So11111111111111111111111111111111111111112';
function make(program=pump,side='buy',signature='D'.repeat(64)){
 const entry={signature,slot:100,blockTime:time,err:null};
 const a=Array(8).fill('E'.repeat(32));
 if(program===pump){a[2]=mint;a[5]=ata;a[6]=wallet}else{a[1]=wallet;a[3]=mint;a[4]=sol;a[5]=ata}
 const b=Buffer.alloc(24);Buffer.from(side==='buy'?'66063d1201daebea':'33e685a4017f83ad','hex').copy(b);b.writeBigUInt64LE(10n,8);b.writeBigUInt64LE(1n,16);
 const record=n=>({accountIndex:1,owner:wallet,mint,uiTokenAmount:{amount:String(n)}});
 const tx={slot:entry.slot,blockTime:entry.blockTime,transaction:{signatures:[entry.signature],message:{accountKeys:[{pubkey:wallet,signer:true},{pubkey:ata,signer:false}],instructions:[{programId:program,accounts:a,data:encode(b)}]}},meta:{err:null,preTokenBalances:[record(side==='buy'?0:10)],postTokenBalances:[record(side==='buy'?10:0)]}};
 return {tx,entry,program};
}
test('known direct self-paid pump and pumpswap buys/sells observe actual owner token delta',()=>{for(const p of PROGRAMS)for(const side of ['buy','sell']){const f=make(p,side),r=inspectPumpTrade(f.tx,f.entry,p,now);assert.equal(r.side,side);assert.equal(r.wallet,wallet);assert.equal(r.baseDeltaRaw,side==='buy'?'10':'-10')}});
test('sponsored, unknown, failed, aliased, stale, unsupported and ambiguous trades rejected',()=>{for(const mutate of [f=>f.tx.transaction.message.accountKeys[0].signer=false,f=>f.tx.transaction.message.accountKeys[0].pubkey=mint,f=>f.tx.meta.err={},f=>f.tx.meta.postTokenBalances[0].owner=mint,f=>f.tx.meta.postTokenBalances[0].uiTokenAmount.amount='0',f=>f.tx.transaction.message.instructions.push(f.tx.transaction.message.instructions[0]),f=>f.tx.transaction.message.instructions[0].data='11111111',f=>f.tx.transaction.signatures[0]='F'.repeat(64)]){const f=make();mutate(f);assert.equal(inspectPumpTrade(f.tx,f.entry,pump,now),null)}const f=make(amm); f.tx.transaction.message.instructions[0].accounts[4]=mint;assert.equal(inspectPumpTrade(f.tx,f.entry,amm,now),null); const g=make();assert.equal(inspectPumpTrade(g.tx,g.entry,pump,now+91*86400000),null)});
test('bounded sample, replay and durable signature deduplication; conflicting records rollback',async()=>{const f=make(pump,'buy'),g=make(amm,'sell','F'.repeat(64));const txs=new Map([[f.entry.signature,f.tx],[g.entry.signature,g.tx]]);
 const call=async(m,args)=>{if(m==='getGenesisHash')return '5eykt4UsFv8P8NJdTREpY1vzqKqZKvdpKuc147dw2N9d';if(m==='getSlot')return 100;if(m==='getBlockTime')return time;if(m==='getSignaturesForAddress')return [args[0]===pump?f.entry:g.entry];if(m==='getTransaction')return txs.get(args[0]);throw Error('unexpected')};
 const s=await observePumpSample({call,limit:2,clock:()=>now});assert.equal(s.observations.length,2); assert.equal(s.eligibleRecipients,0);assert.equal(s.completeHistoryVerified,false);
 const dir=mkdtempSync(join(tmpdir(),'pump-test-'));try{const path=join(dir,'x.sqlite');assert.equal(persistSample(path,s).inserted,2);const replay=persistSample(path,s);assert.equal(replay.inserted,0);assert.equal(replay.uniqueObservedWallets90d,1); const bad=structuredClone(s);bad.observations[0].mint=ata;assert.throws(()=>persistSample(path,bad),/Conflicting/);assert.equal(persistSample(path,s).inserted,0)}finally{rmSync(dir,{recursive:true,force:true})}
});
test('RPC adapter refuses signing methods, devnet and redirects',async()=>{const url='https://api.mainnet-beta.solana.com'; const rpc=makeReadRpc(url,{fetchImpl:async()=>{throw Error('must not call')}});await assert.rejects(rpc('sendTransaction'),/Read-only/);assert.throws(()=>makeReadRpc('https://api.devnet.solana.com'),/host/);const errorRpc=makeReadRpc(url,{fetchImpl:async()=>({ok:true,redirected:true})});await assert.rejects(errorRpc('getSlot'),/Read-only mainnet RPC failed/)});
