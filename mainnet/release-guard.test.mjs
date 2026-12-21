import test from 'node:test';import assert from 'node:assert/strict';
import {assertMainnetLiveClosed} from './release-guard.mjs';
import {Engine} from './engine.mjs';import {Chain,makeSigner} from './chain.mjs';
test('mainnet live path blocks before accessing RPC, a signer, state files or credentials',async()=>{
 const s={cluster:'mainnet',mainnet:true,signer:'file',executionKeypair:'/does/not/exist'};
 assert.throws(()=>assertMainnetLiveClosed(s,true),/Mainnet signing is disabled/);
 assert.throws(()=>new Engine(s,{dry:false}),/Mainnet signing is disabled/);
 await assert.rejects(Engine.open(s,{dry:false}),/Mainnet signing is disabled/);
 await assert.rejects(makeSigner(s),/Mainnet signing is disabled/);
 await assert.rejects(Chain.prototype.execute.call({s},null,null,'test',()=>{}),/Mainnet signing is disabled/);
});
test('read-only mainnet inspection and isolated test network remain permitted',()=>{
 assert.doesNotThrow(()=>assertMainnetLiveClosed({cluster:'mainnet'},false));
 assert.doesNotThrow(()=>assertMainnetLiveClosed({cluster:'localnet'},true));
});
test('receipt absence after expiry is not evidence of failure',async()=>{
 const calls=[],rpc=async(method)=>{calls.push(method);if(method==='getSignatureStatuses')return {value:[null]};if(method==='getBlockHeight')return 107;throw Error('unexpected RPC')};
 const outcome=await Chain.prototype.outcome.call({rpc},'test',100);
 assert.equal(outcome.status,'unknown');assert.deepEqual(calls,['getSignatureStatuses','getBlockHeight','getSignatureStatuses']);
});
test('finalized failure is terminal, finalized success is terminal',async()=>{
 for(const [err,expected] of [[null,'confirmed'],[{InstructionError:[0,'test']},'failed']]){
  const r=await Chain.prototype.outcome.call({rpc:async()=>({value:[{confirmationStatus:'finalized',err}]})},'test',100);
  assert.equal(r.status,expected);
 }
});
