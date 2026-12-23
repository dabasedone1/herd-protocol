import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {TESTNET,TEST_RECEIPTS} from '../analytics.mjs';
import {inspectFixedBundle} from './fixed-receipt-reconcile.mjs';
import {reservedSettlementManifestDigest,reviewReservedDevnetSettlements,reviewReservedUnsignedMessages} from './reserved-settlement-review.mjs';
const scope={network:'devnet',mode:'read-only',treasury:TESTNET.treasury,mint:TESTNET.mint,source:'544aigGfkYjeFqhdYY83bwfUNuTGjwxKCwQXFDtDYcw4'};
const sig=(label)=>TEST_RECEIPTS.find(x=>x[0]===label)[1];
const common={notBefore:1797706270000,expiresAt:1797706320000,maxFeeLamports:'7000'};
const delivery={id:'delivery-1',expectation:{...common,kind:'delivery',signature:sig('airdrop'),maxRentLamports:'755000',recipients:[{wallet:TESTNET.holders[0],destination:'E1jSU6bDYRBmJ9XnyG8rjjXsHKNGWJJDqfVnba8sLfUF'}]}};
const reward={id:'reward-1',expectation:{...common,kind:'reward',signature:sig('reward'),payments:[{wallet:TESTNET.holders[0],lamports:'4200000'}]}};
const normal=()=>({scope:structuredClone(scope),windowId:'historical-review-fixture',opening:{rewardPrincipalLamports:'4200000',rewardFeeLamports:'7000',airdropDeliveryLamports:'762000',inventoryRaw:'10000000'},priorReceiptSignatures:[],priorDeliveredWallets:[],reservations:structuredClone([delivery,reward])});
const at=1797706325000;
function audit(m,observations=[],expectedDigest=reservedSettlementManifestDigest(m)){return reviewReservedDevnetSettlements({manifest:m,expectedDigest,observations,observedAt:at})}
test('separate fee reservations and independently pinned recipient and receipt history; no automatic release',()=>{
 const m=normal(),pin=reservedSettlementManifestDigest(m),pending=audit(m,[],pin);
 assert.equal(pending.status,'unresolved-reservations-retained');assert.equal(pending.unresolvedReservationCount,2);assert.equal(pending.reserved.airdropDeliveryLamports,'762000');assert.equal(pending.reserved.inventoryRaw,'10000000');assert.equal(pending.reservationReleaseAuthorized,false);assert.equal(pending.retryAuthorized,false);assert.equal(pending.transactionsSent,0);
 assert.deepEqual(audit(m,[],pin),pending);
 for(const k of Object.keys(m.opening)){const n=normal();n.opening[k]=String(BigInt(n.opening[k])-1n);assert.throws(()=>reservedSettlementManifestDigest(n),/budget/)}
 for(const f of [
  n=>n.scope.network='mainnet-beta',n=>n.scope.mint=TESTNET.holders[0],
  n=>n.priorDeliveredWallets.push(TESTNET.holders[0]),n=>n.priorReceiptSignatures.push(sig('reward')),
  n=>n.reservations.push(structuredClone(n.reservations[0])),
  n=>n.reservations[0].expectation.recipients[0].wallet='z'.repeat(44),
  n=>n.reservations[0].expectation.recipients[0].destination='z'.repeat(44),
 ]){const n=normal();f(n);assert.throws(()=>reservedSettlementManifestDigest(n))}
 const changed=normal();changed.reservations[1].expectation.payments[0].wallet=TESTNET.holders[1];assert.throws(()=>audit(changed,[],pin),/manifest pin/);
});
test('original signed devnet delivery and reward receipts reconcile exact reserved obligations; conflicting metadata and recipients reject',{skip:!process.env.HERD_PRIVATE_FIXED_EXPORT},()=>{
 const {txs,digest}=inspectFixedBundle(JSON.parse(readFileSync(process.env.HERD_PRIVATE_FIXED_EXPORT,'utf8')));
 assert.equal(digest,'dcf6bc94b32a11a83b8612d06711feed1813f08446f181db20c6f76d129fed41');
 const observed=label=>{const signature=sig(label),tx=txs.get(signature);return {signature,slot:tx.slot,order:0,status:{slot:tx.slot,confirmationStatus:'finalized',err:null},tx}};
 const o=[observed('airdrop'),observed('reward')],m=normal(),pin=reservedSettlementManifestDigest(m);
 const partial=audit(m,o.slice(0,1),pin);assert.equal(partial.matchedReceiptCount,1);assert.equal(partial.unresolvedReservationCount,1);assert.equal(partial.reserved.rewardPrincipalLamports,'4200000');assert.equal(partial.observed.airdropDeliveryLamports,'760875');
 const full=audit(m,o,pin);assert.equal(full.status,'observed-reservations-matched-not-authorization');assert.equal(full.observedDeliveryRecipients,1);assert.equal(full.observedRewardRecipients,1);assert.deepEqual(full.observed,{rewardPrincipalLamports:'4200000',rewardFeeLamports:'6400',airdropDeliveryLamports:'760875',inventoryRaw:'10000000'});assert.equal(full.rawReceiptSourceAuthenticated,false);assert.equal(full.finalityIndependentlyVerified,false);assert.equal(full.spendableLamports,'0');assert.equal(full.reservationReleaseAuthorized,false);assert.deepEqual(audit(m,o,pin),full);
 for(const f of [
  a=>a[0].status.confirmationStatus='confirmed',a=>a[0].status.err={InstructionError:[0,'fixture']},a=>a[0].status.slot++,a=>a[0].tx.meta.err={InstructionError:[0,'fixture']},
  a=>a[0].tx.transaction.signatures[0]=sig('reward'),a=>a[1].tx.transaction.message.instructions.find(i=>i.parsed?.type==='transfer').parsed.info.lamports++,
  a=>a[0].tx.meta.postTokenBalances.find(x=>x.owner===TESTNET.holders[0]).uiTokenAmount.amount='1',
  a=>a[0].tx.meta.fee=7001,a=>a.reverse(),a=>a[1]=a[0]
 ]){const n=structuredClone(o);f(n);assert.throws(()=>audit(m,n,pin))}
 const n=normal();n.reservations[0].expectation.recipients[0].wallet=TESTNET.holders[1];assert.throws(()=>audit(n,o),/recipient/);
 const r=normal();r.reservations[1].expectation.payments[0].wallet=TESTNET.holders[1];assert.throws(()=>audit(r,o),/reward|Reward/);
 const late=normal();late.reservations[0].expectation.expiresAt=o[0].tx.blockTime*1000;assert.throws(()=>audit(late,o),/window/);
});
test('actual ranked reward receipt rejects redistribution with identical treasury total',{skip:!process.env.HERD_PRIVATE_FIXED_EXPORT},()=>{
 const {txs}=inspectFixedBundle(JSON.parse(readFileSync(process.env.HERD_PRIVATE_FIXED_EXPORT,'utf8')));
 const signature=sig('ranked-reward'),tx=txs.get(signature),time=1797707117000;
 const obs={signature,slot:tx.slot,order:0,status:{slot:tx.slot,confirmationStatus:'finalized',err:null},tx};
 const m={scope,windowId:'ranked-reward-review',opening:{rewardPrincipalLamports:'10557766',rewardFeeLamports:'7000',airdropDeliveryLamports:'0',inventoryRaw:'0'},priorReceiptSignatures:[sig('reward')],priorDeliveredWallets:[TESTNET.holders[0]],reservations:[{id:'three-reward-recipients',expectation:{signature,kind:'reward',notBefore:time-1000,expiresAt:time+1000,maxFeeLamports:'7000',payments:TESTNET.holders.map((wallet,i)=>({wallet,lamports:['6608563','1924376','2024827'][i]}))}}]};
 const review=(manifest)=>reviewReservedDevnetSettlements({manifest,observations:[obs],expectedDigest:reservedSettlementManifestDigest(manifest),observedAt:time+3000});
 const r=review(m);assert.equal(r.observedRewardRecipients,3);assert.equal(r.observed.rewardPrincipalLamports,'10557766');
 const changed=structuredClone(m),p=changed.reservations[0].expectation.payments;[p[0].lamports,p[1].lamports]=[p[1].lamports,p[0].lamports];
 assert.throws(()=>review(changed),/Reward amount/);
});

test('archived delivery and reward unsigned envelopes bind exact account flags, instructions, wire size and later signed receipt to independent reservation message pins',{skip:!process.env.HERD_PRIVATE_FIXED_EXPORT},async()=>{
 const {verifyParsedSignedMessage,measureParsedUnsignedMessage}=await import('./signed-message-audit.mjs');
 const {txs}=inspectFixedBundle(JSON.parse(readFileSync(process.env.HERD_PRIVATE_FIXED_EXPORT,'utf8')));
 const m=normal(),o=['airdrop','reward'].map(label=>{const signature=sig(label),tx=txs.get(signature);return {signature,slot:tx.slot,order:0,status:{slot:tx.slot,confirmationStatus:'finalized',err:null},tx}});
 const messages=o.map((x,i)=>{
  const wire=verifyParsedSignedMessage(x.tx),r=m.reservations[i];r.maxPacketBytes=wire.packetBytes;r.expectedMessageDigest=wire.messageDigest;
  return {reservationId:r.id,envelope:{version:x.tx.version,transaction:{message:structuredClone(x.tx.transaction.message),signatures:['1'.repeat(64)]}}};
 });
 const pin=reservedSettlementManifestDigest(m),review=(manifest=m,rows=messages,expectedDigest=pin)=>reviewReservedUnsignedMessages({manifest,messages:rows,expectedDigest});
 assert.deepEqual(review(),{network:'devnet',mode:'read-only',status:'pinned-unsigned-message-shapes-matched-not-authorization',reservationCount:2,deliveryRecipients:1,rewardRecipients:1,maxPacketBytes:439,feeQuoteVerified:false,ataDerivationVerified:true,blockhashFreshnessVerified:false,eligibleRecipients:0,paymentAuthorized:false,spendableLamports:'0',transactionsSent:0});
 assert.equal(audit(m,o,pin).matchedReceiptCount,2);
 const bad=structuredClone(m);bad.reservations[0].expectedMessageDigest='a'.repeat(64);assert.throws(()=>audit(bad,o),/pinned unsigned envelope/);assert.throws(()=>review(bad),/manifest pin/);
 assert.throws(()=>review(m,messages.slice(0,1)),/Complete/);assert.throws(()=>review(m,[messages[0],messages[0]]),/repeated/);
 const signed=structuredClone(messages);signed[0].envelope.transaction.signatures=o[0].tx.transaction.signatures;assert.throws(()=>review(m,signed),/zero signature/);
 const short=structuredClone(m);short.reservations[0].maxPacketBytes--;assert.throws(()=>review(short,messages,reservedSettlementManifestDigest(short)),/size/);
 // Re-pin each mutated message to demonstrate that a digest alone does not
 // establish the correct economic or account semantics.
 for(const [i,mutate] of [
  [0,t=>t.message.instructions.find(x=>x.parsed?.type==='transferChecked').parsed.info.tokenAmount.amount='10000001'],
  [0,t=>t.message.instructions=t.message.instructions.filter(x=>x.parsed?.type!=='createIdempotent')],
  [0,t=>{const a=t.message.instructions;a.push(a.at(-1))}],
  [0,t=>{const a=t.message.instructions;a.push(a.shift())}],
  [1,t=>t.message.instructions.find(x=>x.parsed?.type==='transfer').parsed.info.lamports++],
  [1,t=>t.message.instructions[0].data='1'],
  [1,t=>t.message.accountKeys.at(-1).writable=true]
 ]){
  const n=structuredClone(m),rows=structuredClone(messages);mutate(rows[i].envelope.transaction);
  assert.throws(()=>{const wire=measureParsedUnsignedMessage(rows[i].envelope);n.reservations[i].expectedMessageDigest=wire.messageDigest;n.reservations[i].maxPacketBytes=wire.packetBytes;review(n,rows,reservedSettlementManifestDigest(n))});
 }
 // Even when a wrong destination and its altered message are re-pinned
 // together, an independently computed canonical ATA comparison rejects it.
 const wrong=structuredClone(m),rows=structuredClone(messages),old=wrong.reservations[0].expectation.recipients[0].destination,replacement='1'.repeat(31)+'2';
 wrong.reservations[0].expectation.recipients[0].destination=replacement;
 const msg=rows[0].envelope.transaction.message;
 msg.accountKeys.find(k=>k.pubkey===old).pubkey=replacement;
 for(const ix of msg.instructions){const i=ix.parsed?.info;if(i?.account===old)i.account=replacement;if(i?.destination===old)i.destination=replacement;}
 const wire=measureParsedUnsignedMessage(rows[0].envelope);wrong.reservations[0].expectedMessageDigest=wire.messageDigest;
 assert.throws(()=>review(wrong,rows,reservedSettlementManifestDigest(wrong)),/canonical classic-token associated account/);
 const low=structuredClone(m);low.reservations[0].expectation.maxFeeLamports='1400';assert.throws(()=>review(low,messages,reservedSettlementManifestDigest(low)),/priority fee/);
});
