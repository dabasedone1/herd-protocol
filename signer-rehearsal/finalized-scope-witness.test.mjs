import test from 'node:test';
import assert from 'node:assert/strict';
import {corroboratePrelaunchScope} from './finalized-scope-witness.mjs';
const A='123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';
function k(byte){let n=BigInt('0x'+Buffer.alloc(32,byte).toString('hex')),s='';while(n){s=A[Number(n%58n)]+s;n/=58n}return s}
const scope={network:'mainnet-beta',config:k(1),dbcPool:k(2),mint:k(3)};
const now=1800000000000,GENESIS='5eykt4UsFv8P8NJdTREpY1vzqKqZKvdpKuc147dw2N9d',DBC='dbcij3LWUppWqq96dh6gJWwBifmcGfLSB5D4DuSMaqN',TOKEN='TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA';
function fixture(modify=(result)=>result){
 const calls=[],mint=Buffer.alloc(82);mint.writeBigUInt64LE(1000000000000000n,36);mint[44]=6;mint[45]=1;
 const account=(data,owner)=>({data:[data.toString('base64'),'base64'],owner,executable:false,lamports:1});
 const fetcher=async(url,opt)=>{const req=JSON.parse(opt.body),host=new URL(url).hostname;calls.push([host,req.method,req.params]);assert.equal(opt.redirect,'error');
 let result;
 if(req.method==='getGenesisHash')result=GENESIS;
 if(req.method==='getSlot')result=1000;
 if(req.method==='getMultipleAccounts'){assert.deepEqual(req.params,[[scope.config,scope.dbcPool,scope.mint],{encoding:'base64',commitment:'finalized',minContextSlot:1000}]);result={context:{slot:1001},value:[account(Buffer.from('config'),DBC),account(Buffer.from('pool'),DBC),account(mint,TOKEN)]}}
 if(req.method==='getBlockTime')result=now/1000-5;
 return Response.json({jsonrpc:'2.0',id:1,result:modify(result,req.method,host)});
 };
 const run=(over={})=>corroboratePrelaunchScope({scope,transactionsEnabled:false,primaryUrl:'https://first.example.test',secondaryUrl:'https://second.example.test/?api-key=fixture',fetcher,clock:()=>now,...over});
 return {run,calls};
}
test('two finalized observations corroborate bytes without claiming mainnet authority or independent provider identity',async()=>{const {run,calls}=fixture();const r=await run();assert.equal(r.status,'prelaunch-public-bytes-corroborated');assert.equal(r.independentProviderVerified,false);assert.equal(r.structuralScopeVerified,false);assert.equal(r.signingAuthorized,false);assert.equal(r.productionSpendableLamports,'0');assert.equal(calls.length,8);assert.ok(!JSON.stringify(r).includes('fixture'));});
test('reject enabled transactions, missing scope, invalid key, same host before RPC',async()=>{const {run,calls}=fixture();assert.equal((await run({transactionsEnabled:true})).status,'witness-disabled-unsafe-mode');for(const o of [{scope:{}},{scope:{...scope,mint:'2'.repeat(32)}},{secondaryUrl:'https://first.example.test/other'},{secondaryUrl:'http://another.example.test'}])assert.equal((await run(o)).status,'witness-verification-blocked');assert.equal(calls.length,0)});
test('reject wrong genesis, lag, stale time, and incorrect owner',async()=>{for(const [method,change] of [['getGenesisHash',()=> 'devnet'],['getSlot',()=>800],['getBlockTime',()=>now/1000-500],['getMultipleAccounts',r=>{r.value[0].owner=TOKEN;return r}]]){
 const {run}=fixture((r,m,h)=>m===method&&h==='second.example.test'?change(r):r);assert.equal((await run()).status,'witness-verification-blocked')}});
test('reject differing pool bytes rather than combining generations',async()=>{const {run}=fixture((r,m,h)=>{if(m==='getMultipleAccounts'&&h==='second.example.test')r.value[1].data[0]=Buffer.from('different').toString('base64');return r});assert.equal((await run()).status,'witness-account-bytes-disagree')});
test('matching but present mint or freeze authorities require review',async()=>{for(const offset of [0,46]){const {run}=fixture((r,m)=>{if(m==='getMultipleAccounts'){const b=Buffer.from(r.value[2].data[0],'base64');b.writeUInt32LE(1,offset);r.value[2].data[0]=b.toString('base64')}return r});assert.equal((await run()).status,'prelaunch-authority-review-required')}});
test('reject malformed or unexpected mint supply, slot older than requested, malformed base64',async()=>{for(const change of [r=>{const b=Buffer.from(r.value[2].data[0],'base64');b.writeBigUInt64LE(1n,36);r.value[2].data[0]=b.toString('base64');return r},r=>{r.context.slot=999;return r},r=>{r.value[0].data[0]+='!';return r}]){const {run}=fixture((r,m)=>m==='getMultipleAccounts'?change(r):r);assert.equal((await run()).status,'witness-verification-blocked')}});
