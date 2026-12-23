import test from 'node:test';
import assert from 'node:assert/strict';
import {reviewObservedSettlementBudget} from './observed-settlement-budget.mjs';

const review=observations=>reviewObservedSettlementBudget({network:'devnet',mode:'read-only',observations});
function fixture(actions,opening=1000000n){
 let before=opening;
 return actions.map(([kind,principal,fee,extra={}],i)=>{
  const n=BigInt(principal),f=BigInt(fee);
  const after=kind==='claim'?before+n-f:kind==='excluded-test-debit'?before-n:before-n-f;
  const out={id:'invented-'+i,kind,slot:i+1,time:i+1,before:String(before),after:String(after),principal:String(n),fee:String(f),...extra};
  before=after;
  return out;
 });
}

test('invented closed cohorts preserve native conservation and compare cohort vs individual claim floors',()=>{
 const observations=fixture([
  ['claim',528,1],['buyback',40,1,{tokenRaw:'25000000'}],
  ['delivery',20,1,{tokenRaw:'10000000',recipientId:'invented-recipient'}],
  ['excluded-test-debit',111,2],['reward',280,1],
  ['claim',133,1],['claim',133,1],['reward',141,1]
 ]);
 const result=review(observations);
 assert.equal(result.grossClaimLamports,'794');
 assert.equal(result.closingTreasuryLamports,String(1000000n+794n-3n-41n-21n-111n-421n-2n));
 assert.equal(result.excludedTestDebitsLamports,'111');
 assert.equal(result.historicalAggregate.growthAccountingResidualLamports,'298');
 assert.equal(result.historicalAggregate.reserveAccountingResidualLamports,'8');
 assert.equal(result.historicalPerClaim.rewardAccountingResidualLamports,'-1');
 assert.equal(result.historicalPerClaim.maximumObservedRewardShortfallLamports,'1');
 assert.equal(result.rounds[1].aggregateReserveRoundingDifferenceLamports,'-1');
 assert.equal(result.hypotheticalLaunchPerClaim.growthAfterClaimAndDeliveryCostsLamports,'295');
 assert.equal(result.hypotheticalLaunchPerClaim.rewardAfterObservedPaymentsLamports,'13');
 assert.equal(result.hypotheticalLaunchPerClaim.separateRewardFeeFundingRequiredLamports,'2');
 assert.equal(result.accountingAcquiredInventoryResidualRaw,'15000000');
 assert.equal(result.maximumObservedInventoryShortfallRaw,'0');
 assert.equal(result.spendableLamports,'0');
 assert.equal(result.spendableTokenAmount,'0');
 assert.equal(result.eligibleRecipients,0);
 for(const field of ['completeHistoryVerified','rawReceiptSourceAuthenticated','finalityIndependentlyVerified','fundingProvenanceVerified','inventoryAttributionVerified','reservationReleaseAuthorized','retryAuthorized'])assert.equal(result[field],false);
 assert.equal(result.transactionsSent,0);
 assert.equal(JSON.stringify(result).includes('invented-recipient'),false);
 assert.deepEqual(review(JSON.parse(JSON.stringify(observations))),result);
});

test('invented opening balance and later claims cannot erase prefix acquisition or fee deficits',()=>{
 const rows=fixture([
  ['delivery',60,1,{tokenRaw:'10000000',recipientId:'invented'}],
  ['buyback',90,1,{tokenRaw:'20000000'}],
  ['claim',528,10],['reward',280,1],['claim',1056,1],['reward',560,1]
 ]);
 const result=review(rows);
 assert.equal(result.historicalAggregate.maximumObservedGrowthShortfallLamports,'152');
 assert.equal(result.historicalPerClaim.maximumObservedGrowthShortfallLamports,'152');
 assert.equal(result.historicalAggregate.maximumObservedReserveShortfallLamports,'3');
 assert.equal(result.maximumObservedInventoryShortfallRaw,'10000000');
 assert.equal(result.accountingAcquiredInventoryResidualRaw,'10000000');
 assert.ok(BigInt(result.historicalAggregate.reserveAccountingResidualLamports)>0n);
 assert.ok(BigInt(result.historicalAggregate.growthAccountingResidualLamports)>0n);
 assert.equal(result.reservationReleaseAuthorized,false);
 assert.equal(result.transactionsSent,0);
});

test('incomplete, duplicate, altered, oversized or cross-network evidence is rejected',()=>{
 const rows=fixture([
  ['claim',528,1],['buyback',40,1,{tokenRaw:'25000000'}],
  ['delivery',20,1,{tokenRaw:'10000000',recipientId:'invented'}],['reward',280,1]
 ]);
 for(const mutation of [
  a=>a[1].id=a[0].id,a=>a[1].slot=a[0].slot,a=>a[1].time=0,
  a=>a[1].before='1',a=>a[2].after='2',a=>a[3].principal='281',
  a=>a.pop(),a=>a[0].kind='unknown',a=>a[0].principal='18446744073709551616',
  a=>a[0].principal=528,a=>a[1].tokenRaw='0',a=>a[2].tokenRaw='9999999',
  a=>a[3].unexpectedAuthorization=true,a=>a[0].fee='0',a=>a[0].principal='0528',
  a=>a[2].recipientId='',a=>Object.defineProperty(a[0],'hidden',{value:1}),a=>Object.setPrototypeOf(a[0],{private:'invalid'}),a=>Object.defineProperty(a[0],'principal',{get:()=> '528',enumerable:true})
 ]){const bad=structuredClone(rows);mutation(bad);assert.throws(()=>review(bad));}
 const double=fixture([['claim',1056,1],['buyback',40,1,{tokenRaw:'25000000'}],['delivery',20,1,{tokenRaw:'10000000',recipientId:'invented'}],['delivery',20,1,{tokenRaw:'10000000',recipientId:'invented'}],['reward',560,1]]);
 assert.throws(()=>review(double),/Duplicate/);
 assert.throws(()=>review([]),/Bounded/);
 assert.throws(()=>review(new Array(10001).fill(rows[0])),/Bounded/);
 assert.throws(()=>reviewObservedSettlementBudget({network:'mainnet-beta',mode:'read-only',observations:rows}),/devnet/);
 assert.throws(()=>reviewObservedSettlementBudget({network:'devnet',mode:'live',observations:rows}),/devnet/);
});
