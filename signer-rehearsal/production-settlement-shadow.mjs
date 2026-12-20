// Hosted read-only campaign replay and quarter-hour accounting heartbeat.
// This module never creates a transaction, approves a policy or spends funds.
import {join} from 'node:path';
import {lstatSync} from 'node:fs';
import {auditFundedCampaign,REWARD_SIG} from './funded-campaign-audit.mjs';
import {SCOPE} from './claim-route-scope.mjs';
import {CLAIM_SIGNATURE} from './unwrap-route-scope.mjs';
import {UNWRAP_SIGNATURE} from './buyback-route-scope.mjs';
import {BUYBACK_SIG,RECIPIENT} from './airdrop-route-scope.mjs';
import {AIRDROP_SIG,BUYER} from './reward-route-scope.mjs';
import {scanLiveFeeReceipts,liveFeeEvents} from './live-fee-intake.mjs';
import {updateShadowLedger,ROUND_MS} from './production-settlement-ledger.mjs';
const mk=(id,kind,data)=>({id,kind,data});
export function historicalAuditEvents(a){
 if(a.status!=='funded-devnet-campaign-reconciled'||a.network!=='devnet'||a.finalizedReceipts!==5||a.mainnetReady!==false||a.productionSpendableLamports!==0)throw Error('Funded audit required');
 const delivery=a.deliveryRentLamports+a.deliveryNetworkFeeLamports,buy=a.buybackInputLamports+a.buybackNetworkFeeLamports,pay=a.rewardPaidLamports+a.rewardNetworkFeeLamports;
 // Boundary zero is a historical rehearsal namespace, not an actual payout time.
 return [
 mk('historical-round','round',{boundary:0}),
 mk('historical-fees','credit',{net:String(a.netFeeLamports),externalFees:String(a.separatelyFundedClaimAndUnwrapFeesLamports),claim:CLAIM_SIGNATURE,unwrap:UNWRAP_SIGNATURE}),
 mk('historical-buyback','reserve',{boundary:0,route:'buyback',native:String(buy),deliveryReserve:String(delivery),token:'0',recipients:[]}),
 mk('historical-buyback-receipt','settle',{obligation:'historical-buyback',signature:BUYBACK_SIG,native:String(buy),token:a.tokensBoughtAtomic}),
 mk('historical-airdrop','reserve',{boundary:0,route:'delivery',parent:'historical-buyback',native:String(delivery),deliveryReserve:'0',token:a.deliveredTokenAtomic,recipients:[RECIPIENT]}),
 mk('historical-airdrop-receipt','settle',{obligation:'historical-airdrop',signature:AIRDROP_SIG,native:String(delivery),token:a.deliveredTokenAtomic}),
 mk('historical-reward','reserve',{boundary:0,route:'reward',native:String(pay),deliveryReserve:'0',token:'0',recipients:[BUYER]}),
 mk('historical-reward-receipt','settle',{obligation:'historical-reward',signature:REWARD_SIG,native:String(pay),token:'0'})
 ];
}
export async function runProductionSettlementShadow(env=process.env){
 const base={component:'herd-production-settlement-shadow',network:'devnet',mainnetReady:false,productionSpendableLamports:'0',signingAuthorized:false,transactionsSent:0};
 if(env.HERD_NETWORK!=='devnet'||env.HERD_ENABLE_TRANSACTIONS!=='false'||env.RAILWAY_VOLUME_MOUNT_PATH!=='/signer-data'||!env.RAILWAY_VOLUME_ID)return {...base,status:'shadow-config-blocked'};
 try{
  if(!lstatSync('/signer-data').isDirectory())throw Error('volume missing');
  const a=await auditFundedCampaign();
  const path=join('/signer-data','production-settlement-shadow-v1.sqlite');
  const opts={path,scope:SCOPE,transactionsEnabled:false};
  const historical=updateShadowLedger({...opts,events:historicalAuditEvents(a)});
  if(BigInt(historical.airdropBalanceLamports)<BigInt(a.airdropUncommittedLamports)||BigInt(historical.rewardBalanceLamports)<BigInt(a.rewardUncommittedLamports)||historical.tokenInventoryAtomic!==a.inventoryRemainingAtomic||historical.unknownObligations!==0||historical.airdropSpentLamports!==String(a.airdropAllocationLamports-a.airdropUncommittedLamports)||historical.rewardSpentLamports!==String(a.rewardAllocationLamports-a.rewardUncommittedLamports))throw Error('audit mismatch');
  let liveFeeIntake={status:'live-fee-intake-blocked',transactionsSent:0};
  try{
   const report=await scanLiveFeeReceipts();
   const admitted=updateShadowLedger({...opts,events:liveFeeEvents(report)});
   liveFeeIntake={status:'finalized-devnet-fees-admitted',verifiedPairs:report.pairs.length,scannedReceipts:report.scannedReceipts,historyPages:report.historyPages,unpairedClaims:report.unpairedClaims,newCredits:admitted.appended,replayedCredits:admitted.replayed,scopeEntitlementCurrentVerified:true,independentProviderVerified:false,transactionsSent:0};
  }catch{}
  const boundary=Math.floor(Date.now()/ROUND_MS)*ROUND_MS;
  const result=updateShadowLedger({...opts,events:[mk('round:'+boundary,'round',{boundary})]});
  return {...base,...result,status:'funded-shadow-ledger-reconciled',liveFeeIntake,historicalEventsAppended:historical.appended,historicalEventsReplayed:historical.replayed,roundIntervalSeconds:900,nextBoundary:boundary+ROUND_MS,blockers:['mainnet_scope_unbound','mainnet_fee_receipt_admission_unverified','live_recipient_eligibility_unverified','production_policy_and_independent_review_required']};
 }catch{return {...base,status:'shadow-reconciliation-blocked'}}
}
