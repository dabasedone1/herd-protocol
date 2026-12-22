// Bounded persistent devnet holder observation review. No reward allocation or custody.
import {createHash} from 'node:crypto';
import {mkdir,open,readFile,rename,unlink,lstat} from 'node:fs/promises';
import {join} from 'node:path';
import {reviewTrackedMintWindow,validateHolderExpansion} from './mint-window-review.mjs';
import {replayMintObservations} from './mint-observation-ledger.mjs';
import {replayClassifiedHolderLots} from './holder-lot-review.mjs';
import {validateDiscoveryScope} from './trader-discovery.mjs';

const file='holder-cursor-readonly.json';
const check=(ok,m)=>{if(!ok)throw Error(m)};
const nat=x=>Number.isSafeInteger(x)&&x>=0;
const addr=x=>typeof x==='string'&&/^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(x);
const sig=x=>typeof x==='string'&&/^[1-9A-HJ-NP-Za-km-z]{64,88}$/.test(x);
const keys=(x,ks)=>x&&typeof x==='object'&&!Array.isArray(x)&&Object.keys(x).length===ks.length&&ks.every(k=>Object.hasOwn(x,k));
const canonical=x=>Array.isArray(x)?x.map(canonical):x&&typeof x==='object'?Object.fromEntries(Object.keys(x).sort().map(k=>[k,canonical(x[k])])):x;
const hash=x=>createHash('sha256').update(JSON.stringify(canonical(x))).digest('hex');
const eq=(a,b)=>hash(a)===hash(b);
const sorted=(a,b)=>a<b?-1:a>b?1:0;
function amount(x){check(typeof x==='string'&&/^(0|[1-9][0-9]{0,19})$/.test(x),'Invalid holder atomic amount');const n=BigInt(x);check(n<2n**64n,'Holder amount overflow');return n}
function scope(x){check(x?.network==='devnet'&&x.mode==='read-only'&&typeof x.campaign==='string'&&/^[A-Za-z0-9_-]{1,100}$/.test(x.campaign),'Devnet read-only holder journal only');return {network:x.network,mode:x.mode,campaign:x.campaign}}
function accounts(rows,supply){
 check(Array.isArray(rows)&&rows.length>0&&rows.length<=31&&rows.every(r=>keys(r,['account','owner','atomicAmount'])&&addr(r.account)&&addr(r.owner))&&new Set(rows.map(r=>r.account)).size===rows.length,'Invalid bounded holder account scope');
 check(rows.reduce((n,r)=>n+amount(r.atomicAmount),0n)===amount(supply),'Holder account supply mismatch');return [...rows].sort((a,b)=>sorted(a.account,b.account));
}
function anchors(rows,slot,tracked){
 check(Array.isArray(rows)&&rows.length===tracked.size&&new Set(rows.map(a=>a.address)).size===tracked.size&&rows.every(a=>keys(a,['address','signature','slot'])&&tracked.has(a.address)&&sig(a.signature)&&nat(a.slot)&&a.slot<=slot),'All reviewed holder indexes must be anchored');
 return [...rows].sort((a,b)=>sorted(a.address,b.address));
}
function config(x){
 const s=scope(x);
 check(keys(x,['network','mode','campaign','mint','supplyAtomic','treasury','trackedOwners','buyScopes','opening','anchors','limits'])&&addr(x.mint)&&addr(x.treasury)&&x.mint!==x.treasury&&amount(x.supplyAtomic)>0n&&keys(x.opening,['slot','asOf','accounts'])&&nat(x.opening.slot)&&nat(x.opening.asOf),'Invalid holder opening configuration');
 const opening={slot:x.opening.slot,asOf:x.opening.asOf,accounts:accounts(x.opening.accounts,x.supplyAtomic)};
 const tracked=new Set([x.mint,...opening.accounts.map(a=>a.account)]);check(tracked.size===opening.accounts.length+1,'Mint/account alias');
 check(Array.isArray(x.trackedOwners)&&x.trackedOwners.length>0&&x.trackedOwners.length<=31&&new Set(x.trackedOwners).size===x.trackedOwners.length&&x.trackedOwners.every(w=>addr(w)&&w!==x.treasury),'Reviewed tracked owners required');
 check(Array.isArray(x.buyScopes)&&x.buyScopes.length>0&&x.buyScopes.length<=2,'Missing scoped buy routes');
 const buyScopes=x.buyScopes.map(validateDiscoveryScope).sort((a,b)=>sorted(a.route,b.route));
 check(buyScopes.every(q=>q.mint===x.mint&&q.treasury===x.treasury&&tracked.has(q.baseVault))&&new Set(buyScopes.map(q=>q.route)).size===buyScopes.length,'Conflicting holder buy scope');
 const limits=x.limits;check(keys(limits,['pageSize','maxPages','maxReceipts'])&&[limits.pageSize,limits.maxPages,limits.maxReceipts].every(n=>nat(n)&&n>0)&&limits.pageSize<=1000&&limits.maxPages<=100&&limits.maxReceipts<=5000,'Invalid holder scan bounds');
 // Reuse strict mint-ledger opening validation before accepting local state.
 replayMintObservations({...s,mint:x.mint,supplyAtomic:x.supplyAtomic,opening:opening.accounts,openingSlot:opening.slot,receipts:[]});
 return {...s,mint:x.mint,supplyAtomic:x.supplyAtomic,treasury:x.treasury,trackedOwners:[...x.trackedOwners].sort(sorted),buyScopes,opening,anchors:anchors(x.anchors,opening.slot,tracked),limits:{...limits}};
}
function initial(c){return {checkpoint:c.opening,anchors:c.anchors,observations:[],seen:new Set(c.anchors.map(a=>a.signature)),checksum:hash(c),windows:0}}
function apply(v,c,r){
 const hasExpansion=Object.hasOwn(r,'expansion'),expansion=validateHolderExpansion(v.checkpoint,c.mint,hasExpansion?r.expansion:[]);
 check(hasExpansion===(expansion.length>0),'Invalid holder cohort expansion record');
 check(keys(r,['checkpoint','anchors','observations','previousChecksum','checksum',...(hasExpansion?['expansion']:[])])&&r.previousChecksum===v.checksum,'Invalid holder journal record');
 const {checksum,...body}=r;check(checksum===hash(body),'Holder journal checksum mismatch');
 const cp=r.checkpoint;
 check(keys(cp,['slot','asOf','accounts'])&&nat(cp.slot)&&cp.slot>v.checkpoint.slot&&nat(cp.asOf)&&cp.asOf>=v.checkpoint.asOf&&Array.isArray(r.observations)&&r.observations.length<=c.limits.maxReceipts&&v.observations.length+r.observations.length<=10000,'Holder history review bound or checkpoint regression');
 const after=accounts(cp.accounts,c.supplyAtomic),ledger=new Map(v.checkpoint.accounts.map(a=>[a.account,{owner:a.owner,amount:amount(a.atomicAmount)}])),head=new Map(v.anchors.map(a=>[a.address,a]));
 const pending=new Map(expansion.map(a=>[a.account,a]));
 check(after.length===ledger.size+pending.size&&after.every(a=>(ledger.get(a.account)??pending.get(a.account))?.owner===a.owner),'Expanded or changed holder account cohort requires review');
 const next=anchors(r.anchors,cp.slot,new Set([...head.keys(),...pending.keys()]));
 let slot=v.checkpoint.slot,order=-1,time=v.checkpoint.asOf;
 for(const o of r.observations){
  check(sig(o.signature)&&!v.seen.has(o.signature)&&nat(o.slot)&&o.slot>v.checkpoint.slot&&o.slot<=cp.slot&&nat(o.order)&&(o.slot>slot||o.slot===slot&&o.order>order)&&nat(o.time)&&o.time>=time&&o.time<=cp.asOf&&/^[a-f0-9]{64}$/.test(o.receiptDigest)&&Array.isArray(o.createdAccounts)&&new Set(o.createdAccounts).size===o.createdAccounts.length&&o.createdAccounts.length<=expansion.length&&o.observedTotalAtomic===c.supplyAtomic,'Invalid or replayed holder receipt');
  for(const account of o.createdAccounts){
   const a=pending.get(account);
   check(a&&a.creationSignature===o.signature&&a.creationSlot===o.slot&&Array.isArray(o.receiptAddresses)&&o.receiptAddresses.includes(account),'Unreconciled new holder account creation');
   ledger.set(account,{owner:a.owner,amount:0n});head.set(account,{address:account,signature:o.signature,slot:o.slot});pending.delete(account);
  }
  check(Array.isArray(o.receiptAddresses)&&o.receiptAddresses.length>0&&new Set(o.receiptAddresses).size===o.receiptAddresses.length&&o.receiptAddresses.every(a=>head.has(a))&&Array.isArray(o.moves),'Missing holder receipt index evidence');
  for(const m of o.moves){
   const from=ledger.get(m.source),to=ledger.get(m.destination),n=amount(m.atomicAmount);
   check(from&&to&&m.source!==m.destination&&from.owner===m.sourceOwner&&to.owner===m.destinationOwner&&n>0n&&from.amount>=n&&o.receiptAddresses.includes(m.source)&&o.receiptAddresses.includes(m.destination)&&o.receiptAddresses.includes(c.mint),'Unreconciled holder account movement');
   from.amount-=n;to.amount+=n;
  }
  for(const a of o.receiptAddresses)head.set(a,{address:a,signature:o.signature,slot:o.slot});
  v.seen.add(o.signature);v.observations.push(o);slot=o.slot;order=o.order;time=o.time;
 }
 check(pending.size===0&&after.every(a=>ledger.get(a.account).amount===amount(a.atomicAmount))&&next.every(a=>eq(a,head.get(a.address))),'Holder closing account or anchor mismatch');
 v.checkpoint={slot:cp.slot,asOf:cp.asOf,accounts:after};v.anchors=next;v.checksum=checksum;v.windows++;
}
function view(v,c){
 // Always replay from the reviewed opening checkpoint so a new window or
 // restart cannot reset previously observed purchase age.
 const lots=replayClassifiedHolderLots({...scope(c),opening:c.opening.accounts,closing:v.checkpoint.accounts,observations:v.observations,trackedOwners:c.trackedOwners,asOf:v.checkpoint.asOf});
 return {...scope(c),...lots,status:'read-only-holder-observations',watermark:v.checkpoint.slot,windows:v.windows,observedAccountCount:v.checkpoint.accounts.length,cursorCommitted:true,checkpointsSourceAuthenticated:false,eligibleRecipients:0,spendableLamports:'0',transactionsSent:0};
}
function verify(state,expected){
 check(keys(state,['version','config','openingChecksum','records'])&&state.version===1&&Array.isArray(state.records)&&state.records.length<=2000,'Invalid or oversized holder journal');
 const c=config(state.config);check(c.campaign===scope(expected).campaign&&state.openingChecksum===hash(c),'Holder journal opening mismatch');
 const v=initial(c);for(const r of state.records)apply(v,c,r);const result=view(v,c);return {v,c,result};
}
async function load(dir){const p=join(dir,file),f=await lstat(p);check(f.isFile()&&(f.mode&0o077)===0&&f.size<=32*1024*1024,'Private bounded holder journal required');return JSON.parse(await readFile(p,'utf8'))}
async function persist(dir,state){
 const encoded=JSON.stringify(state);check(Buffer.byteLength(encoded)<=32*1024*1024,'Holder journal size limit');
 const tmp=join(dir,file+'.tmp'),fd=await open(tmp,'wx',0o600);
 try{await fd.writeFile(encoded);await fd.sync()}finally{await fd.close()}
 await rename(tmp,join(dir,file));const parent=await open(dir,'r');try{await parent.sync()}finally{await parent.close()}
}
async function locked(dir,fn){
 const p=join(dir,file+'.lock'),fd=await open(p,'wx',0o600);
 try{
  try{await lstat(join(dir,file+'.tmp'));throw Error('Interrupted holder journal write requires review')}catch(e){if(e.code!=='ENOENT')throw e}
  return await fn();
 }finally{await fd.close();await unlink(p)}
}
export async function initializeHolderCursor(dir,input){
 const c=config(structuredClone(input));await mkdir(dir,{recursive:true,mode:0o700});
 return locked(dir,async()=>{
  try{await load(dir);throw Error('Holder cursor already exists')}catch(e){if(e.code!=='ENOENT')throw e}
  const state={version:1,config:c,openingChecksum:hash(c),records:[]};await persist(dir,state);return view(initial(c),c);
 });
}
export async function readHolderCursor(dir,input){return verify(await load(dir),scope(input)).result}
// Internal detailed evidence, never a public analytics response.
export async function readHolderCursorEvidence(dir,input){
 const state=await load(dir),{v,c,result}=verify(state,scope(input));
 return {config:c,checkpoint:v.checkpoint,anchors:v.anchors,checksum:v.checksum,lineage:[state.openingChecksum,...state.records.map(r=>r.checksum)],observations:v.observations,summary:result};
}
export async function refreshHolderCursor(dir,input){
 const s=scope(input);check(keys(input,['network','mode','campaign','call',...(Object.hasOwn(input,'expandedAccounts')?['expandedAccounts']:[])])&&typeof input.call==='function','Read-only holder RPC adapter required');
 const call=input.call,requestedExpansion=structuredClone(Object.hasOwn(input,'expandedAccounts')?input.expandedAccounts:[]);
 return locked(dir,async()=>{
  const state=await load(dir),{v,c,result}=verify(state,s);
  check(state.records.length<2000,'Holder review window limit; no automatic history pruning');
  const expansion=validateHolderExpansion(v.checkpoint,c.mint,requestedExpansion);
  const r=await reviewTrackedMintWindow({...s,mint:c.mint,supplyAtomic:c.supplyAtomic,checkpoint:{slot:v.checkpoint.slot,accounts:v.checkpoint.accounts},anchors:v.anchors,expandedAccounts:expansion,...c.limits,holderReview:{treasury:c.treasury,trackedOwners:c.trackedOwners,buyScopes:c.buyScopes},call});
  if(r.status!=='tracked-window-consistent-not-committed')return {...result,status:r.status,reason:r.reason,cursorCommitted:false,proposedWatermark:r.snapshotSlot};
  check(r.holderEvidence&&r.holderEvidence.observations.length===r.observedReceipts&&r.candidateCheckpoint.slot===r.snapshotSlot,'Holder evidence/snapshot mismatch');
  const cp={slot:r.snapshotSlot,asOf:r.holderEvidence.asOf,accounts:accounts(r.candidateCheckpoint.accounts,c.supplyAtomic)},nextAnchors=anchors(r.candidateAnchors,cp.slot,new Set([...v.anchors.map(a=>a.address),...expansion.map(a=>a.account)]));
  if(cp.slot===v.checkpoint.slot){check(!r.observedReceipts&&eq(cp,v.checkpoint)&&eq(nextAnchors,v.anchors),'Conflicting same-slot holder snapshot');return {...result,status:'unchanged'}}
  const body={checkpoint:cp,anchors:nextAnchors,observations:r.holderEvidence.observations,previousChecksum:v.checksum,...(expansion.length?{expansion}:{})},record={...body,checksum:hash(body)};
  const next={...state,records:[...state.records,record]},reviewed=verify(next,s);
  await persist(dir,next);return {...reviewed.result,newObservedReceipts:r.observedReceipts};
 });
}
