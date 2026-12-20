// No AI runtime, signer, or transaction submission path. Devnet analytics only.
import {readTestAnalytics,testRoundTick,devnetRpc} from './analytics.mjs';
import {mkdir,readFile,rename,open,unlink,lstat} from 'node:fs/promises';
import {join,resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
export const INTERVAL=900000;
export const nextBoundary=now=>(Math.floor(now/INTERVAL)+1)*INTERVAL;
// The read-only runner must not automatically clear an incident on container
// restart. A failed observation never becomes a fresh attempt without review.
const nat=n=>Number.isSafeInteger(n)&&n>=0;
const signature=x=>typeof x==='string'&&/^[1-9A-HJ-NP-Za-km-z]{64,88}$/.test(x);
const safeError=e=>{
 const m=String(e?.message??'');
 return /^(Devnet genesis mismatch|Devnet RPC connection failed|Devnet RPC HTTP [0-9]{3}|Devnet RPC rejected [A-Za-z0-9]+|Devnet RPC retry limit|Known test transaction missing from finalized page|Historical claim\/payout totals do not reconcile|Unclassified activity|Invalid previous state)$/.test(m)?m:'Unexpected read-only error (details withheld)';
};
async function exists(path){try{await lstat(path);return true}catch(e){if(e.code==='ENOENT')return false;throw e}}
async function readState(path){
 const s=await lstat(path);if(!s.isFile()||s.size>8*1024*1024)throw Error('Invalid local state file');
 return JSON.parse(await readFile(path,'utf8'));
}
// Temp file is exclusive: never overwrite an interrupted write. Both file
// and its parent are synchronized before the exclusive round lock is released.
async function syncDir(directory){const parent=await open(directory,'r');try{await parent.sync()}finally{await parent.close()}}
async function persist(directory,name,value){
 const path=join(directory,name),temp=path+'.tmp',fd=await open(temp,'wx',0o600);
 try{await fd.writeFile(JSON.stringify(value));await fd.sync()}finally{await fd.close()}
 await rename(temp,path);await syncDir(directory)
}
function incidentRecord({now,reason,detail,snapshot}){
 const unclassified=Array.isArray(snapshot?.unclassified)?[...new Set(snapshot.unclassified.filter(signature))].slice(0,256):[];
 return {version:1,network:'devnet',mode:'read-only',observedAt:now,reason,detail,receipts:nat(snapshot?.transactions)&&snapshot.transactions<=15?snapshot.transactions:null,unclassified,transactionsSent:0};
}
function validIncident(i){
 return i?.version===1&&i.network==='devnet'&&i.mode==='read-only'&&nat(i.observedAt)&&['unclassified-activity','read-failed','invalid-persisted-state'].includes(i.reason)&&typeof i.detail==='string'&&i.detail===safeError({message:i.detail})&&
  (i.receipts===null||nat(i.receipts)&&i.receipts<=15)&&Array.isArray(i.unclassified)&&i.unclassified.length<=256&&i.unclassified.every(signature)&&new Set(i.unclassified).size===i.unclassified.length&&i.transactionsSent===0;
}
const blocked=i=>({status:'blocked',boundary:null,transactionsSent:0,receipts:i.receipts,unclassified:i.unclassified,reason:i.reason,detail:i.detail,incidentObservedAt:i.observedAt,latched:true});
const invalidState=()=>({status:'blocked',boundary:null,transactionsSent:0,receipts:null,unclassified:[],reason:'invalid-or-interrupted-local-state',latched:true});
export async function runReadOnlyRound({directory,call,now=Date.now()}){
 if(!nat(now))throw Error('Invalid round clock');
 await mkdir(directory,{recursive:true,mode:0o700});
 const lock=join(directory,'round.lock'),file=join(directory,'snapshot.json'),incidentPath=join(directory,'incident.json');
 let fd;try{fd=await open(lock,'wx',0o600)}catch(e){if(e.code==='EEXIST')return {status:'locked',transactionsSent:0};throw e}
 let release=true;
 async function latch(reason,detail,snapshot,observedAt=now){
  const record=incidentRecord({now:observedAt,reason,detail,snapshot});
  // If the incident itself cannot be durably persisted, preserve the lock.
  try{await persist(directory,'incident.json',record)}catch(e){release=false;throw e}
  return blocked(record);
 }
 try{
  // Sync lock creation before the first possible read. A crash must not
  // erase the only local indication of an in-progress observation.
  try{await fd.sync();await syncDir(directory)}catch(e){release=false;throw e}
  if(await exists(incidentPath)){
   try{const i=await readState(incidentPath);return validIncident(i)?blocked(i):invalidState()}catch{return invalidState()}
  }
  // Check both the legacy and current snapshot temp names. A restart cannot
  // overwrite any interrupted evidence, even if it looks like valid JSON.
  for(const name of ['snapshot.tmp','snapshot.json.tmp','incident.json.tmp'])if(await exists(join(directory,name)))return invalidState();
  let previous=null,hadPrevious=false;
  try{previous=await readState(file);hadPrevious=true}catch(e){if(e.code!=='ENOENT')return await latch('invalid-persisted-state',safeError(e),null)}
  if(hadPrevious){
   if(previous?.tick?.status==='blocked'||Array.isArray(previous?.snapshot?.unclassified)&&previous.snapshot.unclassified.length){
    const at=nat(previous?.snapshot?.updatedAt)&&previous.snapshot.updatedAt<=now?previous.snapshot.updatedAt:now;
    return await latch('unclassified-activity',safeError(Error('Unclassified activity')),previous?.snapshot,at);
   }
   if(previous?.tick?.status!=='dry-run only'||!nat(previous.tick.boundary)||previous.tick.boundary%INTERVAL!==0||previous.tick.boundary>now||
     previous.tick.transactionsSent!==0||previous.snapshot?.network!=='devnet'||previous.snapshot.transactionsEnabled!==false||previous.snapshot.transactions!==15||!Array.isArray(previous.snapshot.unclassified)||previous.snapshot.unclassified.length)
    return await latch('invalid-persisted-state',safeError(Error('Invalid previous state')),null);
  }
  const boundary=Math.floor(now/INTERVAL)*INTERVAL;
  if(previous?.tick?.boundary>=boundary)return {status:'already processed',transactionsSent:0,boundary};
  let snapshot,tick;
  try{
   snapshot=await readTestAnalytics(call,now,previous?.snapshot);
   if(snapshot.unclassified.length){
    // Preserve normalized evidence and the durable stop before any next round.
    const result=await latch('unclassified-activity',safeError(Error('Unclassified activity')),snapshot);
    tick={boundary:null,nextBoundary:nextBoundary(now),status:'blocked',reason:'Unclassified activity',transactionsSent:0};
    try{await persist(directory,'snapshot.json',{snapshot,tick})}catch(e){release=false;throw e}
    return result;
   }
   tick=testRoundTick(previous?.tick,snapshot,now);
  }catch(e){
   if(!release)throw e;
   // A caught read/validation error must not cause automatic RPC retries after
   // process restart; retain the last successful snapshot and log no secrets.
   return await latch('read-failed',safeError(e),previous?.snapshot);
  }
  try{await persist(directory,'snapshot.json',{snapshot,tick})}catch(e){release=false;throw e}
  return {status:tick.status,boundary:tick.boundary,transactionsSent:0,receipts:snapshot.transactions,unclassified:snapshot.unclassified};
 }finally{await fd.close();if(release){await unlink(lock);await syncDir(directory)}}
}
export function configProblems(env){
 const problems=[];
 if(!env.HERD_DEVNET_RPC_URL)problems.push('Missing HERD_DEVNET_RPC_URL (full HTTPS Helius devnet endpoint)');
 else {try{const u=new URL(env.HERD_DEVNET_RPC_URL);if(u.protocol!=='https:')problems.push('HERD_DEVNET_RPC_URL must start with https://');}catch{problems.push('HERD_DEVNET_RPC_URL is not a complete URL');}}
 if(env.HERD_NETWORK!=='devnet')problems.push('Set HERD_NETWORK to devnet');
 if(env.HERD_ENABLE_TRANSACTIONS!=='false')problems.push('Set HERD_ENABLE_TRANSACTIONS to false');
 if(env.RAILWAY_PROJECT_ID&&!env.RAILWAY_VOLUME_MOUNT_PATH)problems.push('Persistent volume missing: attach a volume to this service at /data');
 return problems;
}
async function main(){
 const problems=configProblems(process.env);
 if(problems.length){for(const p of problems)console.error('CONFIG: '+p);process.exitCode=2;return}
 const endpoint=process.env.HERD_DEVNET_RPC_URL;
 const directory=resolve(process.env.RAILWAY_VOLUME_MOUNT_PATH||process.env.HERD_STATE_DIR||'./state');
 console.log('HERD devnet analytics worker started; transactions disabled');
 const call=(method,params)=>devnetRpc(method,params,endpoint);
 while(true){
  try{const r=await runReadOnlyRound({directory,call});console.log(JSON.stringify(r));if(r.status==='blocked'||r.status==='locked'){process.exitCode=2;break}}
  catch(e){const safe=safeError(e);console.error('Read-only tick failed: '+safe+'; no transaction sent. Operator review required.');process.exitCode=2;break}
  if(process.argv.includes('--once'))break;
  await new Promise(resolve=>setTimeout(resolve,Math.max(100,nextBoundary(Date.now())-Date.now())));
 }
}
if(process.argv[1]&&pathToFileURL(resolve(process.argv[1])).href===import.meta.url)main().catch(()=>{console.error('Runner configuration rejected');process.exitCode=2});
