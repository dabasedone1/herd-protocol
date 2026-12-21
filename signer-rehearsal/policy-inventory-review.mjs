// Offline comparison only. The inputs must be obtained from independently
// authenticated exports. A matching digest does not prove their origin,
// the policy semantics, or independent human approval. Never grants signing.
import {createHash} from 'node:crypto';
const digest=value=>createHash('sha256').update(JSON.stringify(value),'utf8').digest('hex');
const uuid=s=>typeof s==='string'&&/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/.test(s);
const string=(s,n)=>typeof s==='string'&&s.length>0&&s.length<=n&&s.trim()===s&&!/[\u0000-\u001f\u007f]/.test(s);
const check=(b)=>{if(!b)throw Error('invalid policy inventory')};
function normalize(policies){
 check(Array.isArray(policies)&&policies.length>0&&policies.length<=1000);
 const rows=policies.map(p=>{
  check(uuid(p?.policyId)&&string(p.policyName,256)&&['EFFECT_ALLOW','EFFECT_DENY'].includes(p.effect)&&string(p.condition,16384)&&string(p.consensus,16384));
  return {policyId:p.policyId,policyName:p.policyName,effect:p.effect,condition:p.condition,consensus:p.consensus};
 });
 check(new Set(rows.map(p=>p.policyId)).size===rows.length&&new Set(rows.map(p=>p.policyName)).size===rows.length);
 return rows.sort((a,b)=>a.policyId.localeCompare(b.policyId,'en'));
}
export function comparePolicyInventory({expected,observed,now=Date.now()}={}){
 const base={mode:'offline-read-only',mainnetReady:false,signingAuthorized:false,transactionsSent:0,productionSpendableLamports:'0',policySemanticSafetyVerified:false,sourceAuthenticated:false,independentApprovalVerified:false};
 try{
  check(Number.isSafeInteger(now)&&uuid(expected?.organizationId)&&expected.organizationId===observed?.organizationId&&expected.network==='mainnet-beta'&&observed.network==='mainnet-beta');
  check(observed.complete===true&&Number.isSafeInteger(observed.observedAt)&&observed.observedAt<=now&&now-observed.observedAt<=300000);
  const a=normalize(expected.policies),b=normalize(observed.policies);
  if(digest(a)!==digest(b))return {...base,status:'policy-inventory-drift'};
  return {...base,status:'policy-inventory-exact-match-unverified-origin',inventoryDigest:digest(a),policyCount:a.length};
 }catch{return {...base,status:'policy-inventory-review-blocked'}}
}
