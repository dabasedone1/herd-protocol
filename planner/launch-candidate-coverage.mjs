// A launch comparison can only NARROW existing private accounting coverage.
// No new recipient, payment, quote, reservation release or spending authority.
import {createHash} from 'node:crypto';
import {validateLaunchBudgetWitness,readLaunchBudgetProgress} from './launch-budget-progress.mjs';
const check=(ok,m)=>{if(!ok)throw Error(m)};
const hex=x=>typeof x==='string'&&/^[a-f0-9]{64}$/.test(x);
const nat=n=>Number.isSafeInteger(n)&&n>=0;
const keys=(x,ks)=>x&&typeof x==='object'&&!Array.isArray(x)&&Object.keys(x).length===ks.length&&ks.every(k=>Object.hasOwn(x,k));
const ordered=x=>Array.isArray(x)?x.map(ordered):x&&typeof x==='object'?Object.fromEntries(Object.keys(x).sort().map(k=>[k,ordered(x[k])])):x;
const hash=x=>createHash('sha256').update(JSON.stringify(ordered(x))).digest('hex');
const amount=x=>{check(typeof x==='string'&&/^(0|[1-9][0-9]{0,19})$/.test(x)&&BigInt(x)<2n**64n,'Invalid exact launch candidate amount');return BigInt(x)};
const signed=x=>{check(typeof x==='string'&&/^(0|-?[1-9][0-9]{0,19})$/.test(x)&&BigInt(x)>-(2n**64n)&&BigInt(x)<2n**64n,'Invalid exact launch accounting residual');return BigInt(x)};
const min=(...v)=>v.reduce((a,b)=>a<b?a:b);
const max0=n=>n>0n?n:0n;
const safety={eligibleRecipients:0,spendableLamports:'0',spendableTokenAmount:'0',reservationReleaseAuthorized:false,retryAuthorized:false,transactionsSent:0};
function isSafe(r){return r?.network==='devnet'&&r.mode==='read-only'&&r.spendableLamports==='0'&&r.spendableTokenAmount==='0'&&r.eligibleRecipients===0&&r.transactionsSent===0}
export async function readLaunchCandidateGuard({guard,paired,expectedPair}){
 check(keys(guard,['directory','proposal','expectedScenarioDigest','expectedCurrentDigest'])&&typeof guard.directory==='string'&&guard.directory.length>0&&hex(guard.expectedScenarioDigest)&&hex(guard.expectedCurrentDigest),'Independent launch candidate progress pins required');
 check(paired?.network==='devnet'&&paired.mode==='read-only'&&expectedPair&&hex(expectedPair.mixedChecksum)&&hex(expectedPair.holderChecksum)&&nat(expectedPair.watermark)&&nat(expectedPair.asOf),'Independent paired reservation checkpoint required for launch guard');
 const reviewInput={...paired,proposal:guard.proposal,expectedDigest:guard.expectedScenarioDigest,expectedPair};
 return readLaunchBudgetProgress(guard.directory,{reviewInput,expectedCurrentDigest:guard.expectedCurrentDigest});
}
export function capLaunchCandidateCoverage({funding,progress,expectedCurrentDigest}){
 check(isSafe(funding)&&funding.status==='aligned-acquisition-observations-not-authorization'&&funding.candidateCheckpointVerified===true&&funding.reservationCheckpointVerified===true&&nat(funding.observationTokenCeiling)&&funding.observationTokenCeiling<=5000,'Pinned candidate funding and retained reservations required');
 const {review:r,witness:w}=progress??{};
 validateLaunchBudgetWitness(w,expectedCurrentDigest);
 check(isSafe(r)&&r.status==='hypothetical-launch-budget-observations-only'&&r.publicFeedEligible===false&&r.actualAllocationVerified===false&&r.fundingProvenanceVerified===false&&r.reservationReleaseAuthorized===false&&r.retryAuthorized===false&&r.scenarioDigest===w.scenarioDigest&&hash(r)===w.reviewDigest,'Launch budget review differs from witness');
 check(funding.watermark===w.pair.watermark&&funding.asOf===w.pair.asOf&&funding.mixedChecksum===w.pair.mixedChecksum&&funding.holderChecksum===w.pair.holderChecksum&&r.throughSlot===w.pair.watermark&&r.asOf===w.pair.asOf,'Launch budget and candidate funding checkpoint mismatch');
 const remaining=amount(funding.remainingAccountingLamports),existingInventory=amount(funding.remainingObservedAcquiredRaw);
 const growth=signed(r.growthAccountingResidualLamports),reward=signed(r.rewardAccountingResidualLamports),liquidity=amount(r.protectedLiquidityLamports);
 const treasury=amount(funding.observedTreasuryLamports),closingInventory=amount(funding.closingInventoryRaw),linked=amount(r.remainingLinkedAcquiredRaw);
 const retained=amount(funding.retainedDeliveryCeilingLamports)+amount(funding.retainedAcquisitionCeilingLamports??'0');
 const retainedRaw=amount(funding.retainedInventoryCeilingRaw);
 const reasons=[];
 if(['maximumGrowthShortfallLamports','maximumRewardShortfallLamports','maximumNativeProtectionShortfallLamports','maximumInventoryShortfallRaw','unlinkedDeliveryRaw'].some(k=>amount(r[k])>0n))reasons.push('prior-launch-accounting-shortfall');
 if(reward<0n||growth<0n)reasons.push('negative-launch-accounting-residual');
 if(amount(r.separateRewardFeeFundingRequiredLamports)>0n)reasons.push('separate-reward-fee-funding-unverified');
 if(funding.interimFundingGap||funding.historicalRewardReferenceGap||funding.missingDeliveryExclusions||funding.observedDeliveryIndexRepeats||funding.observedRepeatDeliveries||funding.unresolvedReservationCount||funding.combinedAcquisitionReview)reasons.push('existing-coverage-retained');
 // Recorded retained ceilings are held conservatively even if a prior cap
 // already deducted them. This comparison intentionally cannot release them.
 const cash=min(remaining,max0(growth-retained),max0(treasury-max0(reward)-liquidity-retained));
 const inventory=min(existingInventory,max0(linked-retainedRaw),closingInventory);
 if(cash===0n||inventory<10000000n||funding.observationTokenCeiling===0)reasons.push('no-remaining-accounting-coverage');
 const blocked=reasons.length>0,count=blocked?0:Number(min(BigInt(funding.observationTokenCeiling),inventory/10000000n));
 return {...funding,launchBudgetProgressVerified:true,launchBudgetProgressDigest:w.digest,launchBudgetScenarioDigest:w.scenarioDigest,launchBudgetBlockReasons:reasons,remainingAccountingLamports:blocked?'0':String(cash),remainingObservedAcquiredRaw:blocked?'0':String(inventory),observationTokenCeiling:count,...safety};
}
