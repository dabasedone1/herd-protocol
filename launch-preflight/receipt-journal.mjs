// Private offline evidence journal; does not authorize or reserve any payouts.
import {DatabaseSync} from 'node:sqlite';
import {mkdirSync,openSync,closeSync,lstatSync} from 'node:fs';
import {join} from 'node:path';
import {createHash} from 'node:crypto';
import {reviewClaimAndUnwrap} from './receipt-review.mjs';
const check=(x,m)=>{if(!x)throw Error(m)};
const ordered=x=>Array.isArray(x)?x.map(ordered):x&&typeof x==='object'?Object.fromEntries(Object.keys(x).sort().map(k=>[k,ordered(x[k])])):x;
const digest=x=>createHash('sha256').update(JSON.stringify(ordered(x))).digest('hex');
function open(directory){
 mkdirSync(directory,{recursive:true,mode:0o700});
 const d=lstatSync(directory);check(d.isDirectory()&&!d.isSymbolicLink()&&(d.mode&0o077)===0,'Private journal directory required');
 const path=join(directory,'offline-receipt-review.sqlite');
 try{const fd=openSync(path,'wx',0o600);closeSync(fd)}catch(e){if(e.code!=='EEXIST')throw e}
 const f=lstatSync(path);check(f.isFile()&&!f.isSymbolicLink()&&(f.mode&0o077)===0,'Private journal file required');
 const db=new DatabaseSync(path);
 db.exec('PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL; PRAGMA foreign_keys=ON; PRAGMA busy_timeout=5000; CREATE TABLE IF NOT EXISTS evidence(id TEXT PRIMARY KEY,digest TEXT NOT NULL,summary TEXT NOT NULL); CREATE TABLE IF NOT EXISTS signatures(signature TEXT PRIMARY KEY,evidence_id TEXT NOT NULL REFERENCES evidence(id));');
 return db;
}
export async function recordOfflineReceiptPair({directory,input,route='dbc'}){
 check(['dbc','damm'].includes(route),'Unsupported offline receipt route');
 const review=route==='dbc'?await reviewClaimAndUnwrap(input):(await import('../damm-preflight/migrated-receipt.mjs')).reviewMigratedClaimAndUnwrap(input);
 // JSON-RPC receipt objects contain only JSON values. Hash both raw receipts and
 // the reviewed allocation to detect any changed evidence on replay.
 const id=review.claimSignature,hash=digest({claim:input.claim,unwrap:input.unwrap,review});
 const db=open(directory);
 try{
  db.exec('BEGIN IMMEDIATE');
  try{
   const prior=db.prepare('SELECT digest,summary FROM evidence WHERE id=?').get(id);
   if(prior){check(prior.digest===hash,'Conflicting claim evidence');const stored=JSON.parse(prior.summary);db.exec('COMMIT');return {...stored,journalStatus:'already-recorded',newSpendableLamports:'0'}}
   const summary={...review,journalStatus:'offline-evidence-recorded',newSpendableLamports:'0'};
   db.prepare('INSERT INTO evidence VALUES(?,?,?)').run(id,hash,JSON.stringify(summary));
   const insert=db.prepare('INSERT INTO signatures VALUES(?,?)');
   insert.run(review.claimSignature,id);insert.run(review.unwrapSignature,id);
   db.exec('COMMIT');return summary;
  }catch(e){db.exec('ROLLBACK');throw e}
 }finally{db.close()}
}
