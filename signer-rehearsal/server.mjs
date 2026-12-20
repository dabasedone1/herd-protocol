import {runFundedRewardSigner} from './funded-reward-settlement.mjs';
import {runFundedAirdropSigner} from './funded-airdrop-settlement.mjs';
import {createServer} from 'node:http';
import {assertRehearsalConfig,runDevnetRehearsal} from './devnet-rehearsal.mjs';
import {turnkeyPreflight} from './turnkey-preflight.mjs';
import {policyProof} from './turnkey-policy-proof.mjs';
import {settleDevnet} from './devnet-settlement.mjs';
import {initiateDualProof} from './dual-proof.mjs';
import {diagnoseBuyback} from './buyback-readonly-diagnostic.mjs';
import {runFundedBuybackSigner} from './funded-buyback-settlement.mjs';
import {runFundedUnwrapSigner} from './funded-unwrap-settlement.mjs';
import {runFundedClaimSigner} from './funded-claim-settlement.mjs';
import {runFundedDualSigner} from './funded-dual-settlement.mjs';
import {runExecutionLifecycleReadiness} from './execution-readiness.mjs';
import {runHistoricalSettlementReplay} from './settlement-replay.mjs';
import {runMainnetScopeGate,reviewDevnetScopeGate} from './mainnet-scope-review.mjs';
import {reviewDevnetRecipients} from './live-recipient-review.mjs';
import {runProductionSettlementShadow} from './production-settlement-shadow.mjs';
import {runScopedIntentReadiness} from './scoped-intent-evidence.mjs';
assertRehearsalConfig(process.env);
const scopedIntent=runScopedIntentReadiness();
const executionLifecycle=runExecutionLifecycleReadiness();
console.log(JSON.stringify(executionLifecycle));
if(executionLifecycle.status!=='fixture-lifecycle-verified')throw Error('Synthetic lifecycle self-check failed');
console.log(JSON.stringify(scopedIntent));
if(scopedIntent.status!=='scoped-intent-evidence-verified')throw Error('Funded intent evidence self-check failed');
// No POST/sign endpoint or mainnet execution. Fixed opt-in devnet settlement only.
let fundedRewardSettlement={status:'disabled',mainnetSigningEnabled:false,transactionsSent:0};
let fundedAirdropSettlement={status:'disabled',mainnetSigningEnabled:false,transactionsSent:0};
let fundedBuybackSettlement={status:'disabled',mainnetSigningEnabled:false,transactionsSent:0};
let fundedUnwrapSettlement={status:'disabled',mainnetSigningEnabled:false,transactionsSent:0};
let fundedClaimSettlement={status:'disabled',mainnetSigningEnabled:false,transactionsSent:0};
let fundedDualSettlement={status:'disabled',mainnetSigningEnabled:false,transactionsSent:0};
let mainnetScopeGate={status:'pending',mainnetReady:false,transactionsSent:0};
let devnetScopeGate={status:'pending',mainnetReady:false,transactionsSent:0};
let liveRecipientReview={status:'pending',mainnetReady:false,eligibleRecipients:0,transactionsSent:0};
let productionSettlementShadow={status:'pending',mainnetReady:false,transactionsSent:0};
let historicalSettlement={status:'pending',mainnetSigningEnabled:false,transactionsSent:0};
let dualProof={status:'disabled',transactionsSent:0,mainnetSigningEnabled:false};
let settlement={status:'disabled',mainnetSigningEnabled:false,transactionsSent:0};
let proof={status:'disabled',mainnetSigningEnabled:false,transactionsSent:0};
let preflight={status:'pending',mainnetSigningEnabled:false,transactionsSent:0};
let status={component:'herd-signer',status:'rehearsing',network:'devnet',mainnetSigningEnabled:false,productionKeyLoaded:false,transactionsSent:0};
const server=createServer((req,res)=>{
 if(req.method!=='GET'||req.url!=='/health'){res.writeHead(404);res.end();return}
 res.writeHead(status.signatureVerified?200:503,{'content-type':'application/json','cache-control':'no-store'});res.end(JSON.stringify({...status,turnkeyPreflight:preflight,turnkeyPolicyProof:proof,devnetSettlement:settlement,scopedIntent,dualProof,historicalSettlement,productionSettlementShadow,liveRecipientReview,mainnetScopeGate,devnetScopeGate,executionLifecycle,fundedDualSettlement,fundedClaimSettlement,fundedUnwrapSettlement,fundedBuybackSettlement,fundedAirdropSettlement,fundedRewardSettlement}));
});
server.listen(Number(process.env.PORT||8080),'::');
try{status=await runDevnetRehearsal();console.log(JSON.stringify(status))}catch{status={...status,status:'rehearsal-failed'};console.error(JSON.stringify(status));server.close(()=>{process.exitCode=1})}

// Run once at boot; report sanitized stage and never enable signing.
if(status.signatureVerified){preflight=await Promise.race([turnkeyPreflight(),new Promise(resolve=>{const t=setTimeout(()=>resolve({component:'herd-signer',status:'turnkey-preflight-timeout',mainnetSigningEnabled:false,transactionsSent:0}),30000);t.unref()})]);console.log(JSON.stringify(preflight));}

if(status.signatureVerified&&process.env.HERD_TURNKEY_POLICY_PROOF==='true'){proof=await policyProof({preflight});console.log(JSON.stringify(proof));}

if(status.signatureVerified&&process.env.HERD_DEVNET_SETTLEMENT==='true'){settlement=await settleDevnet({preflight});console.log(JSON.stringify(settlement));}

if(status.signatureVerified&&process.env.HERD_DUAL_PROOF_MODE==='initiate'){dualProof=await initiateDualProof({preflight});console.log(JSON.stringify(dualProof));}

// Independent read-only chain replay, never a production balance or signing path.
async function historicalCheck(){historicalSettlement=await runHistoricalSettlementReplay();console.log(JSON.stringify(historicalSettlement))}
// Do not compete with the funded test or read-only diagnostic for public RPC rate limits.
if(process.env.HERD_BUYBACK_READONLY_DIAGNOSTIC!=='true'&&process.env.HERD_FUNDED_BUYBACK_MODE!=='signer'&&process.env.HERD_FUNDED_AIRDROP_MODE!=='signer'&&process.env.HERD_FUNDED_REWARD_MODE!=='signer')void historicalCheck();
const historyTimer=setInterval(()=>{if(historicalSettlement.status==='funded-devnet-replay-blocked')void historicalCheck()},300000);historyTimer.unref();

if(process.env.HERD_FUNDED_DUAL_MODE==='signer'){fundedDualSettlement=await runFundedDualSigner({preflight:preflight});console.log(JSON.stringify(fundedDualSettlement));}

if(process.env.HERD_FUNDED_CLAIM_MODE==='signer'){fundedClaimSettlement=await runFundedClaimSigner({preflight:preflight});console.log(JSON.stringify(fundedClaimSettlement));}

if(process.env.HERD_FUNDED_UNWRAP_MODE==='signer'){fundedUnwrapSettlement=await runFundedUnwrapSigner({preflight:preflight});console.log(JSON.stringify(fundedUnwrapSettlement));}

if(process.env.HERD_FUNDED_BUYBACK_MODE==='signer'){fundedBuybackSettlement=await runFundedBuybackSigner({preflight:preflight});console.log(JSON.stringify(fundedBuybackSettlement));}

if(process.env.HERD_BUYBACK_READONLY_DIAGNOSTIC==='true'){console.log(JSON.stringify(await diagnoseBuyback()));}

if(process.env.HERD_FUNDED_AIRDROP_MODE==='signer'){fundedAirdropSettlement=await runFundedAirdropSigner({preflight:preflight});console.log(JSON.stringify(fundedAirdropSettlement));}

if(process.env.HERD_FUNDED_REWARD_MODE==='signer'){fundedRewardSettlement=await runFundedRewardSigner({preflight:preflight});console.log(JSON.stringify(fundedRewardSettlement));}

// Do not run a shadow accounting poll during an opt-in funded rehearsal.
const shadowDisabled=Object.entries(process.env).some(([k,v])=>k.startsWith('HERD_FUNDED_')&&k.endsWith('_MODE')&&v==='signer')||process.env.HERD_BUYBACK_READONLY_DIAGNOSTIC==='true'||process.env.HERD_DEVNET_SETTLEMENT==='true';
async function shadowTick(){
 productionSettlementShadow=await runProductionSettlementShadow();
 console.log(JSON.stringify(productionSettlementShadow));
 const delay=productionSettlementShadow.status==='funded-shadow-ledger-reconciled'&&productionSettlementShadow.liveFeeIntake?.status==='finalized-devnet-fees-admitted'?Math.max(1000,productionSettlementShadow.nextBoundary-Date.now()+1000):120000;
 setTimeout(()=>void shadowTick(),delay).unref();
}
if(!shadowDisabled)setTimeout(()=>void shadowTick(),30000).unref();

// Live read-only holder check, staggered from fee receipt/accounting poll.
async function recipientTick(){
 liveRecipientReview=await reviewDevnetRecipients();
 console.log(JSON.stringify(liveRecipientReview));
 setTimeout(()=>void recipientTick(),liveRecipientReview.status==='funded-devnet-holder-review-verified'?900000:120000).unref();
}
if(!shadowDisabled)setTimeout(()=>void recipientTick(),65000).unref();

async function scopeTick(){
 mainnetScopeGate=await runMainnetScopeGate();
 console.log(JSON.stringify(mainnetScopeGate));
 devnetScopeGate=await reviewDevnetScopeGate();
 console.log(JSON.stringify(devnetScopeGate));
 setTimeout(()=>void scopeTick(),900000).unref();
}
if(!shadowDisabled)setTimeout(()=>void scopeTick(),90000).unref();
