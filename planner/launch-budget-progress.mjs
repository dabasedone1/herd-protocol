// Private read-only budget continuity. Pins are retained outside this store;
// a local digest cannot authenticate RPC, custody or fee entitlement.
import {createHash} from 'node:crypto';
import {lstat,realpath} from 'node:fs/promises';
import {resolve,sep} from 'node:path';
import {fileURLToPath} from 'node:url';
import {readPrivateCursorState,withPrivateCursorWriter} from './private-cursor-store.mjs';
import {readAlignedObservationEvidence} from './aligned-observation-review.mjs';
import {reviewPairedLaunchObservationBudget} from './paired-launch-budget-review.mjs';
const FILE='launch-budget-progress-readonly.json';
const check=(ok,m)=>{if(!ok)throw Error(m)};
const hex=x=>typeof x==='string'&&/^[0-9a-f]{64}$/.test(x);
const nat=x=>Number.isSafeInteger(x)&&x>=0;
const keys=(x,ks)=>x&&typeof x==='object'&&!Array.isArray(x)&&Object.keys(x).length===ks.length&&ks.every(k=>Object.hasOwn(x,k));
const ordered=x=>Array.isArray(x)?x.map(ordered):x&&typeof x==='object'?Object.fromEntries(Object.keys(x).sort().map(k=>[k,ordered(x[k])])):x;
const hash=x=>createHash('sha256').update(JSON.stringify(ordered(x))).digest('hex');
const safety={reservationReleaseAuthorized:false,retryAuthorized:false,transactionsSent:0};
const pairKeys=['mixedChecksum','holderChecksum','watermark','asOf'];
const goodPair=p=>keys(p,pairKeys)&&hex(p.mixedChecksum)&&hex(p.holderChecksum)&&nat(p.watermark)&&nat(p.asOf);
const refKeys=['configDigest','receiptCount','receiptPrefixDigest','lineageOpening','lineageIndex','lineageHead'];
const goodRef=r=>keys(r,refKeys)&&hex(r.configDigest)&&nat(r.receiptCount)&&r.receiptCount<=10000&&hex(r.receiptPrefixDigest)&&hex(r.lineageOpening)&&nat(r.lineageIndex)&&r.lineageIndex<=2000&&hex(r.lineageHead);
const witnessKeys=['schema','network','mode','scenarioDigest','previousDigest','pair','mixed','holder','reviewDigest','digest'];

export function validateLaunchBudgetWitness(w,expectedDigest){
 check(keys(w,witnessKeys)&&w.schema===1&&w.network==='devnet'&&w.mode==='read-only'&&hex(w.scenarioDigest)&&(w.previousDigest===null||hex(w.previousDigest))&&hex(expectedDigest)&&w.digest===expectedDigest&&goodPair(w.pair)&&hex(w.reviewDigest),'Independent launch budget witness required');
 for(const k of ['mixed','holder'])check(goodRef(w[k])&&w[k].lineageHead===w.pair[k+'Checksum'],'Launch budget witness lineage mismatch');
 const {digest,...body}=w;check(hash(body)===digest,'Launch budget witness checksum mismatch');return w;
}
function prefix(j,p,k){
 check(j?.config?.network==='devnet'&&j.config.mode==='read-only'&&j.config.requireSignedMessages===true&&j.checkpoint.slot===p.watermark&&Array.isArray(j.observations)&&j.observations.length<=10000&&Array.isArray(j.lineage)&&j.lineage.length>0&&j.lineage.length<=2001&&j.lineage.every(hex)&&j.lineage.at(-1)===j.checksum&&j.checksum===p[k+'Checksum'],'Pinned strict journal evidence required');
 check(j.observations.every(o=>nat(o.slot)&&o.slot<=p.watermark),'Observation beyond paired budget watermark');
 return {configDigest:hash(j.config),receiptCount:j.observations.length,receiptPrefixDigest:hash(j.observations),lineageOpening:j.lineage[0],lineageIndex:j.lineage.length-1,lineageHead:j.checksum};
}
// Pure transition over already reviewed source evidence. Never a standalone
// RPC authentication path. The durable reader below obtains its own review.
export function deriveLaunchBudgetWitness({review,mixed,holder,pair,expectedScenarioDigest,prior=null,expectedPriorDigest=null}){
 check(goodPair(pair)&&hex(expectedScenarioDigest)&&review?.network==='devnet'&&review.mode==='read-only'&&review.status==='hypothetical-launch-budget-observations-only'&&review.scenarioDigest===expectedScenarioDigest&&review.throughSlot===pair.watermark&&review.asOf===pair.asOf&&review.mixedChecksum===pair.mixedChecksum&&review.holderChecksum===pair.holderChecksum&&review.signedMessageReviewMode===true&&review.observations===mixed?.observations?.length&&review.spendableLamports==='0'&&review.spendableTokenAmount==='0'&&review.eligibleRecipients===0&&review.transactionsSent===0&&review.reservationReleaseAuthorized===false&&review.retryAuthorized===false&&review.publicFeedEligible===false,'Pinned paired launch budget review required');
 const current={schema:1,network:'devnet',mode:'read-only',scenarioDigest:expectedScenarioDigest,pair:structuredClone(pair),mixed:prefix(mixed,pair,'mixed'),holder:prefix(holder,pair,'holder'),reviewDigest:hash(review)};
 if(prior!==null){
  const old=validateLaunchBudgetWitness(prior,expectedPriorDigest);
  check(old.scenarioDigest===expectedScenarioDigest&&pair.watermark>=old.pair.watermark&&pair.asOf>=old.pair.asOf,'Launch scenario or watermark regressed');
  for(const [k,j] of [['mixed',mixed],['holder',holder]]){
   const r=old[k],n=current[k];
   check(n.configDigest===r.configDigest&&j.observations.length>=r.receiptCount&&hash(j.observations.slice(0,r.receiptCount))===r.receiptPrefixDigest&&j.observations.slice(r.receiptCount).every(o=>o.slot>old.pair.watermark),'Launch budget receipt prefix changed or backfilled');
   check(j.lineage[0]===r.lineageOpening&&j.lineage[r.lineageIndex]===r.lineageHead,'Launch budget journal lineage fork or rollback');
  }
  const {digest,previousDigest,...before}=old;
  if(hash(before)===hash(current))return {witness:structuredClone(old),replayed:true,...safety};
  check(pair.watermark>old.pair.watermark,'Launch budget changed without advancing paired watermark');
 }else check(expectedPriorDigest===null,'Missing prior launch budget witness');
 const body={...current,previousDigest:prior?.digest??null};
 return {witness:{...body,digest:hash(body)},replayed:false,...safety};
}
export async function reviewLaunchBudgetProgress({reviewInput,prior=null,expectedPriorDigest=null}){
 const input=structuredClone(reviewInput);
 if(prior!==null)validateLaunchBudgetWitness(prior,expectedPriorDigest);
 else check(expectedPriorDigest===null,'Missing prior launch budget witness');
 const budget=await reviewPairedLaunchObservationBudget(input),{mixed,holder,report}=await readAlignedObservationEvidence(input),pair=input.expectedPair;
 check(mixed.checksum===pair.mixedChecksum&&holder.checksum===pair.holderChecksum&&report.watermark===pair.watermark&&report.asOf===pair.asOf,'Paired budget changed during progress review');
 return {review:budget,...deriveLaunchBudgetWitness({review:budget,mixed,holder,pair,expectedScenarioDigest:input.expectedDigest,prior,expectedPriorDigest})};
}
const repo=fileURLToPath(new URL('..',import.meta.url));
const contains=(a,b)=>a===b||b.startsWith(a+sep);
async function context(dir,options){
 const input=structuredClone(options),path=resolve(dir),st=await lstat(path),root=await realpath(repo),review=input.reviewInput;
 check(st.isDirectory()&&(st.mode&0o077)===0&&await realpath(path)===path&&!contains(root,path),'Dedicated private external launch budget directory required');
 check(review?.network==='devnet'&&review.mode==='read-only'&&hex(review.expectedDigest)&&goodPair(review.expectedPair),'Independent paired launch budget pins required');
 for(const source of [review.mixedDir,review.holderDir]){
  const p=await realpath(resolve(source));check(!contains(p,path)&&!contains(path,p),'Launch progress must be separate from source journals');
 }
 return {path,input};
}
async function exactCurrent(reviewInput,witness,digest){
 validateLaunchBudgetWitness(witness,digest);
 const result=await reviewLaunchBudgetProgress({reviewInput,prior:witness,expectedPriorDigest:digest});
 check(result.replayed&&result.witness.digest===digest,'Launch budget progress is behind reviewed journals');
 return result;
}
export async function initializeLaunchBudgetProgress(dir,options){
 const {path,input}=await context(dir,options),{reviewInput,expectedOpeningDigest}=input;
 check(hex(expectedOpeningDigest),'Independent opening launch progress pin required');
 return withPrivateCursorWriter(path,FILE,'launch budget',async(load,write)=>{
  try{await load();throw Error('Launch budget progress already exists')}catch(e){if(e.code!=='ENOENT')throw e}
  const result=await reviewLaunchBudgetProgress({reviewInput});
  check(result.witness.digest===expectedOpeningDigest,'Opening launch progress pin mismatch');
  await write(result.witness);return result;
 });
}
export async function readLaunchBudgetProgress(dir,options){
 const {path,input}=await context(dir,options),{reviewInput,expectedCurrentDigest}=input;
 check(hex(expectedCurrentDigest),'Independent current launch progress pin required');
 const witness=await readPrivateCursorState(path,FILE),result=await exactCurrent(reviewInput,witness,expectedCurrentDigest);
 validateLaunchBudgetWitness(await readPrivateCursorState(path,FILE),expectedCurrentDigest);return result;
}
export async function advanceLaunchBudgetProgress(dir,options){
 const {path,input}=await context(dir,options),{reviewInput,expectedCurrentDigest,expectedNextDigest}=input;
 check(hex(expectedCurrentDigest)&&hex(expectedNextDigest),'Independent current and next launch progress pins required');
 return withPrivateCursorWriter(path,FILE,'launch budget',async(load,write)=>{
  const witness=await load();
  if(witness.digest===expectedNextDigest){
   validateLaunchBudgetWitness(witness,expectedNextDigest);
   check(expectedCurrentDigest===expectedNextDigest||witness.previousDigest===expectedCurrentDigest,'Stored launch progress is not the requested transition');
   return exactCurrent(reviewInput,witness,expectedNextDigest);
  }
  validateLaunchBudgetWitness(witness,expectedCurrentDigest);
  const result=await reviewLaunchBudgetProgress({reviewInput,prior:witness,expectedPriorDigest:expectedCurrentDigest});
  check(!result.replayed&&result.witness.digest===expectedNextDigest,'Next launch progress pin mismatch');
  await write(result.witness);return result;
 });
}
