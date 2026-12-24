// Disposable fixed-campaign read-only paired validation. No signing, sends,
// persistent service writes, or automatic opening of a production journal.
import {mkdtemp,rm,readFile,writeFile,lstat} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {pathToFileURL} from 'node:url';
import {createHash} from 'node:crypto';
import {TESTNET} from '../analytics.mjs';
import {anchorFactsDigest,deriveFixedPairedOpening} from './paired-opening-evidence.mjs';
import {initializeMixedCursor} from './mixed-cursor-journal.mjs';
import {initializeHolderCursor} from './holder-cursor-journal.mjs';
import {refreshAlignedObservations,readAlignedObservationEvidence} from './aligned-observation-review.mjs';
import {reviewReservedPairedObservations} from './reserved-paired-review.mjs';
import {reviewStagedReservedAlignedFunding,reviewStagedReservedFundedObservation} from '../ops/staged-candidate-bridge.mjs';
import {initializeDeliveryExclusions,readDeliveryExclusions,appendObservedDeliveryReceipts,appendCheckpointBoundDeliveryObservations,reviewDeliveryObservation} from './delivery-exclusion-index.mjs';
import {createDevnetReadRpc} from './read-only-rpc.mjs';
import {verifyParsedSignedMessage,FIXED_SIGNED_EXPORT_DIGEST} from './signed-message-audit.mjs';
import {auditDiscoveryValidationSequence} from './validate-live-discovery.mjs';
import {deriveDiscoveryIndexCheckpoint} from './discovery-index.mjs';
import {deriveIndexedDevnetExpectedCheckpoint,advanceCheckpointBoundDevnetModel,auditIndexedDevnetGeneration} from './indexed-devnet-read-model.mjs';
import {reviewLaunchBudgetProgress,initializeLaunchBudgetProgress,advanceLaunchBudgetProgress} from './launch-budget-progress.mjs';
const check=(ok,m)=>{if(!ok)throw Error(m)};
const nat=x=>Number.isSafeInteger(x)&&x>=0;
const MAX_BYTES=32*1024*1024,MAX_CALLS=1500,MAX_AGE=300000;
const METHODS=new Set(['getGenesisHash','getSlot','getTransaction','getBlock','getMultipleAccounts','getSignaturesForAddress']);
const blockArgs={commitment:'finalized',transactionDetails:'signatures',rewards:false,maxSupportedTransactionVersion:0};
const fingerprint=p=>createHash('sha256').update(JSON.stringify(p)).digest('hex');
// A proposal comes from a reviewed opening reference, not independent proof.
// The CLI uses only deriveFixedPairedOpening and the fixed digest.
export async function runPairedValidation(proposal,options){return runPairedValidationInternal(proposal,options)}
async function runPairedValidationInternal(proposal,{call,clock},onReplayed){
 const {mixed,holder,anchorProofs,sourceDigest}=structuredClone(proposal);
 check(mixed?.network==='devnet'&&mixed.mode==='read-only'&&holder?.network==='devnet'&&holder.mode==='read-only'&&mixed.campaign===holder.campaign&&mixed.opening.slot===holder.opening.slot&&typeof call==='function'&&typeof clock==='function'&&Array.isArray(anchorProofs)&&anchorProofs.length>0&&anchorProofs.length<=40,'Invalid paired read-only proposal');
 const fixed=mixed.campaign==='herdtest-fixed-observation'||sourceDigest===FIXED_SIGNED_EXPORT_DIGEST;
 check(!fixed||mixed.campaign==='herdtest-fixed-observation'&&sourceDigest===FIXED_SIGNED_EXPORT_DIGEST,'Fixed paired proposal digest required');
 const strict=mixed.requireSignedMessages===true;
 check(mixed.requireSignedMessages===holder.requireSignedMessages&&(!Object.hasOwn(mixed,'requireSignedMessages')||strict),'Paired signed-message review mode mismatch');
 const verifyMessages=fixed||strict,verifiedMessages=new Map();
 const union=new Map();for(const a of [...mixed.anchors,...holder.anchors]){
  const old=union.get(a.address);check(!old||old.signature===a.signature&&old.slot===a.slot,'Historical anchor scope conflict');union.set(a.address,a);
 }
 const seen=new Set(),sigs=new Set();
 // Before live RPC, require one exact proof for every proposed index.
 for(const p of anchorProofs){
  check(typeof p.signature==='string'&&!sigs.has(p.signature)&&nat(p.slot)&&p.slot<=mixed.opening.slot&&nat(p.time)&&p.time<=holder.opening.asOf&&/^[a-f0-9]{64}$/.test(p.digest)&&Array.isArray(p.addresses)&&p.addresses.length>0,'Malformed anchor proof');
  check(strict?/^[a-f0-9]{64}$/.test(p.signedMessageDigest??''):!Object.hasOwn(p,'signedMessageDigest'),'Missing or unexpected pinned anchor message digest');
  sigs.add(p.signature);
  for(const k of p.addresses){const a=union.get(k);check(a&&!seen.has(k)&&a.signature===p.signature&&a.slot===p.slot,'Unmatched anchor proof');seen.add(k)}
 }
 check(seen.size===union.size,'Missing anchor proofs');
 const begin=clock();check(nat(begin),'Invalid validation clock');
 const rpc=async(method,params)=>{
  check(METHODS.has(method),'Read-only paired validation RPC method required');
  const result=await call(method,params);
  if(verifyMessages&&method==='getTransaction'){
   check(result?.transaction?.signatures?.[0]===params[0],'Fixed live signature identity mismatch');
   const verification=verifyParsedSignedMessage(result),prior=verifiedMessages.get(params[0]);
   check(!prior||prior.messageDigest===verification.messageDigest&&prior.signatureCount===verification.signatureCount,'Conflicting signed message verification');
   verifiedMessages.set(params[0],verification);
  }
  return result;
 };
 const dir=await mkdtemp(join(tmpdir(),'herd-paired-validation-'));
 try{
  const mixedDir=join(dir,'mixed'),holderDir=join(dir,'holder');
  await initializeMixedCursor(mixedDir,mixed);await initializeHolderCursor(holderDir,holder);
  check(await rpc('getGenesisHash',[])===TESTNET.genesis,'Devnet genesis mismatch');
  const finalized=await rpc('getSlot',[{commitment:'finalized'}]);check(nat(finalized)&&finalized>mixed.opening.slot,'No finalized slot after reviewed opening');
  for(const p of anchorProofs){
   const tx=await rpc('getTransaction',[p.signature,{encoding:'jsonParsed',commitment:'finalized',maxSupportedTransactionVersion:0}]);
   check(tx?.slot===p.slot&&tx?.blockTime*1000===p.time&&tx?.transaction?.signatures?.[0]===p.signature&&anchorFactsDigest(tx)===p.digest&&p.addresses.every(k=>tx.transaction.message.accountKeys.some(a=>a.pubkey===k)),'Finalized anchor receipt differs from opening reference');
   if(strict)check(verifiedMessages.get(p.signature)?.messageDigest===p.signedMessageDigest,'Pinned anchor signed message mismatch');
   const block=await rpc('getBlock',[p.slot,blockArgs]);
   check(block?.blockTime*1000===p.time&&Array.isArray(block.signatures)&&new Set(block.signatures).size===block.signatures.length&&block.signatures.includes(p.signature),'Missing finalized anchor block membership');
  }
  const common={network:'devnet',mode:'read-only',campaign:mixed.campaign};
  const r=await refreshAlignedObservations({...common,mixedDir,holderDir,expectedSettlements:[],call:rpc});
  const end=clock();check(nat(end)&&end>=begin&&end-begin<=MAX_AGE,'Paired validation expired');
  if(r.status.startsWith('aligned-'))check(nat(r.asOf)&&r.asOf<=end&&end-r.asOf<=MAX_AGE&&r.watermark>=finalized,'Paired closing snapshot stale or regressed');
  const summary={...r,anchorReceiptsCorroborated:anchorProofs.length,...(verifyMessages?{signedMessageVerifiedReceipts:verifiedMessages.size,signedMessageSignaturesVerified:[...verifiedMessages.values()].reduce((n,v)=>n+v.signatureCount,0),finalityIndependentlyVerified:false}:{}),openingWatermark:mixed.opening.slot,openingSourceAuthenticated:false,completeHistoryVerified:false,rawReceiptSourceAuthenticated:false,programEntitlementVerified:false,eligibleRecipients:0,spendableLamports:'0',spendableTokenAmount:'0',transactionsSent:0};
  return onReplayed?await onReplayed(summary,{...common,mixedDir,holderDir}):summary;
 }finally{await rm(dir,{recursive:true,force:true})}
}
// Evidence transcript excludes original export and credentialed RPC URL.
// Replaying must use the same externally supplied opening proposal.
export async function recordPairedValidation(proposal,{call,clock=Date.now}){
 const fixed=structuredClone(proposal),reads=[],ticks=[];let bytes=0;
 const summary=await runPairedValidation(fixed,{clock:()=>{const x=clock();ticks.push(x);return x},call:async(method,params)=>{
  check(reads.length<MAX_CALLS,'Paired evidence call limit');
  const request=structuredClone(params),response=await call(method,params),row={method,params:request,result:structuredClone(response)};
  bytes+=Buffer.byteLength(JSON.stringify(row));check(bytes<=MAX_BYTES-1048576,'Paired evidence size limit');reads.push(row);return response;
 }});
 return {schema:1,network:'devnet',openingFingerprint:fingerprint(fixed),reads,ticks,summary,transactionsSent:0};
}
export async function replayPairedValidation(proposal,bundle){
 return replayPair(proposal,bundle);
}
async function replayPair(proposal,bundle,afterReplay){
 check(bundle?.schema===1&&bundle.network==='devnet'&&bundle.openingFingerprint===fingerprint(proposal)&&bundle.transactionsSent===0&&Array.isArray(bundle.reads)&&bundle.reads.length<=MAX_CALLS&&Array.isArray(bundle.ticks)&&bundle.ticks.length<=MAX_CALLS&&Buffer.byteLength(JSON.stringify(bundle))<=MAX_BYTES,'Invalid paired evidence bundle');
 let r=0,t=0;
 // The disposable journals exist until the complete transcript and summary
 // have matched. Never publish or write a persistent index before that test.
 return runPairedValidationInternal(proposal,{clock:()=>{check(t<bundle.ticks.length,'Missing paired clock');return bundle.ticks[t++]},call:async(method,params)=>{
  const row=bundle.reads[r++];check(row?.method===method&&JSON.stringify(row.params)===JSON.stringify(params)&&Object.hasOwn(row,'result'),'Paired evidence query mismatch');return structuredClone(row.result);
 }},async(summary,pair)=>{
  check(r===bundle.reads.length&&t===bundle.ticks.length&&JSON.stringify(summary)===JSON.stringify(bundle.summary),'Unconsumed or contradictory paired evidence');
  if(afterReplay){
   check(['aligned-observations-not-eligibility','aligned-no-shared-receipts'].includes(summary.status)&&summary.transactionsSent===0&&summary.completeHistoryVerified===false&&summary.rawReceiptSourceAuthenticated===false,'Blocked paired evidence cannot become an indexed generation');
   return afterReplay(summary,pair);
  }
  return {...summary,replayedOperatorEvidence:true,rawReceiptSourceAuthenticated:false};
 });
}
// The pin is over the exact serialized transcript object, not evidence of its
// provenance. Obtain it outside the source and destination stores.
export function pairedTranscriptDigest(bundle){
 const body=JSON.stringify(bundle);check(typeof body==='string'&&Buffer.byteLength(body)<=MAX_BYTES,'Invalid bounded paired transcript');return createHash('sha256').update(body).digest('hex');
}
function pinTranscript(proposal,bundle,expectedTranscriptDigest){
 check(typeof expectedTranscriptDigest==='string'&&/^[a-f0-9]{64}$/.test(expectedTranscriptDigest)&&pairedTranscriptDigest(bundle)===expectedTranscriptDigest,'Independent paired transcript digest mismatch');
 return {proposal:structuredClone(proposal),bundle:structuredClone(bundle)};
}
function indexScope(proposal){
 return {network:proposal.mixed.network,mode:proposal.mixed.mode,campaign:proposal.mixed.campaign,mint:proposal.holder.mint,pools:proposal.mixed.claimScopes.map(q=>q.pool)};
}
const indexSafety={replayedOperatorEvidence:true,rawReceiptSourceAuthenticated:false,completeHistoryVerified:false,publicFeedEligible:false,eligibleRecipients:0,spendableLamports:'0',spendableTokenAmount:'0',transactionsSent:0};
// Phase 1: separately replay to compute a proposed generation commitment.
// No destination index exists or is read by this computation.
export async function derivePairedTranscriptCheckpoint(proposal,bundle,expectedTranscriptDigest){
 const fixed=pinTranscript(proposal,bundle,expectedTranscriptDigest),scope=indexScope(fixed.proposal);
 return replayPair(fixed.proposal,fixed.bundle,async(_summary,pair)=>({
  transcriptDigest:expectedTranscriptDigest,checkpoint:await deriveIndexedDevnetExpectedCheckpoint(scope,pair),...indexSafety
 }));
}
// Phase 2: require a separately retained prior and reviewed next commitment.
// The existing atomic writer verifies the complete prior and next generation.
// A one-window transcript cannot certify extension of a different journal
// lineage. That requires a compatible retained source journal, not re-stamping.
export async function advancePairedTranscriptIndex(file,proposal,bundle,transition){
 check(transition&&Object.hasOwn(transition,'prior')&&Object.hasOwn(transition,'next')&&(transition.prior===null||transition.prior&&typeof transition.prior==='object')&&transition.next&&typeof transition.next==='object','Explicit independent transcript checkpoints required');
 const guard=structuredClone(transition),fixed=pinTranscript(proposal,bundle,guard.expectedTranscriptDigest),scope=indexScope(fixed.proposal);
 return replayPair(fixed.proposal,fixed.bundle,async(_summary,pair)=>{
  const result=await advanceCheckpointBoundDevnetModel(file,scope,pair,{prior:guard.prior,next:guard.next});
  return {...result,transcriptDigest:guard.expectedTranscriptDigest,...indexSafety};
 });
}
// A bounded continuation chain reconstructs the SAME two temporary journals
// from the original opening, rather than resetting the cursor each quarter.
// The first transcript keeps schema 1; following windows use schema 2.
const MAX_WINDOWS=32;
const aligned=r=>['aligned-observations-not-eligibility','aligned-no-shared-receipts'].includes(r?.status)&&r.transactionsSent===0&&r.completeHistoryVerified===false&&r.rawReceiptSourceAuthenticated===false;
export function pairedTranscriptSequenceDigest(windows){
 check(Array.isArray(windows)&&windows.length>0&&windows.length<=MAX_WINDOWS,'Bounded paired transcript sequence required');
 return pairedTranscriptDigest(windows); // same aggregate byte ceiling, not per-window times 32
}
function pinSequence(proposal,windows,pin){
 check(typeof pin==='string'&&/^[a-f0-9]{64}$/.test(pin)&&pairedTranscriptSequenceDigest(windows)===pin,'Independent paired sequence digest mismatch');
 return {proposal:structuredClone(proposal),windows:structuredClone(windows)};
}
function descriptors(d){
 check(d&&Array.isArray(d.expectedSettlements)&&d.expectedSettlements.length<=200&&Array.isArray(d.expandedAccounts)&&d.expandedAccounts.length<=31&&Object.keys(d).length===2,'Explicit bounded observation descriptors required');
 return structuredClone(d);
}
async function continueWindow(proposal,pair,prior,previousTick,d,{call,clock}){
 check(aligned(prior)&&nat(previousTick)&&typeof call==='function'&&typeof clock==='function','Aligned prior window required');
 const {expectedSettlements,expandedAccounts}=descriptors(d),begin=clock();
 check(nat(begin)&&begin>=previousTick&&begin>=prior.asOf,'Paired continuation clock regressed');
 const verifyMessages=proposal.sourceDigest===FIXED_SIGNED_EXPORT_DIGEST||proposal.mixed.requireSignedMessages===true,verified=new Map();
 const rpc=async(method,params)=>{
  check(METHODS.has(method),'Read-only paired continuation method required');
  const result=await call(method,params);
  if(verifyMessages&&method==='getTransaction'){
   check(result?.transaction?.signatures?.[0]===params[0],'Fixed continuation signature identity mismatch');
   const next=verifyParsedSignedMessage(result),old=verified.get(params[0]);
   check(!old||old.messageDigest===next.messageDigest&&old.signatureCount===next.signatureCount,'Conflicting continuation signed message');
   verified.set(params[0],next);
  }
  return result;
 };
 check(await rpc('getGenesisHash',[])===TESTNET.genesis,'Devnet genesis mismatch');
 const finalized=await rpc('getSlot',[{commitment:'finalized'}]);check(nat(finalized)&&finalized>prior.watermark,'Continuation finalized watermark must advance');
 const result=await refreshAlignedObservations({...pair,expectedSettlements,expandedAccounts,call:rpc});
 const end=clock();
 check(nat(end)&&end>=begin&&end-begin<=MAX_AGE,'Paired continuation expired');
 check(aligned(result)&&nat(result.watermark)&&result.watermark>=finalized&&result.watermark>prior.watermark&&nat(result.asOf)&&result.asOf>=prior.asOf&&result.asOf<=end&&end-result.asOf<=MAX_AGE,'Blocked, stale or regressed paired continuation');
 return {...result,priorWatermark:prior.watermark,openingWatermark:proposal.mixed.opening.slot,
  ...(verifyMessages?{signedMessageVerifiedReceipts:verified.size,signedMessageSignaturesVerified:[...verified.values()].reduce((n,v)=>n+v.signatureCount,0),finalityIndependentlyVerified:false}:{}),
  openingSourceAuthenticated:false,checkpointsSourceAuthenticated:false};
}
async function replaySequence(proposal,windows,afterReplay,afterWindow){
 // replayPair owns temporary directory lifetime. Any exception, including
 // a mixed-only advancement, discards that entire reconstruction.
 return replayPair(proposal,windows[0],async(first,pair)=>{
  let prior=first;
  if(afterWindow)await afterWindow(first,pair,0);
  for(let i=1;i<windows.length;i++){
   const b=windows[i],previous=windows[i-1];
   check(b?.schema===2&&b.network==='devnet'&&b.openingFingerprint===fingerprint(proposal)&&b.priorTranscriptDigest===pairedTranscriptDigest(previous)&&b.transactionsSent===0&&Array.isArray(b.reads)&&b.reads.length<=MAX_CALLS&&Array.isArray(b.ticks)&&b.ticks.length===2,'Invalid paired continuation transcript');
   let r=0,t=0;
   const summary=await continueWindow(proposal,pair,prior,previous.ticks.at(-1),b.descriptors,{clock:()=>{check(t<b.ticks.length,'Missing continuation clock');return b.ticks[t++]},call:async(method,params)=>{
    const row=b.reads[r++];check(row?.method===method&&JSON.stringify(row.params)===JSON.stringify(params)&&Object.hasOwn(row,'result'),'Paired continuation query mismatch');return structuredClone(row.result);
   }});
   check(r===b.reads.length&&t===b.ticks.length&&JSON.stringify(summary)===JSON.stringify(b.summary),'Unconsumed or contradictory continuation evidence');
   prior=summary;
   if(afterWindow)await afterWindow(summary,pair,i);
  }
  return afterReplay(prior,pair);
 });
}
// Record another bounded observation only after replaying the independently
// pinned prefix. The caller supplies observations/expected receipt shapes,
// not payment permissions. No persistent writes or automatic retry.
export async function recordPairedContinuation(proposal,windows,expectedSequenceDigest,{call,clock=Date.now,expectedSettlements=[],expandedAccounts=[]}){
 const fixed=pinSequence(proposal,windows,expectedSequenceDigest),d=descriptors({expectedSettlements,expandedAccounts});
 check(fixed.windows.length<MAX_WINDOWS,'Paired continuation window limit');
 return replaySequence(fixed.proposal,fixed.windows,async(prior,pair)=>{
  const reads=[],ticks=[];let bytes=Buffer.byteLength(JSON.stringify(fixed.windows))+Buffer.byteLength(JSON.stringify(d));
  const summary=await continueWindow(fixed.proposal,pair,prior,fixed.windows.at(-1).ticks.at(-1),d,{
   clock:()=>{const x=clock();ticks.push(x);return x},call:async(method,params)=>{
    check(reads.length<MAX_CALLS,'Paired continuation call limit');
    const request=structuredClone(params),response=await call(method,params),row={method,params:request,result:structuredClone(response)};
    bytes+=Buffer.byteLength(JSON.stringify(row));check(bytes<=MAX_BYTES-1048576,'Paired continuation size limit');reads.push(row);return response;
   }});
  const next={schema:2,network:'devnet',openingFingerprint:fingerprint(fixed.proposal),priorTranscriptDigest:pairedTranscriptDigest(fixed.windows.at(-1)),descriptors:d,reads,ticks,summary,transactionsSent:0};
  pairedTranscriptSequenceDigest([...fixed.windows,next]);return next;
 });
}
export async function derivePairedSequenceCheckpoint(proposal,windows,expectedSequenceDigest){
 const fixed=pinSequence(proposal,windows,expectedSequenceDigest),scope=indexScope(fixed.proposal);
 return replaySequence(fixed.proposal,fixed.windows,async(_summary,pair)=>({sequenceDigest:expectedSequenceDigest,windows:fixed.windows.length,checkpoint:await deriveIndexedDevnetExpectedCheckpoint(scope,pair),...indexSafety}));
}
export async function advancePairedSequenceIndex(file,proposal,windows,transition){
 check(transition&&Object.hasOwn(transition,'prior')&&Object.hasOwn(transition,'next')&&(transition.prior===null||transition.prior&&typeof transition.prior==='object')&&transition.next&&typeof transition.next==='object','Explicit independent sequence checkpoints required');
 const guard=structuredClone(transition),fixed=pinSequence(proposal,windows,guard.expectedSequenceDigest),scope=indexScope(fixed.proposal);
 return replaySequence(fixed.proposal,fixed.windows,async(_summary,pair)=>({...await advanceCheckpointBoundDevnetModel(file,scope,pair,{prior:guard.prior,next:guard.next}),sequenceDigest:guard.expectedSequenceDigest,windows:fixed.windows.length,...indexSafety}));
}
// Budget-bound archive reconstruction. All per-window pins must come from
// outside the replay destination. The proposal phase is explicitly not a
// trusted witness; it never reads or changes the destination SQLite file.
const hexPin=x=>typeof x==='string'&&/^[a-f0-9]{64}$/.test(x);
const exactKeys=(x,ks)=>x&&typeof x==='object'&&!Array.isArray(x)&&Object.keys(x).length===ks.length&&ks.every(k=>Object.hasOwn(x,k));
const canonicalValue=x=>Array.isArray(x)?x.map(canonicalValue):x&&typeof x==='object'?Object.fromEntries(Object.keys(x).sort().map(k=>[k,canonicalValue(x[k])])):x;
const sameValue=(a,b)=>JSON.stringify(canonicalValue(a))===JSON.stringify(canonicalValue(b));
function budgetSequenceInput(fixed,input){
 const p=structuredClone(input);
 check(fixed.proposal.mixed?.requireSignedMessages===true&&fixed.proposal.holder?.requireSignedMessages===true,'Strict signed-message paired sequence required for budget archive');
 check(exactKeys(p,['proposal','expectedDigest','expectedPairs'])&&p.proposal?.network==='devnet'&&p.proposal.mode==='hypothetical-claim-time'&&hexPin(p.expectedDigest)&&Array.isArray(p.expectedPairs)&&p.expectedPairs.length===fixed.windows.length,'Explicit launch scenario and one independently retained pair pin per window required');
 for(const pin of p.expectedPairs)check(exactKeys(pin,['mixedChecksum','holderChecksum','watermark','asOf'])&&hexPin(pin.mixedChecksum)&&hexPin(pin.holderChecksum)&&nat(pin.watermark)&&nat(pin.asOf),'Invalid independent window pair pin');
 check(p.expectedPairs.every((pin,i)=>!i||pin.watermark>p.expectedPairs[i-1].watermark&&pin.asOf>=p.expectedPairs[i-1].asOf),'Regressed or repeated window pair pin');
 return p;
}
async function reconstructBudgetSequence(fixed,input,expectedProgressDigests,finish,{deriveCheckpoints=true}={}){
 const scenario=budgetSequenceInput(fixed,input),scope={...indexScope(fixed.proposal),requireLaunchBudgetProgress:true};
 if(expectedProgressDigests!==null)check(Array.isArray(expectedProgressDigests)&&expectedProgressDigests.length===fixed.windows.length&&expectedProgressDigests.every(hexPin),'Independent launch budget witness pin required for every window');
 const directory=await mkdtemp(join(tmpdir(),'herd-budget-sequence-'));
 try{
  let prior=null,source;
  const checkpoints=[],progressDigests=[];
  return await replaySequence(fixed.proposal,fixed.windows,async(_summary,pair)=>{
   check(progressDigests.length===fixed.windows.length&&(!deriveCheckpoints||checkpoints.length===fixed.windows.length)&&source,'Incomplete budget sequence reconstruction');
   return finish({scope,source,checkpoints,progressDigests});
  },async(_summary,pair,i)=>{
   const reviewInput={...pair,proposal:scenario.proposal,expectedDigest:scenario.expectedDigest,expectedPair:scenario.expectedPairs[i]};
   const {witness}=await reviewLaunchBudgetProgress({reviewInput,prior,expectedPriorDigest:prior?.digest??null});
   if(expectedProgressDigests!==null)check(witness.digest===expectedProgressDigests[i],'Independent window budget witness mismatch');
   // This private temporary store is reconstructed from independently
   // checked source journals, never seeded from the destination index.
   if(prior===null)await initializeLaunchBudgetProgress(directory,{reviewInput,expectedOpeningDigest:witness.digest});
   else await advanceLaunchBudgetProgress(directory,{reviewInput,expectedCurrentDigest:prior.digest,expectedNextDigest:witness.digest});
   prior=witness;
   source={...pair,launchBudgetProgressStore:{directory,reviewInput,expectedCurrentDigest:witness.digest}};
   progressDigests.push(witness.digest);
   if(deriveCheckpoints)checkpoints.push(await deriveIndexedDevnetExpectedCheckpoint(scope,source));
  });
 }finally{await rm(directory,{recursive:true,force:true})}
}
export async function derivePairedSequenceLaunchBudgetCheckpoints(proposal,windows,expectedSequenceDigest,input){
 const fixed=pinSequence(proposal,windows,expectedSequenceDigest);
 return reconstructBudgetSequence(fixed,input,null,async({checkpoints,progressDigests})=>({sequenceDigest:expectedSequenceDigest,windows:fixed.windows.length,checkpoints,progressDigests,...indexSafety}));
}
export async function advancePairedSequenceLaunchBudgetIndex(file,proposal,windows,transition){
 const guard=structuredClone(transition);
 check(exactKeys(guard,['expectedSequenceDigest','scenario','expectedProgressDigests','prior','next'])&&(guard.prior===null||guard.prior&&typeof guard.prior==='object')&&guard.next&&typeof guard.next==='object','Explicit independent budget and indexed transition pins required');
 const fixed=pinSequence(proposal,windows,guard.expectedSequenceDigest);
 check(Array.isArray(guard.expectedProgressDigests)&&guard.expectedProgressDigests.length===fixed.windows.length&&guard.expectedProgressDigests.every(hexPin),'Independent launch budget witness pin required for every window');
 check(guard.prior!==null||fixed.windows.length===1,'Initial budget index requires first window only');
 return reconstructBudgetSequence(fixed,guard.scenario,guard.expectedProgressDigests,async({scope,source,checkpoints,progressDigests})=>{
  const next=checkpoints.at(-1),previous=checkpoints.length===1?null:checkpoints.at(-2);
  check(sameValue(guard.next,next)&&(sameValue(guard.prior,previous)||sameValue(guard.prior,next)),'Independent indexed budget transition differs from reconstructed prefix');
  const result=await advanceCheckpointBoundDevnetModel(file,scope,source,{prior:guard.prior,next:guard.next});
  return {...result,sequenceDigest:guard.expectedSequenceDigest,windows:fixed.windows.length,progressDigest:progressDigests.at(-1),...indexSafety};
 });
}
// Recover only the delivery receipts admitted by BOTH replayed journals.
// Match the exact transaction digest, not a caller-supplied wallet list or
// a transaction merely present in the captured RPC response.
async function pairedDeliveryRecords(fixed,pair){
 const {mixed,holder,report}=await readAlignedObservationEvidence(pair);
 const claim=mixed.config.claimScopes[0],scope={network:'devnet',mode:'read-only',campaign:mixed.config.campaign,mint:holder.config.mint,treasury:holder.config.treasury,payer:holder.config.treasury,source:claim.baseReceiver,...(mixed.config.requireSignedMessages?{requireSignedMessages:true}:{})};
 const observed=mixed.observations.filter(o=>o.kind==='expected-delivery'),wanted=new Map(observed.map(o=>[o.signature,o])),found=new Map();
 for(const w of fixed.windows)for(const row of w.reads){
  if(row.method!=='getTransaction'||!wanted.has(row.params[0]))continue;
  const o=wanted.get(row.params[0]),tx=row.result;
  check(tx?.slot===o.slot&&tx.blockTime*1000===o.time&&tx.transaction?.signatures?.[0]===o.signature&&fingerprint(tx)===o.receiptDigest,'Paired delivery raw receipt mismatch');
  found.set(o.signature,{signature:o.signature,slot:o.slot,time:o.time,finalized:true,tx});
 }
 const records=observed.map(o=>{
  const raw=found.get(o.signature);check(raw,'Missing paired delivery raw receipt');
  const evidence=reviewDeliveryObservation(scope,raw,'observed-rpc');
  if(scope.requireSignedMessages)check(evidence.signedMessageDigest===o.signedMessageDigest&&evidence.rawReceiptDigest===o.receiptDigest,'Paired strict delivery digest mismatch');
  const order=x=>x.map(p=>[p.wallet,p.destination]).sort((a,b)=>a[0]<b[0]?-1:a[0]>b[0]?1:0);
  check(JSON.stringify(order(evidence.recipients))===JSON.stringify(order(o.recipients))&&evidence.feeLamports===o.transactionFeeLamports&&evidence.rentLamports===o.rentLamports,'Paired delivery reconciliation mismatch');
  return raw;
 });
 check(records.length<=5000&&records.reduce((n,r)=>n+wanted.get(r.signature).recipients.length,0)<=5000,'Paired delivery append work bound');
 return {scope,records,watermark:report.watermark};
}
// Recompute proposed prior/next from a private disposable index, only for
// deliveries within the reviewed opening + prefix. Earlier delivery history
// needs separate retained evidence; absence is never proof of a new wallet.
export async function derivePairedSequenceDeliveryWitness(proposal,windows,expectedSequenceDigest,priorWindowCount=0){
 const fixed=pinSequence(proposal,windows,expectedSequenceDigest);
 check(nat(priorWindowCount)&&priorWindowCount<=fixed.windows.length,'Invalid paired delivery prefix');
 return replaySequence(fixed.proposal,fixed.windows,async(_summary,pair)=>{
  const {scope,records,watermark}=await pairedDeliveryRecords(fixed,pair);
  const dir=await mkdtemp(join(tmpdir(),'herd-delivery-witness-')),path=join(dir,'delivery.sqlite');
  try{
   initializeDeliveryExclusions(path,scope);
   const priorSlot=priorWindowCount?fixed.windows[priorWindowCount-1].summary.watermark:fixed.proposal.mixed.opening.slot;
   const priorRows=records.filter(r=>r.slot<=priorSlot),newRows=records.filter(r=>r.slot>priorSlot);
   if(priorRows.length)appendObservedDeliveryReceipts(path,scope,priorRows);
   const prior=readDeliveryExclusions(path,scope).revision;
   if(newRows.length)appendObservedDeliveryReceipts(path,scope,newRows);
   const next=readDeliveryExclusions(path,scope);
   return {sequenceDigest:expectedSequenceDigest,priorWindowCount,watermark,prior,next:next.revision,receiptCount:next.receiptCount,deliveryCount:next.deliveryCount,repeatDeliveryCount:next.repeatDeliveryCount,...indexSafety};
  }finally{await rm(dir,{recursive:true,force:true})}
 });
}
export async function advancePairedSequenceDeliveryExclusions(file,proposal,windows,transition){
 check(transition&&Object.keys(transition).length===3&&['expectedSequenceDigest','prior','next'].every(k=>typeof transition[k]==='string'&&/^[a-f0-9]{64}$/.test(transition[k])),'Explicit independent paired delivery transition required');
 const guard=structuredClone(transition),fixed=pinSequence(proposal,windows,guard.expectedSequenceDigest);
 return replaySequence(fixed.proposal,fixed.windows,async(_summary,pair)=>{
  const {scope,records,watermark}=await pairedDeliveryRecords(fixed,pair);
  return {...appendCheckpointBoundDeliveryObservations(file,scope,records,{prior:guard.prior,next:guard.next}),sequenceDigest:guard.expectedSequenceDigest,watermark,...indexSafety};
 });
}
// Derive a proposed pair pin without inspecting candidate or reservation
// storage. Retain it separately before reviewing those sources. The pin
// proves replay consistency, not independent finalized RPC provenance.
export async function derivePairedSequenceObservationPin(proposal,windows,expectedSequenceDigest){
 const fixed=pinSequence(proposal,windows,expectedSequenceDigest);
 return replaySequence(fixed.proposal,fixed.windows,async(_summary,pair)=>{
  const {mixed,holder,report}=await readAlignedObservationEvidence(pair);
  return {sequenceDigest:expectedSequenceDigest,windows:fixed.windows.length,expectedPair:{mixedChecksum:mixed.checksum,holderChecksum:holder.checksum,watermark:report.watermark,asOf:report.asOf},...indexSafety};
 });
}
// Read-only acquisition envelope and receipt join at the exact paired pin.
export async function reviewBuybackReservationPairedSequence(proposal,windows,expectedSequenceDigest,input){
 const fixed=pinSequence(proposal,windows,expectedSequenceDigest),guard=structuredClone(input);
 check(guard&&Object.keys(guard).length===4&&['manifest','expectedDigest','envelope','expectedPair'].every(k=>Object.hasOwn(guard,k)),'Explicit paired acquisition reservation required');
 const {reviewPairedBuybackReservation}=await import('./buyback-reservation-review.mjs');
 return replaySequence(fixed.proposal,fixed.windows,async(_summary,pair)=>({
  ...await reviewPairedBuybackReservation({...guard,paired:pair}),sequenceDigest:expectedSequenceDigest,windows:fixed.windows.length
 }));
}
// Compare actual batch principal against a bounded receipt-time cohort without
// allocating new obligations or changing the paired records.
export async function reviewRewardDistributionPairedSequence(proposal,windows,expectedSequenceDigest,expectedPair){
 const fixed=pinSequence(proposal,windows,expectedSequenceDigest),pin=structuredClone(expectedPair);
 const {reviewPairedRewardDistribution}=await import('./reward-distribution-review.mjs');
 return replaySequence(fixed.proposal,fixed.windows,async(_summary,pair)=>({
  ...await reviewPairedRewardDistribution({paired:pair,expectedPair:pin}),sequenceDigest:expectedSequenceDigest,windows:fixed.windows.length
 }));
}
// Private, counterfactual fee comparison over an independently pinned
// replay. The actual receipt and reservation journals are never reallocated.
export async function reviewClaimAllocationPairedSequence(proposal,windows,expectedSequenceDigest,input){
 const fixed=pinSequence(proposal,windows,expectedSequenceDigest),scenario=structuredClone(input);
 check(scenario&&Object.keys(scenario).length===3&&['proposal','expectedDigest','expectedPair'].every(k=>Object.hasOwn(scenario,k)),'Explicit pinned claim allocation scenario required');
 const {reviewPairedClaimAllocationScenario}=await import('./claim-allocation-scenario.mjs');
 return replaySequence(fixed.proposal,fixed.windows,async(_summary,pair)=>({
  ...await reviewPairedClaimAllocationScenario({...pair,...scenario}),sequenceDigest:expectedSequenceDigest,windows:fixed.windows.length
 }));
}
// Do not accept externally supplied journal paths or use the just-derived
// pair pin as an expected pin. The downstream review validates its separate
// reservation commitment and every exact observed payment against the pair.
export async function reviewReservedPairedSequence(proposal,windows,expectedSequenceDigest,input){
 check(input&&Object.keys(input).length===2&&input.reservation&&input.expectedPair,'Explicit independent reservation and paired pins required');
 const guard=structuredClone(input),fixed=pinSequence(proposal,windows,expectedSequenceDigest);
 return replaySequence(fixed.proposal,fixed.windows,async(_summary,pair)=>({
  ...await reviewReservedPairedObservations({...guard,paired:pair}),sequenceDigest:expectedSequenceDigest,windows:fixed.windows.length,...indexSafety
 }));
}
// Portable staged candidate guard. The replay reconstructs the budget
// store itself; never include disposable journal paths in capture fingerprints
// or use an externally supplied replacement store alongside this sequence.
function portableLaunchGuard(fixed,input){
 const guard=input.launchBudgetSequence;
 if(guard===undefined)return null;
 check((exactKeys(guard,['scenario','expectedProgressDigests'])||exactKeys(guard,['scenario','expectedProgressDigests','indexedArchive']))&&!Object.hasOwn(input,'launchBudgetProgressStore'),'Explicit portable launch budget pins; do not mix store and sequence guards');
 const scenario=budgetSequenceInput(fixed,guard.scenario);
 check(Array.isArray(guard.expectedProgressDigests)&&guard.expectedProgressDigests.length===fixed.windows.length&&guard.expectedProgressDigests.every(hexPin),'Independent launch budget witness pin required for every window');
 check(sameValue(scenario.expectedPairs.at(-1),input.reservationReview?.expectedPair),'Portable launch budget and reservation pair pins differ');
 if(Object.hasOwn(guard,'indexedArchive')){
  const a=guard.indexedArchive;
  check(exactKeys(a,['file','expectedCheckpoint'])&&typeof a.file==='string'&&a.file.length>0&&a.file.length<=4096&&a.expectedCheckpoint&&typeof a.expectedCheckpoint==='object','Explicit private indexed archive and independent checkpoint required');
  const c=a.expectedCheckpoint,pin=scenario.expectedPairs.at(-1);
  check(c.network==='devnet'&&c.mode==='read-only'&&c.campaign===fixed.proposal.mixed.campaign&&c.mint===fixed.proposal.holder.mint&&c.slot===pin.watermark&&c.observedThrough===pin.asOf&&c.publicFeedEligible===false&&c.transactionsSent===0,'Indexed archive scope or final pair mismatch');
 }
 return {...guard,scenario};
}
async function withPortableCandidateBudget(fixed,input,finish){
 const guard=portableLaunchGuard(fixed,input);
 if(!guard)return replaySequence(fixed.proposal,fixed.windows,async(_summary,pair)=>finish({...input,...pair}));
 const {launchBudgetSequence,...base}=input;
 return reconstructBudgetSequence(fixed,guard.scenario,guard.expectedProgressDigests,async({scope,source,progressDigests,checkpoints})=>{
  const archive=guard.indexedArchive;
  const audit=()=>{
   check(sameValue(archive.expectedCheckpoint,checkpoints.at(-1)),'Independent indexed archive checkpoint differs from reconstructed sequence');
   return auditIndexedDevnetGeneration(archive.file,scope,checkpoints.at(-1));
  };
  // The archive must match the independently pinned ledger generation before
  // opening candidate files or making any funded-observation reads.
  if(archive)audit();
  const {launchBudgetProgressStore,...pair}=source;
  const result=await finish({...base,...pair,launchBudgetProgressStore:{directory:launchBudgetProgressStore.directory,proposal:guard.scenario.proposal,expectedScenarioDigest:guard.scenario.expectedDigest,expectedCurrentDigest:progressDigests.at(-1)}});
  check(result.launchBudgetProgressVerified===true&&result.launchBudgetProgressDigest===progressDigests.at(-1)&&result.launchBudgetScenarioDigest===guard.scenario.expectedDigest&&result.transactionsSent===0&&result.eligibleRecipients===0,'Portable launch budget guard not retained');
  // Recheck after observation to detect intervening archive changes. This
  // is a consistency witness, not a release authorization or a lock.
  if(archive)audit();
  return {...result,launchBudgetSequenceVerified:true,...(archive?{indexedArchiveVerified:true,indexedArchiveContentDigest:checkpoints.at(-1).contentDigest}:{})};
 },{deriveCheckpoints:guard.indexedArchive!==undefined});
}
// Candidate accounting only, no live RPC, signer, recipient selection or
// payment. Exact transfer and CSV pins, the reservation campaign, the delivery
// exclusion revision and the pair must all survive the same replay/review.
export async function reviewStagedReservedPairedSequence(proposal,windows,expectedSequenceDigest,input,transfer){
 check(input?.network==='devnet'&&input.mode==='read-only'&&input.campaign===proposal?.mixed?.campaign&&input.reservationReview&&
  !Object.hasOwn(input,'mixedDir')&&!Object.hasOwn(input,'holderDir')&&!Object.hasOwn(input,'cursor')&&!Object.hasOwn(input,'call'),'Explicit unsigned sequence funding review required');
 const guard=structuredClone(input),stage=structuredClone(transfer),fixed=pinSequence(proposal,windows,expectedSequenceDigest);
 return withPortableCandidateBudget(fixed,guard,async(reviewInput)=>({
  ...await reviewStagedReservedAlignedFunding(reviewInput,stage),sequenceDigest:expectedSequenceDigest,windows:fixed.windows.length,...indexSafety
 }));
}
// Keep the second, potentially private candidate RPC transcript separate
// from the paired ledger transcript. Neither transcript is a public feed or
// a proof of RPC provenance. No caller-supplied paths for replayed journals.
const FUNDED_METHODS=new Set(['getGenesisHash','getSlot','getBlock','getAccountInfo','getMultipleAccounts','getTokenAccountsByOwner','getMinimumBalanceForRentExemption']);
const MAX_FUNDED_CALLS=5100,MAX_FUNDED_TICKS=MAX_FUNDED_CALLS*2+32;
function fundedReviewInput(proposal,input,transfer){
 check(input?.network==='devnet'&&input.mode==='read-only'&&input.campaign===proposal?.mixed?.campaign&&input.reservationReview&&input.expectedDiscoveryCheckpoint?.network==='devnet'&&input.expectedDiscoveryCheckpoint.mode==='read-only'&&typeof input.expectedSelectionDigest==='string'&&/^[a-f0-9]{64}$/.test(input.expectedSelectionDigest)&&
  ['mixedDir','holderDir','cursor','call','clock'].every(k=>!Object.hasOwn(input,k)),'Explicit pinned unsigned funded sequence review required');
 const copy=structuredClone(input),guard=copy.discoverySequence;
 if(Object.hasOwn(copy,'discoverySequence')){
  check(exactKeys(guard,['entries','expectedTransitions'])&&Array.isArray(guard.entries)&&guard.entries.length>0&&guard.entries.length<=8&&Array.isArray(guard.expectedTransitions)&&guard.expectedTransitions.length===guard.entries.length&&copy.discoveryScope?.network==='devnet'&&copy.discoveryScope.mode==='read-only'&&copy.discoveryScope.requireSignedMessages===true&&typeof copy.discoveryPath==='string'&&copy.discoveryPath.length>0,'Explicit strict discovery sequence required');
  check(sameValue(guard.expectedTransitions.at(-1)?.next,copy.expectedDiscoveryCheckpoint),'Discovery sequence and funded checkpoint differ');
  const last=guard.entries.at(-1)?.bundle?.summary;
  check(nat(copy.asOf)&&nat(last?.asOf)&&last.asOf<=copy.asOf&&copy.asOf-last.asOf<=MAX_AGE&&nat(last.snapshotSlot)&&last.snapshotSlot>=copy.reservationReview.expectedPair?.watermark,'Discovery sequence does not cover the funded observation boundary');
 }
 return {input:copy,transfer:structuredClone(transfer)};
}
function fundedFingerprint(fixed){
 // Bind the exact input, including paths and typed minimum balance. The
 // digest does not expose paths or candidate identities; neither is logged.
 return createHash('sha256').update(JSON.stringify(fixed,(_k,v)=>typeof v==='bigint'?{bigint:v.toString()}:v)).digest('hex');
}
async function fundedSequence(proposal,windows,sequenceDigest,fixed,options){
 const pinned=pinSequence(proposal,windows,sequenceDigest);
 const {discoverySequence,...base}=fixed.input;
 return withPortableCandidateBudget(pinned,base,async(reviewInput)=>{
  // This explicit offline audit is optional; the zero-coverage path still
  // never performs recipient RPC or obtains an eligibility decision.
  const audited=discoverySequence?await auditDiscoveryValidationSequence(base.discoveryPath,base.discoveryScope,discoverySequence.entries,discoverySequence.expectedTransitions):null;
  const result=await reviewStagedReservedFundedObservation({...reviewInput,...options},fixed.transfer);
  if(audited)check(sameValue(deriveDiscoveryIndexCheckpoint(base.discoveryPath,base.discoveryScope),audited.indexCheckpoint),'Discovery archive changed during funded observation');
  return {...result,sequenceDigest,windows:pinned.windows.length,...indexSafety,...(audited?{discoverySequenceVerified:true,discoverySequenceContentDigest:audited.indexCheckpoint.contentDigest,discoverySequenceWindows:audited.windows}:{})};
 });
}
export async function recordStagedFundedPairedSequence(proposal,windows,sequenceDigest,input,transfer,{call,clock=Date.now}={}){
 check(typeof call==='function'&&typeof clock==='function','Explicit read-only funded observation adapter required');
 const fixed=fundedReviewInput(proposal,input,transfer),reads=[],ticks=[];let bytes=0;
 const summary=await fundedSequence(proposal,windows,sequenceDigest,fixed,{clock:()=>{
  check(ticks.length<MAX_FUNDED_TICKS,'Funded observation clock bound');const now=clock();check(nat(now),'Invalid funded observation clock');ticks.push(now);return now;
 },call:async(method,params)=>{
  check(FUNDED_METHODS.has(method)&&Array.isArray(params)&&reads.length<MAX_FUNDED_CALLS,'Bounded read-only funded observation method required');
  const request=structuredClone(params),result=await call(method,params),row={method,params:request,result:structuredClone(result)};
  check(result!==undefined,'Missing funded observation result');
  bytes+=Buffer.byteLength(JSON.stringify(row));check(bytes<=MAX_BYTES-1048576,'Funded observation evidence size limit');reads.push(row);return result;
 }});
 check(summary.transactionsSent===0&&summary.readCalls===reads.length&&summary.eligibleRecipients===0&&summary.paymentAuthorized===false,'Unexpected funded observation result');
 const bundle={schema:1,network:'devnet',sequenceDigest,inputFingerprint:fundedFingerprint(fixed),reads,ticks,summary,transactionsSent:0};
 pairedTranscriptDigest(bundle);return bundle;
}
export async function replayStagedFundedPairedSequence(proposal,windows,sequenceDigest,input,transfer,bundle,expectedDigest){
 const fixed=fundedReviewInput(proposal,input,transfer);
 check(typeof expectedDigest==='string'&&/^[a-f0-9]{64}$/.test(expectedDigest)&&pairedTranscriptDigest(bundle)===expectedDigest,'Independent funded observation digest mismatch');
 const b=structuredClone(bundle);
 check(b&&Object.keys(b).length===8&&['schema','network','sequenceDigest','inputFingerprint','reads','ticks','summary','transactionsSent'].every(k=>Object.hasOwn(b,k))&&b.schema===1&&b.network==='devnet'&&b.sequenceDigest===sequenceDigest&&b.inputFingerprint===fundedFingerprint(fixed)&&b.transactionsSent===0&&Array.isArray(b.reads)&&b.reads.length<=MAX_FUNDED_CALLS&&Array.isArray(b.ticks)&&b.ticks.length<=MAX_FUNDED_TICKS,'Invalid funded observation transcript or scope');
 let r=0,t=0;
 const summary=await fundedSequence(proposal,windows,sequenceDigest,fixed,{clock:()=>{check(t<b.ticks.length&&nat(b.ticks[t]),'Missing funded observation clock');return b.ticks[t++]},call:async(method,params)=>{
  const row=b.reads[r++];check(FUNDED_METHODS.has(method)&&row?.method===method&&JSON.stringify(row.params)===JSON.stringify(params)&&Object.hasOwn(row,'result'),'Funded observation query mismatch');return structuredClone(row.result);
 }});
 check(r===b.reads.length&&t===b.ticks.length&&summary.readCalls===r&&JSON.stringify(summary)===JSON.stringify(b.summary),'Unconsumed or contradictory funded observation evidence');
 return {...summary,fundedObservationDigest:expectedDigest,replayedFundedObservation:true,rawReceiptSourceAuthenticated:false};
}
async function load(path){const s=await lstat(path);check(s.isFile()&&s.size<=MAX_BYTES,'Bounded regular evidence file required');return JSON.parse(await readFile(path,'utf8'))}
async function main(){
 const [requestedMode,source,path,...extra]=process.argv.slice(2);
 const requireSignedMessages=typeof requestedMode==='string'&&requestedMode.endsWith('-strict'),mode=requireSignedMessages?requestedMode.slice(0,-7):requestedMode;
 check(source&&extra.length===0&&['--check-opening','--record','--replay'].includes(mode)&&(mode==='--check-opening'?!path:!!path),'Usage: --check-opening PRIVATE_EXPORT or --record PRIVATE_EXPORT NEW_FILE or --replay PRIVATE_EXPORT EVIDENCE_FILE (append -strict to mode for pinned signed messages)');
 const proposal=deriveFixedPairedOpening(await load(source),{requireSignedMessages});
 if(mode==='--check-opening'){console.log(JSON.stringify({status:proposal.status,network:'devnet',openingSlot:proposal.mixed.opening.slot,holderAccounts:proposal.holder.opening.accounts.length,mixedIndexes:proposal.mixed.anchors.length,holderIndexes:proposal.holder.anchors.length,anchorReceipts:proposal.anchorProofs.length,...(requireSignedMessages?{signedMessageReviewMode:true}:{}),sourceDigest:proposal.sourceDigest,completeHistoryVerified:false,rawReceiptSourceAuthenticated:false,eligibleRecipients:0,spendableLamports:'0',transactionsSent:0},null,2));return}
 if(mode==='--replay'){console.log(JSON.stringify(await replayPairedValidation(proposal,await load(path)),null,2));return}
 try{await lstat(path);throw Object.assign(Error('Evidence file exists'),{code:'EEXIST'})}catch(e){if(e.code!=='ENOENT')throw e}
 const rpc=createDevnetReadRpc({url:process.env.HERD_DEVNET_RPC_URL||'https://api.devnet.solana.com',maxCalls:MAX_CALLS});
 const evidence=await recordPairedValidation(proposal,{call:rpc}),encoded=JSON.stringify(evidence);
 check(Buffer.byteLength(encoded)<=MAX_BYTES,'Paired evidence size limit');
 await writeFile(path,encoded,{flag:'wx',mode:0o600});console.log(JSON.stringify(evidence.summary,null,2));
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href)main().catch(e=>{
 const safe=/^Devnet RPC [A-Za-z]+ failed: [A-Za-z -]+; no retry performed$/.test(e.message)||['Finalized anchor receipt differs from opening reference','Missing finalized anchor block membership','Devnet genesis mismatch','No finalized slot after reviewed opening','History anchor missing: no cursor advance','Paired closing snapshot stale or regressed','Paired validation expired','Paired evidence call limit','Paired evidence size limit','Paired evidence query mismatch','Unconsumed or contradictory paired evidence','Unexpected fixed operator export digest'].includes(e.message);
 console.error(e.code==='EEXIST'?'Evidence file exists; no overwrite':safe?e.message:'Paired validation failed: incomplete or unsupported evidence; no transaction sent.');process.exitCode=1;
});
