import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync,mkdirSync,readFileSync,writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {TESTNET,TEST_RECEIPTS} from '../analytics.mjs';
import {inspectFixedBundle} from './fixed-receipt-reconcile.mjs';
import {reservedSettlementManifestDigest} from './reserved-settlement-review.mjs';
import {calculateReservedReviewCheckpoint,initializeReservedReviewJournal,appendReservedReviewObservations} from './reserved-settlement-checkpoint.mjs';
import {reservedCampaignDigest,reviewReservedCampaign} from './reserved-campaign-review.mjs';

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
