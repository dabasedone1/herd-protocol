import test from 'node:test';
import assert from 'node:assert/strict';
import {observeDevnetWalletBalances} from './wallet-observation.mjs';
import {TESTNET} from '../analytics.mjs';
const TOKEN='TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA',SYSTEM='11111111111111111111111111111111';
const asOf=120*86400000,slot=100;
const wallet=c=>c.repeat(32),ids=['A','B','C','D','E','F','G'].map(wallet);
const native=(lamports=1000)=>({owner:SYSTEM,executable:false,data:['','base64'],lamports,space:0});
const token=(owner,amount='0')=>({pubkey:wallet('J'),account:{owner:TOKEN,executable:false,data:{parsed:{type:'account',info:{owner,mint:TESTNET.mint,state:'initialized',tokenAmount:{decimals:6,amount}}}}}});
function rpc({accounts=new Map(),tokens=new Map(),edit=(_m,_p,r)=>r,onCall=()=>{}}={}){
 const requests=[];
 const call=async(method,params)=>{
  requests.push([method,params]);await onCall(method,params);
  const ctx=value=>({context:{slot},value});let r;
  switch(method){
   case 'getGenesisHash':r=TESTNET.genesis;break;
   case 'getSlot':r=slot;break;
   case 'getBlock':r={blockTime:asOf/1000};break;
   case 'getAccountInfo':assert.equal(params[0],TESTNET.mint);r=ctx({owner:TOKEN,executable:false,data:{parsed:{type:'mint',info:{isInitialized:true,decimals:6,freezeAuthority:null}}}});break;
   case 'getMultipleAccounts':assert(params[0].length<=100);r=ctx(params[0].map(w=>accounts.has(w)?accounts.get(w):native()));break;
   case 'getTokenAccountsByOwner':assert.deepEqual(params[1],{mint:TESTNET.mint});r=ctx(tokens.get(params[0])??[]);break;
   default:throw Error('Unexpected method '+method);
  }
  if(['getAccountInfo','getMultipleAccounts','getTokenAccountsByOwner'].includes(method))assert.equal(params.at(-1).minContextSlot,slot);
  return edit(method,params,r);
 };
 return {call,requests};
}
const req=(source,extra={})=>({network:'devnet',mode:'read-only',asOf,priorWatermark:99,wallets:ids,minimumBalanceLamports:100n,clock:()=>asOf,call:source.call,...extra});
test('plain funded accounts only; existing zero-balance and positive-balance token accounts excluded, no eligibility',async()=>{
 const accounts=new Map([[ids[1],null],[ids[2],native(99)],[ids[3],{...native(),owner:TOKEN}],[ids[6],{...native(),data:['AA==','base64'],space:1}]]);
 const tokens=new Map([[ids[4],[token(ids[4])]], [ids[5],[token(ids[5],'10000000')]]]);
 const source=rpc({accounts,tokens}),r=await observeDevnetWalletBalances(req(source));
 assert.deepEqual(r.observations.map(x=>x.status),['no-herdtest-account-observed','missing-native-account','insufficient-balance','not-plain-system-account','existing-herdtest-account','existing-herdtest-account','not-plain-system-account']);
 assert.equal(r.observations[4].tokenAtomic,'0');assert.equal(r.observations[5].tokenAtomic,'10000000');assert.equal(r.eligibleRecipients,0);assert.equal(r.transactionsSent,0);assert.equal(r.recipientHistoryVerified,false);
 assert.equal(source.requests.filter(x=>x[0]==='getTokenAccountsByOwner').length,3);
});
test('500 funded-wallet candidate observations batched 100 at a time, insufficient balance avoids token calls',async()=>{
 const alphabet='123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';
 const wallets=Array.from({length:500},(_,i)=>'1'.repeat(30)+alphabet[Math.floor(i/58)]+alphabet[i%58]);
 const source=rpc({accounts:new Map(wallets.map(w=>[w,native(10)]))});
 const r=await observeDevnetWalletBalances(req(source,{wallets}));
 assert.equal(r.observations.length,500);assert(r.observations.every(x=>x.status==='insufficient-balance'));
 assert.equal(source.requests.filter(x=>x[0]==='getMultipleAccounts').length,5);assert.equal(source.requests.filter(x=>x[0]==='getTokenAccountsByOwner').length,0);
});
test('rejects stale, regressed, malformed or wrong-network evidence without emitting partial results',async()=>{
 const cases=[
  ['getGenesisHash',()=> 'mainnet',/genesis/],
  ['getSlot',()=>98,/watermark/],
  ['getBlock',()=>({blockTime:asOf/1000-301}),/block time/],
  ['getAccountInfo',r=>({...r,value:{...r.value,owner:SYSTEM}}),/mint/],
  ['getMultipleAccounts',r=>({...r,context:{slot:99}}),/context/],
  ['getMultipleAccounts',r=>({...r,value:[]}),/batch mismatch/],
  ['getMultipleAccounts',r=>({...r,value:[{...native(),lamports:'18446744073709551616'},...r.value.slice(1)]}),/u64/],
  ['getTokenAccountsByOwner',r=>({...r,context:{slot:401}}),/context/],
  ['getTokenAccountsByOwner',r=>({...r,value:[token(ids[1])]}),/ownership/],
  ['getTokenAccountsByOwner',r=>({...r,value:[token(ids[0]),token(ids[0])]}),/ownership/],
  ['getTokenAccountsByOwner',()=>{throw Error('RPC timeout')},/timeout/],
 ];
 for(const [method,mutate,match] of cases){
  const source=rpc({edit:(m,p,r)=>m===method?mutate(r):r});
  await assert.rejects(observeDevnetWalletBalances(req(source)),match,method);
 }
 const source=rpc();await assert.rejects(observeDevnetWalletBalances(req(source,{asOf:asOf-300001})),/Stale ranking/);
 await assert.rejects(observeDevnetWalletBalances(req(source,{wallets:[ids[0],ids[0]]})),/scope/);
 await assert.rejects(observeDevnetWalletBalances(req(source,{wallets:[TESTNET.treasury]})),/excluded/);
 await assert.rejects(observeDevnetWalletBalances(req(source,{network:'mainnet'})),/devnet|Devnet/);
 let reads=0;const expired=rpc({edit:(m,p,r)=>m==='getBlock'&&++reads===2?{blockTime:asOf/1000-1}:r});
 await assert.rejects(observeDevnetWalletBalances(req(expired)),/Regressed/);
});
