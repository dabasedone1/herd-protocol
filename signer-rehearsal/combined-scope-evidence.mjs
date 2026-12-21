// Combines structural inspection and corroboration without authorizing funds.
// An agreement of two network hosts is not proof of separate operators.
export async function combineScopeEvidence({report, scope, env, corroborate}) {
 const safe={mainnetReady:false,signingAuthorized:false,transactionsSent:0,productionSpendableLamports:'0',independentProviderVerified:false};
 const base={...safe,structuralWitnessAgreed:false};
 if(env?.HERD_ENABLE_TRANSACTIONS!=='false')return {...base,status:'scope-gate-disabled-unsafe-mode'};
 if(report?.status!=='scope-configuration-verified')return {...base,status:'structural-scope-unverified'};
 if(!env.HERD_MAINNET_RPC_URL||!env.HERD_MAINNET_WITNESS_RPC_URL)return {...base,status:'witness-endpoints-unconfigured'};
 try{
  const witness=await corroborate({scope,primaryUrl:env.HERD_MAINNET_RPC_URL,secondaryUrl:env.HERD_MAINNET_WITNESS_RPC_URL,transactionsEnabled:false});
  if(witness?.status!=='prelaunch-public-bytes-corroborated')return {...base,status:'witness-not-corroborated'};
  const digests=report.accountDigests, observed=witness.accountDigests;
  if(!['config','pool','mint'].every(k=>typeof digests?.[k]==='string'&&/^[a-f0-9]{64}$/.test(digests[k])&&digests[k]===observed?.[k]))return {...base,status:'structural-witness-bytes-disagree'};
  if(!Number.isSafeInteger(report.finalizedSlot)||report.finalizedSlot<=0||!Array.isArray(witness.finalizedSlots)||witness.finalizedSlots.length!==2||!witness.finalizedSlots.every(s=>Number.isSafeInteger(s)&&s>0&&Math.abs(report.finalizedSlot-s)<=128))return {...base,status:'structural-witness-slots-disagree'};
  return {...base,status:'structural-witness-corroborated',structuralWitnessAgreed:true,finalizedSlots:witness.finalizedSlots,accountDigests:digests};
 }catch{return {...base,status:'witness-review-blocked'}}
}
