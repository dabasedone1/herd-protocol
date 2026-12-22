// Count-only unsigned sizing rehearsal; never construct a transaction or
// turn observed recipient wallets into fixture recipient IDs.
import {measureDeliveryFixture} from './unsigned-delivery-sizing.mjs';
import {createPacketFixture,inspectPacketFixture} from './packet-round-journal.mjs';
const check=(ok,m)=>{if(!ok)throw Error(m)};
const nat=x=>Number.isSafeInteger(x)&&x>=0;
const amount=x=>{check(typeof x==='string'&&/^(0|[1-9][0-9]{0,19})$/.test(x)&&BigInt(x)<2n**64n,'Invalid packet coverage amount');return BigInt(x)};
const TOKEN_PER_WALLET=10000000n;
// v0, one signature, no lookup table, no compute-budget instruction:
// six shared static keys; two distinct keys per recipient; one idempotent
// ATA instruction (10 bytes) and one checked transfer (17 bytes).
// 296 shared bytes + 91 per destination, all compact lengths are one byte.
// Collisions can only reduce the static-key count. Additional instructions,
// signers or other account layouts require a fresh actual message sizing check.
const bound=n=>296+91*n;
const MAX=10;
export function reviewReservedPacketCoverage({funding,coverage,asOf}){
 check(funding?.network==='devnet'&&funding.mode==='read-only'&&funding.reservationCheckpointVerified===true&&funding.status==='aligned-acquisition-observations-not-authorization'&&funding.eligibleRecipients===0&&funding.transactionsSent===0&&funding.spendableLamports==='0'&&funding.spendableTokenAmount==='0'&&nat(asOf)&&asOf<Number.MAX_SAFE_INTEGER,'Pinned reservation funding required');
 check(coverage?.network==='devnet'&&coverage.mode==='read-only'&&coverage.status==='delivery-cost-comparison-not-authorization'&&coverage.eligibleRecipients===0&&coverage.transactionsSent===0&&coverage.paymentAuthorized===false&&coverage.buybackRequested===false&&coverage.spendableLamports==='0'&&coverage.spendableTokenAmount==='0','Count-only delivery comparison required');
 const n=coverage.illustrativeWalletCeiling;
 check(nat(n)&&n<=5000&&n<=coverage.observedNoAccountCount&&n<=funding.observationTokenCeiling,'Invalid packet coverage extent');
 check(n===0||funding.reservationCoverageStatus==='bounded-by-original-reservations'&&funding.unresolvedReservationCount===0,'Unresolved reservation blocks packet coverage');
 const rent=amount(coverage.observedRentLamports),fee=amount(coverage.assumedFeePerWalletLamports),reserve=amount(coverage.illustrativeDeliveryReserveLamports),inventory=amount(funding.remainingObservedAcquiredRaw),budget=amount(funding.remainingAccountingLamports),tokens=BigInt(n)*TOKEN_PER_WALLET;
 check(rent>0n&&fee>0n&&reserve===BigInt(n)*(rent+fee)&&reserve<=budget&&tokens<=inventory,'Packet coverage exceeds reservation budget or inventory');
 const summary={network:'devnet',mode:'fixture-only',status:'count-only-packet-coverage-not-authorization',wallets:n,tokenRaw:String(tokens),deliveryReserveLamports:String(reserve),packetCount:0,maxPacketBytes:0,buybackRequested:false,rewardPaymentRequested:false,recipientMappingCreated:false,actualMessageSizeVerified:false,fixtureMessageSizeVerified:false,feeQuoteVerified:false,paymentAuthorized:false,eligibleRecipients:0,transactionsSent:0};
 if(!n)return summary;
 // Anonymous labels are not mapped to actual candidates. Use the same existing
 // packet journal opening validator with the conservative entire per-wallet
 // rent and fee ceilings, charging ALL packets, no savings/refill assumption.
 const measured=new Map();
 const recipients=Array.from({length:n},(_,i)=>'fixture-count-'+i),windows=[];
 for(let start=0;start<n;start+=MAX){
  const end=Math.min(n,start+MAX),count=end-start;
  if(!measured.has(count)){
   const size=measureDeliveryFixture(count).packetBytes;
   check(size===bound(count),'Fixture wire size differs from reservation bound');measured.set(count,size);
  }
  windows.push({start,end,bytes:measured.get(count),maxFee:String(fee*BigInt(count)),maxRent:String(rent*BigInt(count))});
 }
 const input={network:'devnet',mode:'fixture-only',campaign:'fixture-count-coverage',roundId:'fixture-count-only',asOf,expiresAt:asOf+1,openingInventory:String(inventory),walletLamports:String(budget),recipients,maxSwapInput:'0',maxSwapFee:'0',windows};
 const state=createPacketFixture(input),review=inspectPacketFixture(state,input);
 check(review.packetCount===windows.length&&review.reservedRecipientCount===n&&review.reservedLamports===String(reserve)&&review.nextOperation==='delivery:0'&&review.transactionsSent===0&&review.boughtRaw==='0','Packet fixture accounting mismatch');
 return {...summary,fixtureMessageSizeVerified:true,packetCount:windows.length,maxPacketBytes:Math.max(...windows.map(w=>w.bytes))};
}
