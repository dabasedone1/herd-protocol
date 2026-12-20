// Synthetic sizing only. No RPC, SPL instructions, wallet discovery or execution.
// Maximize distinct eligible recipients from already acquired tokens, subject to
// a separate remaining airdrop SOL budget and the existing transaction fixture cap.
import {AIRDROP_BATCH_TARGET,DROP_TOKENS} from './worker-cadence.mjs';
const check=(ok,m)=>{if(!ok)throw Error(m)};
const nat=x=>Number.isSafeInteger(x)&&x>=0;
const id=x=>typeof x==='string'&&/^[A-Za-z0-9_-]{1,128}$/.test(x);
const amount=x=>{check(typeof x==='string'&&/^(0|[1-9][0-9]{0,19})$/.test(x),'Invalid exact integer');const n=BigInt(x);check(n<=18446744073709551615n,'Exceeds u64');return n};
export function sizeInventoryDistributionFixtures({network,mode,historyComplete,inventoryReconciled,asOf,inventoryAtomic,mintDecimals,remainingAirdropBudgetLamports,remainingSpendCapLamports,maxBatchSize,maxBatchFeeLamports,issuedAt,expiresAt,eligibleWallets,previousRecipients,excludedWallets,costs}){
 check(network==='devnet'&&mode==='fixture-only'&&historyComplete===true&&inventoryReconciled===true,'Complete devnet fixture evidence required');
 check(nat(asOf)&&nat(issuedAt)&&nat(expiresAt)&&issuedAt<=asOf&&asOf<expiresAt,'Expired or missing cost quote');
 check(Number.isInteger(mintDecimals)&&mintDecimals>=0&&mintDecimals<=9&&Number.isInteger(maxBatchSize)&&maxBatchSize>0&&maxBatchSize<=AIRDROP_BATCH_TARGET,'Invalid decimals or existing batch cap');
 const perWallet=DROP_TOKENS*10n**BigInt(mintDecimals),inventory=amount(inventoryAtomic),allocation=amount(remainingAirdropBudgetLamports),cap=amount(remainingSpendCapLamports),budget=allocation<cap?allocation:cap,fee=amount(maxBatchFeeLamports);
 check(fee>0n,'Positive per-batch fee estimate required');
 for(const list of [eligibleWallets,previousRecipients,excludedWallets])check(Array.isArray(list)&&list.length<=200000&&list.every(id),'Invalid wallet list');
 check(Array.isArray(costs)&&costs.length<=200000,'Invalid candidate cost list');
 const eligible=new Set(eligibleWallets),blocked=new Set([...previousRecipients,...excludedWallets]),quotes=new Map();
 for(const row of costs){check(id(row.wallet)&&eligible.has(row.wallet)&&!quotes.has(row.wallet),'Unexpected or duplicate wallet quote');quotes.set(row.wallet,amount(row.maxAdditionalLamports))}
 // Missing cost quotes do not become free recipients.
 const ranked=[...eligible].filter(w=>!blocked.has(w)&&quotes.has(w)).map(wallet=>({wallet,cost:quotes.get(wallet)})).sort((a,b)=>a.cost<b.cost?-1:a.cost>b.cost?1:a.wallet<b.wallet?-1:a.wallet>b.wallet?1:0);
 const batches=[];let distributed=0n,spent=0n,count=0;
 // All recipients receive the same quantity; with quoted additive costs and a
 // fixed maximum fee per batch, cheapest-first maximizes feasible cardinality.
 // This is a conservative fixture upper bound, not an executable transaction size.
 for(const c of ranked){
  if(distributed+perWallet>inventory)break;
  const newBatch=count%maxBatchSize===0,additional=c.cost+(newBatch?fee:0n);
  if(spent+additional>budget)break;
  if(newBatch)batches.push({wallets:[],maxCostLamports:String(fee)});
  const batch=batches.at(-1);batch.wallets.push(c.wallet);batch.maxCostLamports=String(BigInt(batch.maxCostLamports)+c.cost);
  count++;spent+=additional;distributed+=perWallet;
 }
 return {network:'devnet',status:'capacity-fixture-not-executable',recipientCount:count,uniqueEligible:eligible.size,tokenAmountPerWallet:String(perWallet),tokenAmountPlanned:String(distributed),remainingInventoryAtomic:String(inventory-distributed),maxCostLamports:String(spent),remainingBudgetLamports:String(budget-spent),batches,transactionsSent:0};
}
