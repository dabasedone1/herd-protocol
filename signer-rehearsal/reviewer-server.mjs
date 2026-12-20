import {runFundedRewardReviewer} from './funded-reward-settlement.mjs';
import {runFundedAirdropReviewer} from './funded-airdrop-settlement.mjs';
import {createServer} from 'node:http';
import {reviewerPreflight} from './reviewer-preflight.mjs';
import {reviewDualProof} from './dual-proof.mjs';
import {runFundedBuybackReviewer} from './funded-buyback-settlement.mjs';
import {runFundedUnwrapReviewer} from './funded-unwrap-settlement.mjs';
import {runFundedClaimReviewer} from './funded-claim-settlement.mjs';
import {runFundedDualReviewer} from './funded-dual-settlement.mjs';
import {runExecutionLifecycleReadiness} from './execution-readiness.mjs';
import {runHistoricalSettlementReplay} from './settlement-replay.mjs';
import {runScopedIntentReadiness} from './scoped-intent-evidence.mjs';
const scopedIntent=runScopedIntentReadiness();
const executionLifecycle=runExecutionLifecycleReadiness();
console.log(JSON.stringify(executionLifecycle));
if(executionLifecycle.status!=='fixture-lifecycle-verified')throw Error('Synthetic lifecycle self-check failed');
if(scopedIntent.status!=='scoped-intent-evidence-verified')throw Error('intent fixture evidence failed');
let fundedRewardSettlement={status:'disabled',mainnetSigningEnabled:false,transactionsSent:0};
let fundedAirdropSettlement={status:'disabled',mainnetSigningEnabled:false,transactionsSent:0};
let fundedBuybackSettlement={status:'disabled',mainnetSigningEnabled:false,transactionsSent:0};
let fundedUnwrapSettlement={status:'disabled',mainnetSigningEnabled:false,transactionsSent:0};
let fundedClaimSettlement={status:'disabled',mainnetSigningEnabled:false,transactionsSent:0};
let fundedDualSettlement={status:'disabled',mainnetSigningEnabled:false,transactionsSent:0};
let historicalSettlement={status:'pending',mainnetSigningEnabled:false,transactionsSent:0};
let dualProof={status:'disabled',transactionsSent:0,mainnetSigningEnabled:false};
let state={component:'herd-reviewer',status:'pending',approvalEnabled:false,mainnetSigningEnabled:false,transactionsSent:0};
const server=createServer((req,res)=>{
 if(req.method!=='GET'||req.url!=='/health'){res.writeHead(404);res.end();return}
 res.writeHead(200,{'content-type':'application/json','cache-control':'no-store'});res.end(JSON.stringify({...state,scopedIntent,dualProof,historicalSettlement,executionLifecycle,fundedDualSettlement,fundedClaimSettlement,fundedUnwrapSettlement,fundedBuybackSettlement,fundedAirdropSettlement,fundedRewardSettlement}));
});
server.listen(Number(process.env.PORT||8080),'::');
let busy=false;
async function check(){
 if(busy)return;busy=true;
 try{state=await reviewerPreflight();console.log(JSON.stringify(state));}finally{busy=false}
}
await check();
if(process.env.HERD_DUAL_PROOF_MODE==='review'){dualProof=await reviewDualProof({preflight:state});console.log(JSON.stringify(dualProof));}
setInterval(check,300000).unref();

// Independent read-only chain replay, never a production balance or signing path.
async function historicalCheck(){historicalSettlement=await runHistoricalSettlementReplay();console.log(JSON.stringify(historicalSettlement))}
if(process.env.HERD_FUNDED_BUYBACK_MODE!=='reviewer'&&process.env.HERD_FUNDED_AIRDROP_MODE!=='reviewer'&&process.env.HERD_FUNDED_REWARD_MODE!=='reviewer')void historicalCheck();
const historyTimer=setInterval(()=>{if(historicalSettlement.status==='funded-devnet-replay-blocked')void historicalCheck()},300000);historyTimer.unref();

if(process.env.HERD_FUNDED_DUAL_MODE==='reviewer'){fundedDualSettlement=await runFundedDualReviewer({preflight:state});console.log(JSON.stringify(fundedDualSettlement));}

if(process.env.HERD_FUNDED_CLAIM_MODE==='reviewer'){fundedClaimSettlement=await runFundedClaimReviewer({preflight:state});console.log(JSON.stringify(fundedClaimSettlement));}

if(process.env.HERD_FUNDED_UNWRAP_MODE==='reviewer'){fundedUnwrapSettlement=await runFundedUnwrapReviewer({preflight:state});console.log(JSON.stringify(fundedUnwrapSettlement));}

if(process.env.HERD_FUNDED_BUYBACK_MODE==='reviewer'){fundedBuybackSettlement=await runFundedBuybackReviewer({preflight:state});console.log(JSON.stringify(fundedBuybackSettlement));}

if(process.env.HERD_FUNDED_AIRDROP_MODE==='reviewer'){fundedAirdropSettlement=await runFundedAirdropReviewer({preflight:state});console.log(JSON.stringify(fundedAirdropSettlement));}

if(process.env.HERD_FUNDED_REWARD_MODE==='reviewer'){fundedRewardSettlement=await runFundedRewardReviewer({preflight:state});console.log(JSON.stringify(fundedRewardSettlement));}
