// Durable devnet-only signing-attempt accounting. This never signs, broadcasts, or proves a debt.
// Unknown attempts remain charged and blocked until independently reconciled.
import {DatabaseSync} from 'node:sqlite';
import {lstatSync,openSync,closeSync} from 'node:fs';
const check=(ok,m)=>{if(!ok)throw Error(m)};
const id=x=>typeof x==='string'&&/^[a-f0-9]{64}$/.test(x);
const nat=x=>Number.isSafeInteger(x)&&x>=0;
const amount=x=>{check(typeof x==='string'&&/^[1-9][0-9]{0,19}$/.test(x),'Invalid exact debit');const n=BigInt(x);check(n<=18446744073709551615n,'Debit exceeds u64');return n};
const DAY=86400000;
function use(path,fn){
 try{closeSync(openSync(path,'wx',0o600))}catch(e){if(e.code!=='EEXIST')throw e}
 const f=lstatSync(path);check(f.isFile()&&!f.isSymbolicLink()&&(f.mode&0o077)===0,'Private signing ledger required');
 const db=new DatabaseSync(path);try{
 db.exec("PRAGMA synchronous=FULL;PRAGMA busy_timeout=5000;CREATE TABLE IF NOT EXISTS attempts(obligation TEXT PRIMARY KEY,message TEXT NOT NULL UNIQUE,day INTEGER NOT NULL,debit TEXT NOT NULL,created INTEGER NOT NULL,status TEXT NOT NULL);");
 return fn(db);
 }finally{db.close()}
}
export function reserveRehearsalAttempt(path,{network,mode,obligationId,messageSha256,debitLamports,maxAttemptLamports,maxDayLamports,now}){
 check(network==='devnet'&&mode==='ephemeral-rehearsal'&&id(obligationId)&&id(messageSha256)&&nat(now),'Devnet rehearsal reservation required');
 const debit=amount(debitLamports),per=amount(maxAttemptLamports),daily=amount(maxDayLamports),day=Math.floor(now/DAY);
 check(per<=daily&&daily<=1000000n&&debit<=per,'Rehearsal spending limit exceeded');
 return use(path,db=>{db.exec('BEGIN IMMEDIATE');try{
  const old=db.prepare('SELECT * FROM attempts WHERE obligation=? OR message=?').get(obligationId,messageSha256);
  check(!old,'Attempt already reserved; reconcile before any retry');
  const rows=db.prepare('SELECT debit FROM attempts WHERE day=?').all(day);
  const charged=rows.reduce((a,r)=>a+amount(r.debit),0n);
  check(charged+debit<=daily,'Daily rehearsal cap exceeded');
  db.prepare('INSERT INTO attempts VALUES(?,?,?,?,?,?)').run(obligationId,messageSha256,day,String(debit),now,'reserved-unknown');
  db.exec('COMMIT');return {status:'reserved-rehearsal-only',chargedLamports:String(charged+debit),signingAuthorized:false,transactionsSent:0};
 }catch(e){db.exec('ROLLBACK');throw e}})
}
export function recordRehearsalSignature(path,{obligationId,messageSha256}){
 check(id(obligationId)&&id(messageSha256),'Invalid attempt reference');
 return use(path,db=>{const r=db.prepare("UPDATE attempts SET status='verified-not-broadcast' WHERE obligation=? AND message=? AND status='reserved-unknown'").run(obligationId,messageSha256);
 check(Number(r.changes)===1,'Missing or already resolved reservation');return {status:'verified-not-broadcast',signingAuthorized:false,transactionsSent:0}});
}
