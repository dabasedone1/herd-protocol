// Bounded observation-only scan of both HERD test pool routes. Unknown activity
// blocks the entire candidate window. No custody, cursor commit or payment intent.
import {collectFinalized} from './receipt-scan.mjs';
import {inspectDbcBuyEvidence,inspectDammBuyEvidence} from './dbc-buy-evidence.mjs';
import {inspectSelfPaidClaim,validateSelfPaidClaimScope} from './self-paid-claim.mjs';
const check=(ok,msg)=>{if(!ok)throw Error(msg)};
const nat=x=>Number.isSafeInteger(x)&&x>=0;
export async function reviewDualPoolHistory({network,mode,claimScopes,anchors,priorWatermark,call,pageSize=100,maxPages=10,maxReceipts=500,throughSlot}){
 check(network==='devnet'&&mode==='read-only'&&Array.isArray(claimScopes)&&claimScopes.length===2,'Two pinned devnet read-only pool scopes required');
 const scopes=claimScopes.map(validateSelfPaidClaimScope),dbc=scopes.find(s=>s.route==='dbc'),damm=scopes.find(s=>s.route==='damm');
 check(dbc&&damm&&dbc.mint===damm.mint&&dbc.treasury===damm.treasury&&new Set([dbc.pool,dbc.baseVault,dbc.quoteVault,damm.pool,damm.baseVault,damm.quoteVault]).size===6,'Conflicting pool/mint scopes');
 const required=[dbc.pool,dbc.baseVault,dbc.quoteVault,damm.pool,damm.baseVault,damm.quoteVault,dbc.treasury,damm.position,damm.positionNft];
 check(nat(priorWatermark)&&Array.isArray(anchors)&&anchors.every(a=>nat(a.slot)&&a.slot<=priorWatermark)&&required.every(k=>anchors.some(a=>a.address===k)),'Missing pinned history anchors');
 const scan=await collectFinalized({network,call,anchors,pageSize,maxPages,maxReceipts,throughSlot});
 check(scan.watermark>=priorWatermark,'Finalized scan watermark regressed');
 const tracked=new Set(anchors.map(a=>a.address)),unclassified=[],observations=[];
 for(const receipt of scan.receipts){
  const reject=reason=>unclassified.push({signature:receipt.signature,reason});
  if(receipt.slot<=priorWatermark){reject('late-or-replayed-history');continue}
  if(receipt.status==='failed'){reject('failed-receipt-review-required');continue}
  const names=receipt.tx.transaction.message.accountKeys.map(k=>k.pubkey);
  if(!names.filter(k=>tracked.has(k)).every(k=>receipt.addresses.includes(k))){reject('missing-cross-anchor-evidence');continue}
  const possible=[];
  for(const s of scopes){
   try{possible.push(inspectSelfPaidClaim(receipt,s))}catch{}
   try{possible.push((s.route==='dbc'?inspectDbcBuyEvidence:inspectDammBuyEvidence)(receipt,{...s,decimals:6}))}catch{}
  }
  if(possible.length!==1){reject('unsupported-or-ambiguous-receipt');continue}
  observations.push({...possible[0],order:receipt.order});
 }
 const common={network,mode,priorWatermark,snapshotSlot:scan.watermark,observedReceipts:scan.receipts.length,unclassified,completeHistoryVerified:false,rawReceiptSourceAuthenticated:false,programEntitlementVerified:false,eligibleTradersVerified:0,spendableLamports:'0',spendableTokenAmount:'0',cursorCommitted:false,transactionsSent:0};
 if(unclassified.length)return {...common,status:'blocked-unclassified',observations:[],candidateAnchors:[],observedFeeLamports:'0',claimFeeLamports:'0'};
 const claims=observations.filter(o=>o.kind==='self-paid-claim'),sum=k=>claims.reduce((n,o)=>n+BigInt(o[k]),0n).toString();
 return {...common,status:'observed-not-committed',observations,candidateAnchors:scan.candidateAnchors,observedFeeLamports:sum('observedFeeLamports'),claimFeeLamports:sum('transactionFeeLamports')};
}
