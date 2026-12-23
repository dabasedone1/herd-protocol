// Durable, private devnet review checkpoints, never a transaction journal.
// Independent expected pins MUST be retained outside the local store.
import {realpath,lstat} from 'node:fs/promises';
import {resolve,sep} from 'node:path';
import {fileURLToPath} from 'node:url';
import {readPrivateCursorState,withPrivateCursorWriter} from './private-cursor-store.mjs';
import {reviewCombinedProgress,validateCombinedProgressWitness,combinedProgressPlanDigest} from './combined-progress-review.mjs';
const FILE='combined-progress-readonly.json';
const check=(ok,m)=>{if(!ok)throw Error(m)};
const hex=x=>typeof x==='string'&&/^[0-9a-f]{64}$/.test(x);
const repo=fileURLToPath(new URL('..',import.meta.url));
const contains=(a,b)=>a===b||b.startsWith(a+sep);
async function context(dir,options){
 const input=structuredClone(options),path=resolve(dir),actual=await realpath(path),root=await realpath(repo),st=await lstat(path);
 check(actual===path&&st.isDirectory()&&(st.mode&0o077)===0&&!contains(root,path),'Dedicated private external progress directory required');
 const review=input.reviewInput;
 check(review?.paired?.network==='devnet'&&review.paired.mode==='read-only'&&Array.isArray(review.reservation?.roundDirectories)&&hex(input.expectedPlanDigest)&&combinedProgressPlanDigest(review)===input.expectedPlanDigest,'Independent devnet combined plan required');
 // Never place witness in a source directory (or one of its descendants or
 // ancestors). A separate local directory is NOT independent authentication.
 for(const source of [review.paired.mixedDir,review.paired.holderDir,...review.reservation.roundDirectories]){
  const p=await realpath(resolve(source));
  check(!contains(p,path)&&!contains(path,p),'Progress witness must be separate from source journals');
 }
 return {path,input};
}
function summary(result,replayed=result.replayed){
 return {review:result.review,witness:result.witness,replayed,reservationReleaseAuthorized:false,retryAuthorized:false,transactionsSent:0};
}
function checkCurrent(witness,expectedPlanDigest,expectedDigest){
 validateCombinedProgressWitness(witness,expectedDigest);
 check(witness.planDigest===expectedPlanDigest,'Stored progress cohort plan mismatch');
 return witness;
}
async function exactCurrent(reviewInput,expectedPlanDigest,witness,expectedDigest){
 checkCurrent(witness,expectedPlanDigest,expectedDigest);
 const r=await reviewCombinedProgress({reviewInput,expectedPlanDigest,prior:witness,expectedPriorDigest:expectedDigest});
 check(r.replayed&&r.witness.digest===expectedDigest,'Stored combined progress is not the current reviewed source checkpoint');
 return r;
}
export async function initializeCombinedProgressStore(dir,options){
 const {path,input}=await context(dir,options),{reviewInput,expectedPlanDigest,expectedOpeningDigest}=input;
 check(hex(expectedOpeningDigest),'Independent opening progress pin required');
 return withPrivateCursorWriter(path,FILE,'combined progress',async(load,write)=>{
  try{await load();throw Error('Combined progress store already exists')}catch(e){if(e.code!=='ENOENT')throw e}
  const r=await reviewCombinedProgress({reviewInput,expectedPlanDigest});
  check(r.witness.digest===expectedOpeningDigest,'Independent opening combined progress digest mismatch');
  await write(r.witness);return summary(r);
 });
}
export async function readCombinedProgressStore(dir,options){
 const {path,input}=await context(dir,options),{reviewInput,expectedPlanDigest,expectedCurrentDigest}=input;
 check(hex(expectedCurrentDigest),'Independent current progress pin required');
 const witness=await readPrivateCursorState(path,FILE),r=await exactCurrent(reviewInput,expectedPlanDigest,witness,expectedCurrentDigest);
 checkCurrent(await readPrivateCursorState(path,FILE),expectedPlanDigest,expectedCurrentDigest);
 return summary(r);
}
export async function advanceCombinedProgressStore(dir,options){
 const {path,input}=await context(dir,options),{reviewInput,expectedPlanDigest,expectedCurrentDigest,expectedNextDigest}=input;
 check(hex(expectedCurrentDigest)&&hex(expectedNextDigest),'Independent current and next progress pins required');
 return withPrivateCursorWriter(path,FILE,'combined progress',async(load,write)=>{
  const witness=await load();
  // Uncertain commit recovery: only exact current/next pins, direct prior
  // linkage and a fresh source re-review allow an idempotent no-write result.
  if(witness.digest===expectedNextDigest){
   check(expectedCurrentDigest===expectedNextDigest||witness.previousDigest===expectedCurrentDigest,'Stored progress is not the requested transition');
   return summary(await exactCurrent(reviewInput,expectedPlanDigest,witness,expectedNextDigest),true);
  }
  checkCurrent(witness,expectedPlanDigest,expectedCurrentDigest);
  const r=await reviewCombinedProgress({reviewInput,expectedPlanDigest,prior:witness,expectedPriorDigest:expectedCurrentDigest});
  check(!r.replayed&&r.witness.digest===expectedNextDigest,'Independent next combined progress digest mismatch');
  await write(r.witness);return summary(r);
 });
}
