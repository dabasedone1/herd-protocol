// Private staged inventory bridge. No RPC, transaction, signer or HTTP API.
import {openSync,closeSync,fstatSync,readSync,lstatSync,realpathSync,constants,mkdtempSync,writeFileSync,rmSync} from 'node:fs';
import {dirname,resolve,join} from 'node:path';
import {createHash} from 'node:crypto';
import {readAuditedCandidateQueue} from '../planner/candidate-inventory.mjs';
const check=(ok,m)=>{if(!ok)throw Error(m)};
const MAX_BYTES=256*1024*1024;
const hash=b=>createHash('sha256').update(b).digest('hex');
function readSnapshot(path,manifest){
 check(manifest&&typeof manifest.sha256==='string'&&/^[a-f0-9]{64}$/.test(manifest.sha256)&&Number.isSafeInteger(manifest.bytes)&&manifest.bytes>0&&manifest.bytes<=MAX_BYTES&&Number.isSafeInteger(manifest.candidates)&&manifest.candidates>0&&manifest.candidates<=100000,'Independently verified transfer manifest required');
 const p=resolve(path),dir=dirname(p),d=lstatSync(dir);
 check(d.isDirectory()&&realpathSync(dir)===dir&&(d.mode&0o077)===0,'Private staging directory required');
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
