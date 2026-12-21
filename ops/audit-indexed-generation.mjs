// Offline read-only comparison with an independently retained expected checkpoint.
// The operator must obtain it from the authenticated settlement reconciler, not
// from this read-model DB. No signer, RPC or network is used here.
import {DatabaseSync} from 'node:sqlite';
import {createHash} from 'node:crypto';
import {lstatSync,realpathSync} from 'node:fs';
import {resolve,dirname} from 'node:path';
import {cleanAnalytics,cleanWallet} from '../worker/public-feed.mjs';
const hash=s=>createHash('sha256').update(s).digest('hex');
const validDigest=x=>typeof x==='string'&&/^[a-f0-9]{64}$/.test(x);
const check=(v,m)=>{if(!v)throw Error(m)};
const addr=x=>typeof x==='string'&&/^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(x);
export function auditIndexedGeneration(file,config,expected,{captureProof=false}={}){
 check(config?.network==='mainnet-beta'&&addr(config.mint)&&addr(config.pool)&&config.mint!==config.pool,'Mainnet scope required');
 check(expected?.network===config.network&&expected.mint===config.mint&&expected.pool===config.pool&&Number.isSafeInteger(expected.slot)&&expected.slot>0&&Number.isSafeInteger(expected.updatedAt)&&expected.updatedAt>0&&Number.isSafeInteger(expected.walletCount)&&expected.walletCount>=0&&expected.walletCount<=100000&&validDigest(expected.sourceCheckpoint)&&validDigest(expected.digest),'Independent checkpoint required');
 const path=resolve(file),parent=dirname(path),dir=lstatSync(parent),st=lstatSync(path);
 check(dir.isDirectory()&&realpathSync(parent)===parent&&(dir.mode&0o077)===0&&st.isFile()&&st.nlink===1&&(st.mode&0o077)===0,'Private database required');
 const db=new DatabaseSync(path,{readOnly:true});let transaction=false;
 try{
  db.exec('PRAGMA busy_timeout=5000; PRAGMA trusted_schema=OFF; BEGIN');transaction=true;
  const scope=db.prepare('SELECT network,mint,pool FROM deployment WHERE id=1').get();
  check(scope?.network===config.network&&scope.mint===config.mint&&scope.pool===config.pool,'Stored scope mismatch');
  const g=db.prepare('SELECT slot,updated_at,checkpoint,content_digest,wallet_count,analytics,analytics_digest FROM current_generation WHERE id=1').get();
  check(g&&g.slot===expected.slot&&g.updated_at===expected.updatedAt&&g.checkpoint===expected.sourceCheckpoint&&g.content_digest===expected.digest&&g.wallet_count===expected.walletCount,'Independent checkpoint mismatch');
  const env={HERD_PUBLIC_MINT:config.mint,HERD_PUBLIC_POOL:config.pool};
  let bytes=Buffer.byteLength(g.analytics);check(bytes<=512000&&hash(g.analytics)===g.analytics_digest,'Analytics digest mismatch');
  const a=cleanAnalytics(JSON.parse(g.analytics),env);
  check(a.slot===g.slot&&a.updatedAt===g.updated_at&&JSON.stringify(a)===g.analytics,'Invalid analytics projection');
  const h=createHash('sha256');h.update(g.analytics);h.update(g.checkpoint);
  let count=0;const proofs=captureProof?new Map():null;
  for(const row of db.prepare('SELECT address,body,body_digest FROM wallet ORDER BY address COLLATE BINARY').iterate()){
   check(++count<=expected.walletCount&&addr(row.address),'Wallet count/address mismatch');
   const size=Buffer.byteLength(row.body);bytes+=size;
   check(size<=512000&&bytes<=256*1024*1024&&hash(row.body)===row.body_digest,'Wallet body digest or size mismatch');
   const w=cleanWallet(JSON.parse(row.body),env,row.address);
   check(w.slot===g.slot&&w.updatedAt===g.updated_at&&JSON.stringify(w)===row.body,'Invalid wallet projection');
   h.update(row.address+':'+row.body_digest+'\n');if(proofs)proofs.set(row.address,row.body_digest);
  }
  check(count===expected.walletCount&&h.digest('hex')===expected.digest,'Generation content mismatch');
  db.exec('COMMIT');transaction=false;
  return Object.freeze({status:'matches-independent-checkpoint',slot:g.slot,updatedAt:g.updated_at,walletCount:count,digest:expected.digest,sourceCheckpoint:expected.sourceCheckpoint,...(proofs?{verifyRow:(row,address)=>{check(row.slot===g.slot&&row.updatedAt===g.updated_at,'Audited generation stamp mismatch');const expectedHash=address===undefined?g.analytics_digest:proofs.get(address);check(expectedHash&&hash(JSON.stringify(row))===expectedHash,'Audited row mismatch');return row}}:{})});
 }finally{try{if(transaction)db.exec('ROLLBACK')}finally{db.close()}}
}
