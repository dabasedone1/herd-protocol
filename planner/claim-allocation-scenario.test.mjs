import test from 'node:test';
import assert from 'node:assert/strict';
import {TESTNET} from '../analytics.mjs';
import {claimAllocationScenarioDigest,compareClaimAllocationScenario} from './claim-allocation-scenario.mjs';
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
