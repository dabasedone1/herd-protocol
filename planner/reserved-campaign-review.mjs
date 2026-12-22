// Cross-window accounting review over independently pinned, private devnet
// reservation journals. No acquisition/refill, releases, signing, RPC or sends.
import {createHash} from 'node:crypto';
import {resolve} from 'node:path';
import {TESTNET} from '../analytics.mjs';
import {reservedSettlementManifestDigest} from './reserved-settlement-review.mjs';
import {readReservedReviewJournal,readReservedReviewJournalEvidence} from './reserved-settlement-checkpoint.mjs';
const check=(ok,message)=>{if(!ok)throw Error(message)};
const nat=n=>Number.isSafeInteger(n)&&n>=0;
const id=x=>typeof x==='string'&&/^[A-Za-z0-9_-]{1,100}$/.test(x);
const hex=x=>typeof x==='string'&&/^[a-f0-9]{64}$/.test(x);
const keys=(o,ks)=>o&&typeof o==='object'&&!Array.isArray(o)&&Object.keys(o).length===ks.length&&ks.every(k=>Object.hasOwn(o,k));
const ordered=x=>Array.isArray(x)?x.map(ordered):x&&typeof x==='object'?Object.fromEntries(Object.keys(x).sort().map(k=>[k,ordered(x[k])])):x;
const hash=x=>createHash('sha256').update(JSON.stringify(ordered(x))).digest('hex');
const same=(a,b)=>hash(a)===hash(b);
const fields=['rewardPrincipalLamports','rewardFeeLamports','airdropDeliveryLamports','inventoryRaw'];
const U64=2n**64n;
const amount=x=>{check(typeof x==='string'&&/^(0|[1-9][0-9]{0,19})$/.test(x)&&BigInt(x)<U64,'Invalid exact campaign amount');return BigInt(x)};
const amounts=x=>{check(keys(x,fields),'Separate campaign budgets required');return Object.fromEntries(fields.map(k=>[k,amount(x[k])]))};
const strings=x=>Object.fromEntries(fields.map(k=>[k,String(x[k])]));
const zero=()=>Object.fromEntries(fields.map(k=>[k,0n]));
const B58='123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';
function base58(x,n){
 if(typeof x!=='string'||x.length===0||x.length>Math.ceil(n*1.38)+1)return false;
 let v=0n;for(const c of x){const i=B58.indexOf(c);if(i<0)return false;v=v*58n+BigInt(i)}
 return x.match(/^1*/)[0].length+(v===0n?0:Math.ceil(v.toString(2).length/8))===n;
}
function uniqueHistory(list,n){
 check(Array.isArray(list)&&list.length<=200000&&new Set(list).size===list.length&&list.every(x=>base58(x,n)),'Invalid campaign history exclusions');
 return [...list].sort();
}
const knownSource='544aigGfkYjeFqhdYY83bwfUNuTGjwxKCwQXFDtDYcw4';
function prepare(input){
 check(keys(input,['scope','campaignId','openingAt','opening','priorReceiptSignatures','priorDeliveredWallets','rounds'])&&id(input.campaignId)&&nat(input.openingAt),'Invalid reservation campaign descriptor');
 const {scope}=input;
 check(keys(scope,['network','mode','treasury','mint','source'])&&scope.network==='devnet'&&scope.mode==='read-only'&&scope.treasury===TESTNET.treasury&&scope.mint===TESTNET.mint&&scope.source===knownSource,'Known devnet campaign scope required');
 amounts(input.opening);
 const priorReceiptSignatures=uniqueHistory(input.priorReceiptSignatures,64),priorDeliveredWallets=uniqueHistory(input.priorDeliveredWallets,32);
 check(Array.isArray(input.rounds)&&input.rounds.length<=128,'Bounded ordered campaign rounds required');
 let historyWork=0,packetCount=0,recipientCount=0;
 const ids=new Set(),rounds=input.rounds.map(r=>{
  check(keys(r,['manifest','checkpoint'])&&r.manifest&&Array.isArray(r.manifest.reservations)&&Array.isArray(r.manifest.priorReceiptSignatures)&&Array.isArray(r.manifest.priorDeliveredWallets),'Invalid campaign round');
  historyWork+=r.manifest.priorReceiptSignatures.length+r.manifest.priorDeliveredWallets.length;
  packetCount+=r.manifest.reservations.length;
  check(historyWork<=1000000&&packetCount<=10000,'Campaign replay work limit');
  for(const x of r.manifest.reservations){
   const e=x?.expectation,ps=e?.kind==='delivery'?e.recipients:e?.payments;
   check(Array.isArray(ps)&&nat(x.maxPacketBytes)&&x.maxPacketBytes>0&&x.maxPacketBytes<=1232,'Explicit packet ceiling required');
   recipientCount+=ps.length;check(recipientCount<=100000,'Campaign recipient work limit');
  }
  check(same(r.manifest.scope,scope)&&!ids.has(r.manifest.windowId),'Duplicate or cross-scope reservation window');ids.add(r.manifest.windowId);
  const manifestDigest=reservedSettlementManifestDigest(r.manifest);
  check(r.checkpoint?.manifestDigest===manifestDigest&&hex(r.checkpoint.digest)&&nat(r.checkpoint.observedAt),'Independent round checkpoint required');
  return {manifestDigest,checkpoint:r.checkpoint};
 });
 return {scope,campaignId:input.campaignId,openingAt:input.openingAt,opening:input.opening,priorReceiptSignatures,priorDeliveredWallets,rounds};
}
// The operator/witness retains this commitment externally. The function is
// not an independent witness and never derives expected pins from disk.
export function reservedCampaignDigest(input){return hash(prepare(structuredClone(input)))}
function reviewCampaign({descriptor,expectedDigest,roundDirectories},details){
 const read=details?readReservedReviewJournalEvidence:readReservedReviewJournal;
 descriptor=structuredClone(descriptor);
 const pin=prepare(descriptor);check(hex(expectedDigest)&&hash(pin)===expectedDigest,'Independent campaign descriptor pin mismatch');
 check(Array.isArray(roundDirectories)&&roundDirectories.length===descriptor.rounds.length&&roundDirectories.every(p=>typeof p==='string'&&p.length>0),'Explicit private round directories required');
 const dirs=roundDirectories.map(p=>resolve(p));check(new Set(dirs).size===dirs.length,'Duplicate reservation directory');
 const remaining=amounts(pin.opening),reserved=zero(),observed=zero(),seen=new Set(pin.priorReceiptSignatures),delivered=new Set(pin.priorDeliveredWallets);
 let observedThrough=pin.openingAt,completed=0,matchedReceiptCount=0,unresolvedReservationCount=0,observedDeliveryRecipients=0,observedRewardRecipients=0,maxObservedPacketBytes=0;
 const results=[];let lastPosition=null;
 for(let i=0;i<descriptor.rounds.length;i++){
  const {manifest,checkpoint}=descriptor.rounds[i],{manifestDigest}=pin.rounds[i];
  check(unresolvedReservationCount===0,'Earlier reservation remains unresolved; later round blocked');
  check(same(manifest.opening,strings(remaining)),'Cross-round budget or inventory discontinuity');
  check(same([...manifest.priorReceiptSignatures].sort(),[...seen].sort())&&same([...manifest.priorDeliveredWallets].sort(),[...delivered].sort()),'Cross-round receipt or recipient exclusion history mismatch');
  let expiresAt=0;
  for(const r of manifest.reservations){
   const e=r.expectation;
   check(e.notBefore>=observedThrough,'Reservation windows overlap or regress');
   expiresAt=Math.max(expiresAt,e.expiresAt);
  }
  const options={manifest,expectedDigest:manifestDigest,expectedCheckpoint:checkpoint};
  const result=read(dirs[i],options),r=result.review;
  check(checkpoint.observedAt>=observedThrough&&r.reservationCount===manifest.reservations.length,'Campaign observation time or reservation count mismatch');
  if(r.matchedReceiptCount){
   const first=r.firstObservedPosition,last=r.lastObservedPosition;
   const later=(a,b)=>a.slot>b.slot||a.slot===b.slot&&a.order>b.order;
   check(first&&last&&nat(first.slot)&&nat(first.order)&&nat(last.slot)&&nat(last.order)&&(!lastPosition||later(first,lastPosition)),'Cross-round receipt slot/order regressed');
   lastPosition=last;
  }else check(r.firstObservedPosition===null&&r.lastObservedPosition===null,'Unexpected empty round receipt position');
  // Always charge the full original ceilings; successful observation is NOT
  // authority to release unused fee/rent or reuse tokens. No credits/refills.
  for(const k of fields){
   const charge=amount(r.reserved[k]),spent=amount(r.observed[k]);
   check(charge<=remaining[k]&&spent<=charge,'Cross-round over-reservation');
   remaining[k]-=charge;reserved[k]+=charge;observed[k]+=spent;
  }
  for(const {expectation:e} of manifest.reservations){
   check(!seen.has(e.signature),'Receipt already reserved in campaign');seen.add(e.signature);
   if(e.kind==='delivery')for(const p of e.recipients){check(!delivered.has(p.wallet),'Recipient already reserved in campaign');delivered.add(p.wallet)}
  }
  unresolvedReservationCount+=r.unresolvedReservationCount;
  if(!r.unresolvedReservationCount)completed++;
  matchedReceiptCount+=r.matchedReceiptCount;observedDeliveryRecipients+=r.observedDeliveryRecipients;observedRewardRecipients+=r.observedRewardRecipients;
  maxObservedPacketBytes=Math.max(maxObservedPacketBytes,r.maxObservedPacketBytes);
  observedThrough=Math.max(expiresAt,checkpoint.observedAt);
  results.push({options,result});
 }
 // Recheck all independently pinned journal snapshots before returning a
 // count-only read model. A concurrent append or missing journal blocks.
 for(let i=0;i<results.length;i++)check(same(read(dirs[i],results[i].options),results[i].result),'Reservation journal changed during campaign review');
 const review={network:'devnet',mode:'read-only',status:unresolvedReservationCount?'campaign-unresolved-reservations-retained':'campaign-observations-matched-not-authorization',campaignDigest:expectedDigest,roundCount:results.length,completedRoundCount:completed,matchedReceiptCount,unresolvedReservationCount,reservedDeliveryRecipients:delivered.size-pin.priorDeliveredWallets.length,observedDeliveryRecipients,observedRewardRecipients,maxObservedPacketBytes,opening:pin.opening,reserved:strings(reserved),observed:strings(observed),unreservedAccounting:strings(remaining),nextWindowNotBefore:observedThrough,lastObservedPosition:lastPosition,reservationReleaseAuthorized:false,retryAuthorized:false,rawReceiptSourceAuthenticated:false,finalityIndependentlyVerified:false,completeHistoryVerified:false,fundingProvenanceVerified:false,eligibleRecipients:0,spendableLamports:'0',spendableTokenAmount:'0',transactionsSent:0};
 return details?{review,receipts:results.flatMap(x=>x.result.receipts)}:review;
}
export function reviewReservedCampaign(input){return reviewCampaign(input,false)}
// Internal private evidence; do not publish individual candidate/receipt rows.
export function inspectReservedCampaign(input){return reviewCampaign(input,true)}

