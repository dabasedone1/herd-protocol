// Read-only combined claim/buy observation. Never commits a cursor or promotes
// historical observations into fee credits, eligible traders or inventory.
import {collectFinalized} from './receipt-scan.mjs';
import {inspectClaimCursorEvidence} from './claim-cursor-journal.mjs';
import {inspectDbcBuyEvidence} from './dbc-buy-evidence.mjs';
const DBC='dbcij3LWUppWqq96dh6gJWwBifmcGfLSB5D4DuSMaqN',SOL='So11111111111111111111111111111111111111112',TOKEN='TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA';
const check=(ok,m)=>{if(!ok)throw Error(m)};
const nat=x=>Number.isSafeInteger(x)&&x>=0;
const addr=x=>typeof x==='string'&&/^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(x);
export async function reviewDbcPoolHistory({network,mode,buyScope,claimScope,anchors,priorWatermark,call,pageSize=100,maxPages=10,maxReceipts=500}){
 check(network==='devnet'&&mode==='read-only'&&buyScope?.network===network&&buyScope.mode===mode&&buyScope.decimals===6&&claimScope?.network===network&&claimScope.route==='dbc'&&claimScope.program===DBC&&claimScope.quoteMint===SOL&&claimScope.quoteTokenProgram===TOKEN&&claimScope.baseTokenProgram===TOKEN,'Devnet read-only DBC history only');
 const shared=['pool','config','baseVault','quoteVault','mint','eventAuthority','treasury'];
 check(shared.every(k=>addr(buyScope[k])&&buyScope[k]===claimScope[k])&&new Set(shared.map(k=>buyScope[k])).size===shared.length,'Conflicting pinned pool scopes');
 const must=[buyScope.pool,buyScope.baseVault,buyScope.quoteVault,buyScope.treasury];
 check(nat(priorWatermark)&&Array.isArray(anchors)&&anchors.every(a=>nat(a.slot)&&a.slot<=priorWatermark)&&must.every(k=>anchors.some(a=>a.address===k)),'Mandatory checkpoint anchors required');
 const scan=await collectFinalized({network,call,anchors,pageSize,maxPages,maxReceipts});
 check(scan.watermark>=priorWatermark,'Finalized watermark regressed');
 const observations=[],unclassified=[];
 function reject(r,reason){unclassified.push({signature:r.signature,reason})}
 for(const r of scan.receipts){
  if(r.slot<=priorWatermark){reject(r,'late-history-or-replay');continue}
  if(r.status==='failed'){reject(r,'failed-receipt-review-required');continue}
  let buy=null,claim=null;try{buy=inspectDbcBuyEvidence(r,buyScope)}catch{}
  try{claim=inspectClaimCursorEvidence(r,claimScope)}catch{}
  if(Boolean(buy)===Boolean(claim)){reject(r,'unsupported-or-ambiguous-receipt');continue}
  const required=[buyScope.pool,buyScope.baseVault,buyScope.quoteVault];
  if(claim||buy.kind==='treasury-buyback')required.push(buyScope.treasury);
  if(!required.every(k=>r.addresses.includes(k))){reject(r,'missing-cross-anchor-evidence');continue}
  observations.push(buy?{...buy,order:r.order}:{kind:'fee-claim',signature:r.signature,slot:r.slot,order:r.order,time:r.time,observedFeeLamports:claim.verifiedFeeLamports,spendableLamports:'0'});
 }
 const result={network,mode,priorWatermark,proposedWatermark:scan.watermark,observedReceipts:scan.receipts.length,unclassified,cursorCommitted:false,completeHistoryVerified:false,programEntitlementVerified:false,eligibleTradersVerified:0,spendableLamports:'0',spendableTokenAmount:'0',transactionsSent:0};
 if(unclassified.length)return {...result,status:'blocked-unclassified',observations:[],candidateAnchors:[]};
 return {...result,status:'observed-not-committed',observations,candidateAnchors:scan.candidateAnchors};
}
