// Count-only devnet feasibility review. No quote, signing, intent, or settlement.
import {reviewReservedPacketCoverage} from './reserved-packet-coverage.mjs';
import {TESTNET} from '../analytics.mjs';
import {reviewAlignedCandidateFunding} from './candidate-funding-review.mjs';
import {observeImportedCandidates,readImportedCandidateSelectionDigest} from './candidate-inventory.mjs';
const check=(ok,m)=>{if(!ok)throw Error(m)};
const nat=n=>Number.isSafeInteger(n)&&n>=0;
const exact=x=>{check(typeof x==='string'&&/^(0|[1-9][0-9]{0,19})$/.test(x)&&BigInt(x)<2n**64n,'Invalid observation amount');return BigInt(x)};
const min=(...ns)=>ns.reduce((a,b)=>a<b?a:b);
const SYSTEM='11111111111111111111111111111111',TOKEN='TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA';
const safe={network:'devnet',mode:'read-only',eligibleRecipients:0,transactionsSent:0,spendableLamports:'0',spendableTokenAmount:'0',fundingProvenanceVerified:false,completeHistoryVerified:false,feeQuoteVerified:false,paymentAuthorized:false};
const maxAge=300000;
const validFunding=f=>f?.network==='devnet'&&f.mode==='read-only'&&f.status==='aligned-acquisition-observations-not-authorization'&&nat(f.observationTokenCeiling)&&f.observationTokenCeiling<=5000&&f.eligibleRecipients===0&&f.transactionsSent===0&&f.spendableLamports==='0'&&f.spendableTokenAmount==='0';
// Pure arithmetic over observed (not spendable) amounts. Charge every wallet
// the full current token-account rent plus an explicit assumed fee ceiling,
// even when a cheaper packet might fit. No shortfall purchase is contemplated.
export function compareCandidateDeliveryCoverage({funding,observedNoAccountCount,rentLamports,assumedFeePerWalletLamports,treasuryLamports,inventoryRaw}){
 check(validFunding(funding)&&nat(observedNoAccountCount)&&observedNoAccountCount<=5000&&nat(rentLamports)&&rentLamports>0,'Invalid bounded delivery observation');
 const fee=exact(assumedFeePerWalletLamports);check(fee>0n,'Positive assumed fee ceiling required');
 const treasury=exact(treasuryLamports),inventory=exact(inventoryRaw),budget=exact(funding.remainingAccountingLamports),acquired=exact(funding.remainingObservedAcquiredRaw);
 check(treasury===exact(funding.observedTreasuryLamports)&&inventory===exact(funding.closingInventoryRaw),'Scoped treasury/inventory drift; refresh paired journals');
 const cost=BigInt(rentLamports)+fee,reserveBudget=min(budget,treasury);
 const count=funding.interimFundingGap||funding.missingDeliveryExclusions||funding.observedDeliveryIndexRepeats||funding.observedRepeatDeliveries?0n:min(BigInt(observedNoAccountCount),BigInt(funding.observationTokenCeiling),inventory/10000000n,acquired/10000000n,reserveBudget/cost);
 return {...safe,status:'delivery-cost-comparison-not-authorization',observedNoAccountCount,illustrativeWalletCeiling:Number(count),observedRentLamports:String(rentLamports),assumedFeePerWalletLamports:String(fee),illustrativeDeliveryReserveLamports:String(count*cost),buybackRequested:false};
}
const allowed=new Set(['getGenesisHash','getSlot','getBlock','getAccountInfo','getMultipleAccounts','getTokenAccountsByOwner','getMinimumBalanceForRentExemption']);
const finalized={commitment:'finalized'};
export async function reviewReservedFundedCandidateObservation(input){
 check(input?.reservationReview!==undefined,'Independent reservation coverage required');
 return reviewFundedCandidateObservation(input);
}
export async function reviewFundedCandidateObservation(input){
 const {call,clock=Date.now,maxReadCalls=120}=input;
 check(input?.network==='devnet'&&input.mode==='read-only'&&typeof call==='function'&&typeof clock==='function'&&nat(input.asOf)&&nat(input.limit)&&input.limit>0&&input.limit<=5000&&input.cursor==null&&nat(maxReadCalls)&&maxReadCalls>0&&maxReadCalls<=5100&&(input.limit<=100||Object.hasOwn(input,'maxReadCalls')),'Bounded devnet delivery review required');
 check(exact(input.assumedFeePerWalletLamports)>0n,'Positive assumed fee ceiling required');
 const selectionPin=input.expectedSelectionDigest;
 check(selectionPin===undefined||typeof selectionPin==='string'&&/^[a-f0-9]{64}$/.test(selectionPin),'Invalid independently retained selection checkpoint');
 const begin=clock();check(nat(begin)&&input.asOf<=begin&&begin-input.asOf<=maxAge,'Stale delivery review');
 let reads=0,lastClock=begin;
 const opts={...input,reservationReview:structuredClone(input.reservationReview),acquisitionReview:structuredClone(input.acquisitionReview),combinedProgressReview:structuredClone(input.combinedProgressReview),combinedProgressStore:structuredClone(input.combinedProgressStore),launchBudgetProgressStore:structuredClone(input.launchBudgetProgressStore),candidateCheckpoint:structuredClone(input.candidateCheckpoint),excludedWallets:structuredClone(input.excludedWallets),reviewedAcquisitionSignatures:structuredClone(input.reviewedAcquisitionSignatures),call:async(method,params)=>{
  const now=clock();check(allowed.has(method),'Read-only delivery RPC required');
  check(nat(now)&&now>=lastClock&&now-input.asOf<=maxAge,'Delivery read window expired');
  check(reads<maxReadCalls,'Delivery read budget exhausted; discard partial observations');reads++;lastClock=now;
  return call(method,params)
 },clock};
 const funding=await reviewAlignedCandidateFunding(opts);
 check(validFunding(funding)&&funding.candidateCheckpointVerified===true,'Invalid aligned funding observation');
 const base={...safe,candidateRevision:funding.candidateRevision,candidateCheckpointVerified:funding.candidateCheckpointVerified,importedCandidates:funding.importedCandidates,fundingWatermark:funding.watermark,historicalRewardReferenceAllocatedLamports:funding.historicalRewardReferenceAllocatedLamports,observedRewardPrincipalPaidLamports:funding.observedRewardPrincipalPaidLamports,retainedHistoricalRewardReferenceLamports:funding.retainedHistoricalRewardReferenceLamports,historicalRewardReferenceGap:funding.historicalRewardReferenceGap,...(funding.reservationCheckpointVerified?{reservationCheckpointVerified:true,reservationCampaignDigest:funding.reservationCampaignDigest,reservationCoverageStatus:funding.reservationCoverageStatus,unresolvedReservationCount:funding.unresolvedReservationCount}:{}),...(funding.pairedUnsignedEnvelopeReview?{pairedUnsignedEnvelopeReview:true,pairedUnsignedPacketCount:funding.pairedUnsignedPacketCount,pairedUnsignedMaxPacketBytes:funding.pairedUnsignedMaxPacketBytes,pairedReservedAtaDerivationVerified:funding.pairedReservedAtaDerivationVerified===true}:{})};
 if(funding.combinedAcquisitionReview)Object.assign(base,{combinedAcquisitionReview:true,acquisitionReservationDigest:funding.acquisitionReservationDigest,combinedReservationStatus:funding.combinedReservationStatus,retainedCombinedNativeCeilingLamports:funding.retainedCombinedNativeCeilingLamports,combinedSettlementWindowCount:funding.combinedSettlementWindowCount,combinedCompletedSettlementWindowCount:funding.combinedCompletedSettlementWindowCount,combinedRewardCohort:funding.combinedRewardCohort,combinedLaunchReference:funding.combinedLaunchReference,...(funding.combinedProgressDigest?{combinedProgressDigest:funding.combinedProgressDigest,combinedProgressPlanDigest:funding.combinedProgressPlanDigest,combinedProgressStoreVerified:funding.combinedProgressStoreVerified===true}:{}),reservationReleaseAuthorized:false,retryAuthorized:false});
 if(funding.launchBudgetProgressVerified)Object.assign(base,{launchBudgetProgressVerified:true,launchBudgetProgressDigest:funding.launchBudgetProgressDigest,launchBudgetScenarioDigest:funding.launchBudgetScenarioDigest,launchBudgetBlockReasons:funding.launchBudgetBlockReasons,reservationReleaseAuthorized:false,retryAuthorized:false});
 if(!funding.observationTokenCeiling||exact(funding.remainingAccountingLamports)===0n||exact(funding.remainingObservedAcquiredRaw)===0n)return {...base,status:'no-observed-acquisition-coverage',illustrativeWalletCeiling:0,observedNoAccountCount:0,illustrativeDeliveryReserveLamports:'0',rpcObservationMade:false,readCalls:reads};
 // observeImportedCandidates verifies the separately retained pin against
 // the very selection used for RPC, before any recipient read.
 const snapshot=await observeImportedCandidates(opts.inventoryPath,opts.inventoryScope,opts);
 if(selectionPin!==undefined){check(snapshot.selectionDigest===selectionPin,'Independent selection checkpoint changed');base.selectionCheckpointVerified=true;}
 if(opts.expectedDiscoveryCheckpoint!==undefined){base.discoveryCheckpointVerified=true;base.discoveryContentDigest=opts.expectedDiscoveryCheckpoint.contentDigest;}
 const count=snapshot.observations.filter(x=>x.status==='no-herdtest-account-observed').length;
 if(!count){const after=await reviewAlignedCandidateFunding(opts);check(JSON.stringify(after)===JSON.stringify(funding)&&readImportedCandidateSelectionDigest(opts.inventoryPath,opts.inventoryScope,opts)===snapshot.selectionDigest,'Funding or candidate selection changed during review');return {...base,status:'no-matching-new-account-observation',illustrativeWalletCeiling:0,observedNoAccountCount:0,illustrativeDeliveryReserveLamports:'0',rpcObservationMade:snapshot.status!=='no-observations',readCalls:reads,matchedCandidates:snapshot.totalMatchedCandidates,screenedCandidates:snapshot.matchedForObservation,deferredCandidates:snapshot.totalMatchedCandidates-snapshot.matchedForObservation};}
 check(nat(snapshot.startSlot)&&snapshot.startSlot>=funding.watermark,'Recipient observations precede funding watermark');
 const accounts=await opts.call('getMultipleAccounts',[[TESTNET.treasury,opts.deliveryScope.source,TESTNET.mint],{...finalized,encoding:'jsonParsed',minContextSlot:snapshot.endingSlot}]);
 const slot=accounts?.context?.slot;
 check(nat(slot)&&slot>=snapshot.endingSlot&&slot-snapshot.startSlot<=300&&Array.isArray(accounts.value)&&accounts.value.length===3,'Unaligned funding account response');
 const [native,token,mint]=accounts.value,parsed=token?.data?.parsed,info=parsed?.info,m=mint?.data?.parsed;
 check(native?.owner===SYSTEM&&native.executable===false&&(native.space===undefined||native.space===0)&&Array.isArray(native.data)&&native.data.length===2&&native.data[0]===''&&native.data[1]==='base64'&&nat(native.lamports),'Unexpected treasury account');
 check(token?.owner===TOKEN&&token.executable===false&&parsed?.type==='account'&&info?.owner===TESTNET.treasury&&info.mint===TESTNET.mint&&info.state==='initialized'&&info.tokenAmount?.decimals===6&&info.delegate==null&&info.closeAuthority==null,'Unexpected inventory account');
 check(mint?.owner===TOKEN&&mint.executable===false&&m?.type==='mint'&&m.info?.isInitialized===true&&m.info.decimals===6&&m.info.mintAuthority===null&&m.info.freezeAuthority===null&&m.info.supply===funding.observedSupplyAtomic,'Unexpected mint supply or authority');
 const rent=await opts.call('getMinimumBalanceForRentExemption',[165,finalized]),endSlot=await opts.call('getSlot',[finalized]);
 check(nat(endSlot)&&endSlot>=slot&&endSlot-snapshot.startSlot<=300,'Delivery cost observation window exceeded');
 const endBlock=await opts.call('getBlock',[endSlot,{...finalized,transactionDetails:'signatures',rewards:false,maxSupportedTransactionVersion:0}]);
 const result=compareCandidateDeliveryCoverage({funding,observedNoAccountCount:count,rentLamports:rent,assumedFeePerWalletLamports:opts.assumedFeePerWalletLamports,treasuryLamports:String(native.lamports),inventoryRaw:info.tokenAmount.amount});
 const after=await reviewAlignedCandidateFunding(opts),end=clock();
 check(JSON.stringify(after)===JSON.stringify(funding)&&readImportedCandidateSelectionDigest(opts.inventoryPath,opts.inventoryScope,opts)===snapshot.selectionDigest,'Funding or candidate selection changed during review');
 check(nat(end)&&end>=begin&&end-begin<=maxAge&&end-input.asOf<=maxAge&&nat(endBlock?.blockTime)&&endBlock.blockTime*1000>=funding.asOf&&endBlock.blockTime*1000<=end&&end-endBlock.blockTime*1000<=maxAge,'Expired delivery cost observation');
 return {...base,...result,...(funding.reservationCheckpointVerified?{packetCoverage:reviewReservedPacketCoverage({funding,coverage:result,asOf:end})}:{}),rpcObservationMade:true,readCalls:reads,matchedCandidates:snapshot.totalMatchedCandidates,screenedCandidates:snapshot.matchedForObservation,deferredCandidates:snapshot.totalMatchedCandidates-snapshot.matchedForObservation,endingSlot:endSlot,observedAt:end};
}
