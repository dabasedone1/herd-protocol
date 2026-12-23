// Read-only claim-receipt allocation scenario. Never changes a live policy,
// historical receipt classification, payment reservation, or spendable balance.
import {createHash} from 'node:crypto';
import {launchFeePolicy,baselineFeePolicy,scheduleFeePolicy,splitPolicyFee} from './fee-policy.mjs';
import {readAlignedObservationEvidence} from './aligned-observation-review.mjs';
import {TESTNET} from '../analytics.mjs';
const I=900000;
const check=(ok,m)=>{if(!ok)throw Error(m)};
const nat=n=>Number.isSafeInteger(n)&&n>=0;
const aligned=n=>nat(n)&&n%I===0;
const hex=x=>typeof x==='string'&&/^[0-9a-f]{64}$/.test(x);
const keys=(x,k)=>x&&typeof x==='object'&&!Array.isArray(x)&&Object.keys(x).length===k.length&&k.every(y=>Object.hasOwn(x,y));
const ordered=x=>Array.isArray(x)?x.map(ordered):x&&typeof x==='object'?Object.fromEntries(Object.keys(x).sort().map(k=>[k,ordered(x[k])])):x;
const hash=x=>createHash('sha256').update(JSON.stringify(ordered(x))).digest('hex');
const amount=x=>{check(typeof x==='string'&&/^(0|[1-9][0-9]{0,19})$/.test(x)&&BigInt(x)<2n**64n,'Invalid exact claim amount');return BigInt(x)};
const allocationKeys=['airdrop','reward','liquidity','reserve'];
function prepare(p){
 check(keys(p,['network','mode','campaign','mint','treasury','pools','launchAt','announcements'])&&p.network==='devnet'&&p.mode==='hypothetical-claim-time'&&typeof p.campaign==='string'&&/^[A-Za-z0-9_-]{1,100}$/.test(p.campaign)&&p.mint===TESTNET.mint&&p.treasury===TESTNET.treasury&&Array.isArray(p.pools)&&p.pools.length===2&&new Set(p.pools).size===2&&p.pools.includes(TESTNET.dbc)&&p.pools.includes(TESTNET.damm)&&aligned(p.launchAt)&&Array.isArray(p.announcements)&&p.announcements.length<=128,'Explicit scoped devnet scenario required');
 let schedule=[launchFeePolicy(p.launchAt)],previous=p.launchAt;
 for(const a of p.announcements){
  check(keys(a,['announcedAt','policy'])&&aligned(a.announcedAt)&&a.announcedAt>=previous,'Invalid scenario announcement chronology');
  schedule=scheduleFeePolicy(schedule,a.policy,a.announcedAt);previous=a.announcedAt;
 }
 return {manifest:{...p,pools:[...p.pools].sort(),announcements:p.announcements.map((a,i)=>({announcedAt:a.announcedAt,policy:schedule[i+1]}))},schedule};
}
export function claimAllocationScenarioDigest(proposal){return hash(prepare(structuredClone(proposal)).manifest)}
const empty=()=>({claims:0,gross:0n,fee:0n,net:0n,...Object.fromEntries(allocationKeys.map(k=>[k,0n]))});
function add(b,n,fee,split){
 b.claims++;b.gross+=n;b.fee+=fee;b.net+=n-fee;
 for(const k of allocationKeys)b[k]+=amount(split[k]);
 check(allocationKeys.reduce((sum,k)=>sum+b[k],0n)===b.gross&&b.gross===b.net+b.fee,'Allocation or net claim conservation mismatch');
}
const strings=b=>Object.fromEntries(Object.entries(b).map(([k,v])=>[k,typeof v==='bigint'?String(v):v]));
// Compare observed receipts using claim recognition timestamps, NOT the time
// underlying trading fees accrued. Historical actual ledger stays unchanged.
export function compareClaimAllocationScenario({proposal,expectedDigest,observations,openingSlot,throughSlot,asOf}){
 const {manifest,schedule}=prepare(structuredClone(proposal));
 check(hex(expectedDigest)&&hash(manifest)===expectedDigest&&nat(openingSlot)&&nat(throughSlot)&&throughSlot>openingSlot&&nat(asOf)&&Array.isArray(observations)&&observations.length<=10000,'Pinned scenario and bounded observation window required');
 const historical=empty(),preActivation=empty(),launch=empty(),versions=schedule.map(p=>({policy:p,amounts:empty()})),seen=new Set(),claims=[];
 let slot=openingSlot,order=-1,time=-1,index=0;
 for(const row of observations){
  check(typeof row.signature==='string'&&row.signature.length>0&&!seen.has(row.signature)&&nat(row.slot)&&row.slot>openingSlot&&row.slot<=throughSlot&&nat(row.order)&&nat(row.time)&&row.time<=asOf&&row.time>=time&&(row.slot>slot||row.slot===slot&&row.order>order)&&row.transactionsSent===0,'Invalid ordered scenario observation');
  seen.add(row.signature);slot=row.slot;order=row.order;time=row.time;
  if(row.kind!=='self-paid-claim'){
   check(['treasury-buyback','expected-delivery','expected-reward','fixed-external-custody-proof','self-funded-buy','sponsored-buy'].includes(row.kind),'Unsupported scenario observation');continue;
  }
  const gross=amount(row.observedFeeLamports),fee=amount(row.transactionFeeLamports);
  check(gross>0n&&fee>0n&&gross>=fee&&amount(row.observedNetTreasuryIncreaseLamports)===gross-fee&&hex(row.receiptDigest),'Invalid observed claim conservation or receipt digest');
  const old=splitPolicyFee(String(gross),baselineFeePolicy(0));add(historical,gross,fee,old);
  if(row.time<manifest.launchAt){add(preActivation,gross,fee,old);claims.push([row.signature,row.receiptDigest,0,old]);continue}
  while(index+1<schedule.length&&schedule[index+1].effectiveAt<=row.time)index++;
  const p=schedule[index],split=splitPolicyFee(String(gross),p);
  add(launch,gross,fee,split);add(versions[index].amounts,gross,fee,split);
  claims.push([row.signature,row.receiptDigest,p.version,split]);
 }
 check(historical.gross===preActivation.gross+launch.gross&&historical.fee===preActivation.fee+launch.fee,'Scenario claim partition mismatch');
 return {network:'devnet',mode:'hypothetical-claim-time',status:'private-allocation-comparison-not-budget',scenarioDigest:expectedDigest,observationDigest:hash(claims),openingSlot,throughSlot,asOf,
  historicalPerClaimReference:strings(historical),beforeHypotheticalLaunch:strings(preActivation),hypotheticalLaunchAllocation:strings(launch),versions:versions.map(v=>({policy:v.policy,amounts:strings(v.amounts)})),
  underlyingFeeAccrualTimeVerified:false,actualAllocationVerified:false,policyChangeAuthorized:false,rawReceiptSourceAuthenticated:false,completeHistoryVerified:false,publicFeedEligible:false,eligibleRecipients:0,spendableLamports:'0',transactionsSent:0};
}
// Prospective comparison only. Keep the 144 bp reward principal and any
// liquidity allocation separate from growth. Launch has no dedicated fee
// reserve; do not silently fund reward fees from either bucket. Charge claim
// network fees against growth for this conservative reference and explicitly
// report any uncovered fee, even when the aggregate balance would suffice.
export function compareLaunchReservationCeilings({allocation,ceilings}){
 check(allocation&&ceilings&&nat(allocation.claims)&&keys(ceilings,['acquisitionLamports','protectedDeliveryLamports','rewardPrincipalLamports','rewardFeeLamports']),'Explicit launch allocation and held ceilings required');
 const {gross,fee,net,airdrop,reward,liquidity,reserve}=Object.fromEntries(['gross','fee','net','airdrop','reward','liquidity','reserve'].map(k=>[k,amount(allocation[k])]));
 check(gross===fee+net&&gross===airdrop+reward+liquidity&&reserve===0n,'Invalid launch allocation conservation');
 const acquisition=amount(ceilings.acquisitionLamports),delivery=amount(ceilings.protectedDeliveryLamports),principal=amount(ceilings.rewardPrincipalLamports),rewardFee=amount(ceilings.rewardFeeLamports);
 const growth=acquisition+delivery,total=growth+principal+rewardFee;
 const max0=n=>n>0n?n:0n;
 const growthAvailable=max0(airdrop-fee),claimFeeGap=max0(fee-airdrop),growthGap=max0(growth-growthAvailable),principalGap=max0(principal-reward),feeGap=rewardFee;
 const netGap=max0(total+liquidity-net);
 return {network:'devnet',mode:'hypothetical-claim-time',status:'launch-ceilings-comparison-not-authorization',claimCount:allocation.claims,
  launchGrossLamports:String(gross),launchNetLamports:String(net),claimFeeLamports:String(fee),launchGrowthLamports:String(airdrop),growthAfterClaimFeesLamports:String(growthAvailable),launchRewardLamports:String(reward),protectedLiquidityLamports:String(liquidity),
  retainedGrowthCeilingLamports:String(growth),retainedRewardPrincipalLamports:String(principal),retainedRewardFeeLamports:String(rewardFee),retainedTotalNativeLamports:String(total),
  growthShortfallLamports:String(growthGap),claimFeeShortfallLamports:String(claimFeeGap),rewardPrincipalShortfallLamports:String(principalGap),separateRewardFeeFundingRequiredLamports:String(feeGap),netCustodyReferenceShortfallLamports:String(netGap),
  allReferenceCeilingsCovered:growthGap===0n&&claimFeeGap===0n&&principalGap===0n&&feeGap===0n&&netGap===0n,feeFundingSourceVerified:false,actualAllocationVerified:false,policyChangeAuthorized:false,reservationReleaseAuthorized:false,eligibleRecipients:0,spendableLamports:'0',transactionsSent:0};
}

export async function reviewPairedClaimAllocationScenario(input){
 const proposal=structuredClone(input.proposal),expectedPair=structuredClone(input.expectedPair),expectedDigest=input.expectedDigest;
 check(keys(expectedPair,['mixedChecksum','holderChecksum','watermark','asOf'])&&hex(expectedPair.mixedChecksum)&&hex(expectedPair.holderChecksum)&&nat(expectedPair.watermark)&&nat(expectedPair.asOf),'Independent paired observation checkpoint required');
 const read=async()=>{
  const r=await readAlignedObservationEvidence(input),{mixed,holder,report}=r;
  check(mixed.checksum===expectedPair.mixedChecksum&&holder.checksum===expectedPair.holderChecksum&&report.watermark===expectedPair.watermark&&report.asOf===expectedPair.asOf,'Independent paired scenario checkpoint mismatch');
  check(proposal.campaign===mixed.config.campaign&&proposal.mint===holder.config.mint&&proposal.treasury===holder.config.treasury&&hash([...proposal.pools].sort())===hash(mixed.config.claimScopes.map(s=>s.pool).sort()),'Scenario and paired scope mismatch');
  return r;
 };
 const {mixed,report}=await read(),result=compareClaimAllocationScenario({proposal,expectedDigest,observations:mixed.observations,openingSlot:mixed.config.opening.slot,throughSlot:report.watermark,asOf:report.asOf});
 check(result.historicalPerClaimReference.gross===report.observedTotals.grossClaimLamports&&result.historicalPerClaimReference.fee===report.observedTotals.claimNetworkFeesLamports,'Paired claim totals disagree with scenario');
 await read();
 return {...result,mixedChecksum:expectedPair.mixedChecksum,holderChecksum:expectedPair.holderChecksum,actualObservedRewardPaidLamports:report.observedTotals.rewardPaidLamports};
}
