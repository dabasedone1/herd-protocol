// Private read-only prospective comparison; never converts observed balances
// into payment capacity. This module does not change the historical ledger.
import {compareClaimAllocationScenario} from './claim-allocation-scenario.mjs';
import {splitPolicyFee} from './fee-policy.mjs';
import {readAlignedObservationEvidence} from './aligned-observation-review.mjs';
const check=(ok,m)=>{if(!ok)throw Error(m)};
const nat=n=>Number.isSafeInteger(n)&&n>=0;
const hex=x=>typeof x==='string'&&/^[a-f0-9]{64}$/.test(x);
const amount=x=>{check(typeof x==='string'&&/^(0|[1-9][0-9]{0,19})$/.test(x)&&BigInt(x)<2n**64n,'Invalid exact amount');return BigInt(x)};
const max0=x=>x>0n?x:0n;
const max=(a,b)=>a>b?a:b;
const keys=(x,ks)=>x&&typeof x==='object'&&!Array.isArray(x)&&Object.keys(x).length===ks.length&&ks.every(k=>Object.hasOwn(x,k));
const str=x=>String(x);
const safety={network:'devnet',mode:'read-only',status:'hypothetical-launch-budget-observations-only',actualAllocationVerified:false,fundingProvenanceVerified:false,rawReceiptSourceAuthenticated:false,completeHistoryVerified:false,feeFundingSourceVerified:false,holdingAgeVerified:false,policyChangeAuthorized:false,reservationReleaseAuthorized:false,retryAuthorized:false,publicFeedEligible:false,eligibleRecipients:0,spendableLamports:'0',spendableTokenAmount:'0',transactionsSent:0};
const checkpoint=x=>{check(keys(x,['slot','treasuryLamports','inventoryRaw'])&&nat(x.slot),'Exact paired budget checkpoint required');return [amount(x.treasuryLamports),amount(x.inventoryRaw)]};
const balance=x=>{check(keys(x,['treasuryLamports','inventoryRaw']),'Exact observation balance required');return [amount(x.treasuryLamports),amount(x.inventoryRaw)]};

// All observations must lie within the hypothetical launch regime. A boundary
// that splits a window needs a separately reviewed opening checkpoint; it may
// not carry historical receipts or inventory forward as new launch income.
export function compareLaunchObservationBudget({network,mode,proposal,expectedDigest,opening,closing,asOf,observations}){
 check(network==='devnet'&&mode==='read-only','Devnet read-only budget required');
 const [openingNative,openingInventory]=checkpoint(opening),[closingNative,closingInventory]=checkpoint(closing);
 const scenario=compareClaimAllocationScenario({proposal,expectedDigest,openingSlot:opening.slot,throughSlot:closing.slot,asOf,observations});
 check(scenario.beforeHypotheticalLaunch.claims===0&&observations.every(o=>o.time>=proposal.launchAt),'Separate historical and hypothetical launch windows');
 const versions=scenario.versions.map(x=>x.policy),sourceWallet=proposal.treasury;
 let policyIndex=0,native=openingNative,inventory=openingInventory,gross=0n,claimFees=0n,growth=0n,rewards=0n,liquidity=0n,acquisition=0n,delivery=0n,rewardPrincipal=0n,rewardFees=0n,external=0n,excludedDebits=0n,bought=0n,delivered=0n,linked=0n,unlinked=0n,growthGap=0n,rewardGap=0n,inventoryGap=0n,nativeGap=0n;
 const recipients=new Set();let acquisitionCount=0,deliveryCount=0,rewardCount=0;
 for(const o of observations){
  const [bn,bi]=balance(o.balanceEvidence?.before),[an,ai]=balance(o.balanceEvidence?.after);
  check(bn===native&&bi===inventory&&o.transactionsSent===0&&(!Object.hasOwn(o,'spendableLamports')||o.spendableLamports==='0')&&(!Object.hasOwn(o,'spendableTokenAmount')||o.spendableTokenAmount==='0'),'Observation balance continuity or authority mismatch');
  const dt=an-bn,di=ai-bi,fee=amount(o.transactionFeeLamports);check(fee>0n,'Required network fee');
  if(o.kind==='self-paid-claim'){
   const n=amount(o.observedFeeLamports);check(dt===n-fee&&di===0n,'Claim balance mismatch');
   while(policyIndex+1<versions.length&&versions[policyIndex+1].effectiveAt<=o.time)policyIndex++;
   const p=splitPolicyFee(str(n),versions[policyIndex]);
   gross+=n;claimFees+=fee;growth+=amount(p.airdrop);rewards+=amount(p.reward);liquidity+=amount(p.liquidity);
  }else if(o.kind==='treasury-buyback'){
   const n=amount(o.tokenCredit),cost=amount(o.swapInputLamports)+fee+amount(o.baseAccountFundingLamports);
   check(n>0n&&amount(o.swapInputLamports)>0n&&o.wallet===sourceWallet&&o.sponsorFundingLamports==='0'&&dt===-cost&&di===n,'Acquisition scope or debit mismatch');
   acquisition+=cost;bought+=n;linked+=n;acquisitionCount++;
  }else if(o.kind==='expected-delivery'){
   const n=amount(o.deliveredTokenAtomic),rent=amount(o.rentLamports);
   check(Array.isArray(o.recipients)&&o.recipients.length>0&&o.recipients.length<=5000&&n===10000000n*BigInt(o.recipients.length)&&dt===-fee-rent&&di===-n,'Delivery amount mismatch');
   for(const p of o.recipients){check(typeof p.wallet==='string'&&p.wallet.length>0&&!recipients.has(p.wallet),'Repeated observed delivery');recipients.add(p.wallet)}
   unlinked+=max0(n-linked);linked=max0(linked-n);delivered+=n;delivery+=fee+rent;deliveryCount++;
  }else if(o.kind==='expected-reward'){
   const n=amount(o.paidLamports),wallets=new Set();
   check(n>0n&&dt===-n-fee&&di===0n&&Array.isArray(o.payments)&&o.payments.length>0&&o.payments.length<=5000,'Reward debit mismatch');
   let total=0n;for(const p of o.payments){check(typeof p.wallet==='string'&&p.wallet.length>0&&!wallets.has(p.wallet)&&amount(p.lamports)>0n,'Duplicate or invalid reward recipient');wallets.add(p.wallet);total+=amount(p.lamports)}
   check(total===n,'Reward principal mismatch');rewardPrincipal+=n;rewardFees+=fee;rewardCount++;
  }else if(o.kind==='fixed-external-custody-proof'){
   check(dt===amount(o.observedExternalCreditLamports)&&dt>0n&&di===0n,'Custody credit mismatch');external+=dt;
  }else{
   check(['self-funded-buy','sponsored-buy'].includes(o.kind)&&o.wallet!==sourceWallet&&di===0n&&dt<=0n,'Unsupported non-protocol custody delta');excludedDebits-=dt;
  }
  native=an;inventory=ai;
  growthGap=max(growthGap,max0(claimFees+acquisition+delivery-growth));
  rewardGap=max(rewardGap,max0(rewardPrincipal-rewards));
  inventoryGap=max(inventoryGap,max0(delivered-bought));
  // Native custody reference protects all unspent reward principal and
  // liquidity. Opening/external credit cannot cure separate pot shortfalls.
  nativeGap=max(nativeGap,max0(max0(rewards-rewardPrincipal)+liquidity-native));
 }
 check(native===closingNative&&inventory===closingInventory&&native===openingNative+gross-claimFees-acquisition-delivery-rewardPrincipal-rewardFees+external-excludedDebits&&inventory===openingInventory+bought-delivered&&linked<=inventory,'Paired closing conservation mismatch');
 const l=scenario.hypotheticalLaunchAllocation;
 check(l.gross===str(gross)&&l.fee===str(claimFees)&&l.airdrop===str(growth)&&l.reward===str(rewards)&&l.liquidity===str(liquidity),'Versioned allocation comparison mismatch');
 return {...safety,scenarioDigest:scenario.scenarioDigest,openingSlot:opening.slot,throughSlot:closing.slot,asOf,observations:observations.length,versions:scenario.versions.map(v=>({version:v.policy.version,amounts:v.amounts})),grossClaimLamports:str(gross),claimNetworkFeesLamports:str(claimFees),growthAllocatedLamports:str(growth),rewardAllocatedLamports:str(rewards),protectedLiquidityLamports:str(liquidity),observedAcquisitionCostLamports:str(acquisition),observedDeliveryCostLamports:str(delivery),rewardPrincipalPaidLamports:str(rewardPrincipal),separateRewardFeeFundingRequiredLamports:str(rewardFees),excludedCustodyCreditsLamports:str(external),excludedNonProtocolDebitsLamports:str(excludedDebits),growthAccountingResidualLamports:str(growth-claimFees-acquisition-delivery),rewardAccountingResidualLamports:str(rewards-rewardPrincipal),maximumGrowthShortfallLamports:str(growthGap),maximumRewardShortfallLamports:str(rewardGap),maximumNativeProtectionShortfallLamports:str(nativeGap),maximumInventoryShortfallRaw:str(inventoryGap),unlinkedDeliveryRaw:str(unlinked),observedAcquiredRaw:str(bought),observedDeliveredRaw:str(delivered),remainingLinkedAcquiredRaw:str(linked),acquisitionCount,deliveryCount,rewardCount,uniqueObservedRecipients:recipients.size};
}

// Two exact private durable journal readbacks; supplied pins must be retained
// separately. A match is lineage consistency, not independent RPC attestation.
export async function reviewPairedLaunchObservationBudget(input){
 const proposal=structuredClone(input.proposal),expectedDigest=input.expectedDigest,pin=structuredClone(input.expectedPair);
 check(keys(pin,['mixedChecksum','holderChecksum','watermark','asOf'])&&hex(pin.mixedChecksum)&&hex(pin.holderChecksum)&&nat(pin.watermark)&&nat(pin.asOf),'Independent paired budget pins required');
 const read=async()=>{
  const r=await readAlignedObservationEvidence(input),{mixed,holder,report}=r;
  check(mixed.checksum===pin.mixedChecksum&&holder.checksum===pin.holderChecksum&&report.watermark===pin.watermark&&report.asOf===pin.asOf,'Paired budget checkpoint mismatch');
  check(report.signedMessageReviewMode===true&&mixed.config.requireSignedMessages===true&&holder.config.requireSignedMessages===true,'Strict signed-message review required');
  check(proposal.campaign===mixed.config.campaign&&proposal.mint===holder.config.mint&&proposal.treasury===holder.config.treasury&&JSON.stringify([...proposal.pools].sort())===JSON.stringify(mixed.config.claimScopes.map(s=>s.pool).sort()),'Paired budget scenario scope mismatch');
  return r;
 };
 const {mixed,report}=await read(),result=compareLaunchObservationBudget({network:input.network,mode:input.mode,proposal,expectedDigest,opening:mixed.config.opening,closing:mixed.checkpoint,asOf:pin.asOf,observations:mixed.observations});
 const totals=report.observedTotals;
 check(result.grossClaimLamports===totals.grossClaimLamports&&result.claimNetworkFeesLamports===totals.claimNetworkFeesLamports&&result.rewardPrincipalPaidLamports===totals.rewardPaidLamports&&result.separateRewardFeeFundingRequiredLamports===totals.rewardNetworkFeesLamports&&result.observedDeliveredRaw===totals.deliveredAtomic&&result.excludedCustodyCreditsLamports===(totals.externalCustodyCreditLamports??'0')&&result.observedDeliveryCostLamports===str(amount(totals.deliveryNetworkFeesLamports)+amount(totals.deliveryRentLamports)),'Paired observed totals mismatch');
 await read();return {...result,mixedChecksum:pin.mixedChecksum,holderChecksum:pin.holderChecksum,signedMessageReviewMode:true};
}
