// Read-only arithmetic audit of the completed isolated devnet signer's reported journal.
// This is not raw Solana receipt verification, and cannot authorize execution.
import {rank,splitFees} from '../analytics.mjs';
const check=(ok,m)=>{if(!ok)throw Error(m)};
const nat=x=>Number.isSafeInteger(x)&&x>=0;
const base58=x=>typeof x==='string'&&/^[1-9A-HJ-NP-Za-km-z]+$/.test(x);
const address=x=>base58(x)&&x.length>=32&&x.length<=44;
const signature=x=>base58(x)&&x.length>=64&&x.length<=88;
const cap=500000000n;
// Existing isolated test sequence and reported per-step caps; no policy or cap mutation.
const steps=[['create',35000000],['buy-a',113000000],['buy-b',113000000],['claim-1',5000000],['buyback',5000000],['airdrop',3000000],['conversion',113000000],['claim-2',5000000],['reward',50000]];
const sum=xs=>xs.reduce((a,b)=>a+b,0n);
function amount(x){
 check((typeof x==='number'&&nat(x))||(typeof x==='string'&&/^(0|[1-9][0-9]{0,19})$/.test(x)),'Invalid reported integer');
 const n=BigInt(x);check(n<=18446744073709551615n,'Reported integer exceeds u64');return n;
}
export function auditCompletedSignerJournal({status,snapshot,expectedScope}){
 const scopeKeys=['address','pool','mint','treasury'];
 check(expectedScope&&scopeKeys.every(k=>address(expectedScope[k]))&&new Set(scopeKeys.map(k=>expectedScope[k])).size===4,'Explicit distinct pinned devnet scope required');
 check(status?.network==='devnet'&&status.status==='complete'&&status.next===null&&scopeKeys.every(k=>status[k]===expectedScope[k]),'Completed devnet signer scope mismatch');
 check(amount(status.capLamports)===cap,'Unexpected lifetime cap');
 check(snapshot?.network==='devnet'&&snapshot.transactionsEnabled===false&&snapshot.transactions===15&&Array.isArray(snapshot.unclassified)&&snapshot.unclassified.length===0&&Array.isArray(snapshot.funding)&&snapshot.funding.length===1,'Unexpected known-receipt snapshot');
 const fund=snapshot.funding[0];
 check(fund.type==='isolated-devnet-funding'&&fund.recipient===expectedScope.address&&signature(fund.signature)&&nat(fund.slot)&&nat(fund.time)&&amount(fund.lamports)===cap,'Funding receipt mismatch');
 const journal=status.journal,history=journal?.steps;
 check(Array.isArray(history)&&history.length===steps.length,'Missing or extra completed signer step');
 const signatures=new Set([fund.signature]),buyers=new Map();let lastTime=fund.time,lastHeight=-1,spent=0n,fees=0n,claimed=0n,credits=0n,rent=0n,airBudget=0n,rewardBudget=0n,reserveBudget=0n;
 const forbidden=new Set(scopeKeys.map(k=>expectedScope[k]));
 for(const [i,s] of history.entries()){
  const [step,stepCap]=steps[i];
  check(s.label===step&&amount(s.cap)===BigInt(stepCap)&&signature(s.signature)&&!signatures.has(s.signature)&&nat(s.time)&&s.time>=lastTime&&nat(s.lastValidBlockHeight)&&s.lastValidBlockHeight>=lastHeight,'Signer step order, cap or signature mismatch');
  signatures.add(s.signature);lastTime=s.time;lastHeight=s.lastValidBlockHeight;
  const debit=amount(s.debit),fee=amount(s.fee);
  check(fee>0n&&debit>=fee&&debit<=BigInt(stepCap),'Step debit or fee exceeds reported cap');
  spent+=debit;fees+=fee;check(spent<=cap,'Lifetime debit cap exceeded');
  if(['buy-a','buy-b','conversion'].includes(step)){
   check(address(s.buyer)&&!forbidden.has(s.buyer)&&!buyers.has(s.buyer)&&amount(s.tokens)>0n,'Invalid or duplicate buyer');
   buyers.set(s.buyer,{amount:amount(s.tokens),time:s.time});
  }else check(s.buyer===null,'Unexpected buyer');
  if(step.startsWith('claim-')){
   check(s.claimVaultVerified===true,'Claim vault not reported verified');
   const received=amount(s.received),credit=amount(s.treasuryCredit),refund=amount(s.rentRefund);
   check(received>0n&&credit===received+refund&&refund<=debit-fee,'Claim credit/rent mismatch');
   claimed+=received;credits+=credit;rent+=refund;
   const split=splitFees(received);airBudget+=BigInt(split.airdrop);rewardBudget+=BigInt(split.reward);reserveBudget+=BigInt(split.reserve);
  }
  if(step!=='reward')check(s.payments===null,'Unexpected payment list');
 }
 check(spent===amount(journal.spent)&&cap===spent+amount(status.balanceLamports),'Reported signer balance or spending mismatch');
 check(credits===claimed+rent&&claimed===airBudget+rewardBudget+reserveBudget,'Claim or split conservation mismatch');
 const payout=history.at(-1);
 check(amount(payout.debit)===amount(payout.fee)&&Array.isArray(payout.payments)&&payout.payments.length===buyers.size,'Reward fee payer or recipient mismatch');
 const weights=[...buyers].map(([wallet,b])=>{const r=rank(payout.time-b.time);check(r,'Reported purchase age below eligibility threshold');return {wallet,weight:b.amount*BigInt(r[1])}});
 const total=sum(weights.map(w=>w.weight)),shares=weights.map(w=>({wallet:w.wallet,lamports:rewardBudget*w.weight/total,remainder:rewardBudget*w.weight%total})).sort((a,b)=>a.remainder>b.remainder?-1:a.remainder<b.remainder?1:a.wallet.localeCompare(b.wallet));
 let dust=rewardBudget-sum(shares.map(s=>s.lamports));for(const s of shares)if(dust>0n){s.lamports++;dust--}
 const expected=new Map(shares.map(s=>[s.wallet,s.lamports])),seen=new Set();let paid=0n;
 for(const payment of payout.payments){
  const n=amount(payment.lamports);check(expected.has(payment.wallet)&&!seen.has(payment.wallet)&&n>0n&&n===expected.get(payment.wallet),'Reported ranked reward mismatch');
  seen.add(payment.wallet);paid+=n;
 }
 check(paid===rewardBudget,'Reward allocation total mismatch');
 return {network:'devnet',status:'reported-journal-arithmetic-reconciled',completedSteps:history.length,knownFundingLamports:String(cap),spentLamports:String(spent),remainingLamports:String(cap-spent),feesLamports:String(fees),claimedLamports:String(claimed),treasuryCreditLamports:String(credits),rentRefundLamports:String(rent),rewardPaidLamports:String(paid),rewardRecipients:seen.size,airdropBudgetLamports:String(airBudget),reserveBudgetLamports:String(reserveBudget),rawChainReceiptsIndependentlyVerified:false,transactionsSent:0};
}
