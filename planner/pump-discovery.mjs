// Read-only, bounded mainnet activity observations. No eligibility or transaction execution.
// Layouts pinned to public pump-fun/pump-public-docs IDL blobs:
// pump.json 62c20458667fe0f1e86bebb683ecb39984dd60b0
// pump_amm.json d907b16a91f035aeb3c3182bfa0972a91bf23a86
import {DatabaseSync} from 'node:sqlite';
import {openSync,closeSync,lstatSync,mkdirSync} from 'node:fs';
import {resolve,dirname} from 'node:path';
import {pathToFileURL} from 'node:url';
const PUMP='6EF8rrecthR5Dkzon8Nwu78hRvfCKubJ14M5uBEwF6P';
const AMM='pAMMBay6oceH9fJKBRHGP5D4bD4sWpmSwMn52FMfXEA';
const SOL='So11111111111111111111111111111111111111112';
const GENESIS='5eykt4UsFv8P8NJdTREpY1vzqKqZKvdpKuc147dw2N9d';
const DAY=86400000,alphabet='123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';
export const PROGRAMS=Object.freeze([PUMP,AMM]);
const layouts=new Map();
function add(p,hex,side,user,mint,ata,quote){layouts.set(p+':'+hex,{side,user,mint,ata,quote})}
for(const [hex,side] of [['66063d1201daebea','buy'],['38fc74089edfcd5f','buy'],['33e685a4017f83ad','sell']])add(PUMP,hex,side,6,2,5,null);
for(const [hex,side] of [['b817ee6167c7d33d','buy'],['c2ab1c46684d5b2f','buy'],['5df6823ce7e940b2','sell']])add(PUMP,hex,side,13,1,14,2);
for(const [hex,side] of [['07051dc427651950','buy'],['e1f7501ed5b38488','buy'],['1c92de7726c469d5','sell']])add(PUMP,hex,side,8,1,9,2);
for(const [hex,side] of [['66063d1201daebea','buy'],['c62e1552b4d9e870','buy'],['c2ab1c46684d5b2f','buy'],['b817ee6167c7d33d','buy'],['33e685a4017f83ad','sell'],['5df6823ce7e940b2','sell']])add(AMM,hex,side,1,3,5,4);
const check=(ok,m)=>{if(!ok)throw Error(m)};
const addr=x=>typeof x==='string'&&/^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(x);
const sig=x=>typeof x==='string'&&/^[1-9A-HJ-NP-Za-km-z]{64,88}$/.test(x);
const nat=x=>Number.isSafeInteger(x)&&x>=0;
function decode(s){
 if(typeof s!=='string'||s.length>256||!s.length)return null;
 let x=0n;for(const c of s){const i=alphabet.indexOf(c);if(i<0)return null;x=x*58n+BigInt(i)}
 let h=x.toString(16);if(h.length%2)h='0'+h;
 const leading=s.match(/^1*/)[0].length;
 return Buffer.concat([Buffer.alloc(leading),x===0n?Buffer.alloc(0):Buffer.from(h,'hex')]);
}
function tokenAmount(list,index,owner,mint){
 const a=list.filter(b=>b.accountIndex===index);
 if(!a.length)return 0n;
 if(a.length!==1||a[0].owner!==owner||a[0].mint!==mint||!/^\d{1,20}$/.test(a[0].uiTokenAmount?.amount??''))throw Error('Token balance identity mismatch');
 const n=BigInt(a[0].uiTokenAmount.amount);check(n<=18446744073709551615n,'Invalid token amount');return n;
}
// Conservative subset: successful, one directly invoked known buy/sell, self-paid
// signer, SOL quote, actual change in the exact user base token account.
export function inspectPumpTrade(tx,entry,program,asOf){
 try{
  if(!PROGRAMS.includes(program)||!sig(entry?.signature)||!nat(entry.slot)||!nat(entry.blockTime)||entry.err!==null||!nat(asOf)||entry.blockTime*1000>asOf||asOf-entry.blockTime*1000>90*DAY)return null;
  const m=tx?.transaction?.message,meta=tx?.meta;
  if(tx.slot!==entry.slot||tx.blockTime!==entry.blockTime||tx.transaction.signatures?.[0]!==entry.signature||meta?.err!==null||!Array.isArray(m?.instructions)||!Array.isArray(m.accountKeys)||!Array.isArray(meta.preTokenBalances)||!Array.isArray(meta.postTokenBalances))return null;
  const matches=m.instructions.filter(i=>PROGRAMS.includes(i.programId));
  if(matches.length!==1||matches[0].programId!==program)return null;
  const i=matches[0],bytes=decode(i.data),l=bytes&&layouts.get(program+':'+bytes.subarray(0,8).toString('hex'));
  if(!l||bytes.length<24||!Array.isArray(i.accounts)||bytes.readBigUInt64LE(8)===0n)return null;
  const wallet=i.accounts[l.user],mint=i.accounts[l.mint],ata=i.accounts[l.ata];
  if(!addr(wallet)||!addr(mint)||!addr(ata)||new Set([wallet,mint,ata]).size!==3||mint===SOL||(l.quote!==null&&i.accounts[l.quote]!==SOL))return null;
  if(m.accountKeys[0]?.pubkey!==wallet||m.accountKeys[0]?.signer!==true)return null;
  const indexes=m.accountKeys.map((k,j)=>k.pubkey===ata?j:-1).filter(j=>j>=0);
  if(indexes.length!==1)return null;
  const delta=tokenAmount(meta.postTokenBalances,indexes[0],wallet,mint)-tokenAmount(meta.preTokenBalances,indexes[0],wallet,mint);
  if(l.side==='buy'?delta<=0n:delta>=0n)return null;
  return {signature:entry.signature,slot:entry.slot,time:entry.blockTime*1000,wallet,mint,venue:program===PUMP?'pump':'pumpswap',side:l.side,baseDeltaRaw:String(delta)};
 }catch{return null}
}
export function makeReadRpc(url,{fetchImpl=fetch,maxCalls=102}={}){
 const target=new URL(url),helius=target.hostname==='mainnet.helius-rpc.com';
 check(target.protocol==='https:'&&!target.port&&!target.username&&!target.password&&!target.hash&&target.pathname==='/'&&(helius||target.hostname==='api.mainnet-beta.solana.com'),'Invalid mainnet RPC host');
 check(helius?Boolean(target.searchParams.get('api-key'))&&[...target.searchParams.keys()].length===1:!target.search,'Invalid mainnet RPC parameters');
 const methods=new Set(['getGenesisHash','getSlot','getBlockTime','getSignaturesForAddress','getTransaction','getMultipleAccounts',...(helius?['getTransactionsForAddress']:[])]);
 let id=0;
 return async(method,params=[])=>{
  check(methods.has(method)&&Array.isArray(params)&&id<maxCalls,'Read-only call budget exceeded');
  const n=++id;
  try{
   const r=await fetchImpl(target.href,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({jsonrpc:'2.0',id:n,method,params}),redirect:'error',signal:AbortSignal.timeout(15000)});
   check(r.ok&&!r.redirected,'HTTP error');
   const reader=r.body.getReader(),chunks=[];let size=0;
   try{while(true){const {value,done}=await reader.read();if(done)break;size+=value.byteLength;check(size<=12*1024*1024,'Response limit');chunks.push(value)}}finally{try{await reader.cancel()}catch{}reader.releaseLock()}
   const j=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(Buffer.concat(chunks,size)));
   check(j.jsonrpc==='2.0'&&j.id===n&&!Object.hasOwn(j,'error')&&Object.hasOwn(j,'result'),'RPC response mismatch');return j.result;
  }catch{throw Error('Read-only mainnet RPC failed: '+method)}
 }
}
export async function observePumpSample({call,limit=12,clock=Date.now}){
 check(Number.isInteger(limit)&&limit>=1&&limit<=48,'Invalid per-program sample cap');
 check(await call('getGenesisHash')===GENESIS,'Mainnet genesis mismatch');
 const lowerSlot=await call('getSlot',[{commitment:'finalized'}]);check(nat(lowerSlot),'Invalid finalized slot');
 const lists=[];
 for(const p of PROGRAMS){
  const list=await call('getSignaturesForAddress',[p,{commitment:'finalized',limit,minContextSlot:lowerSlot}]);
  check(Array.isArray(list)&&list.length<=limit&&list.every(x=>sig(x.signature)&&nat(x.slot))&&new Set(list.map(x=>x.signature)).size===list.length,'Invalid signature sample');
  lists.push([p,list]);
 }
 // Finalized traffic advances while the lists are fetched; take the upper
 // bound after collecting both lists, never treat either list as full history.
 const slot=await call('getSlot',[{commitment:'finalized',minContextSlot:lowerSlot}]);check(nat(slot)&&slot>=lowerSlot,'Finalized slot regressed');
 const t=await call('getBlockTime',[slot]),asOf=clock();check(nat(t)&&nat(asOf)&&t*1000<=asOf&&asOf-t*1000<=300000,'Stale finalized slot');
 const observations=[],sources=[];
 for(const [p,list] of lists){
  let unavailable=0,rejected=0,failed=0,abovePinnedSlot=0,observed=0;
  for(const e of list){
   if(e.slot>slot){abovePinnedSlot++;continue}
   if(e.err!==null){failed++;continue}
   const tx=await call('getTransaction',[e.signature,{encoding:'jsonParsed',commitment:'finalized',maxSupportedTransactionVersion:1}]);
   if(!tx){unavailable++;continue}
   const o=inspectPumpTrade(tx,e,p,asOf);if(!o){rejected++;continue}
   observations.push(o);observed++;
  }
  sources.push({venue:p===PUMP?'pump':'pumpswap',sampled:list.length,observed,rejected,failed,unavailable,abovePinnedSlot});
 }
 const unique=new Map();for(const o of observations){const old=unique.get(o.signature);check(!old||JSON.stringify(old)===JSON.stringify(o),'Conflicting observation');unique.set(o.signature,o)}
 return {network:'mainnet-beta',mode:'read-only',snapshotSlot:slot,asOf,sources,observations:[...unique.values()],completeHistoryVerified:false,eligibleRecipients:0,transactionsSent:0};
}
export function persistSample(path,sample){
 check(sample.network==='mainnet-beta'&&sample.mode==='read-only'&&sample.eligibleRecipients===0&&sample.transactionsSent===0,'Read-only observations required');
 const folder=dirname(path);mkdirSync(folder,{recursive:true,mode:0o700});check((lstatSync(folder).mode&0o077)===0&&!lstatSync(folder).isSymbolicLink(),'Private state directory required');
 try{const fd=openSync(path,'wx',0o600);closeSync(fd)}catch(e){if(e.code!=='EEXIST')throw e}
 const f=lstatSync(path);check(f.isFile()&&!f.isSymbolicLink()&&(f.mode&0o077)===0,'Private regular database required');
 const db=new DatabaseSync(path);
 try{
  db.exec('PRAGMA journal_mode=WAL;PRAGMA synchronous=FULL;PRAGMA busy_timeout=5000; CREATE TABLE IF NOT EXISTS trades(signature TEXT PRIMARY KEY,wallet TEXT NOT NULL,time INTEGER NOT NULL,body TEXT NOT NULL);CREATE INDEX IF NOT EXISTS t_time ON trades(time,wallet);CREATE TABLE IF NOT EXISTS sampling(slot INTEGER PRIMARY KEY,time INTEGER NOT NULL,report TEXT NOT NULL);BEGIN IMMEDIATE;');
  try{
   let inserted=0;
   for(const o of sample.observations){
    check(sig(o.signature)&&addr(o.wallet)&&nat(o.time)&&o.time<=sample.asOf,'Invalid observation');
    const body=JSON.stringify(o),old=db.prepare('SELECT body FROM trades WHERE signature=?').get(o.signature);
    if(old){check(old.body===body,'Conflicting signature observation');continue}
    db.prepare('INSERT INTO trades VALUES(?,?,?,?)').run(o.signature,o.wallet,o.time,body);inserted++;
   }
   const report=JSON.stringify(sample.sources),old=db.prepare('SELECT report FROM sampling WHERE slot=?').get(sample.snapshotSlot);
   if(old){check(old.report===report,'Conflicting snapshot replay')}else db.prepare('INSERT INTO sampling VALUES(?,?,?)').run(sample.snapshotSlot,sample.asOf,report);
   const ranked=db.prepare('SELECT COUNT(DISTINCT wallet) AS n FROM trades WHERE time BETWEEN ? AND ?').get(sample.asOf-90*DAY,sample.asOf).n;
   db.exec('COMMIT');return {inserted,uniqueObservedWallets90d:ranked,coverageComplete:false,eligibleRecipients:0,transactionsSent:0};
  }catch(e){db.exec('ROLLBACK');throw e}
 }finally{db.close()}
}
async function main(){
 check(process.env.HERD_ENABLE_TRANSACTIONS==='false','Explicitly disabled transactions required');
 const path=resolve(process.env.HERD_PUMP_DISCOVERY_DB||'./pump-discovery-private/index.sqlite');
 const url=process.env.HERD_MAINNET_RPC_URL||'https://api.mainnet-beta.solana.com';
 const limit=Number(process.env.HERD_DISCOVERY_LIMIT||12);
 const s=await observePumpSample({call:makeReadRpc(url),limit});
 const indexed=persistSample(path,s);
 console.log(JSON.stringify({...s,observations:undefined,observedTransactions:s.observations.length,indexed},null,2));
}
if(process.argv[1]&&import.meta.url===pathToFileURL(resolve(process.argv[1])).href)main().catch(()=>{console.error('Mainnet sampling stopped; incomplete/invalid RPC data or persistent state. No transaction sent.');process.exitCode=2});
