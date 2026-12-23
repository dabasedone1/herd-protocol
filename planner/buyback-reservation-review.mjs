// Isolated, non-executable DBC acquisition reservation review. No quotes,
// signers, transaction generation, custody authentication or reserve release.
import {createHash} from 'node:crypto';
import {fixedSelfPaidClaimScopes} from './fixed-self-paid-claims.mjs';
import {assertCanonicalTokenAta} from './canonical-ata.mjs';
import {measureParsedUnsignedMessage} from './signed-message-audit.mjs';
import {readAlignedObservationEvidence} from './aligned-observation-review.mjs';
const D=fixedSelfPaidClaimScopes()[0],AUTH='FhVo3mqL8PW5pH5U2CN4XE33DokiyZnUwuGpH2hmHLuM',SYSTEM='11111111111111111111111111111111',ATA='ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL',CB='ComputeBudget111111111111111111111111111111';
const TOKEN=D.baseTokenProgram,ABC='123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';
const check=(x,m)=>{if(!x)throw Error(m)};
const nat=x=>Number.isSafeInteger(x)&&x>=0;
const hex=x=>typeof x==='string'&&/^[0-9a-f]{64}$/.test(x);
const keys=(x,k)=>x&&typeof x==='object'&&!Array.isArray(x)&&Object.keys(x).length===k.length&&k.every(y=>Object.hasOwn(x,y));
const ordered=x=>Array.isArray(x)?x.map(ordered):x&&typeof x==='object'?Object.fromEntries(Object.keys(x).sort().map(k=>[k,ordered(x[k])])):x;
const hash=x=>createHash('sha256').update(JSON.stringify(ordered(x))).digest('hex');
const eq=(x,y)=>hash(x)===hash(y);
const amt=x=>{check(typeof x==='string'&&/^(0|[1-9][0-9]{0,19})$/.test(x)&&BigInt(x)<2n**64n,'Invalid exact acquisition amount');return BigInt(x)};
const positive=x=>{const n=amt(x);check(n>0n,'Positive acquisition bound required');return n};
function data(s){
 check(typeof s==='string'&&s.length>0&&s.length<=40,'Invalid bounded instruction bytes');
 let n=0n;for(const c of s){const i=ABC.indexOf(c);check(i>=0,'Invalid instruction encoding');n=n*58n+BigInt(i)}
 const b=[];while(n){b.unshift(Number(n&255n));n>>=8n}for(const c of s){if(c!=='1')break;b.unshift(0)}return Buffer.from(b);
}
function prepare(m){
 check(keys(m,['network','mode','campaign','mint','treasury','pool','source','openingSlot','notBefore','expiresAt','exactInputLamports','minimumOutputAtomic','maxFeeLamports','maxWrappedRentLamports','deliveryReserveLamports','reviewedNativeCeilingLamports','maxPacketBytes','expectedMessageDigest'])&&m.network==='devnet'&&m.mode==='read-only'&&typeof m.campaign==='string'&&/^[A-Za-z0-9_-]{1,100}$/.test(m.campaign)&&m.mint===D.mint&&m.treasury===D.treasury&&m.pool===D.pool&&m.source===D.baseReceiver&&nat(m.openingSlot)&&nat(m.notBefore)&&nat(m.expiresAt)&&m.expiresAt>m.notBefore&&m.expiresAt-m.notBefore<=900000&&nat(m.maxPacketBytes)&&m.maxPacketBytes>0&&m.maxPacketBytes<=1232&&hex(m.expectedMessageDigest),'Explicit pinned isolated DBC acquisition reservation required');
 const ceiling=positive(m.reviewedNativeCeilingLamports),delivery=positive(m.deliveryReserveLamports),held=positive(m.exactInputLamports)+positive(m.maxFeeLamports)+positive(m.maxWrappedRentLamports);
 positive(m.minimumOutputAtomic);check(held+delivery<=ceiling,'Acquisition would consume protected delivery reserve');
 return {manifest:structuredClone(m),held,delivery};
}
export const buybackReservationDigest=manifest=>hash(prepare(manifest).manifest);
// Exact existing-inventory ATA-only DBC message. Reject unsupported routes,
// newly created receiving accounts, sponsorship and combined packets.
export function reviewBuybackUnsignedEnvelope({manifest,expectedDigest,envelope}){
 const {manifest:m,held,delivery}=prepare(manifest);
 check(hex(expectedDigest)&&hash(m)===expectedDigest&&keys(envelope,['version','transaction'])&&keys(envelope.transaction,['signatures','message']),'Pinned zero-signature acquisition envelope required');
 const wire=measureParsedUnsignedMessage(envelope),msg=envelope.transaction.message;
 check(wire.signatureCount===1&&wire.messageDigest===m.expectedMessageDigest&&wire.packetBytes<=m.maxPacketBytes,'Acquisition message pin or packet limit mismatch');
 assertCanonicalTokenAta(D.treasury,D.quoteMint,D.receiver);assertCanonicalTokenAta(D.treasury,D.mint,D.baseReceiver);
 const w=new Set([D.treasury,D.receiver,D.pool,D.baseReceiver,D.baseVault,D.quoteVault]);
 const ro=[CB,ATA,D.quoteMint,SYSTEM,TOKEN,D.program,AUTH,D.config,D.mint,D.eventAuthority],all=new Set([...w,...ro]);
 check(msg.accountKeys.length===all.size&&msg.accountKeys[0].pubkey===D.treasury&&msg.accountKeys.every(k=>all.has(k.pubkey)&&k.writable===w.has(k.pubkey)&&k.signer===(k.pubkey===D.treasury)),'Unexpected acquisition account or signer scope');
 const ix=msg.instructions;check(ix.length===7,'Unexpected acquisition instruction count');
 const budgets=new Map();
 for(const i of ix.slice(0,2)){
  const b=data(i.data),op=b[0];check(i.programId===CB&&i.accounts?.length===0&&!i.parsed&&!budgets.has(op)&&((op===2&&b.length===5)||(op===3&&b.length===9)),'Unexpected acquisition compute instruction');
  budgets.set(op,op===2?BigInt(b.readUInt32LE(1)):b.readBigUInt64LE(1));
 }
 check(budgets.get(2)>0n&&budgets.get(2)<=1400000n&&(budgets.get(2)*budgets.get(3)+999999n)/1000000n<amt(m.maxFeeLamports),'Acquisition priority fee exceeds ceiling');
 const parsed=(i,program,type,info)=>check(i.programId===program&&i.parsed?.type===type&&eq(i.parsed.info,info),'Unexpected acquisition instruction');
 parsed(ix[2],ATA,'createIdempotent',{source:D.treasury,account:D.receiver,wallet:D.treasury,mint:D.quoteMint,systemProgram:SYSTEM,tokenProgram:TOKEN});
 const funding=ix[3].parsed?.info?.lamports;
 check((nat(funding)||typeof funding==='string')&&String(funding)===m.exactInputLamports,'Acquisition wrapped funding mismatch');
 parsed(ix[3],SYSTEM,'transfer',{source:D.treasury,destination:D.receiver,lamports:funding});
 parsed(ix[4],TOKEN,'syncNative',{account:D.receiver});
 const swap=ix[5],raw=data(swap.data);
 check(swap.programId===D.program&&!swap.parsed&&eq(swap.accounts,[AUTH,D.config,D.pool,D.receiver,D.baseReceiver,D.baseVault,D.quoteVault,D.mint,D.quoteMint,D.treasury,TOKEN,TOKEN,D.program,D.eventAuthority,D.program])&&raw.length===25&&raw.subarray(0,8).toString('hex')==='414b3f4ceb5b5b88'&&raw[24]===0&&String(raw.readBigUInt64LE(8))===m.exactInputLamports&&String(raw.readBigUInt64LE(16))===m.minimumOutputAtomic,'Acquisition exact input, minimum output or DBC route mismatch');
 parsed(ix[6],TOKEN,'closeAccount',{account:D.receiver,destination:D.treasury,owner:D.treasury});
 return {reservedAcquisitionLamports:String(held),protectedDeliveryReserveLamports:String(delivery),packetBytes:wire.packetBytes,messageDigest:wire.messageDigest,feeQuoteVerified:false,blockhashFreshnessVerified:false,transactionsSent:0};
}
// No receipt => retain the full reservation even after expiry. A match is
// evidence of past activity, never a reason to retry, release or spend.
export function compareBuybackReservation({manifest,expectedDigest,envelope,observations,watermark,asOf}){
 const {manifest:m,held}=prepare(manifest),unsigned=reviewBuybackUnsignedEnvelope({manifest:m,expectedDigest,envelope});
 check(nat(watermark)&&watermark>m.openingSlot&&nat(asOf)&&Array.isArray(observations)&&observations.length<=10000,'Bounded acquisition observation extent required');
 const seen=new Set();let lastSlot=m.openingSlot,lastOrder=-1,lastTime=-1,matched=null;
 for(const o of observations){
  check(typeof o.signature==='string'&&o.signature.length&&!seen.has(o.signature)&&nat(o.slot)&&nat(o.order)&&nat(o.time)&&o.slot>m.openingSlot&&o.slot<=watermark&&o.time>=lastTime&&o.time<=asOf&&(o.slot>lastSlot||o.slot===lastSlot&&o.order>lastOrder)&&o.transactionsSent===0,'Duplicate, regressed or unsafe acquisition observation');
  seen.add(o.signature);lastSlot=o.slot;lastOrder=o.order;lastTime=o.time;
  if(o.kind!=='treasury-buyback')continue;
  check(!matched&&o.signedMessageDigest===m.expectedMessageDigest&&hex(o.receiptDigest)&&o.time>=m.notBefore&&o.time<m.expiresAt&&o.wallet===D.treasury&&o.baseAccount===D.baseReceiver&&o.swapInputLamports===m.exactInputLamports&&positive(o.tokenCredit)>=amt(m.minimumOutputAtomic)&&positive(o.transactionFeeLamports)<=amt(m.maxFeeLamports)&&positive(o.wrappedAccountFundingLamports)<=amt(m.maxWrappedRentLamports)&&o.baseAccountFundingLamports==='0'&&o.sponsorFundingLamports==='0'&&Array.isArray(o.receiptAddresses)&&[D.pool,D.baseVault,D.quoteVault,D.treasury,D.baseReceiver].every(a=>o.receiptAddresses.includes(a)),'Unexpected or out-of-bounds reserved acquisition');
  const before=o.balanceEvidence?.before,after=o.balanceEvidence?.after;
  check(amt(after.inventoryRaw)-amt(before.inventoryRaw)===amt(o.tokenCredit)&&amt(before.treasuryLamports)-amt(after.treasuryLamports)===amt(o.swapInputLamports)+amt(o.transactionFeeLamports),'Acquisition inventory or net debit mismatch');
  matched=o;
 }
 return {...unsigned,network:'devnet',mode:'read-only',status:matched?'observed-acquisition-matched-not-authorization':'unresolved-acquisition-reservation-retained',reservationDigest:expectedDigest,watermark,asOf,matchedReceiptCount:matched?1:0,observedNetDebitLamports:matched?String(amt(matched.swapInputLamports)+amt(matched.transactionFeeLamports)):'0',observedTokenCredit:matched?.tokenCredit??'0',retainedFullCeilingLamports:String(held),reservationReleaseAuthorized:false,retryAuthorized:false,eligibleRecipients:0,spendableLamports:'0',spendableTokenAmount:'0',rawReceiptSourceAuthenticated:false,finalityIndependentlyVerified:false,completeHistoryVerified:false,publicFeedEligible:false,transactionsSent:0};
}
export async function reviewPairedBuybackReservation({paired,expectedPair,manifest,expectedDigest,envelope}){
 const input=structuredClone({paired,expectedPair,manifest,expectedDigest,envelope}),p=input.expectedPair,m=input.manifest;
 check(keys(p,['mixedChecksum','holderChecksum','watermark','asOf'])&&hex(p.mixedChecksum)&&hex(p.holderChecksum)&&nat(p.watermark)&&nat(p.asOf),'Independent paired acquisition checkpoint required');
 const read=async()=>{
  const r=await readAlignedObservationEvidence(input.paired);
  check(r.mixed.checksum===p.mixedChecksum&&r.holder.checksum===p.holderChecksum&&r.report.watermark===p.watermark&&r.report.asOf===p.asOf,'Paired acquisition checkpoint mismatch');
  check(r.mixed.config.campaign===m.campaign&&r.holder.config.mint===m.mint&&r.holder.config.treasury===m.treasury&&r.mixed.config.opening.slot===m.openingSlot&&r.mixed.config.requireSignedMessages===true&&r.holder.config.requireSignedMessages===true&&r.mixed.config.claimScopes.some(s=>s.pool===D.pool&&s.baseReceiver===D.baseReceiver),'Strict paired acquisition scope mismatch');
  return r;
 };
 const {mixed,holder}=await read(),result=compareBuybackReservation({...input,observations:mixed.observations,watermark:p.watermark,asOf:p.asOf});
 if(result.matchedReceiptCount){
  const a=mixed.observations.find(o=>o.kind==='treasury-buyback'),b=holder.observations.find(o=>o.signature===a.signature);
  check(b&&['slot','order','time','receiptDigest','signedMessageDigest'].every(k=>b[k]===a[k]),'Acquisition receipt missing from paired holder evidence');
 }
 await read();return {...result,...p};
}
