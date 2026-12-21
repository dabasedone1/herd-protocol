// Atomic, indexed read-model storage for the production feed. This is a storage
// boundary, not a chain reconciler or authorization to publish/execute a launch.
// Import only the trusted settlement engine's verified finalized projection.
import {DatabaseSync} from 'node:sqlite';
import {existsSync,lstatSync,realpathSync,openSync,closeSync} from 'node:fs';
import {resolve,dirname} from 'node:path';
import {createHash} from 'node:crypto';
import {cleanAnalytics,cleanWallet} from '../worker/public-feed.mjs';
const ADDRESS=/^[1-9A-HJ-NP-Za-km-z]{32,44}$/;
const DIGEST=/^[a-f0-9]{64}$/;
const MAX_WALLETS=100000,MAX_ROW=512000,MAX_GENERATION_BYTES=256*1024*1024;
const fail=(condition,message)=>{if(!condition)throw Error(message)};
const sha=value=>createHash('sha256').update(value).digest('hex');
const scope=({network,mint,pool})=>{fail(network==='mainnet-beta'&&typeof mint==='string'&&typeof pool==='string'&&ADDRESS.test(mint)&&ADDRESS.test(pool)&&mint!==pool,'Verified mainnet scope required');return {HERD_PUBLIC_MINT:mint,HERD_PUBLIC_POOL:pool}};
function privateFile(file,create=false){
 const path=resolve(file),parent=dirname(path),st=lstatSync(parent);
 fail(st.isDirectory()&&realpathSync(parent)===parent&&(st.mode&0o077)===0,'Private non-symlink database directory required');
 if(create){const fd=openSync(path,'wx',0o600);closeSync(fd)}
 const f=lstatSync(path);fail(f.isFile()&&f.nlink===1&&(f.mode&0o077)===0,'Private unlinked database required');return path;
}
const open=(file,readOnly=false)=>{const db=new DatabaseSync(privateFile(file),{readOnly});db.exec('PRAGMA busy_timeout=5000; PRAGMA foreign_keys=ON; PRAGMA trusted_schema=OFF;');return db};
function assertScope(db,config){
 const s=scope(config),r=db.prepare('SELECT network,mint,pool FROM deployment WHERE id=1').get();
 fail(r?.network==='mainnet-beta'&&r.mint===s.HERD_PUBLIC_MINT&&r.pool===s.HERD_PUBLIC_POOL,'Generation scope mismatch');return s;
}
export function initializeGenerationStore(file,config){
 scope(config);fail(!existsSync(resolve(file)),'Never overwrite existing generation database');privateFile(file,true);
 const db=open(file);try{
 db.exec(`PRAGMA journal_mode=DELETE; PRAGMA synchronous=FULL;
 CREATE TABLE deployment(id INTEGER PRIMARY KEY CHECK(id=1),network TEXT NOT NULL,mint TEXT NOT NULL,pool TEXT NOT NULL) STRICT;
 CREATE TABLE current_generation(id INTEGER PRIMARY KEY CHECK(id=1),slot INTEGER NOT NULL,updated_at INTEGER NOT NULL,checkpoint TEXT NOT NULL,content_digest TEXT NOT NULL,wallet_count INTEGER NOT NULL,analytics TEXT NOT NULL,analytics_digest TEXT NOT NULL) STRICT;
 CREATE TABLE wallet(address TEXT PRIMARY KEY,body TEXT NOT NULL,body_digest TEXT NOT NULL) STRICT;
 BEGIN IMMEDIATE;`);
 db.prepare('INSERT INTO deployment VALUES(1,?,?,?)').run(config.network,config.mint,config.pool);db.exec('COMMIT');
 }finally{db.close()}
}
function stampMatches(w,a){return w.slot===a.slot&&w.updatedAt===a.updatedAt&&w.mint===a.mint&&w.pool===a.pool}
function exactBody(row,max){const text=JSON.stringify(row);fail(Buffer.byteLength(text)<=max,'Read model row exceeds byte bound');return text}
// No CLI, arbitrary JSON ingestion, signing, RPC, network, or auto-freshening.
// The caller must have independently verified chain lineage and the real ledger
// checkpoint. A digest is a correlation handle, not itself proof of finality.
export function publishGeneration(file,config,{analytics,wallets,sourceCheckpoint}){
 fail(typeof sourceCheckpoint==='string'&&DIGEST.test(sourceCheckpoint)&&Array.isArray(wallets)&&wallets.length<=MAX_WALLETS,'Invalid bounded generation input');
 const s=scope(config),a=cleanAnalytics(analytics,s),body=exactBody(a,MAX_ROW);
 const prepared=[];let bytes=Buffer.byteLength(body);
 for(const raw of wallets){
  fail(typeof raw?.address==='string'&&ADDRESS.test(raw.address),'Invalid wallet record');
  const row=cleanWallet(raw,s,raw.address);fail(stampMatches(row,a),'Mixed wallet generation');
  const value=exactBody(row,MAX_ROW);bytes+=Buffer.byteLength(value);fail(bytes<=MAX_GENERATION_BYTES,'Generation exceeds storage budget');prepared.push({address:row.address,body:value,digest:sha(value)});
 }
 prepared.sort((x,y)=>x.address<y.address?-1:x.address>y.address?1:0);
 for(let i=1;i<prepared.length;i++)fail(prepared[i-1].address!==prepared[i].address,'Duplicate wallet generation');
 const hash=createHash('sha256');hash.update(body);hash.update(sourceCheckpoint);for(const r of prepared)hash.update(r.address+':'+r.digest+'\n');const digest=hash.digest('hex');
 const db=open(file);let started=false;
 try{
  db.exec('PRAGMA synchronous=FULL; BEGIN IMMEDIATE');started=true;assertScope(db,config);
  const old=db.prepare('SELECT slot,updated_at,content_digest FROM current_generation WHERE id=1').get();
  if(old){
   if(old.slot===a.slot&&old.updated_at===a.updatedAt){fail(old.content_digest===digest,'Conflicting same generation');db.exec('ROLLBACK');started=false;return {status:'replay',slot:a.slot,walletCount:prepared.length,digest}}
   fail(a.slot>old.slot&&a.updatedAt>old.updated_at,'Generation regression');
  }
  db.exec('DELETE FROM wallet');const insert=db.prepare('INSERT INTO wallet(address,body,body_digest) VALUES(?,?,?)');
  for(const row of prepared)insert.run(row.address,row.body,row.digest);
  db.prepare('INSERT OR REPLACE INTO current_generation VALUES(1,?,?,?,?,?,?,?)').run(a.slot,a.updatedAt,sourceCheckpoint,digest,prepared.length,body,sha(body));
  db.exec('COMMIT');started=false;
  return {status:'published',slot:a.slot,walletCount:prepared.length,digest};
 }catch(e){if(started)db.exec('ROLLBACK');throw e}finally{db.close()}
}
export function indexedGenerationReaders(file,config){
 scope(config);const db=open(file,true);let ss;try{ss=assertScope(db,config)}catch(e){db.close();throw e}let closed=false;
 function read(address){
  fail(!closed,'Read model closed');if(address!==undefined)fail(typeof address==='string'&&ADDRESS.test(address),'Invalid wallet address');
  db.exec('BEGIN');try{
   const g=db.prepare('SELECT slot,updated_at,analytics,analytics_digest FROM current_generation WHERE id=1').get();fail(g&&sha(g.analytics)===g.analytics_digest,'No intact generation');
   const a=cleanAnalytics(JSON.parse(g.analytics),ss);fail(a.slot===g.slot&&a.updatedAt===g.updated_at,'Generation stamp mismatch');
   if(address===undefined){db.exec('COMMIT');return a}
   const row=db.prepare('SELECT body,body_digest FROM wallet WHERE address=?').get(address);fail(row&&sha(row.body)===row.body_digest,'Wallet not present or unavailable');
   const wallet=cleanWallet(JSON.parse(row.body),ss,address);fail(stampMatches(wallet,a),'Mixed wallet generation');db.exec('COMMIT');return wallet;
  }catch(e){db.exec('ROLLBACK');throw e}
 }
 return {readAnalytics:()=>read(),readWallet:address=>read(address),close:()=>{if(!closed){closed=true;db.close()}}};
}
