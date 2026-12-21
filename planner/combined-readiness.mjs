// Read-only fixed HERDTEST reports. No network calls, signing, deployment or
// recipient authorization. Consume the complete structured query, not a hand
// picked list of successful rows. These tool reports are not chain proof.
import {reviewDevnetRuntimeWindow} from './runtime-recovery-review.mjs';
import {inspectFixedSiteHistory,inspectDevnetSiteReadiness} from './site-devnet-readiness.mjs';
import {checkPinnedSiteReceipts} from './pinned-site-receipts.mjs';
export const RAILWAY_SCOPE=Object.freeze({
 projectId:'f66c59c0-c83f-4361-9e2e-9735dad71587',
 environmentId:'dc0c1a45-a44b-4c1e-adf0-d158e0687c35',
 serviceId:'6020eca2-c674-4cb6-8360-a3bfd6c66f00'
});
const COLUMNS=['timestamp','service','deployment','message','attributes'];
const check=(ok,m)=>{if(!ok)throw Error(m)};
const nat=n=>Number.isSafeInteger(n)&&n>=0;
const uuid=x=>typeof x==='string'&&/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(x);
function utc(s,railway=false){
 check(typeof s==='string'&&(railway?/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}\.\d{3}$/:/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{3})?Z$/).test(s),'Invalid UTC timestamp');
 const iso=railway?s.replace(' ','T')+'Z':s,x=Date.parse(iso);
 check(nat(x)&&new Date(x).toISOString()===(iso.length===20?iso.replace('Z','.000Z'):iso),'Noncanonical UTC timestamp');
 return x;
}
export function reviewScopedRailway({scope,now,query,deployment,observedDeploymentAt}){
 check(Object.entries(RAILWAY_SCOPE).every(([k,v])=>scope?.[k]===v)&&nat(now)&&nat(observedDeploymentAt)&&observedDeploymentAt<=now&&now-observedDeploymentAt<=60000,'Invalid or stale Railway deployment observation');
 check(deployment?.serviceId===scope.serviceId&&deployment.environmentId===scope.environmentId&&uuid(deployment.id)&&deployment.branch==='main'&&/^[a-f0-9]{40}$/.test(deployment.commitHash)&&utc(deployment.updatedAt)<=observedDeploymentAt,'Deployment scope or timestamp mismatch');
 check(query?.environment?.id===scope.environmentId&&query.resultType==='rows'&&Array.isArray(query.warnings)&&query.warnings.length===0,'Unexpected or incomplete Railway response');
 const r=query.rows;
 check(Array.isArray(r?.columns)&&r.columns.length===COLUMNS.length&&r.columns.every((c,i)=>c.name===COLUMNS[i])&&Array.isArray(r.rows)&&r.rows.length<=5000,'Structured Railway columns required');
 const from=utc(query.range?.start),to=utc(query.range?.end);
 const observations=r.rows.map(item=>{
  check(Array.isArray(item)&&item.length===COLUMNS.length&&item[1]===scope.serviceId&&uuid(item[2]),'Out-of-scope Railway log row');
  return {observedAt:utc(item[0],true),deployment:item[2],message:item[3],attributes:item[4]};
 });
 const runtime=reviewDevnetRuntimeWindow({network:'devnet',mode:'read-only',now,from,to,hasMore:r.hasMore,rows:observations});
 // Never borrow a clean round from a prior deployment. A boundary that was
 // reported by both is ambiguous; require subsequent clean quarters.
 const activeRounds=runtime.rounds.filter(round=>{
  const matches=observations.filter(x=>x.attributes.status==='dry-run only'&&x.attributes.boundary===round.boundary);
  return matches.length>0&&matches.every(x=>x.deployment===deployment.id);
 });
 const latestDeploymentReady=deployment.status==='SUCCESS'&&runtime.status==='current-consecutive-reported-rounds'&&activeRounds.length===runtime.rounds.length&&activeRounds.length>=4;
 return {runtime,latestDeploymentReady,activeDeploymentRounds:activeRounds.length,deploymentStatus:deployment.status==='SUCCESS'?'SUCCESS':deployment.status==='CRASHED'?'CRASHED':'NOT_READY'};
}
export function reviewCombinedDevnetReadiness({network,mode,now,scope,query,deployment,observedDeploymentAt,snapshot,tick}){
 check(network==='devnet'&&mode==='read-only'&&nat(now),'Devnet read-only report required');
 const base={network,mode,rawReceiptSourceAuthenticated:false,completeHistoryVerified:false,holdingAgeVerified:false,eligibleRecipients:0,spendableLamports:'0',transactionsSent:0,launchAuthorized:false};
 const blockers=[];let siteHistory=null,railway=null,siteAligned=false;
 try{
  const history=inspectFixedSiteHistory({network,mode,now,snapshot,tick}),proof=checkPinnedSiteReceipts(snapshot);
  siteHistory={...history,...proof};
 }catch{blockers.push('fixed-site-evidence-invalid')}
 try{railway=reviewScopedRailway({scope,now,query,deployment,observedDeploymentAt})}catch{blockers.push('railway-evidence-invalid-or-incomplete')}
 if(railway){
  if(railway.deploymentStatus!=='SUCCESS')blockers.push('railway-deployment-not-running');
  if(railway.runtime.status!=='current-consecutive-reported-rounds')blockers.push(railway.runtime.status);
  if(!railway.latestDeploymentReady)blockers.push('latest-deployment-four-round-gate-not-met');
 }
 if(siteHistory){
  const current=Math.floor(now/900000)*900000;
  if(siteHistory.siteBoundary!==current&&!(siteHistory.siteBoundary===current-900000&&now-current<60000))blockers.push('site-report-stale');
  if(railway?.runtime.status==='current-consecutive-reported-rounds'&&railway.latestDeploymentReady){
   try{siteAligned=inspectDevnetSiteReadiness({network,mode,now,snapshot,tick,rounds:railway.runtime.rounds}).currentSiteReport}catch{/* No selected successes fallback. */}
   if(!siteAligned)blockers.push('site-not-aligned-with-latest-deployment');
  }
 }
 return {...base,status:blockers.length===0&&siteAligned?'current-fixed-devnet-reports-consistent':'blocked-review-required',blockers,siteHistory,siteAligned,railway};
}

// Separate operational recovery gate: a healthy container and current Site
// are report consistency only. Retain the known incident requirements even if
// they fall outside a later sliding log window. No path authorizes a restart.
export async function reviewDevnetRecoveryReadiness(input,privateIncidentBundles=[]){
 const reports=reviewCombinedDevnetReadiness(input);
 let incidentEvidence,blockedSiteIncidentReport=null;
 try{
  const {reviewRecoveryEvidence}=await import('./review-recovery-evidence.mjs');
  incidentEvidence=await reviewRecoveryEvidence(privateIncidentBundles);
 }catch{
  incidentEvidence={status:'blocked-incompatible-incident-evidence',classificationAuthorized:false,restartAuthorized:false,transactionsSent:0};
 }
 let blockers=[...reports.blockers];
 if(input.tick?.status==='blocked'||(Array.isArray(input.snapshot?.unclassified)&&input.snapshot.unclassified.length>0)){
  try{
   const {inspectBlockedSiteIncidentReport}=await import('./review-recovery-evidence.mjs');
   blockedSiteIncidentReport=inspectBlockedSiteIncidentReport(input);
   blockers=blockers.filter(x=>x!=='fixed-site-evidence-invalid');
   blockers.push('site-unresolved-activity');
   if(blockedSiteIncidentReport.additionalIncidentCount>0)blockers.push('additional-site-incident-review-required');
  }catch{blockers.push('blocked-site-evidence-invalid')}
 }
 if(incidentEvidence.status!=='observed-shapes-compatible-independent-review-required')blockers.push(incidentEvidence.status);
 blockers.push('independent-incident-and-security-review-required');
 return {...reports,status:'blocked-recovery-review-required',reportConsistencyStatus:reports.status,blockers,incidentEvidence,blockedSiteIncidentReport,restartAuthorized:false,launchAuthorized:false};
}
