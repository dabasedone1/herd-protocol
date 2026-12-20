// Pin only a normalized digest of the reviewed historical receipts. This is
// consistency with the operator's original export, not authenticated chain data.
import {createHash} from 'node:crypto';
import {TEST_RECEIPTS,TESTNET,classifyTestReceipt,classifyTestFunding} from '../analytics.mjs';
import {inspectFixedBundle} from './fixed-receipt-reconcile.mjs';
import {MANIFEST} from './export-known-devnet-receipts.mjs';
export const ORIGINAL_EXPORT_DIGEST='dcf6bc94b32a11a83b8612d06711feed1813f08446f181db20c6f76d129fed41';
export const ORIGINAL_ACTIVITY_DIGEST='2855261e6880a9e986693c9bb03350195c1ca67f1f9238b08933e7b38dce98d5';
const check=(ok,m)=>{if(!ok)throw Error(m)};
const nat=n=>Number.isSafeInteger(n)&&n>=0;
const amount=x=>{check(typeof x==='string'&&/^(0|[1-9][0-9]{0,19})$/.test(x)&&BigInt(x)<2n**64n,'Invalid fixed receipt amount');return x};
const items=(xs,k)=>{
 check(Array.isArray(xs)&&xs.length<=TESTNET.holders.length&&new Set(xs.map(x=>x.wallet)).size===xs.length&&xs.every(x=>TESTNET.holders.includes(x.wallet)),'Invalid fixed receipt wallet rows');
 return xs.map(x=>[x.wallet,amount(x[k])]).sort((a,b)=>a[0]<b[0]?-1:a[0]>b[0]?1:0);
};
export function fixedSiteReceiptDigest(activity,funding){
 check(Array.isArray(activity)&&activity.length===TEST_RECEIPTS.length&&Array.isArray(funding)&&funding.length===1,'Incomplete fixed receipt data');
 const rows=new Map(activity.map(x=>[x.signature,x]));
 check(rows.size===activity.length,'Duplicate fixed receipt');
 const normalized=TEST_RECEIPTS.map(([type,sig])=>{
  const r=rows.get(sig);check(r?.type===type&&nat(r.slot)&&nat(r.time),'Invalid fixed receipt identity');
  return [type,sig,r.slot,r.time,amount(r.volume),amount(r.claimed),amount(r.airdropped),items(r.purchases,'atomicAmount'),items(r.payments,'lamports')];
 });
 const [f]=funding;
 check(f?.type==='isolated-devnet-funding'&&typeof f.signature==='string'&&nat(f.slot)&&nat(f.time)&&f.recipient==='4A1X1i1jh8PKAJg3MKpDMuymXuGQJKTzrWSLPsUEgYst','Invalid fixed funding evidence');
 return createHash('sha256').update(JSON.stringify([1,'devnet',normalized,[f.type,f.signature,f.slot,f.time,amount(f.lamports),f.recipient]])).digest('hex');
}
export function deriveOriginalActivityDigest(bundle){
 const {txs,digest}=inspectFixedBundle(bundle);
 check(digest===ORIGINAL_EXPORT_DIGEST,'Not the reviewed operator receipt export');
 const rows=TEST_RECEIPTS.map(([type,sig])=>classifyTestReceipt(type,sig,txs.get(sig)));
 const f=MANIFEST.find(x=>x.campaign==='signer'&&x.label==='funding');
 return fixedSiteReceiptDigest(rows,[classifyTestFunding(f.signature,txs.get(f.signature))]);
}
export function checkPinnedSiteReceipts(snapshot){
 const digest=fixedSiteReceiptDigest(snapshot?.activity,snapshot?.funding);
 check(digest===ORIGINAL_ACTIVITY_DIGEST,'Fixed Site receipt digest disagrees with reviewed export');
 // Fixed campaign conversion numbers are descriptions of these test receipts,
 // not measurements of a live token or estimates of a complete holder cohort.
 check(snapshot.walletsReached===1&&snapshot.convertedBuyers===1&&snapshot.conversionRate===1,'Fixed test conversion counts disagree');
 const originalRecipient=snapshot.holders?.find(h=>h.wallet===TESTNET.holders[0]);
 check(originalRecipient&&nat(originalRecipient.boughtAt)&&nat(snapshot.updatedAt)&&snapshot.updatedAt>=originalRecipient.boughtAt,'Invalid fixed conversion observation');
 const mature=snapshot.updatedAt-originalRecipient.boughtAt>=86400000;
 check(snapshot.retention24h===(mature?(BigInt(amount(originalRecipient.eligibleAtomic))>0n?1:0):null),'Fixed test retention observation disagrees');
 return {fixedReceiptDigest:digest,operatorExportDigest:ORIGINAL_EXPORT_DIGEST,rawReceiptSourceAuthenticated:false,completeHistoryVerified:false,transactionsSent:0};
}
