// Isolated private SQLite projection of paired, independently replayed journals.
// No arbitrary feed import, network, signer, payout planning or public endpoint.
import {DatabaseSync} from 'node:sqlite';
import {createHash} from 'node:crypto';
import {lstatSync,realpathSync,openSync,closeSync} from 'node:fs';
import {dirname,resolve} from 'node:path';
import {derivePairedDevnetProjection,assertDevnetProjectionAdvance} from './continuous-devnet-read-model.mjs';

const check=(v,m)=>{if(!v)throw Error(m)};
const sha=s=>createHash('sha256').update(s).digest('hex');
const canonical=x=>Array.isArray(x)?x.map(canonical):x&&typeof x==='object'?Object.fromEntries(Object.keys(x).sort().map(k=>[k,canonical(x[k])])):x;
const json=x=>JSON.stringify(canonical(x));
const digest=x=>typeof x==='string'&&/^[a-f0-9]{64}$/.test(x);
const address=x=>typeof x==='string'&&/^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(x);
const nat=x=>Number.isSafeInteger(x)&&x>=0;
const HISTORY=['receipts','buybacks','airdrops','payouts','ledger','custodyCredits','observedBuys','observedPaymentBatches'];
const WALLET_HISTORY=['payouts','airdrops','observedBuys','observedLots'];
const MAX_ROWS=500000,MAX_BYTES=256*1024*1024,MAX_ROW_BYTES=512000;
function scope(s){
 check(s?.network==='devnet'&&s.mode==='read-only'&&typeof s.campaign==='string'&&/^[A-Za-z0-9_-]{1,100}$/.test(s.campaign)&&address(s.mint)&&Array.isArray(s.pools)&&s.pools.length===2&&s.pools.every(address)&&new Set(s.pools).size===2&&!s.pools.includes(s.mint),'Private devnet indexed scope required');
 return json({network:s.network,mode:s.mode,campaign:s.campaign,mint:s.mint,pools:[...s.pools].sort()});
}
function privatePath(file,create=false){
 const path=resolve(file),parent=dirname(path),dir=lstatSync(parent);
 check(dir.isDirectory()&&realpathSync(parent)===parent&&(dir.mode&0o077)===0,'Private non-symlink indexed directory required');
 if(create)closeSync(openSync(path,'wx',0o600));
 const f=lstatSync(path);check(f.isFile()&&f.nlink===1&&(f.mode&0o077)===0,'Private unlinked indexed database required');return path;
}
function open(file,readOnly=false){
 const db=new DatabaseSync(privatePath(file),{readOnly});
 try{db.exec('PRAGMA busy_timeout=5000; PRAGMA foreign_keys=ON; PRAGMA trusted_schema=OFF;');return db}catch(e){db.close();throw e}
}
function tx(db,write,fn){
 db.exec(write?'BEGIN IMMEDIATE':'BEGIN');
 try{const x=fn();db.exec('COMMIT');return x}catch(e){db.exec('ROLLBACK');throw e}
}
function assertScope(db,s){check(db.prepare('SELECT scope FROM deployment WHERE id=1').get()?.scope===scope(s),'Indexed campaign scope mismatch')}
function readHead(db,s){
 assertScope(db,s);const row=db.prepare('SELECT * FROM generation WHERE id=1').get();
 if(!row)return null;
 check(sha(row.metadata)===row.metadata_hash&&sha(row.analytics)===row.analytics_hash,'Indexed generation checksum mismatch');
 const meta=JSON.parse(row.metadata),analytics=JSON.parse(row.analytics);
 check(digest(meta.viewDigest)&&scope(meta)===scope(s)&&meta.slot===row.slot&&nat(meta.observedThrough)&&analytics.viewDigest===meta.viewDigest&&analytics.slot===meta.slot&&analytics.observedThrough===meta.observedThrough&&analytics.network==='devnet'&&analytics.campaign===s.campaign&&analytics.mint===s.mint&&json([...analytics.pools].sort())===json([...s.pools].sort())&&analytics.publicFeedEligible===false&&analytics.transactionsEnabled===false&&analytics.transactionsSent===0&&analytics.updatedAt===null,'Invalid indexed generation stamp');
 for(const k of ['mixed','holder'])check(nat(meta[k]?.index)&&digest(meta[k]?.opening)&&digest(meta[k]?.head),'Invalid indexed lineage');
 return {meta,analytics};
}
export function initializeIndexedDevnetModel(file,s){
 const pinned=scope(s);privatePath(file,true);const db=open(file);
 try{
  db.exec('PRAGMA journal_mode=DELETE; PRAGMA synchronous=FULL;');
  tx(db,true,()=>{
   db.exec(`CREATE TABLE deployment(id INTEGER PRIMARY KEY CHECK(id=1),scope TEXT NOT NULL) STRICT;
   CREATE TABLE generation(id INTEGER PRIMARY KEY CHECK(id=1),slot INTEGER NOT NULL,metadata TEXT NOT NULL,metadata_hash TEXT NOT NULL,analytics TEXT NOT NULL,analytics_hash TEXT NOT NULL) STRICT;
   CREATE TABLE wallet(address TEXT PRIMARY KEY,body TEXT NOT NULL,checksum TEXT NOT NULL) STRICT;
   CREATE TABLE history(owner TEXT NOT NULL,kind TEXT NOT NULL,ordinal INTEGER NOT NULL,body TEXT NOT NULL,checksum TEXT NOT NULL,PRIMARY KEY(owner,kind,ordinal)) STRICT;`);
   db.prepare('INSERT INTO deployment VALUES(1,?)').run(pinned);
  });
 }finally{db.close()}
}
export async function advanceIndexedDevnetModel(file,s,input){
 const pinned=scope(s);
 check(input?.network===s.network&&input.mode===s.mode&&input.campaign===s.campaign,'Indexed source scope mismatch');
 const parent=dirname(privatePath(file));
 check(parent!==realpathSync(input.mixedDir)&&parent!==realpathSync(input.holderDir),'Separate indexed projection directory required');
 // Replay and cross-check actual durable mixed and holder evidence. No caller-
 // supplied projection or source checkpoint is accepted by the storage API.
 const next=await derivePairedDevnetProjection(input),meta=next.metadata;
 check(scope(meta)===pinned,'Indexed projection scope mismatch');
 const db=open(file);
 try{
  db.exec('PRAGMA synchronous=FULL;');
  return tx(db,true,()=>{
   const prior=readHead(db,s);
   if(prior){assertDevnetProjectionAdvance(prior.meta,next);if(prior.meta.slot===meta.slot)return {status:'replay',slot:meta.slot,viewDigest:meta.viewDigest,transactionsSent:0}}
   let rows=0,bytes=0;
   function bounded(x){const str=json(x),size=Buffer.byteLength(str);bytes+=size;check(++rows<=MAX_ROWS&&size<=MAX_ROW_BYTES&&bytes<=MAX_BYTES,'Indexed projection size bound');return str}
   const metadata=bounded(meta),analytics=bounded({...next.analytics,viewDigest:meta.viewDigest});
   db.exec('DELETE FROM history; DELETE FROM wallet;');
   const insert=db.prepare('INSERT INTO history VALUES(?,?,?,?,?)'),wallet=db.prepare('INSERT INTO wallet VALUES(?,?,?)');
   const history=(owner,kind,items)=>{
    check(Array.isArray(items),'Invalid indexed history');
    items.forEach((x,i)=>{const body=bounded(x);insert.run(owner,kind,i,body,sha(json([meta.viewDigest,owner,kind,i,body])))})
   };
   for(const k of HISTORY)history('',k,next.histories[k]);
   for(const [w,r] of next.wallets){
    check(address(w)&&r.address===w,'Invalid indexed wallet');
    const {records,...base}=r,{payouts,airdrops,observedBuys,observedLots,...fields}=records,lists={payouts,airdrops,observedBuys,observedLots};
    const counts=Object.fromEntries(WALLET_HISTORY.map(k=>[k,lists[k]===null?null:lists[k].length]));
    const body=bounded({...base,viewDigest:meta.viewDigest,records:fields,historyCounts:counts});wallet.run(w,body,sha(json([meta.viewDigest,w,body])));
    for(const k of WALLET_HISTORY)if(lists[k]!==null)history(w,k,lists[k]);
   }
   db.prepare('INSERT OR REPLACE INTO generation VALUES(1,?,?,?,?,?)').run(meta.slot,metadata,sha(metadata),analytics,sha(analytics));
   return {status:'indexed-private-observation',slot:meta.slot,viewDigest:meta.viewDigest,walletCount:next.wallets.size,transactionsSent:0};
  });
 }finally{db.close()}
}
// Read a single consistent SQL snapshot per call; require the same digest for
// subsequent pages. No re-stamping, no evidence replay and no public route.
export function indexedDevnetReaders(file,s){
 const pinned=JSON.parse(scope(s)),db=open(file,true);
 try{assertScope(db,pinned)}catch(e){db.close();throw e}let closed=false;
 function read(fn,expected){
  check(!closed,'Indexed reader closed');
  return tx(db,false,()=>{
   const g=readHead(db,pinned);check(g,'No indexed generation');
   check(expected===undefined||expected===g.meta.viewDigest,'Indexed generation changed; restart pagination');
   return fn(g)
  });
 }
 function page(g,owner,kind,total,options={}){
  const {offset=0,limit=100,viewDigest}=options;
  check(nat(total)&&nat(offset)&&offset<=total&&Number.isSafeInteger(limit)&&limit>=1&&limit<=100&&(offset===0||viewDigest===g.meta.viewDigest),'Invalid indexed page or missing generation digest');
  const rows=db.prepare('SELECT ordinal,body,checksum FROM history WHERE owner=? AND kind=? AND ordinal>=? ORDER BY ordinal LIMIT ?').all(owner,kind,offset,limit);
  check(rows.length===Math.min(limit,total-offset),'Indexed history count mismatch');
  return {rows:rows.map((r,i)=>{check(r.ordinal===offset+i&&r.checksum===sha(json([g.meta.viewDigest,owner,kind,r.ordinal,r.body])),'Indexed history checksum mismatch');return JSON.parse(r.body)}),total,nextOffset:offset+rows.length<total?offset+rows.length:null,viewDigest:g.meta.viewDigest};
 }
 function wallet(g,w){
  check(address(w),'Invalid indexed wallet');const r=db.prepare('SELECT body,checksum FROM wallet WHERE address=?').get(w);
  if(!r)return null;
  check(r.checksum===sha(json([g.meta.viewDigest,w,r.body])),'Indexed wallet checksum mismatch');
  const x=JSON.parse(r.body);check(x.address===w&&x.slot===g.meta.slot&&x.viewDigest===g.meta.viewDigest&&x.network==='devnet'&&x.publicFeedEligible===false&&x.transactionsSent===0,'Invalid indexed wallet stamp');return x;
 }
 return Object.freeze({
  readAnalytics:expected=>read(g=>g.analytics,expected),
  readHistory:(kind,opts={})=>read(g=>{check(HISTORY.includes(kind),'Unknown indexed history');return page(g,'',kind,g.analytics.historyCounts[kind],opts)},opts.viewDigest),
  readWallet:(w,expected)=>read(g=>{const x=wallet(g,w);if(!x)return null;const {historyCounts,...base}=x;
   for(const k of WALLET_HISTORY)base.records[k]=historyCounts[k]===null?null:page(g,w,k,historyCounts[k]).rows;return base},expected),
  readWalletHistory:(w,kind,opts={})=>read(g=>{check(WALLET_HISTORY.includes(kind),'Unknown indexed wallet history');const x=wallet(g,w);if(!x||x.historyCounts[kind]===null)return null;return page(g,w,kind,x.historyCounts[kind],opts)},opts.viewDigest),
  close:()=>{if(!closed){closed=true;db.close()}}
 });
}
