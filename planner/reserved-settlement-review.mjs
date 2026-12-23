// Isolated devnet receipt admission for already-reviewed reservations. Never signs,
// sends, releases a reservation, writes a payment journal or authorizes a retry.
import {createHash} from 'node:crypto';
import {TESTNET} from '../analytics.mjs';
import {validateSettlementExpectation,inspectExpectedSettlement} from './expected-settlement-review.mjs';
import {verifyParsedSignedMessage,measureParsedUnsignedMessage} from './signed-message-audit.mjs';
import {checkSettlementMessageShape} from './settlement-message-shape.mjs';
const check=(ok,m)=>{if(!ok)throw Error(m)};
const U64=2n**64n;
const nat=n=>Number.isSafeInteger(n)&&n>=0;
const keys=(o,ks)=>o&&typeof o==='object'&&!Array.isArray(o)&&Object.keys(o).length===ks.length&&ks.every(k=>Object.hasOwn(o,k));
const ordered=x=>Array.isArray(x)?x.map(ordered):x&&typeof x==='object'?Object.fromEntries(Object.keys(x).sort().map(k=>[k,ordered(x[k])])):x;
const digest=x=>createHash('sha256').update(JSON.stringify(ordered(x))).digest('hex');
const hash=x=>typeof x==='string'&&/^[a-f0-9]{64}$/.test(x);
const id=x=>typeof x==='string'&&/^[A-Za-z0-9_-]{1,100}$/.test(x);
const B58='123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';
function base58(x,bytes){
 if(typeof x!=='string'||!x.length||x.length>Math.ceil(bytes*1.38)+1)return false;
 let n=0n;for(const c of x){const i=B58.indexOf(c);if(i<0)return false;n=n*58n+BigInt(i)}
 return x.match(/^1*/)[0].length+(n===0n?0:Math.ceil(n.toString(2).length/8))===bytes;
}
function amount(x){check(typeof x==='string'&&/^(0|[1-9][0-9]{0,19})$/.test(x)&&BigInt(x)<U64,'Invalid exact reservation amount');return BigInt(x)}
const KNOWN_SOURCE='544aigGfkYjeFqhdYY83bwfUNuTGjwxKCwQXFDtDYcw4';
const scopeKeys=['network','mode','treasury','mint','source'];
const budgets=['rewardPrincipalLamports','rewardFeeLamports','airdropDeliveryLamports','inventoryRaw'];
const expectedKeys=['signature','kind','notBefore','expiresAt','maxFeeLamports'];
const limits={maxPackets:5000,maxRecipients:5000,maxHistory:200000};
function prepare(m){
 check(keys(m,['scope','windowId','opening','priorReceiptSignatures','priorDeliveredWallets','reservations'])&&id(m.windowId),'Invalid reservation manifest');
 const s=m.scope;check(keys(s,scopeKeys)&&s.network==='devnet'&&s.mode==='read-only'&&s.treasury===TESTNET.treasury&&s.mint===TESTNET.mint&&s.source===KNOWN_SOURCE,'Known isolated devnet settlement scope required');
 check(keys(m.opening,budgets)&&budgets.every(k=>typeof m.opening[k]==='string'),'Explicit separate reservation budgets required');
 const opening=Object.fromEntries(budgets.map(k=>[k,amount(m.opening[k])]));
 const histories=[[m.priorReceiptSignatures,64],[m.priorDeliveredWallets,32]];
 for(const [a,n] of histories)check(Array.isArray(a)&&a.length<=limits.maxHistory&&a.every(x=>base58(x,n))&&new Set(a).size===a.length,'Invalid independently retained history exclusions');
 check(Array.isArray(m.reservations)&&m.reservations.length>0&&m.reservations.length<=limits.maxPackets,'Invalid bounded reservation list');
 const signatures=new Set(m.priorReceiptSignatures),deliveries=new Set(m.priorDeliveredWallets),destinations=new Set(),rewards=new Set(),ids=new Set();
 const reserved=Object.fromEntries(budgets.map(k=>[k,0n]));let drops=0,pays=0;
 const reservations=m.reservations.map(r=>{
  const messagePinned=keys(r,['id','expectation','maxPacketBytes','expectedMessageDigest']);
  const sized=messagePinned||keys(r,['id','expectation','maxPacketBytes']);
  check((sized||keys(r,['id','expectation']))&&id(r.id)&&!ids.has(r.id),'Repeated reservation ID');ids.add(r.id);
  if(messagePinned)check(hash(r.expectedMessageDigest),'Invalid reviewed unsigned message pin');
  if(sized)check(nat(r.maxPacketBytes)&&r.maxPacketBytes>0&&r.maxPacketBytes<=1232,'Invalid reviewed packet size limit');
  const raw=r.expectation,isDrop=raw?.kind==='delivery';
  check(keys(raw,[...expectedKeys,...(isDrop?['maxRentLamports','recipients']:['payments'])])&&base58(raw.signature,64)&&!signatures.has(raw.signature),'Unknown shape or reused receipt signature');
  signatures.add(raw.signature);
  check(amount(raw.maxFeeLamports)>0n,'Positive fee ceiling required');
  const e=validateSettlementExpectation(raw,s);
  if(isDrop){
   check(raw.recipients.every(x=>keys(x,['wallet','destination'])&&base58(x.wallet,32)&&base58(x.destination,32)),'Noncanonical delivery destination');
   amount(raw.maxRentLamports);drops+=e.recipients.length;check(drops<=limits.maxRecipients,'Delivery window exceeds 5000 recipients');
   for(const p of e.recipients){check(!deliveries.has(p.wallet)&&!destinations.has(p.destination),'Recipient or destination already delivered or reserved');deliveries.add(p.wallet);destinations.add(p.destination)}
   reserved.airdropDeliveryLamports+=amount(e.maxFeeLamports)+amount(e.maxRentLamports);
   reserved.inventoryRaw+=BigInt(e.recipients.length)*10000000n;
  }else{
   check(raw.payments.every(x=>keys(x,['wallet','lamports'])&&base58(x.wallet,32)&&amount(x.lamports)>0n),'Noncanonical reward destination or amount');
   pays+=e.payments.length;check(pays<=limits.maxRecipients,'Reward review window exceeds bound');
   for(const p of e.payments){check(!rewards.has(p.wallet),'Repeated reward in a reservation window');rewards.add(p.wallet);reserved.rewardPrincipalLamports+=amount(p.lamports)}
   reserved.rewardFeeLamports+=amount(e.maxFeeLamports);
  }
  return {id:r.id,expectation:e,...(sized?{maxPacketBytes:r.maxPacketBytes}:{}),...(messagePinned?{expectedMessageDigest:r.expectedMessageDigest}:{})};
 });
 check(budgets.every(k=>reserved[k]<=opening[k]),'Reservation exceeds its separate budget or inventory');
 return {manifest:{scope:s,windowId:m.windowId,opening:m.opening,priorReceiptSignatures:[...m.priorReceiptSignatures].sort(),priorDeliveredWallets:[...m.priorDeliveredWallets].sort(),reservations},reserved};
}
// Retain the reviewed manifest commitment OUTSIDE the receipt source/journal.
// Computing this from the same untrusted receipt under review is not a witness.
export function reservedSettlementManifestDigest(m){return digest(prepare(m).manifest)}
export function inspectReservedDevnetSettlements({manifest,expectedDigest,observations,observedAt}){
 const {manifest:m,reserved}=prepare(manifest);
 check(hash(expectedDigest)&&digest(m)===expectedDigest&&nat(observedAt),'Independent reservation manifest pin required');
 check(Array.isArray(observations)&&observations.length<=m.reservations.length,'Invalid receipt review extent');
 const expectations=new Map(m.reservations.map(x=>[x.expectation.signature,x])),seen=new Set(),rows=[],receipts=[];
 const actual=Object.fromEntries(budgets.map(k=>[k,0n]));let dropped=0,paid=0,lastSlot=-1,lastOrder=-1,lastTime=-1,maxObservedPacketBytes=0;
 for(const o of observations){
  check(keys(o,['signature','slot','order','status','tx'])&&keys(o.status,['slot','confirmationStatus','err'])&&o.status.confirmationStatus==='finalized'&&o.status.err===null&&o.status.slot===o.slot&&nat(o.slot)&&nat(o.order)&&o.tx?.slot===o.slot&&o.tx.meta?.err===null&&o.tx.transaction?.signatures?.[0]===o.signature,'Non-finalized or failed receipt; retain reservation');
  const r=expectations.get(o.signature),time=o.tx.blockTime*1000;
  check(r&&!seen.has(o.signature)&&nat(o.tx.blockTime)&&nat(time)&&time<=observedAt&&time>=lastTime&&(o.slot>lastSlot||o.slot===lastSlot&&o.order>lastOrder),'Unknown, repeated, future or unordered receipt');
  // Verify extant signature over exact supported instruction bytes in addition
  // to parsed balance/recipient validation. Metadata is NOT signed.
  const signed=verifyParsedSignedMessage(o.tx);
  check(signed.packetBytes<=(r.maxPacketBytes??1232),'Signed wire size exceeds reviewed packet limit');
  if(r.expectedMessageDigest){
   check(signed.messageDigest===r.expectedMessageDigest,'Finalized message differs from pinned unsigned envelope');
   checkSettlementMessageShape(o.tx.transaction.message,m.scope,r.expectation);
  }
  maxObservedPacketBytes=Math.max(maxObservedPacketBytes,signed.packetBytes);
  const f=inspectExpectedSettlement({status:'unclassified',signature:o.signature,slot:o.slot,order:o.order,time,tx:o.tx},m.scope,r.expectation);
  check(amount(f.transactionFeeLamports)>0n,"Missing observed network fee");
  if(f.kind==='expected-delivery'){
   dropped+=f.recipients.length;actual.inventoryRaw+=amount(f.deliveredTokenAtomic);actual.airdropDeliveryLamports+=amount(f.transactionFeeLamports)+amount(f.rentLamports);
  }else{
   paid+=f.payments.length;actual.rewardPrincipalLamports+=amount(f.paidLamports);actual.rewardFeeLamports+=amount(f.transactionFeeLamports);
  }
  rows.push({reservationId:r.id,signature:o.signature,slot:o.slot,order:o.order,messageDigest:signed.messageDigest,packetBytes:signed.packetBytes,receiptDigest:digest(o)});
  receipts.push({...f,order:o.order,signedMessageDigest:signed.messageDigest,receiptDigest:createHash('sha256').update(JSON.stringify(o.tx)).digest('hex')});
  seen.add(o.signature);lastSlot=o.slot;lastOrder=o.order;lastTime=time;
 }
 check(budgets.every(k=>actual[k]<=reserved[k]),'Observed receipt accounting exceeds reservation');
 const totals=x=>Object.fromEntries(budgets.map(k=>[k,String(x[k])]));
 const review={network:'devnet',mode:'read-only',status:seen.size===expectations.size?'observed-reservations-matched-not-authorization':'unresolved-reservations-retained',reservationDigest:expectedDigest,observationDigest:digest(rows),reservationCount:expectations.size,matchedReceiptCount:seen.size,unresolvedReservationCount:expectations.size-seen.size,observedDeliveryRecipients:dropped,observedRewardRecipients:paid,maxObservedPacketBytes,firstObservedPosition:rows.length?{slot:rows[0].slot,order:rows[0].order}:null,lastObservedPosition:rows.length?{slot:lastSlot,order:lastOrder}:null,reserved:totals(reserved),observed:totals(actual),reservationReleaseAuthorized:false,retryAuthorized:false,rawReceiptSourceAuthenticated:false,finalityIndependentlyVerified:false,completeHistoryVerified:false,eligibleRecipients:0,spendableLamports:'0',spendableTokenAmount:'0',transactionsSent:0};
 return {review,receipts};
}
// Preserve the existing aggregate-only interface. Receipt details are private.
export function reviewReservedDevnetSettlements(input){return inspectReservedDevnetSettlements(input).review}


// Review exact zero-signature envelopes against an independently retained
// reservation manifest. Existing historical signature references are labels
// for this offline rehearsal; no new signatures are generated or returned.
export function reviewReservedUnsignedMessages({manifest,expectedDigest,messages}){
 const {manifest:m}=prepare(manifest);
 check(hash(expectedDigest)&&digest(m)===expectedDigest,'Independent reservation manifest pin required');
 check(Array.isArray(messages)&&messages.length===m.reservations.length&&m.reservations.every(r=>r.expectedMessageDigest),'Complete independently pinned unsigned envelopes required');
 const seen=new Set(),byId=new Map(m.reservations.map(r=>[r.id,r]));let deliveries=0,rewards=0,maxPacketBytes=0;
 for(const row of messages){
  const r=byId.get(row?.reservationId),t=row?.envelope;
  check(keys(row,['reservationId','envelope'])&&r&&!seen.has(r.id)&&keys(t,['version','transaction'])&&keys(t.transaction,['signatures','message']),'Unknown, repeated or non-envelope input');
  const wire=measureParsedUnsignedMessage(t);
  check(wire.signatureCount===1&&wire.packetBytes<=r.maxPacketBytes&&wire.messageDigest===r.expectedMessageDigest,'Unsigned envelope size or pinned message mismatch');
  const n=checkSettlementMessageShape(t.transaction.message,m.scope,r.expectation);
  if(r.expectation.kind==='delivery')deliveries+=n;else rewards+=n;
  seen.add(r.id);maxPacketBytes=Math.max(maxPacketBytes,wire.packetBytes);
 }
 return {network:'devnet',mode:'read-only',status:'pinned-unsigned-message-shapes-matched-not-authorization',reservationCount:seen.size,deliveryRecipients:deliveries,rewardRecipients:rewards,maxPacketBytes,feeQuoteVerified:false,ataDerivationVerified:deliveries>0,blockhashFreshnessVerified:false,eligibleRecipients:0,paymentAuthorized:false,spendableLamports:'0',transactionsSent:0};
}
