// Atomic synthetic reservations against a fixed, reconciled opening inventory.
// No live custody, signer, transaction construction, balance refill or release.
import {createHash} from 'node:crypto';
import {mkdir,open,readFile,rename,unlink} from 'node:fs/promises';
import {join} from 'node:path';
import {rankRecipientFixtures} from './recipient-queue.mjs';
import {sizeInventoryDistributionFixtures} from './inventory-capacity.mjs';
import {AIRDROP_BATCH_TARGET,DROP_TOKENS} from './worker-cadence.mjs';
const check=(ok,m)=>{if(!ok)throw Error(m)};
const id=x=>typeof x==='string'&&/^fixture-[A-Za-z0-9_-]{1,100}$/.test(x);
const nat=x=>Number.isSafeInteger(x)&&x>=0;
const hex=x=>typeof x==='string'&&/^[a-f0-9]{64}$/.test(x);
const keys=(x,ks)=>x&&typeof x==='object'&&!Array.isArray(x)&&Object.keys(x).length===ks.length&&ks.every(k=>Object.hasOwn(x,k));
const hash=x=>createHash('sha256').update(JSON.stringify(x)).digest('hex');
const file='inventory-reservation-fixture.json';
function amount(x){check(typeof x==='string'&&/^(0|[1-9][0-9]{0,19})$/.test(x),'Invalid exact amount');const n=BigInt(x);check(n<=18446744073709551615n,'Amount exceeds u64');return n}
function scope(x){check(x?.network==='devnet'&&x.mode==='fixture-only'&&id(x.campaign),'Devnet synthetic reservation scope only');return {network:x.network,mode:x.mode,campaign:x.campaign}}
const configKeys=['network','mode','campaign','openingId','openingAt','historyComplete','inventoryReconciled','inventoryAtomic','airdropBudgetLamports','spendCapLamports','mintDecimals','maxBatchSize','minBalanceLamports','excludedWallets','previousRecipients'];
function config(x){
 const s=scope(x);
 check(keys(x,configKeys)&&id(x.openingId)&&nat(x.openingAt)&&x.historyComplete===true&&x.inventoryReconciled===true,'Invalid opening fixture evidence');
 check(Number.isInteger(x.mintDecimals)&&x.mintDecimals>=0&&x.mintDecimals<=9&&Number.isInteger(x.maxBatchSize)&&x.maxBatchSize>0&&x.maxBatchSize<=AIRDROP_BATCH_TARGET,'Invalid fixed batch policy');
 for(const k of ['inventoryAtomic','airdropBudgetLamports','spendCapLamports','minBalanceLamports'])amount(x[k]);
 for(const k of ['excludedWallets','previousRecipients'])check(Array.isArray(x[k])&&x[k].length<=200000&&x[k].every(id)&&new Set(x[k]).size===x[k].length,'Invalid fixed exclusion evidence');
 return {...s,...Object.fromEntries(configKeys.slice(3).map(k=>[k,x[k]]))};
}
function verify(state,expected){
 const s=scope(expected);check(keys(state,['version','config','openingChecksum','records'])&&state.version===1&&Array.isArray(state.records),'Invalid reservation journal');
 const c=config(state.config);check(c.campaign===s.campaign&&state.openingChecksum===hash(c),'Opening state mismatch');
 const reserved=new Set(c.previousRecipients),excluded=new Set(c.excludedWallets),ids=new Map();
 let inventory=amount(c.inventoryAtomic),allocation=amount(c.airdropBudgetLamports),cap=amount(c.spendCapLamports),lastAt=c.openingAt,previousChecksum=state.openingChecksum;
 const perWallet=DROP_TOKENS*10n**BigInt(c.mintDecimals);
 for(const r of state.records){
  const {checksum,...body}=r;
  check(keys(r,['id','asOf','fingerprint','previousChecksum','batches','checksum'])&&id(r.id)&&!ids.has(r.id)&&nat(r.asOf)&&r.asOf>=lastAt&&hex(r.fingerprint)&&r.previousChecksum===previousChecksum&&hash(body)===checksum&&Array.isArray(r.batches),'Reservation journal record mismatch');
  for(const b of r.batches){
   check(keys(b,['wallets','maxCostLamports'])&&Array.isArray(b.wallets)&&b.wallets.length>0&&b.wallets.length<=c.maxBatchSize,'Invalid persisted batch');
   for(const w of b.wallets){check(id(w)&&!reserved.has(w)&&!excluded.has(w),'Duplicate or excluded reserved wallet');reserved.add(w)}
   const cost=amount(b.maxCostLamports);check(cost>0n,'Missing batch cost');inventory-=perWallet*BigInt(b.wallets.length);allocation-=cost;cap-=cost;
   check(inventory>=0n&&allocation>=0n&&cap>=0n,'Over-reserved inventory or SOL');
  }
  ids.set(r.id,r);lastAt=r.asOf;previousChecksum=checksum;
 }
 return {c,reserved,ids,inventory,allocation,cap,lastAt,previousChecksum};
}
function summary(v){return {network:'devnet',status:'reserved-fixture-only',remainingInventoryAtomic:String(v.inventory),remainingAirdropBudgetLamports:String(v.allocation),remainingSpendCapLamports:String(v.cap),newRecipients:v.reserved.size-v.c.previousRecipients.length,transactionsSent:0}}
async function load(dir){return JSON.parse(await readFile(join(dir,file),'utf8'))}
async function persist(dir,state){
 const tmp=join(dir,file+'.tmp'),fd=await open(tmp,'wx',0o600);
 try{await fd.writeFile(JSON.stringify(state));await fd.sync()}finally{await fd.close()}
 await rename(tmp,join(dir,file));const parent=await open(dir,'r');try{await parent.sync()}finally{await parent.close()}
}
async function locked(dir,fn){const path=join(dir,'inventory-reservation-fixture.lock'),fd=await open(path,'wx',0o600);try{return await fn()}finally{await fd.close();await unlink(path)}}
export async function initializeInventoryReservations(dir,input){
 const c=config(input);await mkdir(dir,{recursive:true,mode:0o700});
 return locked(dir,async()=>{try{await load(dir);throw Error('Inventory journal already exists')}catch(e){if(e.code!=='ENOENT')throw e}const state={version:1,config:c,openingChecksum:hash(c),records:[]};await persist(dir,state);return summary(verify(state,c))});
}
export async function readInventoryReservations(dir,input){return summary(verify(await load(dir),scope(input)))}
export async function reserveRankedInventoryFixtures(dir,input){
 const s=scope(input);
 check(keys(input,['network','mode','campaign','planId','activity','quote'])&&id(input.planId)&&keys(input.activity,['asOf','complete','wallets'])&&input.activity.complete===true&&nat(input.activity.asOf)&&Array.isArray(input.activity.wallets)&&input.activity.wallets.length<=200000&&input.activity.wallets.every(w=>id(w?.id))&&keys(input.quote,['issuedAt','expiresAt','maxBatchFeeLamports','costs'])&&Array.isArray(input.quote.costs)&&input.quote.costs.length<=200000,'Invalid reservation request');
 const fingerprint=hash(input);
 return locked(dir,async()=>{
  const state=await load(dir),v=verify(state,s),old=v.ids.get(input.planId);
  if(old){check(old.fingerprint===fingerprint,'Conflicting reservation replay');return {...summary(v),planId:old.id,batches:old.batches,replayed:true}}
  check(input.activity.asOf>=v.lastAt,'Activity snapshot regressed');
  // Rank from observations, never from arbitrary caller-supplied eligibility.
  const rank=rankRecipientFixtures({...s,...input.activity,minBalanceLamports:v.c.minBalanceLamports,excludedWallets:[...new Set([...v.reserved,...v.c.excludedWallets])]});
  const eligible=new Set(rank.queue.map(w=>w.wallet));
  const seen=new Set();for(const q of input.quote.costs){check(keys(q,['wallet','maxAdditionalLamports'])&&id(q.wallet)&&!seen.has(q.wallet),'Invalid or duplicate cost quote');seen.add(q.wallet);amount(q.maxAdditionalLamports)}
  const size=sizeInventoryDistributionFixtures({...s,...input.quote,historyComplete:true,inventoryReconciled:true,asOf:input.activity.asOf,inventoryAtomic:String(v.inventory),mintDecimals:v.c.mintDecimals,remainingAirdropBudgetLamports:String(v.allocation),remainingSpendCapLamports:String(v.cap),maxBatchSize:v.c.maxBatchSize,eligibleWallets:[...eligible],previousRecipients:[],excludedWallets:[],costs:input.quote.costs.filter(q=>eligible.has(q.wallet))});
  const body={id:input.planId,asOf:input.activity.asOf,fingerprint,previousChecksum:v.previousChecksum,batches:size.batches},record={...body,checksum:hash(body)},next={...state,records:[...state.records,record]};
  const reviewed=verify(next,s);await persist(dir,next);
  return {...summary(reviewed),planId:record.id,batches:record.batches,replayed:false,eligibleCount:rank.eligibleCount};
 });
}
