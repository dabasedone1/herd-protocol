// Narrow finalized devnet buy observations; not a complete trader list or payment authorization.
import {createHash} from 'node:crypto';
import {collectFinalized} from './receipt-scan.mjs';
import {inspectDbcBuyEvidence,inspectDammBuyEvidence} from './dbc-buy-evidence.mjs';
const check=(ok,m)=>{if(!ok)throw Error(m)};
export const DAY=86400000;
const uint=x=>Number.isSafeInteger(x)&&x>=0;
const addr=x=>typeof x==='string'&&/^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(x);
const sig=x=>typeof x==='string'&&/^[1-9A-HJ-NP-Za-km-z]{64,88}$/.test(x);
export function validateDiscoveryScope(s){
 check(s?.network==='devnet'&&s.mode==='read-only'&&['dbc','damm'].includes(s.route)&&s.decimals===6,'Pinned devnet buy scope required');
 const fields=['pool','baseVault','quoteVault','mint','eventAuthority','treasury',...(s.route==='dbc'?['config']:[])];
 check(fields.every(k=>addr(s[k]))&&new Set(fields.map(k=>s[k])).size===fields.length,'Invalid/aliased discovery pool scope');
 return {network:'devnet',mode:'read-only',route:s.route,decimals:6,...Object.fromEntries(fields.map(k=>[k,s[k]]))};
}
export function validateDiscoveryAnchors(scope,anchors,watermark){
 const required=[scope.pool,scope.baseVault,scope.quoteVault];
 check(uint(watermark)&&Array.isArray(anchors)&&anchors.length===3&&new Set(anchors.map(a=>a.address)).size===3&&anchors.every(a=>required.includes(a.address)&&sig(a.signature)&&uint(a.slot)&&a.slot<=watermark),'Reviewed pool and vault checkpoints required');
 return required.map(address=>{const {signature,slot}=anchors.find(a=>a.address===address);return {address,signature,slot}});
}
export function inspectDiscoveryBuy(receipt,scope){
 const s=validateDiscoveryScope(scope);
 const buy=(s.route==='dbc'?inspectDbcBuyEvidence:inspectDammBuyEvidence)(receipt,s);
 return {kind:buy.kind,wallet:buy.wallet,signature:buy.signature,slot:buy.slot,time:buy.time,order:receipt.order,route:s.route,pool:s.pool};
}
export async function scanDevnetTraderWindow({scope,anchors,priorWatermark,asOf,call,pageSize=100,maxPages=10,maxReceipts=500,throughSlot,requireSignedMessages=false}){
 const s=validateDiscoveryScope(scope),reviewed=validateDiscoveryAnchors(s,anchors,priorWatermark);
 check(uint(asOf)&&asOf>=90*DAY,'Invalid discovery time');
 const scan=await collectFinalized({network:'devnet',call,anchors:reviewed,pageSize,maxPages,maxReceipts,throughSlot,requireSignedMessages});
 check(scan.watermark>=priorWatermark,'Discovery watermark regressed');
 const observations=[],unclassified=[],ignored={failed:0,sponsored:0,treasury:0,expired:0};
 for(const r of scan.receipts){
  const reject=reason=>unclassified.push({signature:r.signature,reason});
  if(r.slot<=priorWatermark){reject('late-history-or-replay');continue}
  if(!uint(r.time)||r.time>asOf){reject('future-or-invalid-time');continue}
  if(!reviewed.every(a=>r.addresses.includes(a.address))){reject('missing-cross-anchor-evidence');continue}
  if(r.status==='failed'){ignored.failed++;continue}
  let buy;try{buy=inspectDiscoveryBuy(r,s)}catch{reject('unknown-successful-activity');continue}
  if(buy.kind==='sponsored-buy'){ignored.sponsored++;continue}
  if(buy.kind==='treasury-buyback'){ignored.treasury++;continue}
  if(buy.time<asOf-90*DAY){ignored.expired++;continue}
  observations.push({...buy,...(requireSignedMessages?{signedMessageDigest:r.signedMessageDigest}:{})});
 }
 const common={network:'devnet',mode:'read-only',priorWatermark,proposedWatermark:scan.watermark,asOf,observedReceipts:scan.receipts.length,...(requireSignedMessages?{signedMessageReviewMode:true,signedMessagesVerified:scan.receipts.length,signedEvidenceDigest:createHash('sha256').update(JSON.stringify(scan.receipts.map(r=>[r.signature,r.slot,r.order,r.signedMessageDigest]))).digest('hex')}:{}),unclassified,ignored,completeHistoryVerified:false,eligibleRecipients:0,transactionsSent:0};
 return unclassified.length?{...common,status:'blocked-unclassified',observations:[],candidateAnchors:[]}:{...common,status:'observed-not-committed',observations,candidateAnchors:scan.candidateAnchors};
}
