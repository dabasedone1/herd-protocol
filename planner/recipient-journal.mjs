// Persistent devnet fixture reservations only. No wallet keys, payment intents or sends.
import {createHash} from 'node:crypto';
import {mkdir,open,readFile,rename,unlink} from 'node:fs/promises';
import {join} from 'node:path';
const check=(ok,m)=>{if(!ok)throw Error(m)};
const id=x=>typeof x==='string'&&/^[A-Za-z0-9_-]{1,128}$/.test(x);
const checksum=x=>createHash('sha256').update(JSON.stringify(x)).digest('hex');
const stateName='recipient-fixture-journal.json';
const sort=(a,b)=>a<b?-1:a>b?1:0;
const keys=(x,expected)=>x&&typeof x==='object'&&!Array.isArray(x)&&Object.keys(x).length===expected.length&&expected.every(k=>Object.hasOwn(x,k));
function scope(s){
 check(s?.network==='devnet'&&s.mode==='fixture-only'&&id(s.campaign),'Devnet recipient journal fixture only');
 return {network:'devnet',mode:'fixture-only',campaign:s.campaign};
}
function normalize(batch){
 check(keys(batch,['network','mode','campaign','batchId','wallets']),'Invalid batch fields');
 const s=scope(batch);
 check(id(batch.batchId)&&Array.isArray(batch.wallets)&&batch.wallets.length>0&&batch.wallets.length<=30&&batch.wallets.every(id),'Invalid reservation batch');
 const wallets=[...batch.wallets].sort(sort);
 check(new Set(wallets).size===wallets.length,'Duplicate wallet within batch');
 return {...s,batchId:batch.batchId,wallets};
}
function verify(state,expected){
 const s=scope(expected);
 check(keys(state,['version','network','mode','campaign','batches'])&&state.version===1&&state.network===s.network&&state.mode===s.mode&&state.campaign===s.campaign&&Array.isArray(state.batches),'Journal scope or schema mismatch');
 const wallets=new Set(),batches=new Map();
 for(const b of state.batches){
  check(keys(b,['batchId','wallets','fingerprint','status'])&&b.status==='reserved-fixture-only','Invalid journal record');
  const normalized=normalize({...s,batchId:b.batchId,wallets:b.wallets});
  check(JSON.stringify(b.wallets)===JSON.stringify(normalized.wallets)&&b.fingerprint===checksum(normalized)&&!batches.has(b.batchId),'Journal record mismatch');
  batches.set(b.batchId,b);
  for(const w of b.wallets){check(!wallets.has(w),'Duplicate wallet in journal');wallets.add(w)}
 }
 return {wallets,batches};
}
async function load(directory){return JSON.parse(await readFile(join(directory,stateName),'utf8'))}
async function syncDirectory(directory){const fd=await open(directory,'r');try{await fd.sync()}finally{await fd.close()}}
async function write(directory,state){
 const tmp=join(directory,stateName+'.tmp');
 // A stale temporary file is also cause to stop rather than overwrite uncertain recovery.
 const fd=await open(tmp,'wx',0o600);
 try{await fd.writeFile(JSON.stringify(state));await fd.sync()}finally{await fd.close()}
 await rename(tmp,join(directory,stateName));await syncDirectory(directory);
}
async function locked(directory,fn){
 const lock=join(directory,'recipient-fixture.lock'),fd=await open(lock,'wx',0o600);
 try{return await fn()}finally{await fd.close();await unlink(lock)}
}
export async function initializeRecipientJournal(directory,input){
 const s=scope(input);
 await mkdir(directory,{recursive:true,mode:0o700});
 return locked(directory,async()=>{
  try{await load(directory);throw Error('Journal already exists')}catch(e){if(e.code!=='ENOENT')throw e}
  const state={version:1,...s,batches:[]};await write(directory,state);
  return {status:'initialized-fixture-only',transactionsSent:0};
 });
}
export async function readRecipientExclusions(directory,input){
 const s=scope(input),state=await load(directory),{wallets}=verify(state,s);
 return {status:'reserved-fixtures-only',excludedWallets:[...wallets].sort(sort),transactionsSent:0};
}
export async function reserveRecipientFixtureBatch(directory,input){
 const batch=normalize(input),s=scope(batch),fingerprint=checksum(batch);
 return locked(directory,async()=>{
  // No automatic initialization. A deleted or missing state must halt.
  const state=await load(directory),{wallets,batches}=verify(state,s);
  const previous=batches.get(batch.batchId);
  if(previous){check(previous.fingerprint===fingerprint,'Conflicting batch replay');return {...previous,replayed:true,transactionsSent:0}}
  for(const wallet of batch.wallets)check(!wallets.has(wallet),'Wallet already reserved');
  const next={batchId:batch.batchId,wallets:batch.wallets,fingerprint,status:'reserved-fixture-only'};
  const updated={...state,batches:[...state.batches,next]};verify(updated,s);
  await write(directory,updated);return {...next,replayed:false,transactionsSent:0};
 });
}
