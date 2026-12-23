import {verifyParsedSignedMessage} from './signed-message-audit.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync,mkdirSync,readFileSync,writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {createHash} from 'node:crypto';
import {inspectExpectedSettlement} from './expected-settlement-review.mjs';
import {compareReservedPaymentEvidence} from './reserved-paired-review.mjs';
import {TESTNET,TEST_RECEIPTS} from '../analytics.mjs';
import {inspectFixedBundle} from './fixed-receipt-reconcile.mjs';
import {reservedSettlementManifestDigest} from './reserved-settlement-review.mjs';
import {calculateReservedReviewCheckpoint,initializeReservedReviewJournal,appendReservedReviewObservations} from './reserved-settlement-checkpoint.mjs';
import {initializeDeliveryExclusions,appendObservedDeliveryReceipts,readDeliveryExclusions,auditDeliveryExclusionCoverage} from './delivery-exclusion-index.mjs';
import {reservedCampaignDigest,reviewReservedCampaign,inspectReservedCampaign} from './reserved-campaign-review.mjs';

const scope={network:'devnet',mode:'read-only',treasury:TESTNET.treasury,mint:TESTNET.mint,source:'544aigGfkYjeFqhdYY83bwfUNuTGjwxKCwQXFDtDYcw4'};
const sig=label=>TEST_RECEIPTS.find(x=>x[0]===label)[1];
const initial={rewardPrincipalLamports:'15000000',rewardFeeLamports:'20000',airdropDeliveryLamports:'1000000',inventoryRaw:'20000000'};
const afterDrop={...initial,airdropDeliveryLamports:'238000',inventoryRaw:'10000000'};
const afterReward={...afterDrop,rewardPrincipalLamports:'10800000',rewardFeeLamports:'13000'};
const afterRanked={...afterReward,rewardPrincipalLamports:'242234',rewardFeeLamports:'6000'};
const common={notBefore:1797706270000,expiresAt:1797706285000,maxFeeLamports:'7000'};
const delivery={id:'drop-packet',maxPacketBytes:439,expectation:{...common,kind:'delivery',signature:sig('airdrop'),maxRentLamports:'755000',recipients:[{wallet:TESTNET.holders[0],destination:'E1jSU6bDYRBmJ9XnyG8rjjXsHKNGWJJDqfVnba8sLfUF'}]}};
const reward={id:'reward-packet',maxPacketBytes:269,expectation:{...common,notBefore:1797706285000,expiresAt:1797706320000,kind:'reward',signature:sig('reward'),payments:[{wallet:TESTNET.holders[0],lamports:'4200000'}]}};
const ranked={id:'ranked-packet',maxPacketBytes:367,expectation:{...common,notBefore:1797707000000,expiresAt:1797707120000,kind:'reward',signature:sig('ranked-reward'),payments:TESTNET.holders.map((wallet,i)=>({wallet,lamports:['6608563','1924376','2024827'][i]}))}};
const openingAt=1797706270000;
const previous=[sig('buyback')]; // Reserved historical signature; not a new acquisition.
function root(t){
 const dir=mkdtempSync(join(tmpdir(),'herd-campaign-review-'));t.after(()=>rmSync(dir,{recursive:true,force:true}));
 let serial=0;
 function make(m,obs=[]){
  m=structuredClone(m);const d=join(dir,'round-'+(++serial));mkdirSync(d,{mode:0o700});
  const observedAt=m.reservations[0].expectation.notBefore,expectedDigest=reservedSettlementManifestDigest(m),base={manifest:m,expectedDigest};
  const opening=calculateReservedReviewCheckpoint({...base,observations:[],observedAt,previousCheckpoint:null});
  initializeReservedReviewJournal(d,{...base,observedAt,expectedOpeningCheckpoint:opening});
  let checkpoint=opening;
  const path=join(d,'reserved-settlement-observations.json'),emptyBytes=readFileSync(path);
  if(obs.length){
   const at=m.reservations[0].expectation.expiresAt;
   checkpoint=calculateReservedReviewCheckpoint({...base,observations:obs,observedAt:at,previousCheckpoint:opening});
   appendReservedReviewObservations(d,{...base,expectedCurrentCheckpoint:opening,expectedNextCheckpoint:checkpoint,observedAt:at,addedObservations:obs});
  }
  return {dir:d,path,emptyBytes,record:{manifest:m,checkpoint}};
 }
 const descriptor=(rounds)=>({scope:structuredClone(scope),campaignId:'historical-reservation-review',openingAt,opening:{...initial},priorReceiptSignatures:[...previous],priorDeliveredWallets:[],rounds:rounds.map(x=>x.record)});
 const review=(rounds,d=descriptor(rounds),expectedDigest=reservedCampaignDigest(d))=>reviewReservedCampaign({descriptor:d,expectedDigest,roundDirectories:rounds.map(x=>x.dir)});
 return {make,descriptor,review};
}
const manifest=(windowId,opening,history,delivered,reservation)=>({scope:structuredClone(scope),windowId,opening:{...opening},priorReceiptSignatures:[...history],priorDeliveredWallets:[...delivered],reservations:[structuredClone(reservation)]});
const first=()=>manifest('first',initial,previous,[],delivery);
const second=()=>manifest('second',afterDrop,[...previous,sig('airdrop')],[TESTNET.holders[0]],reward);
const third=()=>manifest('third',afterReward,[...previous,sig('airdrop'),sig('reward')],[TESTNET.holders[0]],ranked);
function actual(){
 const {txs,digest}=inspectFixedBundle(JSON.parse(readFileSync(process.env.HERD_PRIVATE_FIXED_EXPORT,'utf8')));
 assert.equal(digest,'dcf6bc94b32a11a83b8612d06711feed1813f08446f181db20c6f76d129fed41');
 return ['airdrop','reward','ranked-reward'].map(label=>{const signature=sig(label),tx=txs.get(signature);return {signature,slot:tx.slot,order:0,status:{slot:tx.slot,confirmationStatus:'finalized',err:null},tx}});
}
test('a pending round charges full separate budget and inventory ceilings and blocks another window, even with independent pins',t=>{
 const r=root(t),a=r.make(first()),b=r.make(second());
 const result=r.review([a]);
 assert.equal(result.status,'campaign-unresolved-reservations-retained');
 assert.equal(result.completedRoundCount,0);assert.equal(result.unresolvedReservationCount,1);assert.equal(result.reservedDeliveryRecipients,1);assert.equal(result.observedDeliveryRecipients,0);
 assert.deepEqual(result.unreservedAccounting,afterDrop);assert.equal(result.reservationReleaseAuthorized,false);assert.equal(result.retryAuthorized,false);assert.equal(result.transactionsSent,0);
 assert.throws(()=>r.review([a,b]),/Earlier reservation remains unresolved/);
 const d=r.descriptor([a]),pin=reservedCampaignDigest(d),changed=structuredClone(d);changed.opening.airdropDeliveryLamports='1000001';
 assert.throws(()=>r.review([a],changed,pin),/descriptor pin/);
 assert.throws(()=>r.review([a],d,'0'.repeat(64)),/descriptor pin/);
 assert.throws(()=>r.review([a,a]),/Duplicate/);
 const altered=structuredClone(d);altered.scope.network='mainnet-beta';assert.throws(()=>reservedCampaignDigest(altered),/devnet/);
 const empty=r.review([]);assert.equal(empty.roundCount,0);assert.deepEqual(empty.unreservedAccounting,initial);assert.equal(empty.spendableLamports,'0');
});
test('actual historical delivery then two reward windows cross-check independently pinned private journals without releasing unused reserves or reusing receipt signatures',{skip:!process.env.HERD_PRIVATE_FIXED_EXPORT},t=>{
 const r=root(t),obs=actual(),a=r.make(first(),[obs[0]]),b=r.make(second(),[obs[1]]),c=r.make(third(),[obs[2]]);
 const result=r.review([a,b,c]);assert.equal(result.completedRoundCount,3);assert.equal(result.matchedReceiptCount,3);
 assert.equal(result.reservedDeliveryRecipients,1);assert.equal(result.observedDeliveryRecipients,1);assert.equal(result.observedRewardRecipients,4);
 assert.equal(result.maxObservedPacketBytes,439);assert.deepEqual(result.unreservedAccounting,afterRanked);
 assert.equal(result.observed.rewardPrincipalLamports,'14757766');assert.equal(result.observed.inventoryRaw,'10000000');assert.equal(result.observed.airdropDeliveryLamports,'760875');
 assert.equal(result.reserved.rewardPrincipalLamports,'14757766');assert.equal(result.reserved.rewardFeeLamports,'14000');assert.equal(result.reserved.airdropDeliveryLamports,'762000');
 assert.equal(result.spendableTokenAmount,'0');assert.equal(result.fundingProvenanceVerified,false);assert.equal(result.rawReceiptSourceAuthenticated,false);assert.equal(result.completeHistoryVerified,false);assert.equal(result.transactionsSent,0);
 const d=r.descriptor([a,b,c]),pin=reservedCampaignDigest(d);
 assert.deepEqual(r.review([a,b,c],d,pin),result);
 // Reconcile against a separately parsed projection of the actual archived
 // transactions, not a second copy of the reservation summary. The holder
 // projection here is a fixture; it is NOT complete historical RPC evidence.
 const details=inspectReservedCampaign({descriptor:d,expectedDigest:pin,roundDirectories:[a.dir,b.dir,c.dir]});
 assert.deepEqual(details.review,result);assert.equal(details.receipts.length,3);
 const mixed=obs.map((o,i)=>({...inspectExpectedSettlement({status:'unclassified',signature:o.signature,slot:o.slot,order:o.order,time:o.tx.blockTime*1000,tx:o.tx},scope,[delivery,reward,ranked][i].expectation),order:o.order,receiptDigest:createHash('sha256').update(JSON.stringify(o.tx)).digest('hex')}));
 const holder=[{signature:mixed[0].signature,slot:mixed[0].slot,order:mixed[0].order,time:mixed[0].time,receiptDigest:mixed[0].receiptDigest}];
 const input={reserved:details.receipts,mixed,holder,openingAt,openingSlot:obs[0].slot-1,watermark:obs[2].slot,asOf:ranked.expectation.expiresAt};
 assert.equal(compareReservedPaymentEvidence(input),3);
 const strict=structuredClone(input);strict.requireSignedMessages=true;
 for(let i=0;i<strict.mixed.length;i++){
  strict.mixed[i].signedMessageDigest=verifyParsedSignedMessage(obs[i].tx).messageDigest;
  assert.equal(strict.reserved[i].signedMessageDigest,strict.mixed[i].signedMessageDigest);
 }
 strict.holder[0].signedMessageDigest=strict.mixed[0].signedMessageDigest;
 assert.equal(compareReservedPaymentEvidence(strict),3);
 for(const mutate of [
  x=>delete x.mixed[0].signedMessageDigest,x=>x.reserved[1].signedMessageDigest='0'.repeat(64),
  x=>delete x.holder[0].signedMessageDigest,x=>x.holder[0].signedMessageDigest='0'.repeat(64)
 ]){const altered=structuredClone(strict);mutate(altered);assert.throws(()=>compareReservedPaymentEvidence(altered),/signed message mismatch/)}

 const dir=mkdtempSync(join(tmpdir(),'herd-exclusion-audit-'));t.after(()=>rmSync(dir,{recursive:true,force:true}));
 const index=join(dir,'delivery.sqlite'),deliveryScope={...scope,campaign:'historical-reservation-review',payer:scope.treasury};
 initializeDeliveryExclusions(index,deliveryScope);
 appendObservedDeliveryReceipts(index,deliveryScope,[{...obs[0],time:obs[0].tx.blockTime*1000,finalized:true}]);
 const expectedRevision=readDeliveryExclusions(index,deliveryScope).revision;
 const audit={expectedRevision,observations:[mixed[0]],priorDeliveredWallets:[TESTNET.holders[0]]};
 const resultIndex=auditDeliveryExclusionCoverage(index,deliveryScope,audit);assert.equal(resultIndex.deliveryCount,1);assert.equal(resultIndex.transactionsSent,0);
 for(const patch of [{expectedRevision:'0'.repeat(64)},{priorDeliveredWallets:[TESTNET.holders[1]]},{observations:[{...mixed[0],slot:mixed[0].slot+1}]},{observations:[{...mixed[0],time:mixed[0].time+1000}]},{observations:[{...mixed[0],recipients:[{wallet:TESTNET.holders[0],destination:TESTNET.treasury}]}]}])assert.throws(()=>auditDeliveryExclusionCoverage(index,deliveryScope,{...audit,...patch}));

 for(const mutate of [
  x=>x.mixed.pop(),x=>x.mixed.push({...x.mixed[2],signature:sig('buyback')}),
  x=>x.mixed.push(x.mixed[0]),x=>x.mixed[0].receiptDigest='0'.repeat(64),
  x=>x.mixed[0].recipients[0].destination=TESTNET.holders[1],
  x=>{x.mixed[2].payments[0].lamports=String(BigInt(x.mixed[2].payments[0].lamports)+1n);x.mixed[2].payments[1].lamports=String(BigInt(x.mixed[2].payments[1].lamports)-1n)},
  x=>x.mixed[1].order++,x=>x.mixed[1].time++,x=>x.mixed[0].rentLamports='0',
  x=>x.holder.pop(),x=>x.holder[0].receiptDigest='0'.repeat(64),x=>x.watermark--,
  x=>x.openingSlot=obs[0].slot,x=>x.reserved.pop()
 ]){const changed=structuredClone(input);mutate(changed);assert.throws(()=>compareReservedPaymentEvidence(changed))}

 assert.throws(()=>r.review([a,b],r.descriptor([a,b]),pin),/descriptor pin/);
 assert.throws(()=>r.review([a,c,b]),/discontinuity|history|overlap/);
 const changed=structuredClone(d);changed.rounds[1].checkpoint=d.rounds[0].checkpoint;
 assert.throws(()=>reservedCampaignDigest(changed),/checkpoint/);
 assert.throws(()=>reviewReservedCampaign({descriptor:d,expectedDigest:pin,roundDirectories:[a.dir,a.dir,c.dir]}),/Duplicate reservation directory/);
 const wrongOrder=structuredClone(obs[1]);wrongOrder.slot=obs[0].slot;wrongOrder.tx.slot=obs[0].slot;wrongOrder.status.slot=obs[0].slot;
 const regressed=r.make(second(),[wrongOrder]);assert.throws(()=>r.review([a,regressed]),/slot\/order regressed/);
 const saved=readFileSync(c.path);writeFileSync(c.path,c.emptyBytes);
 assert.throws(()=>r.review([a,b,c],d,pin),/rollback/);writeFileSync(c.path,saved);
 assert.deepEqual(r.review([a,b,c],d,pin),result);
 // Independent valid per-window files do not prove that they can share one
 // campaign budget. Do not allow unused fee/rent to become fresh inventory.
 for(const modify of [
  m=>m.opening.airdropDeliveryLamports='239125',m=>m.opening.inventoryRaw='20000000',
  m=>m.priorReceiptSignatures.pop(),m=>m.priorDeliveredWallets=[],
  m=>m.reservations[0].expectation.notBefore=1797706284000,
 ]){
  const m=second();modify(m);
  const bad=r.make(m,[obs[1]]);
  assert.throws(()=>r.review([a,bad]),/discontinuity|history|overlap/);
 }
 // A previously delivered wallet cannot be re-reserved even in another
 // packet with a different signature. A malicious omission of history fails.
 const dup=manifest('dup-delivery',afterDrop,[...previous,sig('airdrop')],[],{...structuredClone(delivery),id:'other',expectation:{...structuredClone(delivery.expectation),signature:sig('reward'),notBefore:1797706286000,expiresAt:1797706320000,maxRentLamports:'100000'}});
 const bdup=r.make(dup);
 assert.throws(()=>r.review([a,bdup]),/history/);
});

test('actual archived reward joins both durable cursors and pinned reservation journal using synthetic RPC extent, never authorizes payment',{skip:!process.env.HERD_PRIVATE_FIXED_EXPORT},async t=>{
 const {initializeMixedCursor}=await import('./mixed-cursor-journal.mjs');
 const {initializeHolderCursor}=await import('./holder-cursor-journal.mjs');
 const {fixedSelfPaidClaimScopes}=await import('./fixed-self-paid-claims.mjs');
 const {refreshAlignedObservations,readAlignedObservationEvidence}=await import('./aligned-observation-review.mjs');
 const {reviewReservedPairedObservations}=await import('./reserved-paired-review.mjs');
 const r=root(t),o=actual()[1],round=r.make(manifest('reward-only',initial,previous,[],reward),[o]),descriptor=r.descriptor([round]);
 const dir=mkdtempSync(join(tmpdir(),'herd-reserved-paired-'));t.after(()=>rmSync(dir,{recursive:true,force:true}));
 const scopes=fixedSelfPaidClaimScopes(),[dbc,damm]=scopes;
 const cfg={network:'devnet',mode:'read-only',campaign:descriptor.campaignId,mixedDir:join(dir,'mixed'),holderDir:join(dir,'holder')};
 const limits={pageSize:2,maxPages:4,maxReceipts:10},supplyAtomic='100000000';
 const accounts=[{account:dbc.baseReceiver,owner:scope.treasury,atomicAmount:'20000000'},{account:dbc.baseVault,owner:'FhVo3mqL8PW5pH5U2CN4XE33DokiyZnUwuGpH2hmHLuM',atomicAmount:'30000000'},{account:damm.baseVault,owner:'HLnpSz9h2S4hiLQ43rnSD9XkcUThA7B8hQMKmDaiTLcC',atomicAmount:'40000000'},{account:'V'.repeat(32),owner:TESTNET.holders[0],atomicAmount:'10000000'}];
 const old='T'.repeat(64),anchor=address=>({address,signature:old,slot:o.slot-1});
 const addresses=[dbc.pool,dbc.baseVault,dbc.quoteVault,damm.pool,damm.baseVault,damm.quoteVault,scope.treasury,damm.position,damm.positionNft,dbc.baseReceiver];
 const identity={network:cfg.network,mode:cfg.mode,campaign:cfg.campaign};
 await initializeMixedCursor(cfg.mixedDir,{...identity,claimScopes:scopes,opening:{slot:o.slot-1,treasuryLamports:String(o.tx.meta.preBalances[0]),inventoryRaw:'20000000'},anchors:addresses.map(anchor),supplyAtomic,limits});
 await initializeHolderCursor(cfg.holderDir,{...identity,mint:scope.mint,treasury:scope.treasury,trackedOwners:[TESTNET.holders[0]],buyScopes:scopes.map(s=>({...s,decimals:6})),opening:{slot:o.slot-1,asOf:openingAt,accounts},anchors:[scope.mint,...accounts.map(a=>a.account)].map(anchor),supplyAtomic,limits});
 const TOKEN='TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA',SYSTEM='11111111111111111111111111111111',slot=o.slot+1,asOf=reward.expectation.expiresAt;
 const calls=[];
 const call=async(method,params)=>{
  calls.push(method);
  if(method==='getGenesisHash')return TESTNET.genesis;
  if(method==='getSlot')return slot;
  if(method==='getMultipleAccounts')return {context:{slot},value:params[0].map(k=>{
   if(k===scope.treasury)return {owner:SYSTEM,executable:false,lamports:o.tx.meta.postBalances[0],data:['','base64'],space:0};
   if(k===scope.mint)return {owner:TOKEN,executable:false,data:{parsed:{type:'mint',info:{isInitialized:true,decimals:6,supply:supplyAtomic,mintAuthority:null,freezeAuthority:null}}}};
   const a=accounts.find(x=>x.account===k);assert(a);return {owner:TOKEN,executable:false,data:{parsed:{type:'account',info:{state:'initialized',owner:a.owner,mint:scope.mint,tokenAmount:{decimals:6,amount:a.atomicAmount}}}}};
  })};
  if(method==='getSignaturesForAddress'){const [address,opt]=params;const rows=[...(address===scope.treasury?[{signature:o.signature,slot:o.slot,err:null,confirmationStatus:'finalized'}]:[]),{signature:old,slot:o.slot-1,err:null,confirmationStatus:'finalized'}];return rows.slice(opt.before?rows.findIndex(x=>x.signature===opt.before)+1:0)}
  if(method==='getTransaction'){assert.equal(params[0],o.signature);return structuredClone(o.tx)}
  if(method==='getBlock')return params[0]===o.slot?{blockTime:o.tx.blockTime,signatures:[o.signature]}:{blockTime:asOf/1000,signatures:[]};
  throw Error('Unexpected RPC method');
 };
 const paired=await refreshAlignedObservations({...cfg,expectedSettlements:[reward.expectation],call});
 assert.equal(paired.status,'aligned-no-shared-receipts');assert.equal(paired.observedTotals.rewardPaidLamports,'4200000');
 const pair=await readAlignedObservationEvidence(cfg);
 const expectedPair={mixedChecksum:pair.mixed.checksum,holderChecksum:pair.holder.checksum,watermark:slot,asOf};
 const reservation={descriptor,expectedDigest:reservedCampaignDigest(descriptor),roundDirectories:[round.dir]};
 const request={reservation,paired:cfg,expectedPair},before=calls.length;
 const joined=await reviewReservedPairedObservations(request);
 assert.equal(joined.pairedMatchedPaymentReceipts,1);assert.equal(joined.observed.rewardPrincipalLamports,'4200000');assert.equal(joined.observedRewardRecipients,1);assert.equal(joined.spendableLamports,'0');assert.equal(joined.transactionsSent,0);assert.equal(calls.length,before);
 const pending=r.make(manifest('reward-only',initial,previous,[],reward)),pendingDescriptor=r.descriptor([pending]);
 await assert.rejects(reviewReservedPairedObservations({...request,reservation:{descriptor:pendingDescriptor,expectedDigest:reservedCampaignDigest(pendingDescriptor),roundDirectories:[pending.dir]}}),/Missing or unexpected paired payment/);
 assert.deepEqual(await reviewReservedPairedObservations(request),joined);
});
