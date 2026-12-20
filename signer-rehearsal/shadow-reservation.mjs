// Independent, durable SHADOW review ledger. No keys, network, approvals,
// spending or signing; fixture-only evidence cannot become payable balances.
import {DatabaseSync} from 'node:sqlite';
import {lstatSync,openSync,closeSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {PublicKey} from '@solana/web3.js';
import {draftScopedIntent,compareScopedUnsignedTransaction} from './scoped-intent.mjs';
const check=(x,m)=>{if(!x)throw Error(m)};
const hash=x=>createHash('sha256').update(JSON.stringify(x)).digest('hex');
const nat=x=>{check(typeof x==='string'&&/^(0|[1-9][0-9]{0,19})$/.test(x),'Exact integer required');const v=BigInt(x);check(v<2n**64n,'u64 exceeded');return v};
const boundaryMs=900000,dayMs=86400000;
const pk=x=>new PublicKey(x).toBase58();
function use(path,fn){
 try{closeSync(openSync(path,'wx',0o600))}catch(e){if(e.code!=='EEXIST')throw e}
 const f=lstatSync(path);check(f.isFile()&&!f.isSymbolicLink()&&(f.mode&0o077)===0,'Private ledger required');
 const db=new DatabaseSync(path);try{
 db.exec('PRAGMA busy_timeout=5000; PRAGMA synchronous=FULL; CREATE TABLE IF NOT EXISTS settings(id INTEGER PRIMARY KEY CHECK(id=1),scope TEXT NOT NULL,limits TEXT NOT NULL); CREATE TABLE IF NOT EXISTS attempts(obligation TEXT PRIMARY KEY,message TEXT NOT NULL UNIQUE,route TEXT NOT NULL,boundary INTEGER NOT NULL,day INTEGER NOT NULL,native TEXT NOT NULL,token TEXT NOT NULL,status TEXT NOT NULL); CREATE TABLE IF NOT EXISTS recipients(key TEXT PRIMARY KEY,obligation TEXT NOT NULL REFERENCES attempts(obligation));');
 return fn(db);
 }finally{db.close()}
}
export function reserveShadowIntent({path,scope,route,params,blockhash,quotedFeeLamports,approvalUsers,unsignedTransactionHex,boundary,now,limits,transactionsEnabled}){
 check(scope?.network==='devnet'&&transactionsEnabled===false&&Number.isSafeInteger(now)&&now>=0&&Number.isSafeInteger(boundary)&&boundary===Math.floor(now/boundaryMs)*boundaryMs&&boundary>=boundaryMs,'Current devnet shadow round required');
 const maxNative=nat(limits.maxNativePerIntent),maxDay=nat(limits.maxNativePerDay),maxRound=nat(limits.maxNativePerRound),maxToken=nat(limits.maxTokenPerIntent),maxTokenDay=nat(limits.maxTokenPerDay),maxFee=nat(limits.maxFee);
 check(maxFee>0n&&maxFee<=maxNative&&maxNative<=maxRound&&maxRound<=maxDay&&maxToken<=maxTokenDay,'Invalid shadow limits');
 const identity=hash([scope.network,...['execution','treasury','mint','config','dbcPool'].map(k=>pk(scope[k])),...['dammPool','positionNft'].map(k=>scope[k]===undefined?null:pk(scope[k])),...approvalUsers]);
 const limitId=hash([maxNative,maxDay,maxRound,maxToken,maxTokenDay,maxFee].map(String));
 const draft=draftScopedIntent({scope,route,params,blockhash,quotedFeeLamports,maxFeeLamports:String(maxFee),maxDebitLamports:String(maxNative),maxTokenDebitAtomic:String(maxToken),approvalUsers,transactionsEnabled:false});
 compareScopedUnsignedTransaction(draft,unsignedTransactionHex);
 const debit=nat(draft.maximumNativeDebitLamports),token=nat(draft.tokenDebitAtomic);
 const wallets=route==='reward'?params.recipients.map(x=>pk(x.wallet)).sort():route==='airdrop'?[pk(params.recipient)]:[];
 const keys=wallets.map(wallet=>hash([identity,route,route==='reward'?boundary:'lifetime',wallet]));
 const obligation=hash([identity,route,boundary,wallets]);const day=Math.floor(now/dayMs);
 return use(path,db=>{db.exec('BEGIN IMMEDIATE');try{
 const settings=db.prepare('SELECT scope,limits FROM settings WHERE id=1').get();
 if(settings)check(settings.scope===identity&&settings.limits===limitId,'Scope or limits changed; separate reviewed migration required');
 else db.prepare('INSERT INTO settings VALUES(1,?,?)').run(identity,limitId);
 check(!db.prepare('SELECT 1 FROM attempts WHERE obligation=? OR message=?').get(obligation,draft.messageSha256),'Duplicate intent or obligation');
 for(const k of keys)check(!db.prepare('SELECT 1 FROM recipients WHERE key=?').get(k),'Recipient already reserved');
 // Unknown prior obligations remain charged across days and prevent new work.
 check(!db.prepare("SELECT 1 FROM attempts WHERE day<? AND status='reserved-unknown' LIMIT 1").get(day),'Prior-day unknown reservation requires reconciliation');
 const sum=(rows,k)=>rows.reduce((n,r)=>n+nat(r[k]),0n);
 const daily=db.prepare('SELECT native,token FROM attempts WHERE day=?').all(day);
 const round=db.prepare('SELECT native FROM attempts WHERE boundary=?').all(boundary);
 check(sum(daily,'native')+debit<=maxDay&&sum(round,'native')+debit<=maxRound&&sum(daily,'token')+token<=maxTokenDay,'Shadow aggregate limit exceeded');
 db.prepare("INSERT INTO attempts VALUES(?,?,?,?,?,?,?,'reserved-unknown')").run(obligation,draft.messageSha256,route,boundary,day,String(debit),String(token));
 for(const k of keys)db.prepare('INSERT INTO recipients VALUES(?,?)').run(k,obligation);
 db.exec('COMMIT');
 return {status:'shadow-intent-reserved',obligationId:obligation,messageSha256:draft.messageSha256,dayNativeReservedLamports:String(sum(daily,'native')+debit),roundNativeReservedLamports:String(sum(round,'native')+debit),dayTokenReservedAtomic:String(sum(daily,'token')+token),signingAuthorized:false,mainnetReady:false,transactionsSent:0};
 }catch(e){db.exec('ROLLBACK');throw e}})
}
