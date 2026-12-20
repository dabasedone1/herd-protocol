// Candidate review only, no payment/eligibility authority. Private observations and positive exclusions.
import {DatabaseSync} from 'node:sqlite';
import {lstatSync} from 'node:fs';
const DAY=86400000,REFRESH=3600000,check=(ok,m)=>{if(!ok)throw Error(m)};
const nat=x=>Number.isSafeInteger(x)&&x>=0;
const addr=x=>typeof x==='string'&&/^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(x);
const allowed=new Set(['opt-out','operator-exclusion','prior-delivery','treasury']);
function use(path,fn){const f=lstatSync(path);check(f.isFile()&&!f.isSymbolicLink()&&(f.mode&0o077)===0,'Private observation database required');const db=new DatabaseSync(path);try{
 db.exec("PRAGMA synchronous=FULL;PRAGMA busy_timeout=5000;CREATE TABLE IF NOT EXISTS positive_exclusions(wallet TEXT NOT NULL,reason TEXT NOT NULL,reference TEXT NOT NULL,observed_at INTEGER NOT NULL,PRIMARY KEY(wallet,reason,reference));");
 return fn(db);
 }finally{db.close()}}
export function appendPositiveExclusions(path,rows){
 check(Array.isArray(rows)&&rows.length<=5000&&rows.every(x=>addr(x.wallet)&&allowed.has(x.reason)&&typeof x.reference==='string'&&/^[A-Za-z0-9:_-]{1,128}$/.test(x.reference)&&nat(x.observedAt)),'Invalid positive exclusion event');
 return use(path,db=>{db.exec('BEGIN IMMEDIATE');try{let inserted=0;const add=db.prepare('INSERT OR IGNORE INTO positive_exclusions VALUES(?,?,?,?)'),get=db.prepare('SELECT observed_at FROM positive_exclusions WHERE wallet=? AND reason=? AND reference=?');for(const x of rows){
 const old=get.get(x.wallet,x.reason,x.reference);check(!old||old.observed_at===x.observedAt,'Conflicting exclusion replay');
 inserted+=Number(add.run(x.wallet,x.reason,x.reference,x.observedAt).changes);
 }db.exec('COMMIT');return {inserted,eligibleRecipients:0,transactionsSent:0}}catch(e){db.exec('ROLLBACK');throw e}})
}
export function reviewPrelaunchQueue(path,{asOf,limit=5000}){
 check(nat(asOf)&&asOf>=90*DAY&&Number.isInteger(limit)&&limit>=1&&limit<=5000,'Invalid review bounds');
 return use(path,db=>{db.exec('BEGIN');try{
 const rows=db.prepare("SELECT t.wallet,MAX(t.time) AS lastObserved,COUNT(*) AS observedTrades FROM trades t JOIN wallet_screen s ON s.wallet=t.wallet WHERE t.time BETWEEN ? AND ? AND s.status='funded-system-account' AND s.observed_at>? AND s.observed_at<=? AND NOT EXISTS(SELECT 1 FROM positive_exclusions e WHERE e.wallet=t.wallet) GROUP BY t.wallet ORDER BY lastObserved DESC,observedTrades DESC,t.wallet LIMIT ?").all(asOf-90*DAY,asOf,asOf-REFRESH,asOf,limit);
 const total=db.prepare("SELECT COUNT(DISTINCT t.wallet) AS n FROM trades t JOIN wallet_screen s ON s.wallet=t.wallet WHERE t.time BETWEEN ? AND ? AND s.status='funded-system-account' AND s.observed_at>? AND s.observed_at<=? AND NOT EXISTS(SELECT 1 FROM positive_exclusions e WHERE e.wallet=t.wallet)").get(asOf-90*DAY,asOf,asOf-REFRESH,asOf).n;
 db.exec('COMMIT');return {status:'prelaunch-candidates-not-eligible',candidates:rows,reviewableCount:total,reviewLimit:limit,completeHistoryVerified:false,holderExclusionsVerified:false,priorDeliveryHistoryVerified:false,eligibleRecipients:0,transactionsSent:0};
 }catch(e){db.exec('ROLLBACK');throw e}})
}
