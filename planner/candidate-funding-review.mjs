// Private receipt-backed acquisition accounting, never a spend authorization.
// All positive quantities are accounting observations, not spendable assets.
import {readCandidateInventory,readCandidatePage,readAuditedCandidateQueue} from './candidate-inventory.mjs';
import {readDeliveryExclusions} from './delivery-exclusion-index.mjs';
import {readAlignedObservationEvidence} from './aligned-observation-review.mjs';
import {auditFixedAnalyticsBuys} from './fixed-analytics-buy-audit.mjs';
import {auditFixedSelfPaidClaims} from './fixed-self-paid-claims.mjs';
import {auditFixedPacketCosts,auditFixedDeliveryPairs,readFixedDeliveryObservation} from './buyback-delivery-evidence.mjs';
import {baselineFeePolicy,splitPolicyFee} from './fee-policy.mjs';
import {MAX_RECIPIENTS,planAirdrop} from '../airdrop-plan.mjs';
import {TESTNET} from '../analytics.mjs';

const check=(ok,m)=>{if(!ok)throw Error(m)};
const nat=x=>Number.isSafeInteger(x)&&x>=0;
const amount=x=>{check(typeof x==='string'&&/^(0|[1-9][0-9]{0,19})$/.test(x),'Invalid observed amount');const n=BigInt(x);check(n<2n**64n,'Observed amount overflow');return n};
const tokenPerWallet=10000000n;
const min=(a,b)=>a<b?a:b;
const max0=x=>x>0n?x:0n;
const safety={network:'devnet',mode:'read-only',completeHistoryVerified:false,rawReceiptSourceAuthenticated:false,fundingProvenanceVerified:false,eligibleRecipients:0,spendableLamports:'0',spendableTokenAmount:'0',transactionsSent:0};

// Historical HERDTEST policy only. Floor each claim's historical 120/264 share
// (never increases the aggregate allocation); deduct all observed claim fees
// as a conservative comparison, not a reclassification of historical fees.
// No opening inventory, external credits, holder buys or reward funds count.
export function compareObservedAcquisition({network,mode,observations,closingInventoryRaw}){
 check(network==='devnet'&&mode==='read-only'&&Array.isArray(observations)&&observations.length<=10000,'Devnet observed acquisition review only');
 const closing=amount(closingInventoryRaw),seen=new Set(),delivered=new Set();
 let lastSlot=-1,lastOrder=-1,lastTime=-1,allocated=0n,claimed=0n,costs=0n,bought=0n,observedDelivered=0n,unlinked=0n,unused=0n,unfunded=false,buyCount=0,deliveryCount=0;
 for(const row of observations){
  check(typeof row.signature==='string'&&row.signature.length>0&&!seen.has(row.signature)&&nat(row.slot)&&nat(row.order)&&nat(row.time)&&row.time>=lastTime&&(row.slot>lastSlot||row.slot===lastSlot&&row.order>lastOrder)&&row.transactionsSent===0,'Invalid ordered acquisition observation');
  seen.add(row.signature);lastSlot=row.slot;lastOrder=row.order;lastTime=row.time;
  if(row.kind==='self-paid-claim'){
   const n=amount(row.observedFeeLamports),fee=amount(row.transactionFeeLamports);
   check(n>0n&&fee>0n,'Invalid claim evidence');
   claimed+=n;allocated+=amount(splitPolicyFee(String(n),baselineFeePolicy(0)).airdrop);costs+=fee;
  }else if(row.kind==='treasury-buyback'){
   const n=amount(row.tokenCredit),input=amount(row.swapInputLamports),fee=amount(row.transactionFeeLamports),rent=amount(row.baseAccountFundingLamports);
   check(n>0n&&input>0n&&fee>0n&&row.sponsorFundingLamports==='0','Invalid self-funded scoped acquisition');
   if(row.balanceEvidence)check(amount(row.balanceEvidence.after.inventoryRaw)-amount(row.balanceEvidence.before.inventoryRaw)===n&&amount(row.balanceEvidence.before.treasuryLamports)-amount(row.balanceEvidence.after.treasuryLamports)===input+fee+rent,'Buyback inventory or native cost mismatch');
   bought+=n;unused+=n;costs+=input+fee+rent;buyCount++;
  }else if(row.kind==='expected-delivery'){
   const n=amount(row.deliveredTokenAtomic),fee=amount(row.transactionFeeLamports),rent=amount(row.rentLamports);
   check(Array.isArray(row.recipients)&&row.recipients.length>0&&row.recipients.length<=MAX_RECIPIENTS&&n===BigInt(row.recipients.length)*tokenPerWallet&&fee>0n,'Invalid delivery evidence');
   const inPacket=new Set();
   for(const p of row.recipients){check(typeof p.wallet==='string'&&p.wallet.length&&!inPacket.has(p.wallet),'Duplicate delivery wallet');inPacket.add(p.wallet);delivered.add(p.wallet)}
   if(row.balanceEvidence)check(amount(row.balanceEvidence.before.inventoryRaw)-amount(row.balanceEvidence.after.inventoryRaw)===n&&amount(row.balanceEvidence.before.treasuryLamports)-amount(row.balanceEvidence.after.treasuryLamports)===fee+rent,'Delivery inventory or native cost mismatch');
   // All delivery debits are assigned to observed acquired credit first. Opening
   // balances are never used to certify funds, even if the account had enough.
   unlinked+=max0(n-unused);unused=max0(unused-n);observedDelivered+=n;costs+=fee+rent;deliveryCount++;
  }else if(['fixed-external-custody-proof','expected-reward','self-funded-buy','sponsored-buy'].includes(row.kind)){
   // Explicitly not acquisition revenue or inventory.
  }else throw Error('Unsupported acquisition observation');
  if(costs>allocated)unfunded=true;
 }
 // A later claim cannot retroactively resolve an observed funding gap.
 const boundedInventory=min(unused,closing);
 const observedCoverage={observedClaimLamports:String(claimed),historicalAirdropConservativeAllocationLamports:String(allocated),observedClaimBuybackDeliveryCostLamports:String(costs),observedBuybackRaw:String(bought),observedDeliveredRaw:String(observedDelivered),unlinkedDeliveryRaw:String(unlinked),closingInventoryRaw:String(closing),observedBuybackCount:buyCount,observedDeliveryCount:deliveryCount,uniqueObservedRecipients:delivered.size,observedRepeatDeliveries:Number(observedDelivered/tokenPerWallet)-delivered.size,interimFundingGap:unfunded,remainingAccountingLamports:String(unfunded?0n:max0(allocated-costs)),remainingObservedAcquiredRaw:String(unfunded||unlinked?0n:boundedInventory)};
 return {...safety,...observedCoverage,observedDeliveryWallets:[...delivered].sort()};
}

// Read the same private candidate revision through bounded pages. Require every
// observed finalized recipient to appear in the existing exclusion index.
// Never return the candidate addresses in this aggregate review.
function compareQueue({inventoryPath,inventoryScope,deliveryPath,deliveryScope,candidateCheckpoint},review,requireCheckpoint=false){
 const audited=requireCheckpoint?readAuditedCandidateQueue(inventoryPath,inventoryScope,candidateCheckpoint):null;
 const before=audited?.status??readCandidateInventory(inventoryPath,inventoryScope),d=readDeliveryExclusions(deliveryPath,deliveryScope),blocked=new Set(d.excludedWallets);
 check(before.revision!==null,'Missing private candidate revision');
 const missing=review.observedDeliveryWallets.filter(w=>!blocked.has(w)).length;
 let count=0,excluded=0,afterRank=0;
 if(audited){count=audited.rows.length;excluded=audited.rows.filter(x=>blocked.has(x.wallet)).length;}else do{
  const page=readCandidatePage(inventoryPath,inventoryScope,{limit:5000,afterRank,revision:before.revision,exclusionRevision:before.exclusionRevision});
  count+=page.rows.length;excluded+=page.rows.filter(x=>blocked.has(x.wallet)).length;afterRank=page.nextRank;
 }while(afterRank!==null);
 const end=readDeliveryExclusions(deliveryPath,deliveryScope);
 check(count===before.pendingCandidates&&(audited||JSON.stringify(before)===JSON.stringify(readCandidateInventory(inventoryPath,inventoryScope)))&&JSON.stringify(d)===JSON.stringify(end),'Candidate or delivery review changed');
 const {observedDeliveryWallets,...facts}=review;
 const maxByTokens=amount(review.remainingObservedAcquiredRaw)/tokenPerWallet;
 return {...facts,candidateCheckpointVerified:!!audited,candidateExclusionDigest:audited?.exclusionDigest??null,candidateRevision:before.revision,candidateDigest:before.digest,candidateExclusionRevision:before.exclusionRevision,importedCandidates:before.candidates,locallyExcludedCandidates:before.excluded,alreadyObservedDeliveredCandidates:excluded,remainingResearchCandidates:count-excluded,missingDeliveryExclusions:missing,deliveryIndexRevision:d.revision,
  // This is only a historical/accounting upper bound, not a batch to send.
  observationTokenCeiling:missing||d.repeatDeliveryCount||review.observedRepeatDeliveries?0:Number(min(min(maxByTokens,BigInt(count-excluded)),BigInt(MAX_RECIPIENTS))),observedDeliveryIndexRepeats:d.repeatDeliveryCount,...safety};
}

export async function reviewAlignedCandidateFunding(input){
 check(input?.network==='devnet'&&input.mode==='read-only'&&nat(input.asOf),'Devnet aligned candidate review only');
 input={...input,candidateCheckpoint:structuredClone(input.candidateCheckpoint)};
 const reviewedAcquisitionSignatures=structuredClone(input.reviewedAcquisitionSignatures);
 const {mixed,holder,report}=await readAlignedObservationEvidence(input);
 const source=mixed.config.claimScopes[0].baseReceiver,treasury=holder.config.treasury,mint=holder.config.mint,d=input.deliveryScope;
 check(mint===TESTNET.mint&&treasury===TESTNET.treasury&&d?.network==='devnet'&&d.mode==='read-only'&&d.mint===mint&&d.treasury===treasury&&d.source===source&&d.payer===treasury,'Candidate funding/delivery scope mismatch');
 check(report.asOf<=input.asOf&&input.asOf-report.asOf<=300000,'Stale aligned funding observation');
 const acquisitions=mixed.observations.filter(x=>x.kind==='treasury-buyback');
 check(Array.isArray(reviewedAcquisitionSignatures)&&reviewedAcquisitionSignatures.length===acquisitions.length&&new Set(reviewedAcquisitionSignatures).size===acquisitions.length&&acquisitions.every(o=>reviewedAcquisitionSignatures.includes(o.signature)&&o.baseAccount===source&&o.wallet===treasury),'Unreviewed treasury purchase or unpinned buyback inventory');
 const reviewed=compareObservedAcquisition({...safety,observations:mixed.observations,closingInventoryRaw:report.observedInventoryAtomic});
 const result=compareQueue(input,reviewed,true);
 const end=await readAlignedObservationEvidence(input);
 check(end.mixed.checksum===mixed.checksum&&end.holder.checksum===holder.checksum,'Aligned acquisition history advanced during review');
 // Candidate/receipt snapshots may change while the async journal reads run.
 const final=compareQueue(input,reviewed,true);check(JSON.stringify(result)===JSON.stringify(final),'Candidate funding review changed');
 return {...result,status:'aligned-acquisition-observations-not-authorization',watermark:report.watermark,asOf:report.asOf,observedTreasuryLamports:report.observedTreasuryLamports,observedSupplyAtomic:mixed.config.supplyAtomic,mixedChecksum:mixed.checksum,holderChecksum:holder.checksum};
}

// Exact historical operator export; opt-in local receipt exclusion import.
// Neither the old purchase nor receipt totals establish a current balance.
export function reviewFixedImportedFunding(input,bundle){
 check(input?.network==='devnet'&&input.mode==='read-only','Fixed devnet acquisition review only');
 const fixed=readFixedDeliveryObservation(bundle,'analytics'),d=input.deliveryScope;
 check(['network','mode','campaign','mint','source','treasury','payer'].every(k=>d?.[k]===fixed.scope[k]),'Fixed delivery scope mismatch');
 const buys=auditFixedAnalyticsBuys(bundle).buys.filter(o=>o.kind==='treasury-buyback'&&o.historicalLabel==='buyback');
 check(buys.length===1&&buys[0].baseAccount===d.source&&buys[0].wallet===d.treasury,'Fixed acquisition scope mismatch');
 const packet=auditFixedPacketCosts(bundle).packets.find(p=>p.campaign==='analytics');
 const r=fixed.receipt,recipient=TESTNET.holders[0],pair=auditFixedDeliveryPairs(bundle).pairs.find(p=>p.campaign==='analytics'),n=amount(pair.observedRemainingAccountTokens);
 check(pair.buySignature===buys[0].signature&&pair.dropSignature===r.signature&&amount(buys[0].postTokenAmount)-tokenPerWallet===n,'Invalid historical inventory');
 const rows=[...auditFixedSelfPaidClaims(bundle).observations,...buys,{kind:'expected-delivery',signature:r.signature,slot:r.slot,time:r.time,recipients:[{wallet:recipient}],deliveredTokenAtomic:'10000000',transactionFeeLamports:packet.feeLamports,rentLamports:packet.rentLamports,transactionsSent:0}].sort((a,b)=>a.slot-b.slot).map(o=>({...o,order:0}));
 const review=compareObservedAcquisition({...safety,observations:rows,closingInventoryRaw:String(n)});
 const result=compareQueue(input,review,input.candidateCheckpoint!==undefined);
 const cost=amount(packet.feeLamports)+amount(packet.rentLamports);
 const byHistoricalCost=amount(result.remainingAccountingLamports)/cost;
 const count=Math.min(result.observationTokenCeiling,Number(min(byHistoricalCost,BigInt(MAX_RECIPIENTS))));
 // Exercise the existing inventory-first planner using synthetic placeholders
 // only. A historical receipt's rent/fee is NOT a current cost quote.
 const rehearsal=planAirdrop({pending:Array.from({length:count},(_,i)=>'historical-fixture-'+i),decimals:6,availableRaw:amount(result.remainingObservedAcquiredRaw),walletLamports:amount(result.remainingAccountingLamports),deliveryAndFeeReserve:BigInt(count)*cost});
 check(rehearsal.status===(count?'inventory-ready':'idle')&&rehearsal.deficit===0n&&rehearsal.maxSwapLamports===0n&&rehearsal.transactionsSent===0,'Historical delivery-only rehearsal mismatch');
 return {...result,status:'historical-cost-comparison-not-current-budget',inventoryAtHistoricalDropSlot:r.slot,claimsThroughHistoricalSlot:rows.at(-1).slot,currentQuoteVerified:false,observedOneWalletHistoricalDeliveryCostLamports:String(cost),illustrativeWalletCeilingAtHistoricalCost:count,historicalFixtureOnly:true,historicalFixtureDeliveryReserveLamports:String(BigInt(count)*cost),historicalFixtureBuybackRequired:false};
}
