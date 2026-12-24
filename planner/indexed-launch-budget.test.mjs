// All balances, slots, owners, signatures and RPC replies below are invented.
// The existing public fixed devnet route configuration is imported, not copied.
// No private receipts, credentials, signing, remote RPC or new transactions.
import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,mkdirSync,rmSync,readFileSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {DatabaseSync} from 'node:sqlite';
import {TESTNET} from '../analytics.mjs';
import {fixedSelfPaidClaimScopes} from './fixed-self-paid-claims.mjs';
import {initializeMixedCursor} from './mixed-cursor-journal.mjs';
import {initializeHolderCursor} from './holder-cursor-journal.mjs';
import {refreshAlignedObservations,readAlignedObservationEvidence} from './aligned-observation-review.mjs';
import {claimAllocationScenarioDigest} from './claim-allocation-scenario.mjs';
import {reviewLaunchBudgetProgress,initializeLaunchBudgetProgress,advanceLaunchBudgetProgress} from './launch-budget-progress.mjs';
import {initializeIndexedDevnetModel,deriveIndexedDevnetExpectedCheckpoint,advanceIndexedDevnetModel,advanceCheckpointBoundDevnetModel,checkpointBoundDevnetReaders,indexedDevnetReaders,auditIndexedDevnetGeneration} from './indexed-devnet-read-model.mjs';
import {startPrivateDevnetArchive} from '../ops/private-devnet-archive.mjs';
const TOKEN='TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA',SYSTEM='11111111111111111111111111111111';
const key=n=>'1'.repeat(31)+'123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz'[n];
const bogus='1'.repeat(63)+'2',badPin='0'.repeat(64);
async function fixture(t){
 const root=mkdtempSync(join(tmpdir(),'indexed-budget-fixture-'));t.after(()=>rmSync(root,{recursive:true,force:true}));
 const [dbc,damm]=fixedSelfPaidClaimScopes(),claimScopes=[dbc,damm],pools=claimScopes.map(x=>x.pool);
 const identity={network:'devnet',mode:'read-only',campaign:'synthetic-empty-budget-window'};
 const scope={...identity,mint:TESTNET.mint,pools,requireLaunchBudgetProgress:true},mixedDir=join(root,'mixed'),holderDir=join(root,'holder'),directory=join(root,'budget'),indexDir=join(root,'index'),file=join(indexDir,'data.sqlite');
 mkdirSync(directory,{mode:0o700});mkdirSync(indexDir,{mode:0o700});
 const pair={...identity,mixedDir,holderDir},limits={pageSize:2,maxPages:4,maxReceipts:8},trackedOwner=key(3),supplyAtomic='15';
 const accounts=[{account:dbc.baseReceiver,owner:TESTNET.treasury,atomicAmount:'3'},{account:dbc.baseVault,owner:key(4),atomicAmount:'4'},{account:damm.baseVault,owner:key(5),atomicAmount:'5'},{account:key(6),owner:trackedOwner,atomicAmount:'3'}];
 const addresses=[dbc.pool,dbc.baseVault,dbc.quoteVault,damm.pool,damm.baseVault,damm.quoteVault,dbc.treasury,damm.position,damm.positionNft,dbc.baseReceiver];
 const anchor=address=>({address,signature:bogus,slot:10});
 const strict={...identity,requireSignedMessages:true};
 await initializeMixedCursor(mixedDir,{...strict,claimScopes,opening:{slot:10,treasuryLamports:'12345',inventoryRaw:'3'},anchors:addresses.map(anchor),supplyAtomic,limits});
 await initializeHolderCursor(holderDir,{...strict,mint:TESTNET.mint,treasury:TESTNET.treasury,trackedOwners:[trackedOwner],buyScopes:claimScopes.map(s=>({...s,decimals:6})),opening:{slot:10,asOf:10000,accounts},anchors:[TESTNET.mint,...accounts.map(a=>a.account)].map(anchor),supplyAtomic,limits});
 const proposal={...identity,mode:'hypothetical-claim-time',mint:TESTNET.mint,treasury:TESTNET.treasury,pools,launchAt:0,announcements:[]};
 const expectedDigest=claimAllocationScenarioDigest(proposal);
 async function refresh(slot){
  const call=async(method,params)=>{
   if(method==='getGenesisHash')return TESTNET.genesis;
   if(method==='getSlot')return slot;
   if(method==='getSignaturesForAddress')return [{signature:bogus,slot:10,err:null,confirmationStatus:'finalized'}];
   if(method==='getBlock'){assert.equal(params[0],slot);return {blockTime:slot,signatures:[]}}
   if(method==='getMultipleAccounts')return {context:{slot},value:params[0].map(k=>{
    if(k===TESTNET.treasury)return {owner:SYSTEM,executable:false,lamports:12345,data:['','base64'],space:0};
    if(k===TESTNET.mint)return {owner:TOKEN,executable:false,data:{parsed:{type:'mint',info:{isInitialized:true,decimals:6,supply:supplyAtomic,mintAuthority:null,freezeAuthority:null}}}};
    const a=accounts.find(x=>x.account===k);assert(a);return {owner:TOKEN,executable:false,data:{parsed:{type:'account',info:{state:'initialized',owner:a.owner,mint:TESTNET.mint,tokenAmount:{decimals:6,amount:a.atomicAmount}}}}};
   })};
   throw Error('Unexpected fixture RPC method '+method);
  };
  const report=await refreshAlignedObservations({...pair,expectedSettlements:[],call});
  assert.equal(report.status,'aligned-no-shared-receipts');assert.equal(report.transactionsSent,0);
  const {mixed,holder}=await readAlignedObservationEvidence(pair);
  return {...pair,proposal,expectedDigest,expectedPair:{mixedChecksum:mixed.checksum,holderChecksum:holder.checksum,watermark:report.watermark,asOf:report.asOf}};
 }
 const source=(reviewInput,witness)=>({...pair,launchBudgetProgressStore:{directory,reviewInput,expectedCurrentDigest:witness.digest}});
 initializeIndexedDevnetModel(file,scope);
 return {scope,file,directory,pair,refresh,source,trackedOwner};
}

test('synthetic read-only windows bind budget reviews to indexed generations and authenticated archive pages',async t=>{
 const {scope,file,directory,pair,refresh,source,trackedOwner}=await fixture(t);
 const opening=await refresh(11),{witness:first}=await reviewLaunchBudgetProgress({reviewInput:opening});
 await initializeLaunchBudgetProgress(directory,{reviewInput:opening,expectedOpeningDigest:first.digest});
 const input=source(opening,first),pin=await deriveIndexedDevnetExpectedCheckpoint(scope,input);
 assert.equal(pin.version,3);assert.equal(pin.launchBudgetProgress.digest,first.digest);
 assert.equal(pin.publicFeedEligible,false);assert.equal(pin.transactionsSent,0);
 await assert.rejects(advanceIndexedDevnetModel(file,scope,input),/Independent indexed transition/);
 await assert.rejects(deriveIndexedDevnetExpectedCheckpoint(scope,pair),/scope and guard must agree/);
 await assert.rejects(deriveIndexedDevnetExpectedCheckpoint({...scope,requireLaunchBudgetProgress:undefined},input),/scope and guard must agree/);
 await assert.rejects(deriveIndexedDevnetExpectedCheckpoint(scope,{...input,launchBudgetProgressStore:{...input.launchBudgetProgressStore,expectedCurrentDigest:badPin}}),/witness required/);
 await advanceCheckpointBoundDevnetModel(file,scope,input,{prior:null,next:pin});
 assert.throws(()=>indexedDevnetReaders(file,scope),/Independent checkpoint required/);
 assert.throws(()=>auditIndexedDevnetGeneration(file,scope,{...pin,launchBudgetProgress:{...pin.launchBudgetProgress,reviewDigest:badPin}}),/Independent indexed content mismatch/);
 const reader=checkpointBoundDevnetReaders(file,scope,pin);t.after(()=>reader.close());
 assert.deepEqual(reader.readAnalytics().launchBudgetProgress,pin.launchBudgetProgress);
 assert.equal(reader.readAnalytics().treasury.observedClaimedLamports,'0');
 assert.equal(reader.readAnalytics().publicFeedEligible,false);
 const oldBytes=readFileSync(file);
 const token='synthetic-loopback-fixture-only-token-000';
 const archive=await startPrivateDevnetArchive({file,scope,expected:pin,token});t.after(()=>archive.close());
 const get=(a,kind,stamp=pin.viewDigest,params='',auth=true)=>fetch(a.url+'/private/devnet/v1/archive/'+kind+'?viewDigest='+stamp+params,{headers:auth?{authorization:'Bearer '+token}:{}});
 assert.equal((await get(archive,'analytics',pin.viewDigest,'',false)).status,401);
 for(const [kind,params] of [['analytics',''],['wallet','&address='+trackedOwner],['history','&kind=ledger&limit=1'],['wallet-history','&address='+trackedOwner+'&kind=observedLots']]){
  const response=await get(archive,kind,pin.viewDigest,params);assert.equal(response.status,200,kind);
  const body=await response.json();assert.deepEqual(body.archive.launchBudgetProgress,pin.launchBudgetProgress);
  assert.equal(body.archive.live,false);assert.equal(body.archive.transactionsSent,0);assert.equal(body.archive.publicFeedEligible,false);
  assert(!JSON.stringify(body).includes(directory));
 }
 assert.equal((await get(archive,'analytics',badPin)).status,409);
 // Advance once, then compare a deliberately skipped intermediate witness.
 // The index must reject a skipped link even when the final pin is valid.
 const secondInput=await refresh(12),{witness:second}=await reviewLaunchBudgetProgress({reviewInput:secondInput,prior:first,expectedPriorDigest:first.digest});
 await advanceLaunchBudgetProgress(directory,{reviewInput:secondInput,expectedCurrentDigest:first.digest,expectedNextDigest:second.digest});
 const secondSource=source(secondInput,second),secondPin=await deriveIndexedDevnetExpectedCheckpoint(scope,secondSource);
 await advanceCheckpointBoundDevnetModel(file,scope,secondSource,{prior:pin,next:secondPin});
 assert.equal((await get(archive,'analytics')).status,503);
 assert.throws(()=>reader.readAnalytics(),/changed/);
 await archive.close();reader.close();
 const thirdInput=await refresh(13),{witness:third}=await reviewLaunchBudgetProgress({reviewInput:thirdInput,prior:second,expectedPriorDigest:second.digest});
 await advanceLaunchBudgetProgress(directory,{reviewInput:thirdInput,expectedCurrentDigest:second.digest,expectedNextDigest:third.digest});
 const thirdSource=source(thirdInput,third),thirdPin=await deriveIndexedDevnetExpectedCheckpoint(scope,thirdSource);
 const fourthInput=await refresh(14),{witness:fourth}=await reviewLaunchBudgetProgress({reviewInput:fourthInput,prior:third,expectedPriorDigest:third.digest});
 await advanceLaunchBudgetProgress(directory,{reviewInput:fourthInput,expectedCurrentDigest:third.digest,expectedNextDigest:fourth.digest});
 const fourthSource=source(fourthInput,fourth),fourthPin=await deriveIndexedDevnetExpectedCheckpoint(scope,fourthSource);
 await assert.rejects(advanceCheckpointBoundDevnetModel(file,scope,fourthSource,{prior:secondPin,next:fourthPin}),/checkpoint skipped or rolled back/);
 assert.equal(auditIndexedDevnetGeneration(file,scope,secondPin).slot,12);
 await assert.rejects(deriveIndexedDevnetExpectedCheckpoint(scope,thirdSource),/witness required/);
 assert.throws(()=>checkpointBoundDevnetReaders(file,scope,thirdPin),/Independent indexed checkpoint mismatch/);
 // Restoration of an older valid database is rejected by the retained pin.
 writeFileSync(file,oldBytes);assert.throws(()=>checkpointBoundDevnetReaders(file,scope,secondPin),/Independent indexed checkpoint mismatch/);
 assert.equal(auditIndexedDevnetGeneration(file,scope,pin).slot,11);
});

test('synthetic generation rejects a different valid scenario and tampered analytics on reopen',async t=>{
 const {scope,file,directory,refresh,source}=await fixture(t);
 const reviewInput=await refresh(11),{witness}=await reviewLaunchBudgetProgress({reviewInput});
 await initializeLaunchBudgetProgress(directory,{reviewInput,expectedOpeningDigest:witness.digest});
 const input=source(reviewInput,witness),pin=await deriveIndexedDevnetExpectedCheckpoint(scope,input);
 await advanceCheckpointBoundDevnetModel(file,scope,input,{prior:null,next:pin});
 assert.equal((await advanceCheckpointBoundDevnetModel(file,scope,input,{prior:pin,next:pin})).status,'replay');
 const next=await refresh(12),different={...next,proposal:{...next.proposal,launchAt:900000}};
 different.expectedDigest=claimAllocationScenarioDigest(different.proposal);
 const {witness:alternative}=await reviewLaunchBudgetProgress({reviewInput:different});
 const other=join(directory,'alternative');mkdirSync(other,{mode:0o700});
 // Store may be located elsewhere, but must use the same exact paired sources.
 await initializeLaunchBudgetProgress(other,{reviewInput:different,expectedOpeningDigest:alternative.digest});
 const d=source(different,alternative);d.launchBudgetProgressStore.directory=other;
 const differentPin=await deriveIndexedDevnetExpectedCheckpoint(scope,d);
 await assert.rejects(advanceCheckpointBoundDevnetModel(file,scope,d,{prior:pin,next:differentPin}),/scenario changed/);
 const db=new DatabaseSync(file);try{db.exec("UPDATE generation SET analytics = '{}' WHERE id=1")}finally{db.close()}
 assert.throws(()=>checkpointBoundDevnetReaders(file,scope,pin),/checksum mismatch/);
});
