// Private read-only continuation witness. This commits to a fixed funded
// cohort, not to spending authority. The caller retains pins independently;
// never generate the expected pin from a restored local journal.
import {createHash} from 'node:crypto';
import {buybackReservationDigest} from './buyback-reservation-review.mjs';
import {reservedSettlementManifestDigest} from './reserved-settlement-review.mjs';
import {claimAllocationScenarioDigest} from './claim-allocation-scenario.mjs';
import {reviewCombinedHistoricalReservation} from './combined-reservation-review.mjs';
import {readAlignedObservationEvidence} from './aligned-observation-review.mjs';
const check=(ok,m)=>{if(!ok)throw Error(m)};
const hex=x=>typeof x==='string'&&/^[0-9a-f]{64}$/.test(x);
const nat=x=>Number.isSafeInteger(x)&&x>=0;
const keys=(x,k)=>x&&typeof x==='object'&&!Array.isArray(x)&&Object.keys(x).length===k.length&&k.every(y=>Object.hasOwn(x,y));
const ordered=x=>Array.isArray(x)?x.map(ordered):x&&typeof x==='object'?Object.fromEntries(Object.keys(x).sort().map(k=>[k,ordered(x[k])])):x;
const hash=x=>createHash('sha256').update(JSON.stringify(ordered(x))).digest('hex');
const equal=(a,b)=>hash(a)===hash(b);

// Unlike the campaign descriptor digest this pin excludes the *changing*
// receipt checkpoints. All planned payment windows, histories, fee ceilings,
// acquisition message, launch scenario and inventory remain immutable.
export function combinedProgressPlanDigest(input){
 const {acquisition,reservation,launchScenario}=input;
 const {rounds,...opening}=reservation.descriptor;
 check(Array.isArray(rounds)&&rounds.length>0&&rounds.length<=128,'Bounded fixed cohort required');
 const acquisitionDigest=buybackReservationDigest(acquisition.manifest);
 check(acquisitionDigest===acquisition.expectedDigest,'Acquisition plan pin mismatch');
 let scenarioDigest=null;
 if(launchScenario!==undefined){
  scenarioDigest=claimAllocationScenarioDigest(launchScenario.proposal);
  check(scenarioDigest===launchScenario.expectedDigest,'Launch scenario plan pin mismatch');
 }
 return hash({schema:1,acquisitionDigest,opening,manifests:rounds.map(r=>reservedSettlementManifestDigest(r.manifest)),scenarioDigest});
}
const witnessKeys=['schema','network','mode','planDigest','previousDigest','pair','mixed','holder','rounds','matchedAcquisitionReceipts','matchedSettlementReceipts','retainedNativeLamports','reservedInventoryRaw','digest'];
export function validateCombinedProgressWitness(p,expected){
 check(keys(p,witnessKeys)&&p.schema===2&&p.network==='devnet'&&p.mode==='read-only'&&hex(p.planDigest)&&(p.previousDigest===null||hex(p.previousDigest))&&hex(expected)&&p.digest===expected,'Independent prior combined progress witness required');
 const {digest,...body}=p;
 check(hash(body)===digest,'Prior combined progress digest mismatch');
 check(keys(p.pair,['mixedChecksum','holderChecksum','watermark','asOf'])&&hex(p.pair.mixedChecksum)&&hex(p.pair.holderChecksum)&&nat(p.pair.watermark)&&nat(p.pair.asOf),'Invalid prior pair checkpoint');
 for(const [kind,x] of [['mixed',p.mixed],['holder',p.holder]]){
  check(keys(x,['configDigest','receiptCount','receiptPrefixDigest','lineageIndex','lineageOpening','lineageHead'])&&hex(x.configDigest)&&nat(x.receiptCount)&&x.receiptCount<=10000&&hex(x.receiptPrefixDigest),'Invalid prior receipt prefix');
  check(nat(x.lineageIndex)&&x.lineageIndex<=2000&&hex(x.lineageOpening)&&hex(x.lineageHead)&&x.lineageHead===p.pair[kind+'Checksum'],'Invalid prior journal lineage');
 }
 check(Array.isArray(p.rounds)&&p.rounds.length>0&&p.rounds.length<=128&&p.rounds.every(r=>keys(r,['manifestDigest','digest','previousDigest','observedAt','matchedReceiptCount'])&&hex(r.manifestDigest)&&hex(r.digest)&&(r.previousDigest===null||hex(r.previousDigest))&&nat(r.observedAt)&&nat(r.matchedReceiptCount)),'Invalid prior window checkpoints');
 check([p.retainedNativeLamports,p.reservedInventoryRaw].every(n=>typeof n==='string'&&/^(0|[1-9][0-9]{0,24})$/.test(n)),'Invalid retained witness amounts');
 check(nat(p.matchedAcquisitionReceipts)&&p.matchedAcquisitionReceipts<=1&&nat(p.matchedSettlementReceipts)&&p.matchedSettlementReceipts===p.rounds.reduce((n,r)=>n+r.matchedReceiptCount,0),'Invalid prior matched receipt counts');
 return p;
}
function prefix(journal){
 check(journal.observations.length<=10000&&Array.isArray(journal.lineage)&&journal.lineage.length>0&&journal.lineage.length<=2001&&journal.lineage.every(hex)&&journal.lineage.at(-1)===journal.checksum,'Combined progress receipt or lineage bound');
 return {configDigest:hash(journal.config),receiptCount:journal.observations.length,receiptPrefixDigest:hash(journal.observations),lineageIndex:journal.lineage.length-1,lineageOpening:journal.lineage[0],lineageHead:journal.checksum};
}
function roundCheckpoint({checkpoint:c}){return {manifestDigest:c.manifestDigest,digest:c.digest,previousDigest:c.previousDigest,observedAt:c.observedAt,matchedReceiptCount:c.matchedReceiptCount}}

// Prior is the separately retained count-only witness, not a reread of old
// source files. A direct checkpoint advance must retain exact journal
// prefixes and immutable plan. Skipped window witness links fail closed.
export async function reviewCombinedProgress({reviewInput,expectedPlanDigest,prior=null,expectedPriorDigest=null}){
 const input=structuredClone(reviewInput),old=structuredClone(prior);
 check(hex(expectedPlanDigest)&&combinedProgressPlanDigest(input)===expectedPlanDigest,'Independent fixed combined plan pin mismatch');
 if(old!==null){validateCombinedProgressWitness(old,expectedPriorDigest);check(old.planDigest===expectedPlanDigest,'Combined cohort plan changed across restart')}
 else check(expectedPriorDigest===null,'Missing prior progress witness');
 const review=await reviewCombinedHistoricalReservation(input),{mixed,holder,report}=await readAlignedObservationEvidence(input.paired),pair=input.expectedPair;
 check(mixed.checksum===pair.mixedChecksum&&holder.checksum===pair.holderChecksum&&report.watermark===pair.watermark&&report.asOf===pair.asOf,'Combined progress paired checkpoint changed');
 const current={schema:2,network:'devnet',mode:'read-only',planDigest:expectedPlanDigest,pair,mixed:prefix(mixed),holder:prefix(holder),rounds:input.reservation.descriptor.rounds.map(roundCheckpoint),matchedAcquisitionReceipts:review.matchedAcquisitionReceipts,matchedSettlementReceipts:review.matchedSettlementReceipts,retainedNativeLamports:review.combinedRetainedNativeLamports,reservedInventoryRaw:review.reservedInventoryRaw};
 if(old){
  const {digest,previousDigest,...before}=old;
  check(pair.watermark>=old.pair.watermark&&pair.asOf>=old.pair.asOf,'Combined pair watermark or time regressed');
  if(pair.watermark===old.pair.watermark)check(equal(pair,old.pair),'Combined pair changed at the same watermark');
  for(const [kind,j] of [['mixed',mixed],['holder',holder]]){
   const p=old[kind],o=j.observations;
   check(current[kind].configDigest===p.configDigest&&o.length>=p.receiptCount&&hash(o.slice(0,p.receiptCount))===p.receiptPrefixDigest&&o.slice(p.receiptCount).every(r=>r.slot>old.pair.watermark),'Combined receipt prefix changed or backfilled behind witness');
   check(j.lineage[0]===p.lineageOpening&&j.lineage[p.lineageIndex]===p.lineageHead,'Combined journal lineage fork or rollback');
  }
  check(current.rounds.length===old.rounds.length&&current.matchedAcquisitionReceipts>=old.matchedAcquisitionReceipts&&current.matchedSettlementReceipts>=old.matchedSettlementReceipts&&current.retainedNativeLamports===old.retainedNativeLamports&&current.reservedInventoryRaw===old.reservedInventoryRaw,'Combined retained ceilings or matched counts regressed');
  for(const [i,r] of current.rounds.entries()){
   const p=old.rounds[i];
   check(r.manifestDigest===p.manifestDigest&&(equal(r,p)||r.previousDigest===p.digest&&r.observedAt>=p.observedAt&&r.matchedReceiptCount>p.matchedReceiptCount),'Combined window checkpoint skipped, changed or rolled back');
  }
  if(equal(current,before))return {review,witness:old,replayed:true,reservationReleaseAuthorized:false,retryAuthorized:false,transactionsSent:0};
  check(pair.watermark>old.pair.watermark,'Combined progress changed without advancing paired witness');
 }
 const body={...current,previousDigest:old?.digest??null};
 return {review,witness:{...body,digest:hash(body)},replayed:false,reservationReleaseAuthorized:false,retryAuthorized:false,transactionsSent:0};
}
