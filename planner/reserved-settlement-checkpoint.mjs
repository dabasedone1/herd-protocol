// Offline durable read-model for independently pinned reservation observations.
// No RPC, transaction construction, signing, retries, releases or payment state.
import {createHash} from 'node:crypto';
import {constants,openSync,closeSync,readSync,writeFileSync,fsyncSync,fstatSync,lstatSync,realpathSync,renameSync,unlinkSync} from 'node:fs';
import {join,resolve,sep} from 'node:path';
import {fileURLToPath} from 'node:url';
const repo=realpathSync(fileURLToPath(new URL('..',import.meta.url)));
import {reviewReservedDevnetSettlements,inspectReservedDevnetSettlements} from './reserved-settlement-review.mjs';
const file='reserved-settlement-observations.json',lock=file+'.lock',temp=file+'.tmp';
const MAX_BYTES=64*1024*1024;
const check=(ok,message)=>{if(!ok)throw Error(message)};
const nat=n=>Number.isSafeInteger(n)&&n>=0;
const hex=x=>typeof x==='string'&&/^[a-f0-9]{64}$/.test(x);
const keys=(o,ks)=>o&&typeof o==='object'&&!Array.isArray(o)&&Object.keys(o).length===ks.length&&ks.every(k=>Object.hasOwn(o,k));
const ordered=x=>Array.isArray(x)?x.map(ordered):x&&typeof x==='object'?Object.fromEntries(Object.keys(x).sort().map(k=>[k,ordered(x[k])])):x;
const hash=x=>createHash('sha256').update(JSON.stringify(ordered(x))).digest('hex');
const same=(a,b)=>hash(a)===hash(b);
const cpKeys=['schema','network','mode','manifestDigest','previousDigest','observedAt','matchedReceiptCount','observationDigest','rawDigest','digest'];
function validateCheckpoint(c,pin){
 check(keys(c,cpKeys)&&c.schema===1&&c.network==='devnet'&&c.mode==='read-only'&&hex(pin)&&c.manifestDigest===pin&&nat(c.observedAt)&&nat(c.matchedReceiptCount)&&c.matchedReceiptCount<=5000&&hex(c.observationDigest)&&hex(c.rawDigest)&&hex(c.digest)&&(c.previousDigest===null?c.matchedReceiptCount===0:hex(c.previousDigest)&&c.matchedReceiptCount>0),'Invalid independent reservation checkpoint');
 const {digest,...body}=c;check(digest===hash(body),'Invalid independent reservation checkpoint digest');
 return c;
}
function evidence(manifest,expectedDigest,observations,observedAt){
 check(Array.isArray(manifest?.reservations)&&manifest.reservations.every(r=>nat(r.maxPacketBytes)&&r.maxPacketBytes>0&&r.maxPacketBytes<=1232),'Explicit reviewed packet limits required');
 return reviewReservedDevnetSettlements({manifest,expectedDigest,observations,observedAt});
}
function bodyFor(pin,obs,at,review,previousDigest){
 return {schema:1,network:'devnet',mode:'read-only',manifestDigest:pin,previousDigest,observedAt:at,matchedReceiptCount:review.matchedReceiptCount,observationDigest:review.observationDigest,rawDigest:hash(obs)};
}
// The caller must keep checkpoint commitments outside this observation store.
// This calculates a commitment; it neither authenticates the evidence nor
// supplies an independent witness by itself.
function build({manifest,expectedDigest,observations,observedAt,previousCheckpoint}){
 const review=evidence(manifest,expectedDigest,observations,observedAt);
 if(previousCheckpoint===null)check(observations.length===0,'Opening review must be empty');
 else{
  const p=validateCheckpoint(previousCheckpoint,expectedDigest);
  check(observedAt>=p.observedAt&&observations.length>p.matchedReceiptCount,'Reservation checkpoint did not advance');
  const prefix=observations.slice(0,p.matchedReceiptCount),prior=evidence(manifest,expectedDigest,prefix,p.observedAt);
  check(same(bodyFor(expectedDigest,prefix,p.observedAt,prior,p.previousDigest),Object.fromEntries(Object.entries(p).filter(([k])=>k!=='digest'))),'Prior receipt observations changed or disappeared');
 }
 const body=bodyFor(expectedDigest,observations,observedAt,review,previousCheckpoint?.digest??null);
 return {checkpoint:{...body,digest:hash(body)},review};
}
export function calculateReservedReviewCheckpoint(input){return build(structuredClone(input)).checkpoint}
function privateDir(dir){
 const path=resolve(dir),s=lstatSync(path);check(s.isDirectory()&&realpathSync(path)===path&&(s.mode&0o077)===0&&path!==repo&&!path.startsWith(repo+sep),'Private real external reservation review directory required');return path;
}
function absent(p){try{lstatSync(p);return false}catch(e){if(e.code==='ENOENT')return true;throw e}}
function syncDir(dir){const fd=openSync(dir,constants.O_RDONLY|constants.O_DIRECTORY);try{fsyncSync(fd)}finally{closeSync(fd)}}
function load(dir){
 const fd=openSync(join(dir,file),constants.O_RDONLY|constants.O_NOFOLLOW|constants.O_NONBLOCK);
 try{
  const s=fstatSync(fd);check(s.isFile()&&s.nlink===1&&(s.mode&0o077)===0&&s.size>0&&s.size<=MAX_BYTES,'Private bounded unlinked reservation observation store required');
  const bytes=Buffer.alloc(s.size);let at=0;
  while(at<bytes.length){const n=readSync(fd,bytes,at,bytes.length-at,at);check(n>0,'Truncated reservation observation store');at+=n}
  const end=fstatSync(fd);check(end.size===s.size&&end.mtimeMs===s.mtimeMs&&end.ctimeMs===s.ctimeMs,'Reservation observation store changed during read');
  try{return JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(bytes))}catch{throw Error('Invalid reservation observation store JSON')}
 }finally{closeSync(fd)}
}
function inspect(state,manifest,expectedDigest,expectedCheckpoint){
 check(keys(state,['schema','previousCheckpoint','observedAt','observations','checkpoint'])&&state.schema===1,'Invalid reservation observation store shape');
 const result=build({manifest,expectedDigest,observations:state.observations,observedAt:state.observedAt,previousCheckpoint:state.previousCheckpoint});
 check(same(result.checkpoint,state.checkpoint)&&same(result.checkpoint,validateCheckpoint(expectedCheckpoint,expectedDigest)),'Reservation observation checkpoint mismatch or rollback');
 return result;
}
function serialize(state){
 const data=Buffer.from(JSON.stringify(state));check(data.length<=MAX_BYTES,'Reservation observation store capacity exceeded');
 // Confirm persistence does not silently change an in-memory observation.
 check(same(JSON.parse(data),state),'Non-JSON reservation observation data');
 return data;
}
function write(dir,data){
 const fd=openSync(join(dir,temp),constants.O_CREAT|constants.O_EXCL|constants.O_WRONLY,0o600);
 try{writeFileSync(fd,data);fsyncSync(fd)}finally{closeSync(fd)}
 renameSync(join(dir,temp),join(dir,file));syncDir(dir);
}
// Exclusive local writer, no automatic lock/temp cleanup following interrupted
// writes. A failed validation never changes the committed snapshot.
function mutate(dir,fn){
 dir=privateDir(dir);
 const lp=join(dir,lock),fd=openSync(lp,constants.O_CREAT|constants.O_EXCL|constants.O_WRONLY,0o600);
 let writing=false,committed=false;
 try{
  check(absent(join(dir,temp)),'Interrupted reservation observation write; review required');
  fsyncSync(fd);syncDir(dir);
  const {state,result}=fn(dir),data=serialize(state);
  writing=true;write(dir,data);committed=true;
  return result;
 }finally{
  closeSync(fd);
  if((!writing&&absent(join(dir,temp)))||committed){unlinkSync(lp);syncDir(dir)}
 }
}
function snapshot(result,previousCheckpoint,observedAt,observations){
 return {schema:1,previousCheckpoint,observedAt,observations,checkpoint:result.checkpoint};
}
export function initializeReservedReviewJournal(dir,input){
 const {manifest,expectedDigest,observedAt,expectedOpeningCheckpoint}=structuredClone(input);
 return mutate(dir,d=>{
  check(absent(join(d,file)),'Reservation observation store already exists');
  const observations=[],previousCheckpoint=null,result=build({manifest,expectedDigest,observations,observedAt,previousCheckpoint});
  check(same(result.checkpoint,validateCheckpoint(expectedOpeningCheckpoint,expectedDigest)),'Independent opening checkpoint mismatch');
  return {state:snapshot(result,previousCheckpoint,observedAt,observations),result};
 });
}
function readJournal(dir,input,details){
 const {manifest,expectedDigest,expectedCheckpoint}=structuredClone(input),d=privateDir(dir);
 check(absent(join(d,lock))&&absent(join(d,temp)),'Interrupted or active reservation observation write; review required');
 const state=load(d),result=inspect(state,manifest,expectedDigest,expectedCheckpoint);
 if(details){
  const exact=inspectReservedDevnetSettlements({manifest,expectedDigest,observations:state.observations,observedAt:state.observedAt});
  check(same(exact.review,result.review),'Reservation detail review mismatch');result.receipts=exact.receipts;
 }
 check(absent(join(d,lock))&&absent(join(d,temp)),'Reservation observation write overlapped read');
 return result;
}
export function readReservedReviewJournal(dir,input){return readJournal(dir,input,false)}
// Internal private evidence from the exact pinned snapshot read.
export function readReservedReviewJournalEvidence(dir,input){return readJournal(dir,input,true)}
export function appendReservedReviewObservations(dir,input){
 const {manifest,expectedDigest,expectedCurrentCheckpoint,expectedNextCheckpoint,observedAt,addedObservations}=structuredClone(input);
 return mutate(dir,d=>{
  // No implicit creation, no timeout-based release and no automatic retry.
  const old=load(d),prior=inspect(old,manifest,expectedDigest,expectedCurrentCheckpoint);
  check(Array.isArray(addedObservations)&&addedObservations.length>0,'No new finalized observation; retain reservation checkpoint');
  const observations=[...old.observations,...addedObservations],previousCheckpoint=prior.checkpoint;
  const result=build({manifest,expectedDigest,observations,observedAt,previousCheckpoint});
  check(same(result.checkpoint,validateCheckpoint(expectedNextCheckpoint,expectedDigest)),'Independent next checkpoint mismatch');
  return {state:snapshot(result,previousCheckpoint,observedAt,observations),result};
 });
}
