import {reviewClaimAndUnwrap} from './receipt-review.mjs';
import {previewPartnerClaim} from './claim-preview.mjs';
const MAINNET='5eykt4UsFv8P8NJdTREpY1vzqKqZKvdpKuc147dw2N9d';
const check=x=>{if(!x)throw Error('Read-only receipt review blocked')};
const sig=x=>typeof x==='string'&&/^[1-9A-HJ-NP-Za-km-z]{64,88}$/.test(x);
// Bounded provider-reported finality and address history. This does not establish
// independent account entitlement, a complete historical fee ledger or signing rights.
export async function reviewReceiptViaRpc({url,claimSignature,unwrapSignature,scope,maxFeeLamports,transactionsEnabled,route='dbc',fetchImpl=fetch}){
 const blocked={status:'rpc-receipt-review-blocked',mainnetReady:false,transactionsSent:0,spendableNativeLamports:'0'};
 try{
  check(['dbc','damm'].includes(route)&&transactionsEnabled===false&&sig(claimSignature)&&sig(unwrapSignature)&&claimSignature!==unwrapSignature);
  const u=new URL(url);
  check(u.protocol==='https:'&&u.hostname==='mainnet.helius-rpc.com'&&u.pathname==='/'&&!u.username&&!u.password&&!u.port&&!u.hash&&u.searchParams.get('api-key')&&[...u.searchParams.keys()].length===1);
  let id=0;
  const call=async(method,params)=>{
   check(++id<=5&&['getGenesisHash','getSignatureStatuses','getTransaction','getSignaturesForAddress'].includes(method));
   const response=await fetchImpl(u.href,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({jsonrpc:'2.0',id,method,params}),signal:AbortSignal.timeout(15000),redirect:'error'});
   check(response.ok);const result=await response.json();check(result?.id===id&&result.jsonrpc==='2.0'&&!result.error&&Object.hasOwn(result,'result'));return result.result;
  };
  check(await call('getGenesisHash',[])===MAINNET);
  const statuses=await call('getSignatureStatuses',[[claimSignature,unwrapSignature],{searchTransactionHistory:true}]);
  check(statuses?.value?.length===2&&statuses.value.every(s=>s?.confirmationStatus==='finalized'&&s.err===null&&Number.isSafeInteger(s.slot)));
  const txOptions={encoding:'jsonParsed',commitment:'finalized',maxSupportedTransactionVersion:0};
  const claim=await call('getTransaction',[claimSignature,txOptions]),unwrap=await call('getTransaction',[unwrapSignature,txOptions]);
  check(claim?.slot===statuses.value[0].slot&&unwrap?.slot===statuses.value[1].slot&&claim.transaction.signatures[0]===claimSignature&&unwrap.transaction.signatures[0]===unwrapSignature);
  const input={claim,unwrap,scope,maxFeeLamports};
  const migrated=route==='damm'?await import('../damm-preflight/migrated-receipt.mjs'):null;
  const report=migrated?migrated.reviewMigratedClaimAndUnwrap(input):await reviewClaimAndUnwrap(input);
  const preview=migrated?migrated.migratedReceiptScope(scope):await previewPartnerClaim(scope);
  const history=await call('getSignaturesForAddress',[preview.recipientAta,{commitment:'finalized',limit:100,minContextSlot:unwrap.slot}]);
  check(Array.isArray(history)&&history.length<=100&&history.every((h,i)=>sig(h.signature)&&Number.isSafeInteger(h.slot)&&h.confirmationStatus==='finalized'&&(i===0||h.slot<=history[i-1].slot))&&new Set(history.map(h=>h.signature)).size===history.length);
  const interval=history.filter(h=>h.slot>=claim.slot&&h.slot<=unwrap.slot);
  check(interval.length===2&&interval[0].signature===unwrapSignature&&interval[1].signature===claimSignature&&interval[0].slot===unwrap.slot&&interval[1].slot===claim.slot&&interval.every(h=>h.err===null));
  // Provider must return coverage below the claim boundary, rather than truncating
  // within its slot. A completely exhausted short page is also acceptable.
  check(history.length<100||history.at(-1).slot<claim.slot);
  return {...report,status:'provider-reported-finalized-receipts-reconciled',rpcFinalityVerified:true,intervalContinuityVerified:true,independentProviderVerified:false,scopeEntitlementVerified:false,mainnetReady:false,spendableNativeLamports:'0'};
 }catch{return blocked}
}
