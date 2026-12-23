// Generic unsigned devnet observation arithmetic. No receipt files, RPC, custody or spending authority.
import {baselineFeePolicy,launchFeePolicy,splitPolicyFee} from './fee-policy.mjs';
const check=(ok,msg)=>{if(!ok)throw Error(msg)};
const nat=x=>Number.isSafeInteger(x)&&x>=0;
const amount=x=>{check(typeof x==='string'&&/^(0|[1-9][0-9]{0,19})$/.test(x)&&BigInt(x)<2n**64n,'Invalid exact settlement amount');return BigInt(x)};
const str=x=>String(x);
const max0=x=>x>0n?x:0n;
const baseKeys=['after','before','fee','id','kind','principal','slot','time'];
function checkObservationShape(o){
 check(o&&typeof o==='object'&&(Object.getPrototypeOf(o)===Object.prototype||Object.getPrototypeOf(o)===null),'Invalid settlement observation');
 const extras=o.kind==='delivery'?['recipientId','tokenRaw']:o.kind==='buyback'?['tokenRaw']:[];
 const allowed=[...baseKeys,...extras].sort();
 check(Reflect.ownKeys(o).length===allowed.length&&allowed.every(k=>Object.hasOwn(o,k)&&Object.getOwnPropertyDescriptor(o,k)?.enumerable&&Object.hasOwn(Object.getOwnPropertyDescriptor(o,k),'value')),'Unexpected observation fields');
}

// Explicit observation accounting, not a source of verified receipts. All
// categories have an exact native delta. Excluded testing debits and opening
// custody NEVER create any fee allocation or acquired inventory.
export function reviewObservedSettlementBudget({network,mode,observations}){
 check(network==='devnet'&&mode==='read-only'&&Array.isArray(observations)&&observations.length>0&&observations.length<=10000,'Bounded devnet observation review required');
 const seen=new Set(),delivered=new Set(),rounds=[];
 let slot=-1,time=-1,opening=null,closing=null,gross=0n,claimFees=0n,buySpent=0n,deliverySpent=0n,paid=0n,rewardFees=0n,testSpent=0n,inventory=0n,acquired=0n,deliveredRaw=0n,pending=0n,pendingClaims=0;
 let histGrowth=0n,histReward=0n,histReserve=0n,launchGrowth=0n,launchReward=0n,aggregateGrowth=0n,aggregateReserve=0n;
 let cohortGrowth=0n,cohortReserve=0n;
 let grossGrowth=0n,grossReward=0n,grossReserve=0n,launchGrowthAllocated=0n,launchRewardAllocated=0n;
 let aggregateGrowthGap=0n,aggregateReserveGap=0n;
 let growthGap=0n,inventoryGap=0n,rewardGap=0n,reserveGap=0n,launchGrowthGap=0n,launchRewardGap=0n;
 let claims=0,buys=0,drops=0,payouts=0,excluded=0;
 const update=(old,n)=>old>max0(-n)?old:max0(-n);
 for(const o of observations){
  checkObservationShape(o);
  check(typeof o?.id==='string'&&o.id.length>0&&o.id.length<=128&&!seen.has(o.id)&&nat(o.slot)&&o.slot>slot&&nat(o.time)&&o.time>=time,'Duplicate or unordered settlement observation');
  seen.add(o.id);slot=o.slot;time=o.time;
  const before=amount(o.before),after=amount(o.after),fee=amount(o.fee),principal=amount(o.principal);
  check(fee>0n&&(closing===null||before===closing),'Known treasury snapshots discontinuous');
  if(opening===null)opening=before;closing=after;
  const debit=before-after;
  if(o.kind==='claim'){
   check(principal>0n&&principal>=fee&&debit===fee-principal,'Claim delta mismatch');claims++;pendingClaims++;pending+=principal;gross+=principal;claimFees+=fee;
   const h=splitPolicyFee(str(principal),baselineFeePolicy(0)),l=splitPolicyFee(str(principal),launchFeePolicy(0));
   const a=amount(h.airdrop),r=amount(h.reward),s=amount(h.reserve),la=amount(l.airdrop),lr=amount(l.reward);
   cohortGrowth+=a;cohortReserve+=s;grossGrowth+=a;grossReward+=r;grossReserve+=s;histGrowth+=a;histReward+=r;histReserve+=s-fee;
   launchGrowthAllocated+=la;launchRewardAllocated+=lr;launchGrowth+=la-fee;launchReward+=lr;
  }else if(o.kind==='buyback'){
   const credit=amount(o.tokenRaw);check(principal>0n&&credit>0n&&debit===principal+fee,'Buyback debit or token credit mismatch');
   buys++;buySpent+=debit;histGrowth-=debit;launchGrowth-=debit;inventory+=credit;acquired+=credit;
  }else if(o.kind==='delivery'){
   const tokens=amount(o.tokenRaw);check(tokens===10000000n&&typeof o.recipientId==='string'&&o.recipientId.length>0&&o.recipientId.length<=128&&!delivered.has(o.recipientId)&&debit===principal+fee,'Duplicate or invalid exact delivery');
   delivered.add(o.recipientId);drops++;deliverySpent+=debit;histGrowth-=debit;launchGrowth-=debit;inventory-=tokens;deliveredRaw+=tokens;
  }else if(o.kind==='reward'){
   check(principal>0n&&debit===principal+fee&&pendingClaims>0,'Reward delta or preceding claims missing');
   const h=splitPolicyFee(str(pending),baselineFeePolicy(0));
   check(amount(h.reward)===principal,'Historical aggregate reward mismatch');
   aggregateGrowth+=amount(h.airdrop);aggregateReserve+=amount(h.reserve);
   payouts++;paid+=principal;rewardFees+=fee;histReward-=principal;histReserve-=fee;launchReward-=principal;
   rounds.push({claims:pendingClaims,grossClaimLamports:str(pending),historicalAggregateRewardLamports:str(principal),aggregateGrowthRoundingDifferenceLamports:str(amount(h.airdrop)-cohortGrowth),aggregateReserveRoundingDifferenceLamports:str(amount(h.reserve)-cohortReserve),throughSlot:slot});
   cohortGrowth=0n;cohortReserve=0n;
   pending=0n;pendingClaims=0;
  }else{
   check(o.kind==='excluded-test-debit'&&principal===debit&&debit>=fee,'Unclassified custody delta cannot fund settlement');excluded++;testSpent+=debit;
  }
  const open=splitPolicyFee(str(pending),baselineFeePolicy(0));
  aggregateGrowthGap=update(aggregateGrowthGap,aggregateGrowth+amount(open.airdrop)-buySpent-deliverySpent);
  aggregateReserveGap=update(aggregateReserveGap,aggregateReserve+amount(open.reserve)-claimFees-rewardFees);
  growthGap=update(growthGap,histGrowth);rewardGap=update(rewardGap,histReward);reserveGap=update(reserveGap,histReserve);inventoryGap=update(inventoryGap,inventory);
  launchGrowthGap=update(launchGrowthGap,launchGrowth);launchRewardGap=update(launchRewardGap,launchReward);
 }
 check(pending===0n&&payouts>0,'Unclosed historical fee cohort');
 check(opening+gross-claimFees-buySpent-deliverySpent-paid-rewardFees-testSpent===closing,'Treasury bridge mismatch');
 return {network,mode,status:'known-settlement-observation-accounting-only',knownReceipts:seen.size,claims,buybacks:buys,deliveries:drops,rewardBatches:payouts,excludedTestDebits:excluded,rounds,openingTreasuryLamports:str(opening),closingTreasuryLamports:str(closing),grossClaimLamports:str(gross),claimNetworkFeesLamports:str(claimFees),observedBuybackDebitLamports:str(buySpent),observedDeliveryDebitLamports:str(deliverySpent),observedRewardPrincipalLamports:str(paid),observedRewardFeeLamports:str(rewardFees),excludedTestDebitsLamports:str(testSpent),
  historicalAggregate:{growthAllocatedLamports:str(aggregateGrowth),growthAccountingResidualLamports:str(aggregateGrowth-buySpent-deliverySpent),rewardAllocatedLamports:str(paid),reserveAccountingResidualLamports:str(aggregateReserve-claimFees-rewardFees),maximumObservedGrowthShortfallLamports:str(aggregateGrowthGap),maximumObservedReserveShortfallLamports:str(aggregateReserveGap)},
  historicalPerClaim:{growthAllocatedLamports:str(grossGrowth),rewardAllocatedLamports:str(grossReward),reserveAllocatedLamports:str(grossReserve),growthAccountingResidualLamports:str(histGrowth),rewardAccountingResidualLamports:str(histReward),reserveAccountingResidualLamports:str(histReserve),maximumObservedGrowthShortfallLamports:str(growthGap),maximumObservedRewardShortfallLamports:str(rewardGap),maximumObservedReserveShortfallLamports:str(reserveGap)},
  hypotheticalLaunchPerClaim:{growthAllocatedLamports:str(launchGrowthAllocated),rewardAllocatedLamports:str(launchRewardAllocated),growthAfterClaimAndDeliveryCostsLamports:str(launchGrowth),rewardAfterObservedPaymentsLamports:str(launchReward),separateRewardFeeFundingRequiredLamports:str(rewardFees),maximumObservedGrowthShortfallLamports:str(launchGrowthGap),maximumObservedRewardShortfallLamports:str(launchRewardGap)},
  acquiredProtocolTokenRaw:str(acquired),deliveredTokenRaw:str(deliveredRaw),accountingAcquiredInventoryResidualRaw:str(inventory),maximumObservedInventoryShortfallRaw:str(inventoryGap),
  fundingProvenanceVerified:false,inventoryAttributionVerified:false,completeHistoryVerified:false,rawReceiptSourceAuthenticated:false,finalityIndependentlyVerified:false,eligibleRecipients:0,spendableLamports:'0',spendableTokenAmount:'0',reservationReleaseAuthorized:false,retryAuthorized:false,transactionsSent:0};
}

