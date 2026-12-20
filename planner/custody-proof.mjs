// Offline Ed25519 wallet-control proof. Never produces a transaction, private key, or spending authority.
import {randomBytes,createPublicKey,verify} from 'node:crypto';
import {DatabaseSync} from 'node:sqlite';
import {openSync,closeSync,lstatSync} from 'node:fs';
import {isSolanaAddress,custodyConfig} from './custody-config.mjs';
const alphabet='123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';
const check=(ok,m)=>{if(!ok)throw Error(m)};
const roles=new Set(['execution','treasury']);
const TTL=10*60*1000;
const DER=Buffer.from('302a300506032b6570032100','hex');
const nat=n=>Number.isSafeInteger(n)&&n>=0;
function decode(s){
 let n=0n;for(const c of s)n=n*58n+BigInt(alphabet.indexOf(c));
 const hex=n===0n?'':n.toString(16);return Buffer.concat([Buffer.alloc(s.match(/^1*/)[0].length),Buffer.from(hex.length%2?'0'+hex:hex,'hex')]);
}
function scope(env,role){
 check(roles.has(role),'Invalid custody role');const cfg=custodyConfig(env);
 check(cfg.exclusions.length===2,'Both custody addresses required');
 return role==='execution'?env.HERD_EXECUTION_WALLET:env.HERD_TREASURY_WALLET;
}
function open(path){
 try{closeSync(openSync(path,'wx',0o600))}catch(e){if(e.code!=='EEXIST')throw e}
 const f=lstatSync(path);check(f.isFile()&&!f.isSymbolicLink()&&(f.mode&0o077)===0,'Private proof database required');
 const db=new DatabaseSync(path);db.exec('PRAGMA synchronous=FULL;PRAGMA busy_timeout=5000;CREATE TABLE IF NOT EXISTS challenge(nonce TEXT PRIMARY KEY,role TEXT NOT NULL,wallet TEXT NOT NULL,issued INTEGER NOT NULL,expires INTEGER NOT NULL,used INTEGER);');return db;
}
function message(row){
 return ['HERD custody-control verification','Domain: jointheherd.win','Purpose: prove control of a public wallet only. No transaction, payment, permission or delegation is authorized.','Network: solana-mainnet-beta','Role: '+row.role,'Wallet: '+row.wallet,'Nonce: '+row.nonce,'Issued: '+new Date(row.issued).toISOString(),'Expires: '+new Date(row.expires).toISOString()].join('\n');
}
export function issueCustodyChallenge(path,{env,role,now=Date.now()}){
 const wallet=scope(env,role);check(nat(now)&&now<=8640000000000000-TTL,'Invalid issuance time');
 const row={nonce:randomBytes(32).toString('hex'),role,wallet,issued:now,expires:now+TTL};
 const db=open(path);try{db.prepare('INSERT INTO challenge VALUES(?,?,?,?,?,NULL)').run(row.nonce,role,wallet,now,row.expires)}finally{db.close()}
 return {nonce:row.nonce,message:message(row),expires:row.expires,spendingAuthorized:false};
}
export function verifyCustodyChallenge(path,{env,role,nonce,signatureBase64,now=Date.now()}){
 const wallet=scope(env,role);
 check(isSolanaAddress(wallet)&&typeof nonce==='string'&&/^[a-f0-9]{64}$/.test(nonce)&&nat(now),'Invalid proof input');
 check(typeof signatureBase64==='string'&&/^[A-Za-z0-9+/]{86}==$/.test(signatureBase64),'Expected canonical 64-byte base64 signature');
 const sig=Buffer.from(signatureBase64,'base64');check(sig.length===64&&sig.toString('base64')===signatureBase64,'Invalid signature bytes');
 const db=open(path);try{db.exec('BEGIN IMMEDIATE');
 try{
 const row=db.prepare('SELECT * FROM challenge WHERE nonce=?').get(nonce);
 check(row&&row.role===role&&row.wallet===wallet&&row.used===null&&now>=row.issued&&now<row.expires,'Unknown, mismatched, used or expired challenge');
 const publicKey=createPublicKey({key:Buffer.concat([DER,decode(wallet)]),format:'der',type:'spki'});
 check(verify(null,Buffer.from(message(row),'utf8'),publicKey,sig),'Invalid wallet signature');
 check(Number(db.prepare('UPDATE challenge SET used=? WHERE nonce=? AND used IS NULL').run(now,nonce).changes)===1,'Proof replay');
 db.exec('COMMIT');return {status:'wallet-control-proven-at-time',role,wallet,verifiedAt:now,spendingAuthorized:false,transactionsSent:0};
 }catch(e){db.exec('ROLLBACK');throw e}
 }finally{db.close()}
}
