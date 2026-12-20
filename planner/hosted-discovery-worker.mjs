// Hosted read-only observation sampler. Never signs, spends, or nominates recipients.
// A sample is not a complete transaction history. Each UTC bucket is attempted at most once.
import {DatabaseSync} from 'node:sqlite';
import {mkdirSync,openSync,closeSync,lstatSync} from 'node:fs';
import {join,resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {PROGRAMS,makeReadRpc,persistSample} from './pump-discovery.mjs';
import {scanHeliusWindow,verifyFinalizedHead} from './helius-discovery-window.mjs';
import {screenObservedWallets} from './wallet-screen.mjs';
import {reviewPrelaunchQueue,appendPositiveExclusions} from './prelaunch-queue.mjs';
import {custodyConfig} from './custody-config.mjs';
const check=(ok,m)=>{if(!ok)throw Error(m)};
const nat=n=>Number.isSafeInteger(n)&&n>=0;
export const INTERVAL=120000, DAILY_CAP=720, MAX_ESTIMATED_CREDITS_PER_TICK=40;
const common={component:'mainnet-discovery',network:'mainnet-beta',mode:'read-only',completeHistoryVerified:false,eligibleRecipients:0,transactionsSent:0};
export function openBudget(directory){
 mkdirSync(directory,{recursive:true,mode:0o700});
 const dir=lstatSync(directory);check(dir.isDirectory()&&!dir.isSymbolicLink()&&(dir.mode&0o077)===0,'Private discovery directory required');
 const path=join(directory,'budget.sqlite');try{const fd=openSync(path,'wx',0o600);closeSync(fd)}catch(e){if(e.code!=='EEXIST')throw e}
 const f=lstatSync(path);check(f.isFile()&&!f.isSymbolicLink()&&(f.mode&0o077)===0,'Private budget database required');
 const db=new DatabaseSync(path);db.exec('PRAGMA journal_mode=WAL;PRAGMA synchronous=FULL;PRAGMA busy_timeout=5000;CREATE TABLE IF NOT EXISTS attempts(bucket INTEGER PRIMARY KEY,day INTEGER NOT NULL,status TEXT NOT NULL);');return db;
}
export function reserveTick(db,now){
 check(nat(now),'Invalid clock');const bucket=Math.floor(now/INTERVAL)*INTERVAL,day=Math.floor(now/86400000);
 db.exec('BEGIN IMMEDIATE');try{
 const count=db.prepare('SELECT COUNT(*) AS n FROM attempts WHERE day=?').get(day).n;
 if(db.prepare('SELECT 1 FROM attempts WHERE bucket=?').get(bucket)){db.exec('COMMIT');return {status:'already-attempted',bucket,count}}
 if(count>=DAILY_CAP){db.exec('COMMIT');return {status:'daily-cap-reached',bucket,count}}
 db.prepare('INSERT INTO attempts VALUES(?,?,?)').run(bucket,day,'reserved');db.exec('COMMIT');return {status:'reserved',bucket,count:count+1};
 }catch(e){db.exec('ROLLBACK');throw e}
}
export async function runHostedTick({directory,call,clock=Date.now,scan=scanHeliusWindow,head=verifyFinalizedHead,screen=screenObservedWallets,review=reviewPrelaunchQueue,custody=custodyConfig({})}){
 const db=openBudget(directory);
 try{
 const reservation=reserveTick(db,clock());
 if(reservation.status!=='reserved')return {...common,...reservation};
 try{
 const verifiedHead=await head({call,clock});const slot=verifiedHead.slot;check(nat(slot)&&slot>=20,'Invalid finalized head');
 const sources=[],rows=[];
 for(const program of PROGRAMS){
 const r=await scan({call,program,fromSlot:slot-19,throughSlot:slot,pageLimit:100,maxPages:1,clock,verifiedHead});
 check(r.network==='mainnet-beta'&&r.mode==='read-only'&&r.eligibleRecipients===0&&r.transactionsSent===0,'Invalid scan mode');
 sources.push({venue:program===PROGRAMS[0]?'pump':'pumpswap',examined:r.examined,observed:r.observations.length,rejected:r.rejected,providerWindowExhausted:r.providerWindowExhausted});
 rows.push(...r.observations);
 }
 const indexed=persistSample(join(directory,'observations.sqlite'),{...common,snapshotSlot:slot,asOf:clock(),sources,observations:rows});
 let screening;try{screening=await screen({path:join(directory,'observations.sqlite'),call,clock,minContextSlot:slot})}catch{screening={status:'screening-failed',eligibleRecipients:0}}
 let queue;try{const statePath=join(directory,'observations.sqlite');appendPositiveExclusions(statePath,custody.exclusions);const q=review(statePath,{asOf:clock()});queue={status:q.status,reviewableCount:q.reviewableCount,eligibleRecipients:0}}catch{queue={status:'review-unavailable',eligibleRecipients:0}}
 db.prepare('UPDATE attempts SET status=? WHERE bucket=?').run('complete',reservation.bucket);
 return {...common,status:'sample-indexed',slot,bucket:reservation.bucket,sources,screening,queue,custodyStatus:custody.status,observedTransactions:rows.length,inserted:indexed.inserted,uniqueObservedWallets90d:indexed.uniqueObservedWallets90d,attemptsToday:reservation.count,estimatedDailyCreditCeiling:DAILY_CAP*MAX_ESTIMATED_CREDITS_PER_TICK};
 }catch(e){db.prepare('UPDATE attempts SET status=? WHERE bucket=?').run('incomplete',reservation.bucket);throw e}
 }finally{db.close()}
}
async function main(){
 check(process.env.HERD_NETWORK==='devnet'&&process.env.HERD_ENABLE_TRANSACTIONS==='false','Devnet service with explicitly disabled transactions required');
 const url=process.env.HERD_MAINNET_RPC_URL;check(url&&new URL(url).hostname==='mainnet.helius-rpc.com','Dedicated Helius endpoint required');
 check(process.env.RAILWAY_VOLUME_MOUNT_PATH||process.env.HERD_DISCOVERY_STATE_DIR,'Persistent discovery volume required');
 const directory=resolve(process.env.HERD_DISCOVERY_STATE_DIR||join(process.env.RAILWAY_VOLUME_MOUNT_PATH,'mainnet-discovery'));
 const custody=custodyConfig(process.env);
 let failures=0;
 console.log(JSON.stringify({...common,status:'worker-started',intervalMs:INTERVAL}));
 do{
  try{const r=await runHostedTick({directory,custody,call:makeReadRpc(url,{maxCalls:12})});console.log(JSON.stringify(r));failures=0}
  catch(e){failures++;const m=String(e.message);console.error(JSON.stringify({...common,status:'sample-failed',consecutiveFailures:failures,reason:/^Read-only mainnet RPC failed: [A-Za-z]+$/.test(m)?m:'Incomplete scan or persistent state error'}));if(failures>=3||process.argv.includes('--once')){process.exitCode=2;return}}
  if(process.argv.includes('--once'))return;
  await new Promise(resolve=>setTimeout(resolve,Math.max(100,INTERVAL-Date.now()%INTERVAL)));
 }while(true);
}
if(process.argv[1]&&import.meta.url===pathToFileURL(resolve(process.argv[1])).href)main().catch(()=>{console.error(JSON.stringify({...common,status:'configuration-rejected'}));process.exitCode=2});
