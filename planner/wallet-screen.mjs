// Prelaunch account screening only; NOT eligibility, airdrop authority, or proof of identity.
import {DatabaseSync} from 'node:sqlite';
import {lstatSync} from 'node:fs';
const check=(ok,m)=>{if(!ok)throw Error(m)};
const nat=x=>Number.isSafeInteger(x)&&x>=0;
const address=x=>typeof x==='string'&&/^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(x);
const SYSTEM='11111111111111111111111111111111';
const DAY=86400000,REFRESH=3600000;
export function classifyAccount(a){
 if(a===null)return 'missing';
 if(!a||typeof a!=='object'||!nat(a.lamports)||typeof a.executable!=='boolean'||typeof a.owner!=='string'||!Array.isArray(a.data)||a.data.length!==2||a.data[1]!=='base64'||typeof a.data[0]!=='string')return 'unverified';
 if(a.executable||a.owner!==SYSTEM||a.data[0]!=='')return 'not-plain-system-account';
 return a.lamports>0?'funded-system-account':'zero-balance';
}
export async function screenObservedWallets({path,call,clock=Date.now,minContextSlot,limit=100}){
 check(nat(minContextSlot)&&Number.isInteger(limit)&&limit>=1&&limit<=100,'Invalid screening bounds');
 const f=lstatSync(path);check(f.isFile()&&!f.isSymbolicLink()&&(f.mode&0o077)===0,'Private observations database required');
 const db=new DatabaseSync(path);
 try{
 db.exec("PRAGMA busy_timeout=5000;PRAGMA synchronous=FULL;CREATE TABLE IF NOT EXISTS wallet_screen(wallet TEXT PRIMARY KEY,slot INTEGER NOT NULL,observed_at INTEGER NOT NULL,status TEXT NOT NULL);CREATE INDEX IF NOT EXISTS trade_wallet_time ON trades(wallet,time);");
 const asOf=clock();check(nat(asOf),'Invalid clock');
 const rows=db.prepare("SELECT t.wallet,MAX(t.time) AS recent FROM trades t LEFT JOIN wallet_screen s ON s.wallet=t.wallet WHERE t.time BETWEEN ? AND ? AND (s.observed_at IS NULL OR s.observed_at<=?) GROUP BY t.wallet ORDER BY MAX(t.time) DESC,t.wallet LIMIT ?").all(asOf-90*DAY,asOf,asOf-REFRESH,limit);
 const wallets=rows.map(r=>r.wallet);check(wallets.every(address),'Invalid observation wallet');
 let screened=0;
 if(wallets.length){
  const r=await call('getMultipleAccounts',[wallets,{commitment:'finalized',encoding:'base64',dataSlice:{offset:0,length:1},minContextSlot}]);
  const t=clock(),slot=r?.context?.slot;check(nat(slot)&&slot>=minContextSlot&&nat(t)&&t>=asOf&&t-asOf<=300000&&Array.isArray(r.value)&&r.value.length===wallets.length,'Invalid account response');
  const results=r.value.map(classifyAccount);
  db.exec('BEGIN IMMEDIATE;');
  try{
   const up=db.prepare("INSERT INTO wallet_screen VALUES(?,?,?,?) ON CONFLICT(wallet) DO UPDATE SET slot=excluded.slot,observed_at=excluded.observed_at,status=excluded.status WHERE excluded.slot>=wallet_screen.slot AND excluded.observed_at>=wallet_screen.observed_at");
   for(let i=0;i<wallets.length;i++)up.run(wallets[i],slot,t,results[i]);
   db.exec('COMMIT');screened=wallets.length;
  }catch(e){db.exec('ROLLBACK');throw e}
 }
 const t=clock();
 // Observations older than the refresh threshold never count as currently screened.
 const statuses=Object.fromEntries(db.prepare("SELECT s.status,COUNT(*) AS n FROM wallet_screen s WHERE s.observed_at>? AND s.observed_at<=? AND EXISTS(SELECT 1 FROM trades t WHERE t.wallet=s.wallet AND t.time BETWEEN ? AND ?) GROUP BY s.status").all(t-REFRESH,t,t-90*DAY,t).map(r=>[r.status,r.n]));
 return {status:'screened-observations-not-eligible',screened,freshStatuses:statuses,eligibleRecipients:0,transactionsSent:0};
 }finally{db.close()}
}
