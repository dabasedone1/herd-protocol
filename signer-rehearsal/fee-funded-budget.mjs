// Fee-funded allocation preview: no arbitrary daily ceiling.
// All amounts are atomic lamports. This is arithmetic only, not a payment
// authorization; actual finalized receipts, liabilities, quotes and wallet
// balance must be independently established by the production reviewer.
const check=(x,m)=>{if(!x)throw Error(m)};
const U64=2n**64n-1n;
const u=x=>{check(typeof x==='string'&&/^(0|[1-9][0-9]{0,19})$/.test(x),'Exact nonnegative atomic amount required');const n=BigInt(x);check(n<=U64,'Amount exceeds u64');return n};
const count=x=>{check(Number.isSafeInteger(x)&&x>=0,'Invalid delivery count');return BigInt(x)};
const ceil=(a,b)=>(a+b-1n)/b;
export function previewFeeFundedBuyback({airdropBudgetLamports,holderRewardLiabilityLamports,otherEncumberedLamports,executionBalanceLamports,existingTokenInventoryAtomic,tokensPerRecipientAtomic,recipientCount,newAtaCount,maxRecipientsPerDeliveryTx,ataRentLamports,deliveryTxFeeLamports,buybackTxFeeLamports,buybackAccountRentLamports,otherDeliveryReserveLamports,contingencyBps,transactionsEnabled}){
 check(transactionsEnabled===false,'Only disabled preview allowed');
 const budget=u(airdropBudgetLamports),rewards=u(holderRewardLiabilityLamports),encumbered=u(otherEncumberedLamports),balance=u(executionBalanceLamports);
 const recipients=count(recipientCount),newAtas=count(newAtaCount),batch=count(maxRecipientsPerDeliveryTx),inventory=u(existingTokenInventoryAtomic),perRecipient=u(tokensPerRecipientAtomic);
 check(newAtas<=recipients&&batch>0n&&batch<=64n&&perRecipient>0n,'Invalid delivery plan');
 check(Number.isInteger(contingencyBps)&&contingencyBps>=0&&contingencyBps<=10000,'Explicit delivery contingency required');
 const fee=u(deliveryTxFeeLamports),rent=u(ataRentLamports),buyFee=u(buybackTxFeeLamports),buyRent=u(buybackAccountRentLamports),other=u(otherDeliveryReserveLamports);
 check(fee>0n&&buyFee>0n&&(newAtas===0n||rent>0n),'Nonzero current fees/rent required');
 const totalTokenAtomic=recipients*perRecipient;check(totalTokenAtomic<=U64,'Delivery quantity exceeds u64');
 const requiredAdditionalTokenAtomic=totalTokenAtomic>inventory?totalTokenAtomic-inventory:0n;
 const deliveryTxCount=ceil(recipients,batch);
 const base=deliveryTxCount*fee+newAtas*rent+other;
 const deliveryReserve=base+ceil(base*BigInt(contingencyBps),10000n);
 const buybackCosts=requiredAdditionalTokenAtomic>0n?buyFee+buyRent:0n;
 // Protect all liabilities first; unallocated deposits and reward obligations
 // do not become buyback money. Never spend above the verified fee allocation.
 const availableBalance=balance>rewards+encumbered?balance-rewards-encumbered:0n;
 const usable=budget<availableBalance?budget:availableBalance;
 const reserved=deliveryReserve+buybackCosts;
 const sufficient=recipients>0n&&usable>=reserved;
 const maxBuyback=sufficient&&requiredAdditionalTokenAtomic>0n?usable-reserved:0n;
 return {status:recipients===0n?'no-reviewed-deliveries':!sufficient?'delivery-reserve-underfunded':requiredAdditionalTokenAtomic===0n?'existing-token-inventory-covers-deliveries':maxBuyback===0n?'no-buyback-surplus':'fee-funded-buyback-preview',dailyCapLamports:null,airdropBudgetLamports:String(budget),holderRewardProtectedLamports:String(rewards),otherEncumberedLamports:String(encumbered),usableAirdropLamports:String(usable),deliveryTxCount:String(deliveryTxCount),deliveryRentLamports:String(newAtas*rent),deliveryNetworkFeeLamports:String(deliveryTxCount*fee),deliveryReserveLamports:String(deliveryReserve),buybackCostsLamports:String(buybackCosts),maxBuybackInputLamports:String(maxBuyback),requiredAdditionalTokenAtomic:String(requiredAdditionalTokenAtomic),deliveryReserveCovered:sufficient,requiresFreshQuoteAndTokenOutputReview:true,requiresFinalizedReceiptAndLiabilityVerification:true,signingAuthorized:false,mainnetReady:false,transactionsSent:0};
}
