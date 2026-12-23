import test from 'node:test';
import assert from 'node:assert/strict';
import {TESTNET} from '../analytics.mjs';
import {claimAllocationScenarioDigest,compareClaimAllocationScenario,compareLaunchReservationCeilings} from './claim-allocation-scenario.mjs';
const I=900000;
const scenario={network:'devnet',mode:'hypothetical-claim-time',campaign:'synthetic',mint:TESTNET.mint,treasury:TESTNET.treasury,pools:[TESTNET.dbc,TESTNET.damm],launchAt:I,announcements:[{announcedAt:I,policy:{version:2,effectiveAt:2*I,airdrop:60,reward:144,liquidity:60,reserve:0}}]};
const claim=(slot,time)=>({kind:'self-paid-claim',signature:'fixture-'+slot,slot,order:0,time,transactionsSent:0,observedFeeLamports:'2640000',transactionFeeLamports:'5000',observedNetTreasuryIncreaseLamports:'2635000',receiptDigest:'a'.repeat(64)});
const rows=[claim(2,I-1),claim(3,I),{...claim(4,I+1),kind:'fixed-external-custody-proof'},claim(5,2*I)];
const input={proposal:scenario,expectedDigest:claimAllocationScenarioDigest(scenario),observations:rows,openingSlot:1,throughSlot:5,asOf:2*I};
test('hypothetical claim boundaries preserve historical splits and exclude custody credits',()=>{
 const a=compareClaimAllocationScenario(input);
 assert.equal(a.historicalPerClaimReference.gross,'7920000');
 assert.equal(a.historicalPerClaimReference.reward,'4200000');
 assert.equal(a.beforeHypotheticalLaunch.claims,1);
 assert.deepEqual(a.versions.map(x=>x.amounts.claims),[1,1]);
 assert.equal(a.hypotheticalLaunchAllocation.airdrop,'1800000');
 assert.equal(a.hypotheticalLaunchAllocation.reward,'2880000');
 assert.equal(a.hypotheticalLaunchAllocation.liquidity,'600000');
 assert.equal(a.hypotheticalLaunchAllocation.net,'5270000');
 assert.equal(a.spendableLamports,'0');
 assert.equal(a.policyChangeAuthorized,false);
 assert.deepEqual(compareClaimAllocationScenario(input),a);
});
test('scope, replay, order, amount and policy chronology fail closed',()=>{
 for(const observations of [[rows[0],rows[0]], [...rows].reverse(),[{...rows[0],observedNetTreasuryIncreaseLamports:'1'}],[{...rows[0],transactionsSent:1}],[{...rows[0],time:3*I}]]){
  assert.throws(()=>compareClaimAllocationScenario({...input,observations}));
 }
 assert.throws(()=>compareClaimAllocationScenario({...input,expectedDigest:'b'.repeat(64)}));
 assert.throws(()=>claimAllocationScenarioDigest({...scenario,network:'mainnet'}));
 assert.throws(()=>claimAllocationScenarioDigest({...scenario,pools:[TESTNET.dbc,TESTNET.dbc]}));
 assert.throws(()=>claimAllocationScenarioDigest({...scenario,announcements:[{...scenario.announcements[0],announcedAt:3*I}]}));
 assert.throws(()=>claimAllocationScenarioDigest({...scenario,announcements:[{announcedAt:I,policy:{version:2,effectiveAt:2*I,airdrop:120,reward:140,liquidity:0,reserve:4}}]}));
});

test('launch coverage keeps liquidity inert and identifies the separate reward network fee deficit',()=>{
 const a=compareClaimAllocationScenario(input);
 const ceilings={acquisitionLamports:'1000000',protectedDeliveryLamports:'600000',rewardPrincipalLamports:'2800000',rewardFeeLamports:'10000'};
 const x=compareLaunchReservationCeilings({allocation:a.hypotheticalLaunchAllocation,ceilings});
 assert.equal(x.growthAfterClaimFeesLamports,'1790000');assert.equal(x.protectedLiquidityLamports,'600000');
 assert.equal(x.growthShortfallLamports,'0');assert.equal(x.rewardPrincipalShortfallLamports,'0');assert.equal(x.separateRewardFeeFundingRequiredLamports,'10000');assert.equal(x.netCustodyReferenceShortfallLamports,'0');assert.equal(x.allReferenceCeilingsCovered,false);
 const more=compareLaunchReservationCeilings({allocation:a.hypotheticalLaunchAllocation,ceilings:{...ceilings,protectedDeliveryLamports:'900000',rewardPrincipalLamports:'3000000'}});
 assert.equal(more.growthShortfallLamports,'110000');assert.equal(more.rewardPrincipalShortfallLamports,'120000');assert.equal(more.netCustodyReferenceShortfallLamports,'240000');
 assert.equal(more.spendableLamports,'0');assert.equal(more.transactionsSent,0);assert.equal(more.actualAllocationVerified,false);assert.equal(more.reservationReleaseAuthorized,false);
 assert.throws(()=>compareLaunchReservationCeilings({allocation:{...a.hypotheticalLaunchAllocation,reserve:'1'},ceilings}),/conservation/);
 assert.throws(()=>compareLaunchReservationCeilings({allocation:{...a.hypotheticalLaunchAllocation,net:'1'},ceilings}),/conservation/);
});
test('no pre-launch receipts or liquidity can offset a missing growth allocation',()=>{
 const allocation={claims:1,gross:'264',fee:'100',net:'164',airdrop:'0',reward:'144',liquidity:'120',reserve:'0'};
 const ceilings={acquisitionLamports:'1',protectedDeliveryLamports:'1',rewardPrincipalLamports:'144',rewardFeeLamports:'1'};
 const r=compareLaunchReservationCeilings({allocation,ceilings});
 assert.equal(r.claimFeeShortfallLamports,'100');assert.equal(r.growthShortfallLamports,'2');assert.equal(r.netCustodyReferenceShortfallLamports,'103');assert.equal(r.feeFundingSourceVerified,false);
 const empty=compareLaunchReservationCeilings({allocation:{claims:0,gross:'0',fee:'0',net:'0',airdrop:'0',reward:'0',liquidity:'0',reserve:'0'},ceilings});
 assert.equal(empty.growthShortfallLamports,'2');assert.equal(empty.rewardPrincipalShortfallLamports,'144');
});
