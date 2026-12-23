// Private, read-only join: exact reserved receipt evidence against the independently
// pinned mixed/holder journal pair. No entitlement, release, retry or send.
import {inspectReservedCampaign} from './reserved-campaign-review.mjs';
import {readAlignedObservationEvidence} from './aligned-observation-review.mjs';
const check=(ok,m)=>{if(!ok)throw Error(m)};
const nat=x=>Number.isSafeInteger(x)&&x>=0;
const hex=x=>typeof x==='string'&&/^[a-f0-9]{64}$/.test(x);
const ordered=x=>Array.isArray(x)?x.map(ordered):x&&typeof x==='object'?Object.fromEntries(Object.keys(x).sort().map(k=>[k,ordered(x[k])])):x;
const eq=(a,b)=>JSON.stringify(ordered(a))===JSON.stringify(ordered(b));
const payment=o=>['expected-delivery','expected-reward'].includes(o.kind);
const sorted=ps=>[...ps].sort((a,b)=>a.wallet.localeCompare(b.wallet));
function exact(o){
 const shared={signature:o.signature,slot:o.slot,order:o.order,time:o.time,kind:o.kind,receiptDigest:o.receiptDigest,transactionFeeLamports:o.transactionFeeLamports};
 return o.kind==='expected-delivery'?{...shared,recipients:sorted(o.recipients),deliveredTokenAtomic:o.deliveredTokenAtomic,rentLamports:o.rentLamports}:{...shared,payments:sorted(o.payments),paidLamports:o.paidLamports};
}
// Internal projection comparison, only use after validating both durable sources.
// Exact JSON RPC transaction digest is deliberately strict; a different encoding
// or missing metadata is a mismatch requiring review, not normalized away.
export function compareReservedPaymentEvidence({reserved,mixed,holder,openingAt,openingSlot,watermark,asOf,requireSignedMessages=false}){
 check(typeof requireSignedMessages==='boolean','Invalid reserved signed-message mode');
 check(nat(openingAt)&&nat(openingSlot)&&nat(watermark)&&watermark>openingSlot&&nat(asOf)&&asOf>=openingAt,'Invalid paired reservation review extent');
 const all=new Map(mixed.map(o=>[o.signature,o])),holders=new Map(holder.map(o=>[o.signature,o]));
 check(all.size===mixed.length&&holders.size===holder.length,'Duplicate paired observation');
 const expected=new Map(reserved.map(o=>[o.signature,o]));
 check(expected.size===reserved.length,'Duplicate reserved receipt evidence');
 const payments=mixed.filter(o=>payment(o)&&o.time>=openingAt);
 check(payments.length===reserved.length,'Missing or unexpected paired payment');
 for(const o of reserved){
  const m=all.get(o.signature);
  check(payment(o)&&hex(o.receiptDigest)&&o.time>=openingAt&&o.time<=asOf&&o.slot>openingSlot&&o.slot<=watermark&&m&&payment(m)&&eq(exact(o),exact(m)),'Reserved and mixed exact payment evidence mismatch');
  if(requireSignedMessages)check(hex(o.signedMessageDigest)&&o.signedMessageDigest===m.signedMessageDigest,'Reserved and mixed signed message mismatch');
  if(o.kind==='expected-delivery'){
   const h=holders.get(o.signature);
   check(h&&['receiptDigest','slot','order','time'].every(k=>o[k]===h[k]),'Reserved delivery holder observation mismatch');
   if(requireSignedMessages)check(h.signedMessageDigest===o.signedMessageDigest,'Reserved and holder signed message mismatch');
  }
 }
 check(payments.every(o=>expected.has(o.signature)),'Unreserved paired payment');
 return reserved.length;
}
export async function reviewReservedPairedObservations({reservation,paired,expectedPair}){
 const input=structuredClone(reservation),scope=structuredClone(paired),pin=structuredClone(expectedPair);
 const {descriptor}=input;
 check(pin&&Object.keys(pin).length===4&&hex(pin.mixedChecksum)&&hex(pin.holderChecksum)&&nat(pin.watermark)&&nat(pin.asOf),'Independent paired checkpoint required');
 const first=inspectReservedCampaign(input);
 check(scope.campaign===descriptor.campaignId,'Reservation and paired campaign mismatch');
 const read=async()=>{
  const result=await readAlignedObservationEvidence(scope),{mixed,holder,report}=result;
  check(mixed.checksum===pin.mixedChecksum&&holder.checksum===pin.holderChecksum&&report.watermark===pin.watermark&&report.asOf===pin.asOf,'Independent paired checkpoint mismatch or rollback');
  const s=descriptor.scope;
  check(mixed.config.claimScopes.every(x=>x.mint===s.mint&&x.treasury===s.treasury&&x.baseReceiver===s.source)&&holder.config.mint===s.mint&&holder.config.treasury===s.treasury,'Reservation and paired mint/treasury/source mismatch');
  check(holder.config.opening.asOf<=descriptor.openingAt&&pin.asOf>=descriptor.openingAt&&descriptor.rounds.every(r=>r.checkpoint.observedAt<=pin.asOf),'Paired journal does not cover reservation observation window');
  return result;
 };
 const {mixed,holder}=await read();
 // The paired journal may contain history before the campaign opening. Any earlier *observed* payments must nevertheless be represented
 // by the externally pinned history exclusions; do not drop them at a time
 // boundary and treat the same signature or wallet as fresh.
 const priorReceipts=new Set(descriptor.priorReceiptSignatures),priorWallets=new Set(descriptor.priorDeliveredWallets);
 for(const o of mixed.observations)if(payment(o)&&o.time<descriptor.openingAt){
  check(priorReceipts.has(o.signature),'Prior paired payment missing from reservation history');
  if(o.kind==='expected-delivery')check(o.recipients.every(p=>priorWallets.has(p.wallet)),'Prior paired delivery missing from reservation history');
 }
 const matched=compareReservedPaymentEvidence({reserved:first.receipts,mixed:mixed.observations,holder:holder.observations,openingAt:descriptor.openingAt,openingSlot:mixed.config.opening.slot,watermark:pin.watermark,asOf:pin.asOf,requireSignedMessages:mixed.config.requireSignedMessages===true});
 await read();
 check(eq(first,inspectReservedCampaign(input)),'Reservation evidence changed during paired review');
 return {...first.review,status:first.review.unresolvedReservationCount?'paired-unresolved-reservations-retained':'paired-reservation-observations-matched-not-authorization',pairedMatchedPaymentReceipts:matched,...(mixed.config.requireSignedMessages?{pairedSignedPaymentReceipts:matched}:{}),pairedWatermark:pin.watermark,pairedAsOf:pin.asOf,mixedChecksum:pin.mixedChecksum,holderChecksum:pin.holderChecksum};
}
