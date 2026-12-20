import {test} from 'node:test';
import assert from 'node:assert/strict';
import {Keypair} from '@solana/web3.js';
import {runDevnetRehearsal,devnetReadOnlyRpc} from './devnet-rehearsal.mjs';
const env={HERD_SIGNER_MODE:'devnet-ephemeral-rehearsal',HERD_ENABLE_TRANSACTIONS:'false'},hash=Keypair.generate().publicKey.toBase58();
function rpc(overrides={}){const calls=[];return {calls,call:async m=>{calls.push(m);if(Object.hasOwn(overrides,m))return overrides[m];return {getGenesisHash:'EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG',getLatestBlockhash:{context:{slot:500},value:{blockhash:hash,lastValidBlockHeight:600}},getFeeForMessage:{context:{slot:500},value:5000},isBlockhashValid:{context:{slot:501},value:true}}[m]}}}
test('devnet sign-only proof checks signature and never returns signature or broadcasts',async()=>{const x=rpc();const r=await runDevnetRehearsal({call:x.call,env});assert.equal(r.signatureVerified,true);assert.equal(r.transactionsSent,0);assert.equal(r.productionKeyLoaded,false);assert.deepEqual(x.calls,['getGenesisHash','getLatestBlockhash','getFeeForMessage','isBlockhashValid']);assert.ok(!Object.hasOwn(r,'signature'))});
test('reject network, key secret, enabled transactions, fee cap, stale blockhash, and invalid signature',async()=>{
 for(const e of [{...env,HERD_ENABLE_TRANSACTIONS:'true'},{...env,HERD_EXECUTION_PRIVATE_KEY:'not-a-real-key'}])await assert.rejects(runDevnetRehearsal({env:e,call:rpc().call}));
 for(const changes of [{getGenesisHash:'mainnet'},{getFeeForMessage:{context:{slot:500},value:20000}},{isBlockhashValid:{context:{slot:501},value:false}}])await assert.rejects(runDevnetRehearsal({env,call:rpc(changes).call}));
 await assert.rejects(runDevnetRehearsal({env,call:rpc().call,signFixture:()=>{}}),/Signature mismatch/);
});
test('RPC guard refuses transport of transactions',async()=>{const call=devnetReadOnlyRpc(()=>{throw Error('network invoked')});await assert.rejects(call('sendTransaction'),/budget\/method/)});
test('sign-only attempt uses a durable reservation before fixture signing',async()=>{
 const {mkdtempSync,rmSync}=await import('node:fs'),{tmpdir}=await import('node:os'),{join}=await import('node:path');
 const {DatabaseSync}=await import('node:sqlite');
 const d=mkdtempSync(join(tmpdir(),'herd-sign-guard-'));const statePath=join(d,'attempts.sqlite');
 try{const r=await runDevnetRehearsal({env,call:rpc().call,statePath,signFixture:(tx,key)=>{const db=new DatabaseSync(statePath);try{assert.equal(db.prepare('SELECT status FROM attempts').get().status,'reserved-unknown')}finally{db.close()}tx.sign(key)}});
 assert.equal(r.durableReservationUsed,true);const db=new DatabaseSync(statePath);try{assert.equal(db.prepare('SELECT status FROM attempts').get().status,'verified-not-broadcast')}finally{db.close()}
 }finally{rmSync(d,{recursive:true,force:true})}
});
