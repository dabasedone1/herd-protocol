// Private, deterministic projection of the reviewed fixed analytics campaign.
// Never a publication snapshot, live account history, eligibility or budget proof.
import {TESTNET,TEST_RECEIPTS,classifyTestReceipt} from '../analytics.mjs';
import {inspectFixedBundle} from './fixed-receipt-reconcile.mjs';
import {deriveOriginalActivityDigest,ORIGINAL_ACTIVITY_DIGEST,ORIGINAL_EXPORT_DIGEST} from './pinned-site-receipts.mjs';
import {auditFixedAnalyticsBuys} from './fixed-analytics-buy-audit.mjs';
import {auditFixedHolderLots} from './holder-lot-review.mjs';
import {auditFixedRewardFunding} from './historical-reward-funding.mjs';

const check=(ok,message)=>{if(!ok)throw Error(message)};
const sum=(rows,field)=>rows.reduce((n,r)=>n+BigInt(r[field]),0n).toString();
const decimal=atomic=>{const n=BigInt(atomic);check(n>=0n,'Negative token amount');const digits=n.toString().padStart(7,'0');return digits.slice(0,-6)+'.'+digits.slice(-6)};
const address=x=>typeof x==='string'&&/^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(x);
const signature=x=>typeof x==='string'&&/^[1-9A-HJ-NP-Za-km-z]{64,88}$/.test(x);
export function devnetTransactionLink(sig){
 check(signature(sig),'Invalid transaction signature');
 return 'https://explorer.solana.com/tx/'+sig+'?cluster=devnet';
}
const receiptFields=r=>({signature:r.signature,slot:r.slot,time:r.time,transactionUrl:devnetTransactionLink(r.signature)});
const latest=rows=>rows.slice().sort((a,b)=>b.slot-a.slot||b.signature.localeCompare(a.signature)||String(a.wallet??'').localeCompare(String(b.wallet??'')));

// Only for the pinned historical dataset; unknown fields remain null. Pages
// are deterministic and capped at 100 records. No raw transactions are returned.
export function readFixedDevnetPage(rows,{offset=0,limit=100}={}){
 check(Array.isArray(rows)&&Number.isSafeInteger(offset)&&offset>=0&&offset<=rows.length&&Number.isSafeInteger(limit)&&limit>=1&&limit<=100,'Invalid read-model page');
 const end=Math.min(offset+limit,rows.length);
 return {rows:structuredClone(rows.slice(offset,end)),total:rows.length,nextOffset:end<rows.length?end:null};
}
export function createFixedDevnetReadModel(bundle){
 const {txs,digest}=inspectFixedBundle(bundle);
 check(digest===ORIGINAL_EXPORT_DIGEST&&deriveOriginalActivityDigest(bundle)===ORIGINAL_ACTIVITY_DIGEST,'Not the reviewed fixed export');
 const rows=TEST_RECEIPTS.map(([kind,sig])=>classifyTestReceipt(kind,sig,txs.get(sig))).sort((a,b)=>a.slot-b.slot);
 check(rows.length===15&&new Set(rows.map(r=>r.signature)).size===15,'Invalid fixed ledger');
 const buyAudit=auditFixedAnalyticsBuys(bundle),lotAudit=auditFixedHolderLots(bundle),funding=auditFixedRewardFunding(bundle);
 const claims=rows.filter(r=>r.type==='claim').map(r=>({...receiptFields(r),lamports:r.claimed,acquisitionLamports:null,rewardLamports:null,round:null}));
 const buybacks=buyAudit.buys.filter(r=>r.historicalLabel==='buyback').map(r=>{
  check(r.kind==='treasury-buyback'&&r.wallet===TESTNET.treasury,'Wrong buyback scope');
  return {...receiptFields(r),lamports:r.swapInputLamports,tokens:decimal(r.tokenCredit)};
 });
 const drops=rows.filter(r=>r.type==='airdrop').map(r=>({...receiptFields(r),wallet:TESTNET.holders[0],tokens:decimal(r.airdropped)}));
 const payouts=rows.flatMap(r=>r.payments.map(p=>({...receiptFields(r),round:null,wallet:p.wallet,lamports:p.lamports})));
 check(claims.length===3&&buybacks.length===1&&drops.length===1&&payouts.length===4,'Unexpected fixed history');
 const totals={claimedLamports:sum(claims,'lamports'),paidLamports:sum(payouts,'lamports'),historicalVolumeLamports:sum(rows,'volume')};
 check(totals.claimedLamports===funding.grossClaimLamports&&totals.paidLamports===funding.paidLamports,'Historical funding discrepancy');
 const reached=new Set(drops.map(d=>d.wallet)),converted=new Set();
 for(const d of drops)if(buyAudit.buys.some(b=>b.wallet===d.wallet&&b.kind==='sponsored-buy'&&b.slot>d.slot))converted.add(d.wallet);
 const envelope={schemaVersion:1,network:'devnet',commitment:'finalized',mode:'isolated-fixed-receipt-review',mint:TESTNET.mint,pools:[TESTNET.dbc,TESTNET.damm],slot:rows.at(-1).slot,observedThrough:rows.at(-1).time,updatedAt:null,receiptDigest:digest,rawReceiptSourceAuthenticated:false,completeHistoryVerified:false,publicFeedEligible:false,transactionsEnabled:false,transactionsSent:0};
 const batches=rows.filter(r=>r.payments.length).map(r=>({...receiptFields(r),number:null,paidLamports:sum(r.payments,'lamports'),wallets:r.payments.length}));
 const activity=latest([...claims.map(r=>({...receiptFields(r),kind:'fee',lamports:r.lamports,tokens:null})),...buybacks.map(r=>({...receiptFields(r),kind:'buyback',lamports:r.lamports,tokens:r.tokens})),...drops.map(r=>({...receiptFields(r),kind:'airdrop',lamports:null,tokens:r.tokens})),...batches.map(r=>({...receiptFields(r),kind:'payout',lamports:r.paidLamports,tokens:null}))]);
 const analytics={...envelope,receiptCount:rows.length,
  metrics:{walletsReached:reached.size,convertedBuyers:converted.size,conversionRate:reached.size?converted.size/reached.size:null,retention24h:null,averageHoldMs:null,paidLamports:totals.paidLamports,roundPot:null,walletsEarning:null,volumeLamports:null,historicalVolumeLamports:totals.historicalVolumeLamports,nextRoundAt:null,rounds:null,leaderboard:null,groups:null,activity:readFixedDevnetPage(activity).rows,observedPaymentBatches:latest(batches)},
  treasury:{claimedLamports:totals.claimedLamports,buybacks:buybacks.length,spentLamports:null,observedBuybackInputLamports:sum(buybacks,'lamports'),airdroppedTokens:decimal(sum(rows,'airdropped')),acquisitionLamports:null,vaultLamports:null,owedLamports:null,pendingLamports:null,reserveLamports:null,carryLamports:null,
   historicalAllocationReview:{acquisitionLamports:funding.historicalAirdropAllocationLamports,rewardLamports:funding.paidLamports,notFundingProof:true}},
  history:{receipts:latest(claims),buybacks:latest(buybacks),airdrops:latest(drops),payouts:latest(payouts),ledger:activity,
   observedReceipts:latest(rows.map(r=>({...receiptFields(r),kind:r.type,volumeLamports:r.volume})))}
 };
 const wallets=new Map(lotAudit.holders.map(h=>{
  const purchase=buyAudit.holders.find(x=>x.wallet===h.wallet);
  check(purchase&&purchase.observedClosingAtomic===h.observedClosingAtomic,'Historical wallet discrepancy');
  const history=latest(payouts.filter(p=>p.wallet===h.wallet));
  const lots= h.lots.map(l=>{
   const matches=buyAudit.buys.filter(b=>b.wallet===h.wallet&&b.time===l.purchaseTime&&b.tokenCredit===l.atomicAmount);
   check(matches.length===1,'Ambiguous observed lot receipt');
   return {...receiptFields(matches[0]),tokens:decimal(l.atomicAmount),observedAgeMs:envelope.observedThrough-l.purchaseTime,observedRank:l.observedRank,rank:null,power:null,kind:l.kind};
  });
  return [h.wallet,{...envelope,address:h.wallet,records:{balance:null,rank:null,power:null,earnedLamports:null,observedClosingBalance:decimal(h.observedClosingAtomic),observedPaidLamports:sum(history,'lamports'),observedLots:latest(lots),payouts:history,holdingAgeVerified:false,eligibleTraderVerified:false}}];
 }));
 // No wallet outside the reviewed campaign receives a fabricated zero balance.
 return Object.freeze({readAnalytics:()=>structuredClone(analytics),readWallet(wallet){check(address(wallet),'Invalid wallet');return wallets.has(wallet)?structuredClone(wallets.get(wallet)):null}});
}
