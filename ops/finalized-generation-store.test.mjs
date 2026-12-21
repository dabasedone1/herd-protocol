import {test} from 'node:test';import assert from 'node:assert/strict';
import {mkdtempSync,rmSync} from 'node:fs';import {tmpdir} from 'node:os';import {join} from 'node:path';import {DatabaseSync} from 'node:sqlite';
import {initializeGenerationStore,publishGeneration,indexedGenerationReaders} from './finalized-generation-store.mjs';
import {createPublicFeed} from './public-feed-server.mjs';
const mint='1'.repeat(32),pool='2'.repeat(32),token='fixture-auth-token-'.repeat(3);
const scope={network:'mainnet-beta',mint,pool};
const now=Date.now(),sourceCheckpoint='a'.repeat(64);
const base={schemaVersion:1,network:scope.network,commitment:'finalized',mint,pool,slot:123,updatedAt:now};
const alphabet='123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';
function address(n){let out='';do{out=alphabet[n%58]+out;n=Math.floor(n/58)}while(n);return '3'+'1'.repeat(31-out.length)+out}
const analytics=(stamp=base)=>({...stamp,metrics:{walletsReached:0,convertedBuyers:0,conversionRate:null,retention24h:null,averageHoldMs:null,paidLamports:'0',roundPot:'0',walletsEarning:0,volumeLamports:'0',nextRoundAt:null,rounds:[],activity:[],leaderboard:[],groups:[]},treasury:{claimedLamports:'0',buybacks:0,spentLamports:'0',airdroppedTokens:'0',acquisitionLamports:'0',vaultLamports:'0',owedLamports:'0',pendingLamports:'0',reserveLamports:'0',carryLamports:'0'},history:{receipts:[],buybacks:[],airdrops:[],payouts:[],ledger:[]}});
const wallet=(n,stamp=base)=>({...stamp,address:address(n),records:{balance:String(n),rank:null,power:'0',earnedLamports:'0',lots:[],payouts:[]}});
const gen=(stamp=base,wallets=[wallet(1,stamp),wallet(2,stamp)])=>({analytics:analytics(stamp),wallets,sourceCheckpoint});
test('durable generation rejects scope, duplicates, mismatched/stale/forked records and preserves prior view on interrupted publication',()=>{
 const dir=mkdtempSync(join(tmpdir(),'herd-gen-'));const path=join(dir,'index.sqlite');let readers;
 try{
  assert.throws(()=>initializeGenerationStore(path,{...scope,network:'devnet'}),/scope/);
  initializeGenerationStore(path,scope);assert.throws(()=>initializeGenerationStore(path,scope),/overwrite/);
  readers=indexedGenerationReaders(path,scope);assert.throws(()=>readers.readAnalytics(),/No intact/);
  assert.throws(()=>publishGeneration(path,scope,gen({...base,network:'devnet'})),/Unverified/);
  const first=publishGeneration(path,scope,gen());assert.equal(first.walletCount,2);assert.equal(readers.readWallet(address(1)).records.balance,'1');
  assert.equal(publishGeneration(path,scope,gen(base,[wallet(2),wallet(1)])).status,'replay');
  assert.throws(()=>publishGeneration(path,scope,gen(base,[wallet(1),wallet(1)])),/Duplicate/);
  assert.throws(()=>publishGeneration(path,scope,gen(base,[wallet(2)])),/Conflicting/);
  const next={...base,slot:124,updatedAt:now+1};
  assert.throws(()=>publishGeneration(path,scope,gen(next,[wallet(1)])),/Mixed/);
  // A test-only SQL trigger simulates a failure after deleting old generation.
  const db=new DatabaseSync(path);db.exec("CREATE TRIGGER fail_insert BEFORE INSERT ON wallet WHEN NEW.address='"+address(3)+"' BEGIN SELECT RAISE(ABORT,'fixture interruption'); END;");db.close();
  assert.throws(()=>publishGeneration(path,scope,gen(next,[wallet(3,next)])),/fixture interruption/);
  assert.equal(readers.readAnalytics().slot,123);assert.equal(readers.readWallet(address(1)).records.balance,'1');
  const db2=new DatabaseSync(path);db2.exec('DROP TRIGGER fail_insert');db2.close();
  publishGeneration(path,scope,gen(next,[wallet(3,next)]));assert.equal(readers.readAnalytics().slot,124);
  assert.throws(()=>readers.readWallet(address(1)),/not present/);
  readers.close();readers=indexedGenerationReaders(path,scope);
  assert.equal(readers.readWallet(address(3)).slot,124);assert.throws(()=>publishGeneration(path,scope,gen()),/regression/);
  assert.throws(()=>indexedGenerationReaders(path,{...scope,pool:'4'.repeat(32)}),/scope/);
  const db3=new DatabaseSync(path);db3.prepare('UPDATE wallet SET body=?').run('{}');db3.close();assert.throws(()=>readers.readWallet(address(3)),/unavailable/);
 }finally{readers?.close();rmSync(dir,{recursive:true,force:true})}
});
test('40,497 synthetic wallet read model; 64 concurrent authenticated lookups, unknown wallets and no private payload leakage',async()=>{
 const dir=mkdtempSync(join(tmpdir(),'herd-gen-load-'));const path=join(dir,'index.sqlite');let readers,server;
 try{
  initializeGenerationStore(path,scope);
  const rows=Array.from({length:40497},(_,n)=>({...wallet(n),secret:'private fixture'}));
  const result=publishGeneration(path,scope,gen(base,rows));assert.equal(result.walletCount,40497);
  const {auditIndexedGeneration}=await import('./audit-indexed-generation.mjs');
  assert.equal(auditIndexedGeneration(path,scope,{...scope,...result,updatedAt:base.updatedAt,sourceCheckpoint}).walletCount,40497);
  const {witnessBoundReaders,checkpointMessage}=await import('./witness-bound-feed.mjs');
  const {generateKeyPairSync,sign}=await import('node:crypto');
  const {publicKey,privateKey}=generateKeyPairSync('ed25519');
  readers=witnessBoundReaders(path,scope,{publicKeyPem:publicKey.export({type:'spki',format:'pem'}),readCheckpoint:({nonce})=>{
   const t=Date.now(),c={...scope,...result,updatedAt:base.updatedAt,sourceCheckpoint,nonce,issuedAt:t,expiresAt:t+15000};
   return {...c,signature:sign(null,checkpointMessage(c),privateKey).toString('base64')};
  }});
  server=createPublicFeed({token,mint,pool,...readers});await new Promise(r=>server.listen(0,'127.0.0.1',r));
  const root='http://127.0.0.1:'+server.address().port;const headers={authorization:'Bearer '+token};
  const req=(n)=>fetch(root+'/public/v1/wallet?address='+address(n),{headers});
  const outputs=await Promise.all(Array.from({length:64},(_,i)=>req(i*630)));
  assert(outputs.every(r=>r.status===200));
  const values=await Promise.all(outputs.map(r=>r.json()));for(let i=0;i<64;i++){assert.equal(values[i].records.balance,String(i*630));assert.equal(values[i].secret,undefined)}
  assert.equal((await req(50000)).status,503);
  assert.equal((await fetch(root+'/public/v1/analytics')).status,401);
 }finally{if(server)await new Promise(r=>server.close(r));readers?.close();rmSync(dir,{recursive:true,force:true})}
});
test('indexed feed cannot start on devnet or without a configured private database',async()=>{
 const {startIndexedFeed}=await import('./start-indexed-feed.mjs');
 assert.throws(()=>startIndexedFeed({env:{HERD_NETWORK:'devnet'}}),/requires mainnet-beta/);
 assert.throws(()=>startIndexedFeed({env:{HERD_NETWORK:'mainnet-beta'}}),/database path required/);
});
test('independent checkpoint audit rejects restored or modified generations, including recomputed row digests',async()=>{
 const {auditIndexedGeneration}=await import('./audit-indexed-generation.mjs');
 const {createHash}=await import('node:crypto');
 const {copyFileSync}=await import('node:fs');
 const dir=mkdtempSync(join(tmpdir(),'herd-gen-audit-'));const path=join(dir,'index.sqlite'),backup=join(dir,'backup.sqlite');
 try{
  initializeGenerationStore(path,scope);
  const first=publishGeneration(path,scope,gen());
  const expected={...scope,...first,updatedAt:base.updatedAt,sourceCheckpoint};
  assert.equal(auditIndexedGeneration(path,scope,expected).walletCount,2);
  assert.throws(()=>auditIndexedGeneration(path,scope,null),/Independent checkpoint/);
  copyFileSync(path,backup);
  const next={...base,slot:124,updatedAt:now+1};
  const second=publishGeneration(path,scope,gen(next,[wallet(3,next)]));
  const latest={...scope,...second,updatedAt:next.updatedAt,sourceCheckpoint};
  assert.equal(auditIndexedGeneration(path,scope,latest).walletCount,1);
  assert.throws(()=>auditIndexedGeneration(backup,scope,latest),/checkpoint mismatch/);
  const db=new DatabaseSync(path);
  const record=db.prepare('SELECT body FROM wallet').get();
  const changed=JSON.parse(record.body);changed.records.balance='999';
  const body=JSON.stringify(changed);
  db.prepare('UPDATE wallet SET body=?,body_digest=?').run(body,createHash('sha256').update(body).digest('hex'));db.close();
  assert.throws(()=>auditIndexedGeneration(path,scope,latest),/Generation content mismatch/);
 }finally{rmSync(dir,{recursive:true,force:true})}
});
test('production feed fails closed without independent witness; signed nonce prevents replay and cached audited rows detect tampering',async()=>{
 const {witnessBoundReaders,checkpointMessage}=await import('./witness-bound-feed.mjs');
 const {startIndexedFeed}=await import('./start-indexed-feed.mjs');
 const {generateKeyPairSync,sign,createHash}=await import('node:crypto');
 const {publicKey,privateKey}=generateKeyPairSync('ed25519');const publicKeyPem=publicKey.export({type:'spki',format:'pem'});
 const dir=mkdtempSync(join(tmpdir(),'herd-witness-'));const path=join(dir,'index.sqlite');let readers;
 try{
  initializeGenerationStore(path,scope);
  const published=publishGeneration(path,scope,gen());
  const expected={...scope,...published,updatedAt:base.updatedAt,sourceCheckpoint};
  let mode='valid',previous;
  const witness=({nonce})=>{
   if(mode==='replay')return previous;
   if(mode==='down')throw Error('Witness unavailable');
   const t=Date.now();
   const c={...expected,nonce,issuedAt:t,expiresAt:t+15000};
   if(mode==='stale'){c.issuedAt=t-40000;c.expiresAt=t-10000}
   if(mode==='wrongScope')c.pool='4'.repeat(32);
   const signed={...c,signature:sign(null,checkpointMessage(c),privateKey).toString('base64')};
   if(mode==='forgery')signed.walletCount++;
   previous=signed;return signed;
  };
  assert.throws(()=>startIndexedFeed({env:{HERD_NETWORK:'mainnet-beta',HERD_PUBLIC_READ_MODEL_DB:path,HERD_PUBLIC_MINT:mint,HERD_PUBLIC_POOL:pool}}),/checkpoint source required/);
  readers=witnessBoundReaders(path,scope,{readCheckpoint:witness,publicKeyPem});
  assert.equal((await readers.readWallet(address(1))).records.balance,'1');
  for(const [m,error] of [['replay',/challenge/],['stale',/stale/],['wrongScope',/scope/],['forgery',/signature/],['down',/unavailable/]]){
   mode=m;await assert.rejects(readers.readAnalytics(),error);
  }
  mode='valid';assert.equal((await readers.readAnalytics()).slot,base.slot);
  const db=new DatabaseSync(path);const record=db.prepare('SELECT body FROM wallet WHERE address=?').get(address(1));
  const changed=JSON.parse(record.body);changed.records.balance='777';const body=JSON.stringify(changed);
  db.prepare('UPDATE wallet SET body=?,body_digest=? WHERE address=?').run(body,createHash('sha256').update(body).digest('hex'),address(1));db.close();
  await assert.rejects(readers.readWallet(address(1)),/Audited row mismatch/);
 }finally{readers?.close();rmSync(dir,{recursive:true,force:true})}
});
