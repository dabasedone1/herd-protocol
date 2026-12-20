import test from 'node:test';import assert from 'node:assert/strict';
import {TESTNET,TEST_RECEIPTS,rank,testRoundTick} from '../analytics.mjs';
import {inspectDevnetSiteReadiness} from './site-devnet-readiness.mjs';
const I=900000,b=100*I,now=b+12000;
function fixture(){
 const rows=TEST_RECEIPTS.map(([type,signature],i)=>({type,signature,slot:i+10,time:b-10*I+i*1000,volume:'0',claimed:'0',airdropped:'0',purchases:[],payments:[]}));
 rows[1].volume='1224126164';rows[2].claimed='27828931';
 for(const [i,n] of [5,12,13].entries())rows[n].purchases=[{wallet:TESTNET.holders[i],atomicAmount:'10000000'}];
 rows[14].payments=[{wallet:TESTNET.holders[0],lamports:'14757766'}];
 const holders=TESTNET.holders.map((wallet,i)=>{
  const boughtAt=rows[[5,12,13][i]].time,r=rank(now-boughtAt);return {wallet,tokenAtomic:'10000000',purchasedAtomic:'10000000',eligibleAtomic:'10000000',boughtAt,actualRank:r[2],actualPower:String(10000000n*BigInt(r[1])),paidLamports:i===0?'14757766':'0'};
 });
 const snapshot={network:'devnet',scope:'Known test receipts; unclassified activity excluded',transactionsEnabled:false,transactions:15,unclassified:[],updatedAt:now,activity:rows,volumeLamports:'1224126164',claimedLamports:'27828931',paidLamports:'14757766',rewardAvailableLamports:'0',treasuryBalanceLamports:'0',holders};
 const tick=testRoundTick(null,snapshot,now);
 const rounds=[b-3*I,b-2*I,b-I,b].map(boundary=>({status:'dry-run only',transactionsSent:0,receipts:15,unclassified:[],boundary,observedAt:boundary+5000}));
 return {network:'devnet',mode:'read-only',now,snapshot,tick,rounds};
}
test('fixed devnet Site freshness requires current matching Railway boundary and four distinct clean rounds',()=>{
 const f=fixture(),r=inspectDevnetSiteReadiness(f);
 assert.equal(r.status,'current-fixed-devnet-report-consistent');assert.equal(r.currentSiteReport,true);assert.equal(r.knownReceipts,15);assert.equal(r.transactionsSent,0);assert.equal(r.eligibleRecipients,0);assert.equal(r.completeHistoryVerified,false);
 const stale=structuredClone(f);stale.snapshot.updatedAt-=I;
 for(const h of stale.snapshot.holders){const q=rank(stale.snapshot.updatedAt-h.boughtAt);h.actualRank=q[2];h.actualPower=String(10000000n*BigInt(q[1]))}
 stale.tick=testRoundTick(null,stale.snapshot,stale.snapshot.updatedAt);
 assert.equal(inspectDevnetSiteReadiness(stale).status,'blocked-site-not-aligned');
 assert.equal(inspectDevnetSiteReadiness({...f,now:b+I+1000}).currentSiteReport,true);
 assert.equal(inspectDevnetSiteReadiness({...f,now:b+I+60000}).status,'blocked-railway-stale');
});
test('reject wrong network, enabled transactions, altered history, synthetic eligibility inflation, missing or unsafe rounds',()=>{
 for(const change of [
  x=>x.network='mainnet-beta',x=>x.snapshot.network='mainnet-beta',x=>x.snapshot.transactionsEnabled=true,x=>x.snapshot.unclassified.push('unknown'),x=>x.snapshot.activity[0].signature=x.snapshot.activity[1].signature,x=>x.snapshot.activity[1].volume='1224126165',x=>x.snapshot.holders[0].eligibleAtomic='20000000',x=>x.snapshot.updatedAt=x.now+1,x=>x.tick.transactionsSent=1,x=>x.tick.totalWeight='1',x=>x.rounds.pop(),x=>x.rounds[1]=x.rounds[0],x=>x.rounds[0].receipts=14,x=>x.rounds[0].unclassified=['unrecognized'],x=>x.rounds[0].transactionsSent=1,x=>x.rounds[0].observedAt=x.rounds[0].boundary+I
 ]){const f=fixture();change(f);assert.throws(()=>inspectDevnetSiteReadiness(f));}
});
