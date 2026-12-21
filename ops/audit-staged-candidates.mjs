// One-shot private staging acceptance check. No network, no signer, no live queue.
import {openSync,closeSync,fstatSync,readSync,lstatSync,realpathSync,constants,mkdtempSync,rmSync} from 'node:fs';
import {dirname,resolve,sep,join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {createHash} from 'node:crypto';
import {readStagedCandidateQueue,reviewStagedFixedFunding} from './staged-candidate-bridge.mjs';
import {initializeDeliveryExclusions,importFixedDeliveryHistory} from '../planner/delivery-exclusion-index.mjs';
import {readFixedDeliveryObservation} from '../planner/buyback-delivery-evidence.mjs';
const check=(ok,m)=>{if(!ok)throw Error(m)};
const repo=realpathSync(fileURLToPath(new URL('..',import.meta.url)));
const hash=b=>createHash('sha256').update(b).digest('hex');
const digest=x=>typeof x==='string'&&/^[a-f0-9]{64}$/.test(x);
const shape=(x,keys)=>x&&typeof x==='object'&&!Array.isArray(x)&&Object.keys(x).sort().join(',')===[...keys].sort().join(',');
function privatePath(raw){
 check(typeof raw==='string'&&raw.length>0,'Missing path');
 const p=resolve(raw),dir=dirname(p),st=lstatSync(dir);
 check(st.isDirectory()&&(st.mode&0o077)===0&&realpathSync(dir)===dir&&p!==repo&&!p.startsWith(repo+sep),'Private external directory required');
 return p;
}
function pinnedJson(path,expected,max){
 check(digest(expected),'Independent digest required');
 const fd=openSync(privatePath(path),constants.O_RDONLY|constants.O_NOFOLLOW|constants.O_NONBLOCK);
 try{
  const a=fstatSync(fd);check(a.isFile()&&a.nlink===1&&(a.mode&0o077)===0&&a.size>0&&a.size<=max,'Private bounded source required');
  const b=Buffer.alloc(a.size);let off=0;
  while(off<b.length){const n=readSync(fd,b,off,b.length-off,off);check(n>0,'Source shortened');off+=n}
  const z=fstatSync(fd);check(a.size===z.size&&a.mtimeMs===z.mtimeMs&&a.ctimeMs===z.ctimeMs&&hash(b)===expected,'Pinned source changed');
  return JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(b));
 }finally{closeSync(fd)}
}
export async function auditStagedCandidates({db,csv,manifest,manifestSha256,fixedExport,fixedSha256}){
 const path=privatePath(db),csvPath=privatePath(csv),descriptor=privatePath(manifest);
 check(new Set([path,csvPath,descriptor]).size===3,'Separate private sources required');
 const m=pinnedJson(descriptor,manifestSha256,1024*1024);
 check(shape(m,['scope','transfer','checkpoint'])&&shape(m.scope,['network','mode','campaign'])&&m.scope.network==='devnet'&&m.scope.mode==='candidate-only'&&/^[A-Za-z0-9_-]{1,100}$/.test(m.scope.campaign)&&shape(m.transfer,['sha256','bytes','candidates'])&&shape(m.checkpoint,['revision','expectedDigest','expectedExclusionRevision','expectedInitialCustodyWallets','expectedAdditionalExclusions']),'Invalid independent staging descriptor');
 check((fixedExport===undefined)===(fixedSha256===undefined),'Incomplete fixed evidence binding');
 const transfer={manifest:m.transfer,checkpoint:{...m.checkpoint,csvPath}};
 const result=readStagedCandidateQueue(path,m.scope,transfer).status;
 const summary={status:'verified-private-candidate-stage-only',network:'devnet',mode:'candidate-only',candidateRevision:result.revision,candidateCount:result.candidates,activeRowsVerified:result.activeRowsVerified,pendingCandidates:result.pendingCandidates,excludedCandidates:result.excluded,exclusionsVerified:result.exclusionsVerified,exclusionRevision:result.exclusionRevision,transferVerified:true,completeHistoryVerified:false,eligibleRecipients:0,transactionsEnabled:false,transactionsSent:0,engineActivated:false};
 if(fixedExport!==undefined){
  const archive=privatePath(fixedExport);check(![path,csvPath,descriptor].includes(archive),'Separate evidence required');
  const bundle=pinnedJson(archive,fixedSha256,16*1024*1024);
  const {scope:deliveryScope}=readFixedDeliveryObservation(bundle,'analytics');
  const tmp=mkdtempSync(join(dirname(path),'.historical-audit-'));
  try{
   const deliveryPath=join(tmp,'historical.sqlite');initializeDeliveryExclusions(deliveryPath,deliveryScope);importFixedDeliveryHistory(deliveryPath,deliveryScope,bundle,'analytics');
   const r=await reviewStagedFixedFunding({network:'devnet',mode:'read-only',inventoryPath:path,inventoryScope:m.scope,deliveryPath,deliveryScope},transfer,bundle);
   check(r.missingDeliveryExclusions===0&&r.transactionsSent===0&&r.eligibleRecipients===0&&r.spendableLamports==='0'&&r.spendableTokenAmount==='0','Historical review boundary mismatch');
   summary.historical={status:r.status,observedBuybackCount:r.observedBuybackCount,observedDeliveryCount:r.observedDeliveryCount,remainingResearchCandidates:r.remainingResearchCandidates,remainingAccountingLamports:r.remainingAccountingLamports,remainingObservedAcquiredRaw:r.remainingObservedAcquiredRaw,illustrativeWalletCeilingAtHistoricalCost:r.illustrativeWalletCeilingAtHistoricalCost,rawReceiptSourceAuthenticated:false,currentQuoteVerified:false,spendableLamports:'0',spendableTokenAmount:'0'};
  }finally{rmSync(tmp,{recursive:true,force:true})}
 }
 // Re-open both separately pinned sources before emitting an aggregate receipt.
 pinnedJson(descriptor,manifestSha256,1024*1024);
 const end=readStagedCandidateQueue(path,m.scope,transfer).status;
 check(JSON.stringify(end)===JSON.stringify(result),'Stage changed during audit');
 return summary;
}
if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url)){
 try{
  const flags=new Map(),allowed=new Set(['--db','--csv','--manifest','--manifest-sha256','--fixed-export','--fixed-sha256']),args=process.argv.slice(2);
  for(let i=0;i<args.length;i+=2){check(allowed.has(args[i])&&!flags.has(args[i])&&i+1<args.length,'Invalid option');flags.set(args[i],args[i+1])}
  for(const k of ['--db','--csv','--manifest','--manifest-sha256'])check(flags.has(k),'Missing required option');
  console.log(JSON.stringify(await auditStagedCandidates({db:flags.get('--db'),csv:flags.get('--csv'),manifest:flags.get('--manifest'),manifestSha256:flags.get('--manifest-sha256'),fixedExport:flags.get('--fixed-export'),fixedSha256:flags.get('--fixed-sha256')})));
 }catch{console.error('Private candidate stage audit rejected. No payment attempted.');process.exitCode=1}
}
