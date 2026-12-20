import test from 'node:test';import assert from 'node:assert/strict';
import {createDevnetReadRpc} from './read-only-rpc.mjs';
const url='https://api.devnet.solana.com',helius='https://devnet.helius-rpc.com/?api-key=test-placeholder';
const result=(id,raw)=>new Response('{"jsonrpc":"2.0","id":'+id+',"result":'+raw+'}',{status:200});
test('adapter exact response IDs, no redirects and lossless numeric lamports',async()=>{
 let calls=0;const rpc=createDevnetReadRpc({url,fetchImpl:async(endpoint,opts)=>{
  assert.equal(endpoint,url+'/');assert.equal(opts.method,'POST');assert.equal(opts.redirect,'error');assert.ok(opts.signal instanceof AbortSignal);
  const body=JSON.parse(opts.body);assert.equal(body.id,++calls);assert.equal(body.method,'getTransaction');assert.equal(body.jsonrpc,'2.0');
  return result(body.id,'{"safe":9007199254740991,"u64":18446744073709551615,"ambiguous":9007199254740991.1,"ui":0.5,"fraction":1.0}');
 }});
 const expected={safe:9007199254740991,u64:'18446744073709551615',ambiguous:'9007199254740991.1',ui:0.5,fraction:'1.0'};
 assert.deepEqual(await rpc('getTransaction',[]),expected);assert.deepEqual(await rpc('getTransaction',[]),expected);
});
test('rejects insecure/mainnet/credentialed endpoints and nonread methods before transport',async()=>{
 let calls=0;const fetchImpl=async()=>{calls++;throw Error('unexpected')};
 for(const bad of ['http://api.devnet.solana.com','https://mainnet.helius-rpc.com/?api-key=test','https://devnet.helius-rpc.com.example.com','https://a:b@api.devnet.solana.com','https://devnet.helius-rpc.com/?api-key=','https://api.devnet.solana.com:444','https://api.devnet.solana.com/other','https://api.devnet.solana.com/?api-key=anything']){
  assert.throws(()=>createDevnetReadRpc({url:bad,fetchImpl}),/devnet RPC|Helius devnet|public devnet/);
 }
 const rpc=createDevnetReadRpc({url:helius,fetchImpl});
 for(const method of ['sendTransaction','requestAirdrop','simulateTransaction','getLatestBlockhash'])await assert.rejects(rpc(method,[]),/Read-only/);
 assert.equal(calls,0);
});
test('HTTP failures, redirect, wrong IDs, invalid JSON, RPC errors and oversized bodies are sanitized and never retried',async()=>{
 const cases=[
  [()=>{throw Error(helius)},'transport'],
  [()=>new Response('denied',{status:429}),'HTTP'],
  [()=>({ok:true,redirected:true}),'HTTP'],
  [()=>result(2,'null'),'JSON-RPC envelope'],
  [()=>new Response('invalid'),'JSON-RPC envelope'],
  [()=>new Response('{"jsonrpc":"2.0","id":1,"error":{"message":"test-placeholder"}}'),'JSON-RPC envelope'],
  [()=>new Response('x'.repeat(129)),'response size or encoding'],
  [()=>new Response('x',{headers:{'content-length':'500'}}),'response size or encoding']
 ];
 for(const [respond,stage] of cases){let calls=0;const rpc=createDevnetReadRpc({url:helius,maxBytes:128,fetchImpl:async()=>{calls++;return respond()}});await assert.rejects(rpc('getSlot',[]),e=>e.message.includes(stage)&&!e.message.includes('test-placeholder')&&e.message.endsWith('no retry performed'));assert.equal(calls,1)}
});
test('concurrent calls and exhausted request budget fail before another transport',async()=>{
 let release,calls=0;const pending=new Promise(r=>{release=r});
 const rpc=createDevnetReadRpc({url,maxCalls:1,fetchImpl:async()=>{calls++;await pending;return result(1,'123')}});
 const first=rpc('getSlot',[]);await assert.rejects(rpc('getSlot',[]),/Concurrent/);release();assert.equal(await first,123);await assert.rejects(rpc('getSlot',[]),/budget exhausted/);assert.equal(calls,1);
});
