// Historical observation only. No eligibility, holding-age proof, spending, or signing.
import {inspectFixedBundle} from './fixed-receipt-reconcile.mjs';
import {auditFixedSelfPaidClaims} from './fixed-self-paid-claims.mjs';
import {TESTNET,TEST_RECEIPTS,classifyTestReceipt} from '../analytics.mjs';
import {splitPolicyFee,baselineFeePolicy} from './fee-policy.mjs';
const SYSTEM='11111111111111111111111111111111',CB='ComputeBudget111111111111111111111111111111';
const ABC='123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';
const check=(ok,msg)=>{if(!ok)throw Error(msg)};
const nat=x=>Number.isSafeInteger(x)&&x>=0;
const addr=x=>typeof x==='string'&&/^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(x);
const sig=x=>typeof x==='string'&&/^[1-9A-HJ-NP-Za-km-z]{64,88}$/.test(x);
function amount(x){check(nat(x)||(typeof x==='string'&&/^(0|[1-9][0-9]{0,19})$/.test(x)),'Invalid reward amount');const n=BigInt(x);check(n<2n**64n,'Amount overflow');return n}
function budgetKind(ix){
 check(typeof ix.data==='string'&&ix.data.length<=16&&ix.accounts?.length===0&&!ix.parsed,'Invalid compute instruction');
 let n=0n;for(const c of ix.data){const i=ABC.indexOf(c);check(i>=0,'Invalid base58');n=n*58n+BigInt(i)}
 const bytes=[];while(n){bytes.unshift(Number(n&255n));n>>=8n}for(const c of ix.data){if(c!=='1')break;bytes.unshift(0)}
 check((bytes[0]===2&&bytes.length===5)||(bytes[0]===3&&bytes.length===9),'Invalid compute selector');return bytes[0];
}
export function inspectSelfPaidReward(receipt,scope){
 check(scope?.network==='devnet'&&scope.mode==='read-only'&&addr(scope.treasury)&&Array.isArray(scope.holders)&&scope.holders.length>0&&scope.holders.every(addr)&&!scope.holders.includes(scope.treasury)&&new Set(scope.holders).size===scope.holders.length,'Invalid devnet reward scope');
 const t=receipt?.tx,m=t?.meta,msg=t?.transaction?.message;
 check(receipt.status==='unclassified'&&sig(receipt.signature)&&t.transaction.signatures?.length===1&&t.transaction.signatures[0]===receipt.signature&&t.slot===receipt.slot&&nat(t.slot)&&nat(t.blockTime)&&nat(t.blockTime*1000)&&m.err===null,'Invalid successful reward receipt');
 const {accountKeys:keys,instructions}=msg,names=keys.map(k=>k.pubkey),index=new Map(names.map((k,i)=>[k,i]));
 check(keys.every(k=>addr(k.pubkey)&&typeof k.signer==='boolean'&&typeof k.writable==='boolean')&&index.size===names.length&&names[0]===scope.treasury&&keys[0].signer&&keys[0].writable&&keys.slice(1).every(k=>!k.signer)&&m.preBalances?.length===names.length&&m.postBalances?.length===names.length,'Reward account or signer mismatch');
 check(Array.isArray(instructions)&&Array.isArray(m.innerInstructions)&&m.innerInstructions.length===0&&Array.isArray(m.preTokenBalances)&&m.preTokenBalances.length===0&&Array.isArray(m.postTokenBalances)&&m.postTokenBalances.length===0,'Unexpected reward CPI or token movement');
 const transfers=new Map(),budget=new Set();for(const ix of instructions){
  if(ix.programId===CB){const kind=budgetKind(ix);check(!transfers.size&&!budget.has(kind),'Repeated or late compute instruction');budget.add(kind);continue}
  const q=ix.parsed?.info;
  check(ix.programId===SYSTEM&&ix.parsed?.type==='transfer'&&q.source===scope.treasury&&scope.holders.includes(q.destination)&&keys[index.get(q.destination)]?.writable===true&&!transfers.has(q.destination),'Unexpected or duplicate reward transfer');
  const n=amount(q.lamports);check(n>0n,'Zero reward');transfers.set(q.destination,n);
 }
 check(transfers.size>0,'Missing reward recipient');
 const total=[...transfers.values()].reduce((n,x)=>n+x,0n),fee=amount(m.fee);
 check(fee>0n,'Missing reward fee');
 for(const [i,k] of names.entries())check(amount(m.postBalances[i])-amount(m.preBalances[i])===(k===scope.treasury?-total-fee:transfers.get(k)??0n),'Unexplained reward balance movement');
 return {kind:'self-paid-reward',signature:receipt.signature,slot:t.slot,time:t.blockTime*1000,paidLamports:String(total),transactionFeeLamports:String(fee),payments:[...transfers].map(([wallet,n])=>({wallet,lamports:String(n)})),spendableLamports:'0',transactionsSent:0};
}
// Compare historical claim totals BETWEEN observed reward receipts. This
// reproduces the observed 140/264 payout amounts without assuming claim-level
// floor rounding, and does not establish actual custody or funding provenance.
export function reviewHistoricalFunding({network,mode,observations}){
 check(network==='devnet'&&mode==='read-only'&&Array.isArray(observations)&&observations.length>0,'Devnet observation review only');
 const seen=new Set(),rounds=[];let lastSlot=-1,lastTime=-1,pending=0n,claimFees=0n,gross=0n,paid=0n,payoutFees=0n,reserve=0n,airdrop=0n;
 for(const row of observations){
  check(sig(row.signature)&&!seen.has(row.signature)&&nat(row.slot)&&row.slot>lastSlot&&nat(row.time)&&row.time>=lastTime&&row.spendableLamports==='0'&&row.transactionsSent===0,'Repeated, unordered or spendable observation');seen.add(row.signature);lastSlot=row.slot;lastTime=row.time;
  if(row.kind==='self-paid-claim'){const n=amount(row.observedFeeLamports),fee=amount(row.transactionFeeLamports);check(n>0n&&fee>0n&&fee<=n&&amount(row.observedNetTreasuryIncreaseLamports)===n-fee,'Inconsistent claim proceeds');pending+=n;claimFees+=fee;gross+=n}
  else if(row.kind==='self-paid-reward'){
   const n=amount(row.paidLamports),fee=amount(row.transactionFeeLamports);
   check(pending>0n&&fee>0n,'Reward lacks preceding observed claims');
   const allocation=splitPolicyFee(String(pending),baselineFeePolicy(0));
   check(n===BigInt(allocation.reward),'Historical reward amount differs from aggregate claim allocation');
   const costs=claimFees+fee;
   check(costs<=BigInt(allocation.reserve),'Historical claim/reward fees exceed observed reserve allocation');
   reserve+=BigInt(allocation.reserve)-costs;airdrop+=BigInt(allocation.airdrop);paid+=n;payoutFees+=fee;
   rounds.push({throughReward:row.signature,observedClaimLamports:String(pending),historicalAirdropAllocationLamports:allocation.airdrop,historicalRewardAllocationLamports:allocation.reward,claimAndRewardNetworkFeesLamports:String(costs),residualHistoricalReserveLamports:String(BigInt(allocation.reserve)-costs)});
   pending=0n;claimFees=0n;
  }else throw Error('Unknown historical observation');
 }
 check(pending===0n&&rounds.length>0,'Unmatched observed claims; no closed funding comparison');
 return {network,mode,status:'historical-amounts-consistent-not-funding-proof',rounds,grossClaimLamports:String(gross),paidLamports:String(paid),rewardTransactionFeeLamports:String(payoutFees),historicalAirdropAllocationLamports:String(airdrop),residualReserveAfterOnlyClaimAndRewardFeesLamports:String(reserve),fundingProvenanceVerified:false,holderEligibilityVerified:false,spendableLamports:'0',transactionsSent:0};
}
export function auditFixedRewardFunding(bundle){
 const claims=auditFixedSelfPaidClaims(bundle),{txs,digest}=inspectFixedBundle(bundle);
 const rewards=TEST_RECEIPTS.filter(([label])=>label==='reward'||label==='ranked-reward').map(([label,signature])=>{
  const tx=txs.get(signature),r=inspectSelfPaidReward({signature,slot:tx.slot,tx,status:'unclassified'},{network:'devnet',mode:'read-only',treasury:TESTNET.treasury,holders:TESTNET.holders});
  const expected=classifyTestReceipt(label,signature,tx).payments,sort=xs=>[...xs].sort((a,b)=>a.wallet.localeCompare(b.wallet));
  check(JSON.stringify(sort(r.payments))===JSON.stringify(sort(expected)),'Reward transfer differs from historical analytics');return r;
 });
 const result=reviewHistoricalFunding({network:'devnet',mode:'read-only',observations:[...claims.observations,...rewards].sort((a,b)=>a.slot-b.slot)});
 return {...result,digest,claimReceipts:claims.receiptCount,rewardReceipts:rewards.length,rawReceiptSourceAuthenticated:false,completeHistoryVerified:false};
}
