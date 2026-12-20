// Durable synthetic receipt journal; no blockchain client, transaction submission or retries.
import {createHash} from 'node:crypto';
import {mkdir,open,readFile,rename,unlink} from 'node:fs/promises';
import {join} from 'node:path';
import {reconcileRewardSettlementFixtures} from './reward-settlement.mjs';
import {reconcileAirdropSettlementFixtures} from './airdrop-settlement.mjs';
const check=(ok,m)=>{if(!ok)throw Error(m)};
const label=x=>typeof x==='string'&&/^fixture-[A-Za-z0-9_-]{1,100}$/.test(x);
const nat=x=>Number.isSafeInteger(x)&&x>=0;
const keys=(x,ks)=>x&&typeof x==='object'&&!Array.isArray(x)&&Object.keys(x).length===ks.length&&ks.every(k=>Object.hasOwn(x,k));
const file='settlement-fixture-journal.json';
function canonical(x){if(Array.isArray(x))return x.map(canonical);if(x&&typeof x==='object')return Object.fromEntries(Object.keys(x).sort().map(k=>[k,canonical(x[k])]));return x}
const hash=x=>createHash('sha256').update(JSON.stringify(canonical(x))).digest('hex');
function scope(s){check(s?.network==='devnet'&&s.mode==='fixture-only'&&label(s.campaign),'Devnet settlement journal fixture only');return {network:'devnet',mode:'fixture-only',campaign:s.campaign}}
function evaluate(kind,context,receipts,observedAt,campaign){
 check(['reward','airdrop'].includes(kind)&&context?.plannerInput?.campaign===campaign&&nat(observedAt)&&Array.isArray(receipts),'Invalid settlement record scope');
 if(kind==='reward'){
  check(keys(context,['plannerInput','feePayer']),'Invalid reward context');
  return reconcileRewardSettlementFixtures({...context,receipts,observedAt});
 }
 check(keys(context,['plannerInput']),'Invalid airdrop context');
 return reconcileAirdropSettlementFixtures({...context,receipts,observedAt});
}
const recordId=(kind,context)=>kind+':'+context.plannerInput.roundId;
function verify(state,s){
 check(keys(state,['version','network','mode','campaign','records'])&&state.version===1&&state.network===s.network&&state.mode===s.mode&&state.campaign===s.campaign&&Array.isArray(state.records),'Settlement journal scope or schema mismatch');
 const records=new Map(),signatures=new Map();
 for(const r of state.records){
  check(keys(r,['id','kind','context','receipts','observedAt','checksum'])&&r.id===recordId(r.kind,r.context)&&!records.has(r.id),'Invalid or duplicate journal record');
  const {checksum,...content}=r;check(checksum===hash(content),'Settlement journal checksum mismatch');
  const result=evaluate(r.kind,r.context,r.receipts,r.observedAt,s.campaign);
  for(const receipt of r.receipts){check(!signatures.has(receipt.signature),'Duplicate receipt in journal');signatures.set(receipt.signature,{id:r.id,fingerprint:hash(receipt)})}
  records.set(r.id,{r,result});
 }
 return {records,signatures};
}
async function load(dir){return JSON.parse(await readFile(join(dir,file),'utf8'))}
async function write(dir,state){
 const tmp=join(dir,file+'.tmp'),fd=await open(tmp,'wx',0o600);
 try{await fd.writeFile(JSON.stringify(state));await fd.sync()}finally{await fd.close()}
 await rename(tmp,join(dir,file));const parent=await open(dir,'r');try{await parent.sync()}finally{await parent.close()}
}
async function locked(dir,fn){const path=join(dir,'settlement-fixture.lock'),fd=await open(path,'wx',0o600);try{return await fn()}finally{await fd.close();await unlink(path)}}
export async function initializeSettlementJournal(dir,input){
 const s=scope(input);await mkdir(dir,{recursive:true,mode:0o700});
 return locked(dir,async()=>{try{await load(dir);throw Error('Journal already exists')}catch(e){if(e.code!=='ENOENT')throw e}await write(dir,{version:1,...s,records:[]});return {status:'initialized-fixture-only',transactionsSent:0}});
}
export async function readSettlementJournal(dir,input){
 const s=scope(input),{records,signatures}=verify(await load(dir),s);
 return {status:'replayed-fixture-only',records:[...records.values()].map(({r,result})=>({id:r.id,result})),receiptCount:signatures.size,transactionsSent:0};
}
export async function appendSettlementFixtures(dir,input){
 check(keys(input,['network','mode','campaign','kind','context','receipts','observedAt']),'Invalid journal append fields');
 const s=scope(input),{kind,context,receipts,observedAt}=input;
 check(['airdrop','reward'].includes(kind)&&context?.plannerInput?.campaign===s.campaign&&Array.isArray(receipts)&&nat(observedAt),'Invalid append scope');
 const id=recordId(kind,context);
 return locked(dir,async()=>{
  const state=await load(dir),{records,signatures}=verify(state,s),old=records.get(id)?.r;
  if(old){check(hash(old.context)===hash(context),'Frozen obligation or quote changed');check(observedAt>=old.observedAt,'Observation time regressed')}
  // Validate append against full history rather than trusting any caller-supplied status.
  const added=[];
  for(const receipt of receipts){
   const known=signatures.get(receipt?.signature),fingerprint=hash(receipt);
   if(known){check(known.id===id&&known.fingerprint===fingerprint,'Conflicting or cross-round receipt replay');continue}
   signatures.set(receipt?.signature,{id,fingerprint});added.push(receipt);
  }
  const combined=[...(old?.receipts??[]),...added];
  const result=evaluate(kind,context,combined,observedAt,s.campaign);
  if(old&&added.length===0&&observedAt===old.observedAt)return {id,result,replayed:true,transactionsSent:0};
  const content={id,kind,context:structuredClone(context),receipts:structuredClone(combined),observedAt},record={...content,checksum:hash(content)};
  const next={...state,records:old?state.records.map(r=>r.id===id?record:r):[...state.records,record]};
  verify(next,s);await write(dir,next);return {id,result,replayed:false,transactionsSent:0};
 });
}
