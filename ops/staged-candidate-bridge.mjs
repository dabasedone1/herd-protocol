// Private staged inventory bridge. No RPC, transaction, signer or HTTP API.
import {openSync,closeSync,fstatSync,readSync,lstatSync,realpathSync,constants,mkdtempSync,writeFileSync,rmSync} from 'node:fs';
import {dirname,resolve,join} from 'node:path';
import {createHash} from 'node:crypto';
import {CANDIDATE_LIMITS,readAuditedCandidateQueue,readImportedCandidateSelectionDigest,withPinnedCandidateAudit} from '../planner/candidate-inventory.mjs';
import {reviewAlignedCandidateFunding,reviewFixedImportedFunding,reviewReservedAlignedCandidateFunding} from '../planner/candidate-funding-review.mjs';
import {reviewFundedCandidateObservation,reviewReservedFundedCandidateObservation} from '../planner/candidate-delivery-review.mjs';
const check=(ok,m)=>{if(!ok)throw Error(m)};

const hash=b=>createHash('sha256').update(b).digest('hex');
function readSnapshot(path,manifest){
 check(manifest&&typeof manifest.sha256==='string'&&/^[a-f0-9]{64}$/.test(manifest.sha256)&&Number.isSafeInteger(manifest.bytes)&&manifest.bytes>0&&manifest.bytes<=CANDIDATE_LIMITS.snapshotBytes&&Number.isSafeInteger(manifest.candidates)&&manifest.candidates>0&&manifest.candidates<=CANDIDATE_LIMITS.activeRows,'Independently verified transfer manifest required');
 const p=resolve(path),dir=dirname(p),d=lstatSync(dir);
 check(d.isDirectory()&&realpathSync(dir)===dir&&(d.mode&0o077)===0,'Private staging directory required');
 // A transfer receipt pins a standalone SQLite file, not a live WAL database.
 for(const suffix of ['-wal','-shm','-journal'])try{lstatSync(p+suffix);throw Error('Staged snapshot has SQLite sidecar')}catch(e){if(e.code!=='ENOENT')throw e}
 const fd=openSync(p,constants.O_RDONLY|constants.O_NOFOLLOW|constants.O_NONBLOCK);
 try{
  const a=fstatSync(fd);
  check(a.isFile()&&a.nlink===1&&(a.mode&0o077)===0&&a.size===manifest.bytes,'Invalid verified staged snapshot');
  const buf=Buffer.alloc(a.size);let offset=0;
  while(offset<buf.length){const n=readSync(fd,buf,offset,buf.length-offset,offset);check(n>0,'Staged snapshot shortened');offset+=n}
  const b=fstatSync(fd);
  check(a.size===b.size&&a.mtimeMs===b.mtimeMs&&a.ctimeMs===b.ctimeMs&&hash(buf)===manifest.sha256,'Staged snapshot differs from transfer receipt');
  return {dir,buf};
 }finally{closeSync(fd)}
}
// Independently pinned transfer bytes and CSV evidence are distinct boundaries.
// Run only inside a private trusted worker, never expose the returned rows.
// Existing audited-queue logic checks scope, full active CSV, and exclusions.
// Temporary private copy binds the audit to the exact verified bytes instead
// of reopening an untrusted staging path after hashing it.
export function readStagedCandidateQueue(path,scope,{manifest,checkpoint}={}){
 check(scope?.network==='devnet'&&scope.mode==='candidate-only','Staged bridge is unsigned devnet candidate-only');
 check(checkpoint?.expectedDigest&&checkpoint?.csvPath&&Number.isSafeInteger(checkpoint.revision),'Independent source checkpoint required');
 const {dir,buf}=readSnapshot(path,manifest);
 const tmp=mkdtempSync(join(dir,'.audit-'));
 try{
  const copy=join(tmp,'verified.sqlite');writeFileSync(copy,buf,{flag:'wx',mode:0o600});
  const audited=readAuditedCandidateQueue(copy,scope,checkpoint);
  check(audited.status.candidates===manifest.candidates&&audited.status.eligibleRecipients===0&&audited.status.transactionsSent===0,'Staged candidate count or authorization mismatch');
  return {...audited,status:{...audited.status,transferVerified:true,eligibleRecipients:0,transactionsSent:0}};
 }finally{rmSync(tmp,{recursive:true,force:true})}
}


// Never accept a caller-supplied candidate queue or replacement inventory path
// after the transfer audit. All downstream read-only checks see the same
// disposable pinned DB and separately retained CSV/exclusion checkpoint.
async function reviewStage(input,transfer,review){
 check(input?.network==='devnet'&&input.mode==='read-only'&&input.inventoryScope?.network==='devnet'&&input.inventoryScope.mode==='candidate-only','Staged review is unsigned devnet-only');
 check(!input.cursor,'Staged funding review cannot use a continuation cursor');
 const path=resolve(input.inventoryPath),scope=structuredClone(input.inventoryScope);
 const manifest=structuredClone(transfer?.manifest),checkpoint=structuredClone(transfer?.checkpoint);
 check(checkpoint?.expectedDigest&&checkpoint?.csvPath&&Number.isSafeInteger(checkpoint.revision),'Independent source checkpoint required');
 const {dir,buf}=readSnapshot(path,manifest),tmp=mkdtempSync(join(dir,'.audit-'));
 try{
  const copy=join(tmp,'verified.sqlite');writeFileSync(copy,buf,{flag:'wx',mode:0o600});
  return await withPinnedCandidateAudit(copy,scope,checkpoint,manifest,async()=>{
  const audit=()=>readAuditedCandidateQueue(copy,scope,checkpoint);
  const before=audit();
  check(before.status.candidates===manifest.candidates&&before.status.eligibleRecipients===0&&before.status.transactionsSent===0,'Staged candidate count or authorization mismatch');
  const result=await review({...input,inventoryPath:copy,inventoryScope:scope,candidateCheckpoint:checkpoint});
  // No returning a stale result on a replacement/conflicting stage or CSV.
  readSnapshot(path,manifest);
  readSnapshot(copy,manifest);
  const after=audit();
  check(before===after,'Staged candidate audit changed during review');
  check(result.candidateCheckpointVerified===true&&result.importedCandidates===manifest.candidates&&result.candidateRevision===checkpoint.revision&&result.eligibleRecipients===0&&result.transactionsSent===0&&result.spendableLamports==='0'&&result.spendableTokenAmount==='0','Staged review did not retain candidate-only boundary');
  return {...result,transferVerified:true,stagedCandidateDigest:checkpoint.expectedDigest,remoteImported:false};
  });
 }finally{rmSync(tmp,{recursive:true,force:true})}
}
export function reviewStagedAlignedFunding(input,transfer){
 return reviewStage(input,transfer,reviewAlignedCandidateFunding);
}
export function reviewStagedFundedObservation(input,transfer){
 return reviewStage(input,transfer,reviewFundedCandidateObservation);
}
export function reviewStagedFixedFunding(input,transfer,bundle){
 return reviewStage(input,transfer,opts=>reviewFixedImportedFunding(opts,bundle));
}

export function reviewStagedReservedAlignedFunding(input,transfer){
 return reviewStage(input,transfer,reviewReservedAlignedCandidateFunding);
}
export function reviewStagedReservedFundedObservation(input,transfer){
 return reviewStage(input,transfer,reviewReservedFundedCandidateObservation);
}


// Propose a count-only selection pin from the same verified staged bytes.
// Retain separately from subsequent RPC observations; no wallet is exported.
export function deriveStagedCandidateSelectionDigest(input,transfer){
 return reviewStage(input,transfer,opts=>{
  const {status}=readAuditedCandidateQueue(opts.inventoryPath,opts.inventoryScope,opts.candidateCheckpoint);
  return {candidateCheckpointVerified:true,importedCandidates:status.candidates,candidateRevision:status.revision,selectionDigest:readImportedCandidateSelectionDigest(opts.inventoryPath,opts.inventoryScope,opts),eligibleRecipients:0,transactionsSent:0,spendableLamports:'0',spendableTokenAmount:'0'};
 });
}
