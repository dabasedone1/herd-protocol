// Validate separately supplied read-only Site and Railway reports for the fixed
// HERDTEST campaign. This is a consistency/freshness gate, not on-chain proof.
import {TESTNET,TEST_RECEIPTS,rank,testRoundTick} from '../analytics.mjs';
const INTERVAL=900000;
const check=(ok,m)=>{if(!ok)throw Error(m)};
const nat=n=>Number.isSafeInteger(n)&&n>=0;
const amount=x=>{check(typeof x==='string'&&/^(0|[1-9][0-9]{0,19})$/.test(x),'Noncanonical report amount');const n=BigInt(x);check(n<2n**64n,'Report amount overflow');return n};
const sum=xs=>xs.reduce((a,b)=>a+b,0n);
const historical={volumeLamports:'1224126164',claimedLamports:'27828931',paidLamports:'14757766'};
const base={network:'devnet',mode:'read-only',rawReceiptSourceAuthenticated:false,completeHistoryVerified:false,holdingAgeVerified:false,eligibleRecipients:0,spendableLamports:'0',transactionsSent:0};
export function inspectFixedSiteHistory({network,mode,now,snapshot,tick}){
 check(network==='devnet'&&mode==='read-only'&&nat(now),'Devnet read-only report required');
 check(snapshot?.network==='devnet'&&snapshot.transactionsEnabled===false&&snapshot.scope==='Known test receipts; unclassified activity excluded'&&snapshot.transactions===TEST_RECEIPTS.length&&Array.isArray(snapshot.unclassified)&&snapshot.unclassified.length===0,'Site network, scope, receipt count or activity mismatch');
 check(nat(snapshot.updatedAt)&&snapshot.updatedAt<=now&&Array.isArray(snapshot.activity)&&snapshot.activity.length===TEST_RECEIPTS.length,'Invalid Site report age or receipt list');
 const activity=new Map(snapshot.activity.map(x=>[x.signature,x]));
 check(activity.size===TEST_RECEIPTS.length&&TEST_RECEIPTS.every(([type,sig])=>activity.get(sig)?.type===type),'Site known receipt identity mismatch');
 for(const r of activity.values()){
  check(nat(r.slot)&&nat(r.time)&&r.time<=snapshot.updatedAt&&Array.isArray(r.purchases)&&Array.isArray(r.payments),'Malformed Site receipt');
  amount(r.volume);amount(r.claimed);amount(r.airdropped);
  for(const [xs,k] of [[r.purchases,'atomicAmount'],[r.payments,'lamports']])check(new Set(xs.map(x=>x.wallet)).size===xs.length&&xs.every(x=>TESTNET.holders.includes(x.wallet)&&amount(x[k])>0n),'Invalid Site receipt wallet/amount');
 }
 const rows=[...activity.values()],totals={volumeLamports:String(sum(rows.map(r=>amount(r.volume)))),claimedLamports:String(sum(rows.map(r=>amount(r.claimed)))),paidLamports:String(sum(rows.flatMap(r=>r.payments.map(x=>amount(x.lamports)))))};
 check(Object.entries(historical).every(([k,v])=>snapshot[k]===v&&totals[k]===v)&&snapshot.rewardAvailableLamports==='0','Fixed historical Site totals mismatch');
 amount(snapshot.treasuryBalanceLamports);
 check(Array.isArray(snapshot.holders)&&snapshot.holders.length===TESTNET.holders.length&&new Set(snapshot.holders.map(h=>h.wallet)).size===TESTNET.holders.length,'Missing Site holder rows');
 for(const h of snapshot.holders){
  check(TESTNET.holders.includes(h.wallet),'Unknown Site holder');
  const buy=TEST_RECEIPTS.map(([,sig])=>activity.get(sig)).find(r=>r.purchases.some(x=>x.wallet===h.wallet));
  const purchased=amount(buy?.purchases.find(x=>x.wallet===h.wallet)?.atomicAmount),tokens=amount(h.tokenAtomic),eligible=tokens<purchased?tokens:purchased;
  const r=rank(snapshot.updatedAt-buy.time),paid=sum(rows.flatMap(x=>x.payments.filter(p=>p.wallet===h.wallet).map(p=>amount(p.lamports))));
  check(h.boughtAt===buy.time&&h.purchasedAtomic===String(purchased)&&h.eligibleAtomic===String(eligible)&&h.actualRank===(r?.[2]??'Not eligible')&&h.actualPower===String(r?eligible*BigInt(r[1]):0n)&&h.paidLamports===String(paid),'Site holder observation arithmetic mismatch');
 }
 check(nat(tick?.boundary)&&tick.boundary%INTERVAL===0&&tick.nextBoundary===tick.boundary+INTERVAL&&snapshot.updatedAt>=tick.boundary&&snapshot.updatedAt<tick.nextBoundary,'Missing or incoherent Site boundary');
 const derived=testRoundTick(null,snapshot,tick.boundary);
 check(['boundary','nextBoundary','status','eligible','totalWeight','availableLamports','reason','transactionsSent'].every(k=>tick[k]===derived[k]),'Site dry-run arithmetic or transaction flag mismatch');
 return {...base,knownReceipts:TEST_RECEIPTS.length,unclassifiedCount:0,siteBoundary:tick.boundary,siteUpdatedAt:snapshot.updatedAt,siteAgeMs:now-snapshot.updatedAt,historicalTotals:totals};
}
export function inspectDevnetSiteReadiness({network,mode,now,snapshot,tick,rounds}){
 const history=inspectFixedSiteHistory({network,mode,now,snapshot,tick});
 // Structured successful rows only, explicitly supplied by the operator or
 // read-only logging adapter. A repeated boundary never counts as a round.
 check(Array.isArray(rounds)&&rounds.length>=4&&rounds.length<=100,'Four consecutive Railway rounds required');
 const sorted=[...rounds].sort((a,b)=>a.boundary-b.boundary);
 for(let i=0;i<sorted.length;i++){
  const x=sorted[i];
  check(x?.status==='dry-run only'&&x.transactionsSent===0&&x.receipts===TEST_RECEIPTS.length&&Array.isArray(x.unclassified)&&x.unclassified.length===0&&nat(x.boundary)&&x.boundary%INTERVAL===0&&nat(x.observedAt)&&x.observedAt>=x.boundary&&x.observedAt<x.boundary+INTERVAL&&x.observedAt<=now&&(!i||x.boundary===sorted[i-1].boundary+INTERVAL),'Railway round missing, repeated, late or unsafe');
 }
 const latest=sorted.at(-1).boundary,current=Math.floor(now/INTERVAL)*INTERVAL;
 const common={...history,consecutiveRailwayRounds:sorted.length,latestRailwayBoundary:latest};
 // One minute grace at the start of a new quarter allows the worker to
 // finish. Never call a Site snapshot current merely because totals match.
 if(latest!==current&&!(latest===current-INTERVAL&&now-current<60000))return {...common,status:'blocked-railway-stale',currentSiteReport:false};
 if(tick.boundary!==latest||snapshot.updatedAt<latest)return {...common,status:'blocked-site-not-aligned',currentSiteReport:false};
 return {...common,status:'current-fixed-devnet-report-consistent',currentSiteReport:true};
}
