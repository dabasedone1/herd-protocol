// Bounded observation-only scan of both HERD test pool routes. Unknown activity
// blocks the entire candidate window. No custody, cursor commit or payment intent.
import {createHash} from 'node:crypto';
import {FIXED_CUSTODY_SIGNATURE,inspectFixedCustodyProof} from './fixed-custody-proof.mjs';
import {collectFinalized} from './receipt-scan.mjs';
import {inspectDbcBuyEvidence,inspectDammBuyEvidence} from './dbc-buy-evidence.mjs';
import {inspectSelfPaidClaim,validateSelfPaidClaimScope} from './self-paid-claim.mjs';
import {inspectExpectedSettlement,prepareBalanceReview,reconcileBalanceStep,finishBalanceReview} from './expected-settlement-review.mjs';
const check=(ok,msg)=>{if(!ok)throw Error(msg)};
const nat=x=>Number.isSafeInteger(x)&&x>=0;
export async function reviewDualPoolHistory({network,mode,claimScopes,anchors,priorWatermark,call,pageSize=100,maxPages=10,maxReceipts=500,throughSlot,settlementReview,requireSignedMessages=false}){
 check(network==='devnet'&&mode==='read-only'&&Array.isArray(claimScopes)&&claimScopes.length===2,'Two pinned devnet read-only pool scopes required');
 const scopes=claimScopes.map(validateSelfPaidClaimScope),dbc=scopes.find(s=>s.route==='dbc'),damm=scopes.find(s=>s.route==='damm');
 check(dbc&&damm&&dbc.mint===damm.mint&&dbc.treasury===damm.treasury&&new Set([dbc.pool,dbc.baseVault,dbc.quoteVault,damm.pool,damm.baseVault,damm.quoteVault]).size===6,'Conflicting pool/mint scopes');
 const required=[dbc.pool,dbc.baseVault,dbc.quoteVault,damm.pool,damm.baseVault,damm.quoteVault,dbc.treasury,damm.position,damm.positionNft];
 let balanceReview=null;
 if(settlementReview!==undefined){
  check(dbc.baseReceiver===damm.baseReceiver&&settlementReview.source===dbc.baseReceiver,'Require shared pinned inventory account');
  const scope={network,mode,mint:dbc.mint,treasury:dbc.treasury,source:dbc.baseReceiver};
  balanceReview=prepareBalanceReview(structuredClone(settlementReview),scope,priorWatermark,throughSlot);
  throughSlot=balanceReview.closing.slot;required.push(scope.source);
 }
 check(nat(priorWatermark)&&Array.isArray(anchors)&&anchors.every(a=>nat(a.slot)&&a.slot<=priorWatermark)&&required.every(k=>anchors.some(a=>a.address===k)),'Missing pinned history anchors');
 const scan=await collectFinalized({network,call,anchors,pageSize,maxPages,maxReceipts,throughSlot,requireSignedMessages});
 check(scan.watermark>=priorWatermark,'Finalized scan watermark regressed');
 const tracked=new Set(anchors.map(a=>a.address)),unclassified=[],observations=[];
 for(const receipt of scan.receipts){
  const reject=reason=>unclassified.push({signature:receipt.signature,reason});
  if(receipt.slot<=priorWatermark){reject('late-or-replayed-history');continue}
  if(receipt.status==='failed'){reject('failed-receipt-review-required');continue}
  const names=receipt.tx.transaction.message.accountKeys.map(k=>k.pubkey);
  if(!names.filter(k=>tracked.has(k)).every(k=>receipt.addresses.includes(k))){reject('missing-cross-anchor-evidence');continue}
  const possible=[],expected=balanceReview?.expected.get(receipt.signature);
  if(expected){
   try{possible.push(inspectExpectedSettlement(receipt,balanceReview.scope,expected))}catch{reject('expected-settlement-mismatch');continue}
  }else if(receipt.signature===FIXED_CUSTODY_SIGNATURE){
   // No generic transfer allowlist, nor conversion of external funding to fees.
   try{possible.push(inspectFixedCustodyProof(receipt,{network,mode,mint:dbc.mint,treasury:dbc.treasury}))}catch{reject('fixed-custody-proof-mismatch');continue}
  }else for(const s of scopes){
   try{possible.push(inspectSelfPaidClaim(receipt,s))}catch{}
   try{possible.push((s.route==='dbc'?inspectDbcBuyEvidence:inspectDammBuyEvidence)(receipt,{...s,decimals:6}))}catch{}
  }
  if(possible.length!==1){reject('unsupported-or-ambiguous-receipt');continue}
  let balanceEvidence;
  if(balanceReview){
   try{balanceEvidence=reconcileBalanceStep(balanceReview,receipt)}catch{reject('balance-continuity-mismatch');continue}
   if(expected)balanceReview.seen.add(receipt.signature);
  }
  observations.push({...possible[0],order:receipt.order,...(requireSignedMessages?{signedMessageDigest:receipt.signedMessageDigest}:{}),...(balanceReview?{balanceEvidence,receiptAddresses:[...receipt.addresses].sort(),receiptDigest:createHash('sha256').update(JSON.stringify(receipt.tx)).digest('hex')}: {})});
 }
 let balanceSummary=null;
 if(balanceReview){
  for(const signature of balanceReview.expected.keys())if(!balanceReview.seen.has(signature)&&!unclassified.some(x=>x.signature===signature))unclassified.push({signature,reason:'missing-expected-settlement'});
  if(!unclassified.length)try{balanceSummary=finishBalanceReview(balanceReview)}catch{unclassified.push({signature:null,reason:'closing-checkpoint-mismatch'})}
 }
 const common={network,mode,priorWatermark,snapshotSlot:scan.watermark,observedReceipts:scan.receipts.length,unclassified,completeHistoryVerified:false,rawReceiptSourceAuthenticated:false,programEntitlementVerified:false,eligibleTradersVerified:0,spendableLamports:'0',spendableTokenAmount:'0',cursorCommitted:false,transactionsSent:0};
 if(unclassified.length)return {...common,status:'blocked-unclassified',observations:[],candidateAnchors:[],observedFeeLamports:'0',claimFeeLamports:'0'};
 const claims=observations.filter(o=>o.kind==='self-paid-claim'),sum=k=>claims.reduce((n,o)=>n+BigInt(o[k]),0n).toString();
 const proofs=observations.filter(o=>o.kind==='fixed-external-custody-proof');
 const rewards=observations.filter(o=>o.kind==='expected-reward'),deliveries=observations.filter(o=>o.kind==='expected-delivery');
 const total=(rows,k)=>rows.reduce((n,o)=>n+BigInt(o[k]),0n).toString();
 return {...common,status:'observed-not-committed',observations,candidateAnchors:scan.candidateAnchors,observedFeeLamports:sum('observedFeeLamports'),claimFeeLamports:sum('transactionFeeLamports'),...(proofs.length?{observedExternalCustodyCreditLamports:total(proofs,'observedExternalCreditLamports')}:{}),...(balanceReview?{balanceSummary,observedRewardPaidLamports:total(rewards,'paidLamports'),observedRewardNetworkFeesLamports:total(rewards,'transactionFeeLamports'),observedDeliveryAtomic:total(deliveries,'deliveredTokenAtomic'),observedDeliveryNetworkFeesLamports:total(deliveries,'transactionFeeLamports'),observedDeliveryRentLamports:total(deliveries,'rentLamports')}: {})};
}
