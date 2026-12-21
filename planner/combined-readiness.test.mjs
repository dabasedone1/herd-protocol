import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {TEST_RECEIPTS,TESTNET,rank,testRoundTick,classifyTestReceipt,classifyTestFunding} from '../analytics.mjs';
import {MANIFEST} from './export-known-devnet-receipts.mjs';
import {inspectFixedBundle} from './fixed-receipt-reconcile.mjs';
import {fixedSiteReceiptDigest,checkPinnedSiteReceipts,deriveOriginalActivityDigest,ORIGINAL_ACTIVITY_DIGEST} from './pinned-site-receipts.mjs';
import {RECOVERY_INCIDENTS} from './review-recovery-evidence.mjs';
import {RAILWAY_SCOPE,reviewScopedRailway,reviewCombinedDevnetReadiness,reviewDevnetRecoveryReadiness} from './combined-readiness.mjs';
const I=900000,b=1797800400000,active='a8249b38-76a6-4655-ba13-c18ac1e89405',old='12345678-1234-1234-1234-123456789abc';
const iso=t=>new Date(t).toISOString(),stamp=t=>iso(t).replace('T',' ').replace('Z','');
const row=(at,attrs,dep=active,msg='')=>[stamp(at),RAILWAY_SCOPE.serviceId,dep,msg,attrs];
const success=(boundary,dep=active)=>row(boundary+5000,{status:'dry-run only',transactionsSent:0,receipts:15,unclassified:[],boundary},dep);
const four=boundary=>[3,2,1,0].map(i=>success(boundary-i*I));
function report(boundary=b,rows=four(boundary)){
 const now=boundary+10000;
 return {network:'devnet',mode:'read-only',scope:{...RAILWAY_SCOPE},now,observedDeploymentAt:now,deployment:{id:active,status:'SUCCESS',branch:'main',commitHash:'a'.repeat(40),serviceId:RAILWAY_SCOPE.serviceId,environmentId:RAILWAY_SCOPE.environmentId,updatedAt:iso(boundary-4*I)},query:{environment:{id:RAILWAY_SCOPE.environmentId},resultType:'rows',warnings:[],range:{start:iso(boundary-5*I),end:iso(now-1000)},rows:{columns:['timestamp','service','deployment','message','attributes'].map(name=>({name})),hasMore:{older:false,newer:false},rows}}};
}
test('full structured log and current deployment scope; old deployment cannot supply a quarter',()=>{
 const f=report(),r=reviewScopedRailway(f);
 assert.equal(r.latestDeploymentReady,true);assert.equal(r.activeDeploymentRounds,4);
 const mixed=report(b,[success(b-3*I,old),...four(b).slice(1)]);
 assert.equal(reviewScopedRailway(mixed).latestDeploymentReady,false);
 assert.equal(reviewScopedRailway(report(b,[...four(b),success(b,old)])).latestDeploymentReady,false);
 f.deployment.status='CRASHED';assert.equal(reviewScopedRailway(f).latestDeploymentReady,false);
});
test('full log faults and unsafe component flags cannot be hidden by choosing positive rows',()=>{
 const f=report(b,[...four(b),row(b+6000,{status:'blocked',receipts:15,boundary:null,unclassified:['new'],transactionsSent:0})]);
 assert.equal(reviewScopedRailway(f).runtime.consecutiveCleanRounds,0);
 for(const component of ['supervisor','mainnet-discovery','unknown']){
  const x=report(b,[row(b-4*I,{component,transactionsSent:1}),...four(b)]);
  assert.equal(reviewScopedRailway(x).runtime.status,'blocked-unsafe-round-report');
 }
 const x=report(b,[...four(b),row(b+6500,{component:'supervisor',event:'stopping',reason:'analytics-exit',transactionsSent:0})]);
 assert.equal(reviewScopedRailway(x).runtime.consecutiveCleanRounds,0);
});
test('reject mis-scoped, clipped, malformed, or stale source data; no uncertainty becomes an approval',()=>{
 for(const mutate of [
  x=>x.scope.serviceId=old,x=>x.deployment.environmentId=old,x=>x.deployment.branch='devnet-payment-planner',
  x=>x.observedDeploymentAt=x.now-60001,x=>x.query.environment.id=old,x=>x.query.rows.columns.pop(),
  x=>x.query.rows.rows[0][1]=old,x=>x.query.rows.rows[0][0]='2026-02-30 12:00:00.000',
  x=>x.query.rows.hasMore.older=true,x=>x.query.warnings.push({code:'W_RANGE_CLAMPED'}),
  x=>x.query.rows.rows[0][4]=null
 ]){
  const f=report();mutate(f);assert.throws(()=>reviewScopedRailway(f));
  const r=reviewCombinedDevnetReadiness(f);assert.equal(r.status,'blocked-review-required');assert.equal(r.launchAuthorized,false);assert.equal(r.transactionsSent,0);assert.equal(r.spendableLamports,'0');
 }
});
function syntheticRows(){
 const activity=TEST_RECEIPTS.map(([type,signature],i)=>({type,signature,slot:i,time:i,volume:'0',claimed:'0',airdropped:'0',purchases:[],payments:[]}));
 activity[1].volume='10';activity[2].volume='20';
 activity[14].payments=TESTNET.holders.map(wallet=>({wallet,lamports:'1'}));
 return {activity,funding:[{type:'isolated-devnet-funding',signature:'fixture',slot:100,time:100,lamports:'500000000',recipient:'4A1X1i1jh8PKAJg3MKpDMuymXuGQJKTzrWSLPsUEgYst'}]};
}
test('canonical history digest detects redistribution with unchanged aggregate; fixtures never pass the actual pin',()=>{
 const f=syntheticRows(),digest=fixedSiteReceiptDigest(f.activity,f.funding);
 const reordered=structuredClone(f);reordered.activity.reverse();reordered.activity[0].payments.reverse();
 assert.equal(fixedSiteReceiptDigest(reordered.activity,reordered.funding),digest);
 f.activity[1].volume='11';f.activity[2].volume='19';
 assert.notEqual(fixedSiteReceiptDigest(f.activity,f.funding),digest);
 assert.throws(()=>checkPinnedSiteReceipts(f),/digest disagrees/);
 assert.throws(()=>fixedSiteReceiptDigest(f.activity.slice(1),f.funding),/Incomplete/);
 const duplicate=syntheticRows();duplicate.activity[1]=duplicate.activity[0];assert.throws(()=>fixedSiteReceiptDigest(duplicate.activity,duplicate.funding),/Duplicate/);
});
// Optional private operator export regression. Do not commit the input or
// normalized receipt contents. The time, balances and Railway rows below are
// synthetic; only the historical receipt rows come from the actual export.
test('original private export binds historical rows to the integrated gate; stale or altered reports block',{skip:!process.env.HERD_PRIVATE_FIXED_EXPORT},async()=>{
 const bundle=JSON.parse(await readFile(process.env.HERD_PRIVATE_FIXED_EXPORT,'utf8'));
 assert.equal(deriveOriginalActivityDigest(bundle),ORIGINAL_ACTIVITY_DIGEST);
 const {txs}=inspectFixedBundle(bundle),activity=TEST_RECEIPTS.map(([type,sig])=>classifyTestReceipt(type,sig,txs.get(sig)));
 const fund=MANIFEST.find(x=>x.campaign==='signer'&&x.label==='funding'),funding=[classifyTestFunding(fund.signature,txs.get(fund.signature))];
 const f=report(),holders=TESTNET.holders.map(wallet=>{
  const buy=activity.find(x=>x.purchases.some(y=>y.wallet===wallet)),purchased=buy.purchases.find(y=>y.wallet===wallet).atomicAmount,r=rank(f.now-buy.time);
  return {wallet,boughtAt:buy.time,purchasedAtomic:purchased,tokenAtomic:purchased,eligibleAtomic:purchased,actualRank:r?.[2]??'Not eligible',actualPower:String(r?BigInt(purchased)*BigInt(r[1]):0n),paidLamports:String(activity.flatMap(x=>x.payments).filter(x=>x.wallet===wallet).reduce((a,x)=>a+BigInt(x.lamports),0n))};
 });
 f.snapshot={network:'devnet',scope:'Known test receipts; unclassified activity excluded',updatedAt:f.now,transactionsEnabled:false,unclassified:[],transactions:15,activity,funding,holders,volumeLamports:'1224126164',claimedLamports:'27828931',paidLamports:'14757766',rewardAvailableLamports:'0',treasuryBalanceLamports:'0',walletsReached:1,convertedBuyers:1,conversionRate:1,retention24h:f.now-holders.find(h=>h.wallet===TESTNET.holders[0]).boughtAt>=86400000?1:null};
 f.tick=testRoundTick(null,f.snapshot,f.now);
 const r=reviewCombinedDevnetReadiness(f);
 assert.equal(r.status,'current-fixed-devnet-reports-consistent');assert.equal(r.siteAligned,true);assert.equal(r.launchAuthorized,false);assert.equal(r.completeHistoryVerified,false);
 const recovery=await reviewDevnetRecoveryReadiness(f);assert.equal(recovery.reportConsistencyStatus,'current-fixed-devnet-reports-consistent');assert.equal(recovery.status,'blocked-recovery-review-required');assert.equal(recovery.incidentEvidence.missing.length,3);assert.equal(recovery.restartAuthorized,false);
 const blocked=structuredClone(f);blocked.snapshot.unclassified=Object.values(RECOVERY_INCIDENTS);blocked.tick.status='blocked';blocked.tick.reason='Stop: unresolved activity';
 const blockedReport=await reviewDevnetRecoveryReadiness(blocked);
 assert.equal(blockedReport.blockedSiteIncidentReport.knownIncidentSetMatches,true);
 assert.equal(blockedReport.blockedSiteIncidentReport.knownReceiptCount,15);
 assert.equal(blockedReport.blockedSiteIncidentReport.currentSiteReport,false);
 assert(blockedReport.blockers.includes('site-unresolved-activity'));assert(!blockedReport.blockers.includes('fixed-site-evidence-invalid'));
 blocked.snapshot.unclassified.push('Y'.repeat(64));const additional=await reviewDevnetRecoveryReadiness(blocked);
 assert.equal(additional.blockedSiteIncidentReport.additionalIncidentCount,1);assert(additional.blockers.includes('additional-site-incident-review-required'));
 blocked.snapshot.unclassified.push('Y'.repeat(64));assert((await reviewDevnetRecoveryReadiness(blocked)).blockers.includes('blocked-site-evidence-invalid'));
 const altered=structuredClone(f);const xs=altered.snapshot.activity.filter(r=>BigInt(r.volume)>0n);xs[0].volume=String(BigInt(xs[0].volume)+1n);xs[1].volume=String(BigInt(xs[1].volume)-1n);
 assert(reviewCombinedDevnetReadiness(altered).blockers.includes('fixed-site-evidence-invalid'));
 const badRetention=structuredClone(f);badRetention.snapshot.retention24h=badRetention.snapshot.retention24h===1?0:1;assert(reviewCombinedDevnetReadiness(badRetention).blockers.includes('fixed-site-evidence-invalid'));
 const stale=report(b+2*I);const rr=reviewCombinedDevnetReadiness({...stale,snapshot:f.snapshot,tick:f.tick});
 assert(rr.blockers.includes('site-report-stale'));assert.equal(rr.siteAligned,false);
 const crash=structuredClone(f);crash.deployment.status='CRASHED';assert(reviewCombinedDevnetReadiness(crash).blockers.includes('railway-deployment-not-running'));
});

test('recovery gate remains closed without incident evidence even when logs are clean',async()=>{
 const f=report(),r=await reviewDevnetRecoveryReadiness(f);assert.equal(r.railway.latestDeploymentReady,true);assert.equal(r.incidentEvidence.status,'blocked-missing-incident-evidence');assert.equal(r.incidentEvidence.missing.length,3);assert.equal(r.restartAuthorized,false);assert.equal(r.launchAuthorized,false);
 const invalid=await reviewDevnetRecoveryReadiness(f,[{signature:'invalid'}]);assert(invalid.blockers.includes('blocked-incompatible-incident-evidence'));assert.equal(invalid.transactionsSent,0);
});
