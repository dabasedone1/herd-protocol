import test from 'node:test';
import assert from 'node:assert/strict';
import {TESTNET} from '../analytics.mjs';
import {claimAllocationScenarioDigest} from './claim-allocation-scenario.mjs';
import {compareLaunchObservationBudget,reviewPairedLaunchObservationBudget} from './paired-launch-budget-review.mjs';
const I=900000;
const proposal={network:'devnet',mode:'hypothetical-claim-time',campaign:'invented',mint:TESTNET.mint,treasury:TESTNET.treasury,pools:[TESTNET.dbc,TESTNET.damm],launchAt:I,announcements:[{announcedAt:I,policy:{version:2,effectiveAt:2*I,airdrop:60,reward:144,liquidity:60,reserve:0}}]};
function fixture(actions,opening={slot:1,treasuryLamports:'10000000',inventoryRaw:'20000000'}){
 let b={treasuryLamports:opening.treasuryLamports,inventoryRaw:opening.inventoryRaw};
 const observations=actions.map(([kind,dt,di,extra],i)=>{
  const after={treasuryLamports:String(BigInt(b.treasuryLamports)+BigInt(dt)),inventoryRaw:String(BigInt(b.inventoryRaw)+BigInt(di))};
  const row={kind,signature:'invented-'+i,slot:i+2,order:0,time:I+i,transactionFeeLamports:'1',transactionsSent:0,receiptDigest:'a'.repeat(64),balanceEvidence:{before:b,after},...extra};b=after;return row;
 });
 return {network:'devnet',mode:'read-only',proposal,expectedDigest:claimAllocationScenarioDigest(proposal),opening,closing:{slot:observations.at(-1).slot,...b},asOf:3*I,observations};
}
const claim=(n,time)=>['self-paid-claim',n-1,0,{observedFeeLamports:String(n),observedNetTreasuryIncreaseLamports:String(n-1),...(time===undefined?{}:{time})}];
const buy=(n,raw)=>['treasury-buyback',-n-1,raw,{wallet:TESTNET.treasury,swapInputLamports:String(n),tokenCredit:String(raw),sponsorFundingLamports:'0',baseAccountFundingLamports:'0'}];
const drop=(rent,wallet)=>['expected-delivery',-rent-1,-10000000,{rentLamports:String(rent),deliveredTokenAtomic:'10000000',recipients:[{wallet}]}];
const reward=(n,time)=>['expected-reward',-n-1,0,{paidLamports:String(n),payments:[{wallet:'invented-holder',lamports:String(n)}],...(time===undefined?{}:{time})}];
test('versioned paired budget compares claims in recognition order without spending liquidity or custody credits',()=>{
 const x=fixture([claim(2640),buy(100,30000000),drop(20,'invented-one'),['fixed-external-custody-proof',900,0,{observedExternalCreditLamports:'900'}],['sponsored-buy',-30,0,{wallet:'invented-trader'}],reward(1000),claim(2640,2*I),reward(1700,2*I+1)]);
 // Same finalized block can contain multiple ordered receipts.
 x.observations[2].slot=x.observations[1].slot;x.observations[2].order=1;
 const r=compareLaunchObservationBudget(x);
 assert.deepEqual(r.versions.map(v=>v.amounts.claims),[1,1]);
 assert.equal(r.grossClaimLamports,'5280');assert.equal(r.growthAllocatedLamports,'1800');assert.equal(r.protectedLiquidityLamports,'600');
 assert.equal(r.rewardAllocatedLamports,'2880');assert.equal(r.rewardAccountingResidualLamports,'180');assert.equal(r.growthAccountingResidualLamports,'1676');
 assert.equal(r.separateRewardFeeFundingRequiredLamports,'2');assert.equal(r.excludedCustodyCreditsLamports,'900');assert.equal(r.excludedNonProtocolDebitsLamports,'30');
 assert.equal(r.remainingLinkedAcquiredRaw,'20000000');assert.equal(r.maximumGrowthShortfallLamports,'0');assert.equal(r.unlinkedDeliveryRaw,'0');
 assert.equal(r.spendableLamports,'0');assert.equal(r.spendableTokenAmount,'0');assert.equal(r.reservationReleaseAuthorized,false);assert.equal(r.policyChangeAuthorized,false);assert.equal(r.transactionsSent,0);
 assert.equal(JSON.stringify(r).includes('invented-one'),false);
 assert.deepEqual(compareLaunchObservationBudget(JSON.parse(JSON.stringify(x))),r);
});
test('opening balances and later receipts cannot cure earlier funding gaps or certify delivery from unrelated inventory',()=>{
 const x=fixture([drop(20,'invented-first'),buy(100,20000000),reward(1000),claim(5280),drop(20,'invented-second')]);
 const r=compareLaunchObservationBudget(x);
 assert.equal(r.maximumGrowthShortfallLamports,'122');assert.equal(r.maximumRewardShortfallLamports,'1000');
 assert.equal(r.maximumInventoryShortfallRaw,'10000000');assert.equal(r.unlinkedDeliveryRaw,'10000000');assert.equal(r.remainingLinkedAcquiredRaw,'10000000');
 assert.equal(r.separateRewardFeeFundingRequiredLamports,'1');assert.equal(r.fundingProvenanceVerified,false);
});
test('rejects discontinuity, duplicate deliveries, reward spoof, missing receipt, launch mixing and scope mistakes',async()=>{
 const x=fixture([claim(2640),buy(100,30000000),drop(20,'invented-one'),drop(20,'invented-two'),reward(1000)]);
 for(const edit of [x=>x.observations[1].balanceEvidence.before.treasuryLamports='1',x=>x.observations[1].tokenCredit='1',x=>x.observations[1].wallet='invented-other',x=>x.observations[1].sponsorFundingLamports='1',x=>x.observations[3].recipients[0].wallet='invented-one',x=>x.observations[4].payments[0].lamports='1',x=>x.observations.pop(),x=>x.observations[0].time=I-1,x=>x.observations[0].transactionsSent=1,x=>x.closing.inventoryRaw='1',x=>x.network='mainnet-beta',x=>x.expectedDigest='b'.repeat(64)]){
  const bad=structuredClone(x);edit(bad);assert.throws(()=>compareLaunchObservationBudget(bad));
 }
 await assert.rejects(reviewPairedLaunchObservationBudget({proposal,expectedDigest:x.expectedDigest}),/pins/);
});
