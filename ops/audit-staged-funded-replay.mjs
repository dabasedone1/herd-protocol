// Local, offline, count-only review of a strict archived devnet rehearsal.
// No live adapter, signer, server, payment, or public data publication.
import {openSync,closeSync,fstatSync,readSync,lstatSync,realpathSync,constants} from 'node:fs';
import {dirname,resolve,sep} from 'node:path';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {createHash} from 'node:crypto';
import {replayStagedFundedPairedSequence} from '../planner/validate-live-pair.mjs';
const check=(ok,message)=>{if(!ok)throw Error(message)};
const hex=x=>typeof x==='string'&&/^[a-f0-9]{64}$/.test(x);
const nat=x=>Number.isSafeInteger(x)&&x>=0;
const keys=(x,ks)=>x&&typeof x==='object'&&!Array.isArray(x)&&Object.keys(x).length===ks.length&&ks.every(k=>Object.hasOwn(x,k));
const repo=realpathSync(fileURLToPath(new URL('..',import.meta.url)));
const MAX_DESCRIPTOR=100*1024*1024;
function externalPath(p,directory=false){
 check(typeof p==='string'&&p.length>0&&p.length<=4096&&resolve(p)===p&&p!==repo&&!p.startsWith(repo+sep),'Absolute private external path required');
 const dir=directory?p:dirname(p),d=lstatSync(dir);
 check(d.isDirectory()&&realpathSync(dir)===dir&&(d.mode&0o077)===0,'Private canonical directory required');
 if(!directory){const f=lstatSync(p);check(f.isFile()&&!f.isSymbolicLink()&&f.nlink===1&&(f.mode&0o077)===0,'Private regular unlinked file required')}
 return p;
}
function pinnedDescriptor(path,expectedDigest){
 check(hex(expectedDigest),'Independent descriptor digest required');
 const fd=openSync(externalPath(path),constants.O_RDONLY|constants.O_NOFOLLOW|constants.O_NONBLOCK);
 try{
  const a=fstatSync(fd);check(a.isFile()&&a.nlink===1&&(a.mode&0o077)===0&&a.size>0&&a.size<=MAX_DESCRIPTOR,'Bounded private descriptor required');
  const bytes=Buffer.alloc(a.size);let offset=0;
  while(offset<bytes.length){const n=readSync(fd,bytes,offset,bytes.length-offset,offset);check(n>0,'Short descriptor read');offset+=n}
  const b=fstatSync(fd);
  check(a.size===b.size&&a.mtimeMs===b.mtimeMs&&a.ctimeMs===b.ctimeMs&&createHash('sha256').update(bytes).digest('hex')===expectedDigest,'Independent descriptor digest mismatch');
  return JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(bytes));
 }finally{closeSync(fd)}
}
function validateDescriptor(d,path){
 check(keys(d,['schema','network','mode','proposal','windows','sequenceDigest','input','transfer','fundedBundle','fundedDigest'])&&d.schema===1&&d.network==='devnet'&&d.mode==='read-only'&&hex(d.sequenceDigest)&&hex(d.fundedDigest),'Strict private funded review descriptor required');
 const {proposal,input,transfer}=d;
 check(proposal?.mixed?.network==='devnet'&&proposal.mixed.mode==='read-only'&&proposal.mixed.requireSignedMessages===true&&proposal.holder?.network==='devnet'&&proposal.holder.mode==='read-only'&&proposal.holder.requireSignedMessages===true&&input?.network==='devnet'&&input.mode==='read-only'&&input.inventoryScope?.network==='devnet'&&input.inventoryScope.mode==='candidate-only'&&input.deliveryScope?.network==='devnet'&&input.deliveryScope.mode==='read-only'&&input.deliveryScope.requireSignedMessages===true,'Strict devnet replay scope required');
 check(input.launchBudgetSequence?.indexedArchive&&input.discoverySequence&&input.discoveryScope?.requireSignedMessages===true&&['launchBudgetProgressStore','combinedProgressStore','mixedDir','holderDir','call','clock','cursor'].every(k=>!Object.hasOwn(input,k)),'Portable paired budget, archive and discovery guards required');
 const files=[path,input.inventoryPath,transfer?.checkpoint?.csvPath,input.deliveryPath,input.discoveryPath,input.launchBudgetSequence.indexedArchive.file];
 check(new Set(files).size===files.length,'Separate private review sources required');files.forEach(p=>externalPath(p));
 const directories=input.reservationReview?.reservation?.roundDirectories;
 check(Array.isArray(directories)&&directories.length<=128&&new Set(directories).size===directories.length,'Bounded private reservation directories required');directories.forEach(p=>externalPath(p,true));
 if(Object.hasOwn(input,'minimumBalanceLamports')){
  const n=input.minimumBalanceLamports;check(typeof n==='string'&&/^(0|[1-9][0-9]{0,19})$/.test(n)&&BigInt(n)<2n**64n,'Exact minimum balance string required');
  input.minimumBalanceLamports=BigInt(n);
 }
 return d;
}
export async function auditStagedFundedReplay({descriptor,expectedDescriptorDigest}){
 const d=validateDescriptor(pinnedDescriptor(descriptor,expectedDescriptorDigest),descriptor);
 const r=await replayStagedFundedPairedSequence(d.proposal,d.windows,d.sequenceDigest,d.input,d.transfer,d.fundedBundle,d.fundedDigest);
 check(r.replayedFundedObservation===true&&r.fundedObservationDigest===d.fundedDigest&&r.sequenceDigest===d.sequenceDigest&&r.launchBudgetSequenceVerified===true&&r.launchBudgetProgressVerified===true&&r.indexedArchiveVerified===true&&r.discoverySequenceVerified===true&&r.transferVerified===true&&r.candidateCheckpointVerified===true&&r.reservationCheckpointVerified===true&&r.rawReceiptSourceAuthenticated===false&&r.completeHistoryVerified===false&&r.publicFeedEligible===false&&r.remoteImported===false&&r.paymentAuthorized===false&&r.eligibleRecipients===0&&r.transactionsSent===0&&r.spendableLamports==='0'&&r.spendableTokenAmount==='0','Replayed review safety or scope mismatch');
 const counts=['windows','discoverySequenceWindows','candidateRevision','importedCandidates','fundingWatermark','readCalls','illustrativeWalletCeiling','observedNoAccountCount'];
 check(counts.every(k=>nat(r[k]))&&r.illustrativeWalletCeiling<=5000&&r.illustrativeWalletCeiling<=r.observedNoAccountCount&&r.importedCandidates===d.transfer.manifest.candidates,'Invalid replay count summary');
 check(['launchBudgetProgressDigest','indexedArchiveContentDigest','discoverySequenceContentDigest','stagedCandidateDigest'].every(k=>hex(r[k])),'Missing review commitment');
 // Reread the independently pinned descriptor, then emit an explicit scalar
 // allowlist; no wallet, reservation, path, timestamped RPC read or raw bundle.
 pinnedDescriptor(descriptor,expectedDescriptorDigest);
 return {status:'verified-private-funded-replay-not-authorization',network:'devnet',mode:'read-only',...Object.fromEntries(counts.map(k=>[k,r[k]])),descriptorDigest:expectedDescriptorDigest,sequenceDigest:d.sequenceDigest,fundedObservationDigest:d.fundedDigest,launchBudgetProgressDigest:r.launchBudgetProgressDigest,indexedArchiveContentDigest:r.indexedArchiveContentDigest,discoverySequenceContentDigest:r.discoverySequenceContentDigest,stagedCandidateDigest:r.stagedCandidateDigest,transferVerified:true,launchBudgetSequenceVerified:true,indexedArchiveVerified:true,discoverySequenceVerified:true,rawReceiptSourceAuthenticated:false,completeHistoryVerified:false,publicFeedEligible:false,remoteImported:false,eligibleRecipients:0,spendableLamports:'0',spendableTokenAmount:'0',paymentAuthorized:false,transactionsSent:0};
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
 try{
  const [path,digest,...rest]=process.argv.slice(2);check(path&&digest&&!rest.length,'Descriptor and independently retained SHA-256 required');
  console.log(JSON.stringify(await auditStagedFundedReplay({descriptor:path,expectedDescriptorDigest:digest})));
 }catch{console.error('Private funded replay rejected. No transaction attempted.');process.exitCode=1}
}
