// No AI runtime, signer, or transaction submission path. Devnet analytics only.
import {readTestAnalytics,testRoundTick,devnetRpc} from './analytics.mjs';
import {mkdir,readFile,writeFile,rename,open,unlink} from 'node:fs/promises';
import {join,resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
export const INTERVAL=900000;
export const nextBoundary=now=>(Math.floor(now/INTERVAL)+1)*INTERVAL;
export async function runReadOnlyRound({directory,call,now=Date.now()}){
 await mkdir(directory,{recursive:true,mode:0o700});
 const lock=join(directory,'round.lock'),file=join(directory,'snapshot.json'),temp=join(directory,'snapshot.tmp');
 // Fail closed on an overlapping or interrupted worker. Only operator can clear stale lock.
 let fd;try{fd=await open(lock,'wx',0o600)}catch(e){if(e.code==='EEXIST')return {status:'locked',transactionsSent:0};throw e}
 try{
  let previous=null;try{previous=JSON.parse(await readFile(file,'utf8'))}catch(e){if(e.code!=='ENOENT')throw e}
  const boundary=Math.floor(now/INTERVAL)*INTERVAL;
  if(previous?.tick?.boundary>=boundary&&previous.tick.status==='dry-run only')return {status:'already processed',transactionsSent:0,boundary};
  const snapshot=await readTestAnalytics(call,now,previous?.snapshot);
  const tick=snapshot.unclassified.length?{boundary:null,nextBoundary:nextBoundary(now),status:'blocked',reason:'Unclassified activity',transactionsSent:0}:testRoundTick(previous?.tick?.status==='blocked'?null:previous?.tick,snapshot,now);
  await writeFile(temp,JSON.stringify({snapshot,tick}),{mode:0o600});await rename(temp,file);
  return {status:tick.status,boundary:tick.boundary,transactionsSent:0,receipts:snapshot.transactions,unclassified:snapshot.unclassified};
 }finally{await fd.close();await unlink(lock)}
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
  catch(e){const msg=String(e?.message??'');const safe=/^(Devnet genesis mismatch|Devnet RPC connection failed|Devnet RPC HTTP [0-9]{3}|Devnet RPC rejected [A-Za-z0-9]+|Devnet RPC retry limit|Known test transaction missing from finalized page|Historical claim\/payout totals do not reconcile)$/.test(msg)?msg:'Unexpected read-only error (details withheld)';console.error('Read-only tick failed: '+safe+'; no transaction sent. Operator review required.');process.exitCode=2;break}
  if(process.argv.includes('--once'))break;
  await new Promise(resolve=>setTimeout(resolve,Math.max(100,nextBoundary(Date.now())-Date.now())));
 }
}
if(process.argv[1]&&pathToFileURL(resolve(process.argv[1])).href===import.meta.url)main().catch(()=>{console.error('Runner configuration rejected');process.exitCode=2});
