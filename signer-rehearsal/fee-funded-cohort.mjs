// Synthetic quote/cohort review only. No RPC, signing, reservations or spending.
// A quote must match the exact input, pool and snapshot used for the preview.
// Real quote authenticity, eligibility, fresh balances and independent approval
// are deliberately not inferred from these fixture fields.
import {previewFeeFundedBuyback} from './fee-funded-budget.mjs';
const check=(ok,m)=>{if(!ok)throw Error(m)};
const units=x=>{check(typeof x==='string'&&/^(0|[1-9][0-9]{0,19})$/.test(x),'Invalid exact amount');const n=BigInt(x);check(n<=2n**64n-1n,'Amount exceeds u64');return n};
const safe=x=>Number.isSafeInteger(x)&&x>=0;
const label=x=>typeof x==='string'&&/^fixture-[a-zA-Z0-9_-]{1,100}$/.test(x);
export function reviewFixtureCohort({budget,balances,costs,candidates,quotes,pool,observedSlot,maxQuoteAgeSlots,transactionsEnabled}){
 check(transactionsEnabled===false&&label(pool)&&safe(observedSlot)&&safe(maxQuoteAgeSlots)&&maxQuoteAgeSlots<=100,'Disabled fixture snapshot required');
 check(Array.isArray(candidates)&&Array.isArray(quotes)&&candidates.every(c=>label(c.wallet)&&typeof c.needsAta==='boolean')&&new Set(candidates.map(c=>c.wallet)).size===candidates.length,'Invalid or duplicate synthetic recipients');
 check(quotes.every(q=>label(q.pool)&&safe(q.slot)&&safe(q.recipientCount)&&q.recipientCount>0&&q.recipientCount<=candidates.length),'Invalid fixture quotes');
 const airdrop=units(budget.airdropBudgetLamports),rewards=units(budget.holderRewardLiabilityLamports),inventory=units(balances.existingTokenInventoryAtomic);
 const per=10000000n; // 10 tokens, six-decimal fixture mint
 const base={airdropBudgetLamports:String(airdrop),holderRewardLiabilityLamports:String(rewards),otherEncumberedLamports:balances.otherEncumberedLamports,executionBalanceLamports:balances.executionBalanceLamports,existingTokenInventoryAtomic:String(inventory),tokensPerRecipientAtomic:String(per),maxRecipientsPerDeliveryTx:costs.maxRecipientsPerDeliveryTx,ataRentLamports:costs.ataRentLamports,deliveryTxFeeLamports:costs.deliveryTxFeeLamports,buybackTxFeeLamports:costs.buybackTxFeeLamports,buybackAccountRentLamports:costs.buybackAccountRentLamports,otherDeliveryReserveLamports:costs.otherDeliveryReserveLamports,contingencyBps:costs.contingencyBps,transactionsEnabled:false};
 // Prefix counts keep rent estimation linear even with large candidate queues.
 const rentCounts=[0];for(const c of candidates)rentCounts.push(rentCounts.at(-1)+Number(c.needsAta));
 const preview=n=>previewFeeFundedBuyback({...base,recipientCount:n,newAtaCount:rentCounts[n]});
 let best=null;
 function consider(n,p,input,expected,min){
  const value={recipientCount:n,newAtaCount:rentCounts[n],buybackInputLamports:String(input),minimumOutputAtomic:String(min),expectedOutputAtomic:String(expected),deliveryReserveLamports:p.deliveryReserveLamports,buybackCostsLamports:p.buybackCostsLamports,uncommittedAirdropLamports:String(units(p.usableAirdropLamports)-units(p.deliveryReserveLamports)-units(p.buybackCostsLamports)-input)};
  if(!best||n>best.recipientCount||(n===best.recipientCount&&input<BigInt(best.buybackInputLamports)))best=value;
 }
 // Existing inventory can be delivered without a swap, even if no quote exists.
 let lo=0,hi=Math.min(candidates.length,Number(inventory/per));
 while(lo<hi){const mid=Math.ceil((lo+hi)/2);if(preview(mid).deliveryReserveCovered)lo=mid;else hi=mid-1}
 if(lo>0)consider(lo,preview(lo),0n,0n,0n);
 for(const q of quotes){
  const input=units(q.inputLamports),expected=units(q.expectedOutputAtomic),min=units(q.minimumOutputAtomic);
  if(q.pool!==pool||q.slot>observedSlot||observedSlot-q.slot>maxQuoteAgeSlots||input===0n||min===0n||min>expected)continue;
  const p=preview(q.recipientCount),need=units(p.requiredAdditionalTokenAtomic);
  // No excess speculative buyback: projected residual must be smaller than
  // one delivery. Actual residual inventory must be reconciled after settlement.
  if(!p.deliveryReserveCovered||need===0n||input>units(p.maxBuybackInputLamports)||min<need||expected-need>=per)continue;
  consider(q.recipientCount,p,input,expected,min);
 }
 return {status:best?'fixture-cohort-reviewed':'fixture-no-funded-cohort',dailyCapLamports:null,airdropBudgetLamports:String(airdrop),holderRewardProtectedLamports:String(rewards),plan:best,syntheticOnly:true,requiresIndependentLiveVerification:true,spendableLamports:'0',signingAuthorized:false,mainnetReady:false,transactionsSent:0};
}
