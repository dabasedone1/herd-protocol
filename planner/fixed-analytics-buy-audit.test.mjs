import test from 'node:test';
import assert from 'node:assert/strict';
import {reconcileObservedHolderPurchases} from './fixed-analytics-buy-audit.mjs';
const fixture=()=>({wallets:['holder'],treasury:'treasury',dropSignature:'drop',buys:[{wallet:'holder',kind:'sponsored-buy',eligibleTraderVerified:false,signature:'purchase',baseAccount:'holder-token',tokenCredit:'20000000'}],
 ledger:{accounts:[{owner:'holder',atomicAmount:'30000000'}],observations:[{signature:'drop',moves:[{sourceOwner:'treasury',destinationOwner:'holder',destination:'holder-token',atomicAmount:'10000000'}]},{signature:'purchase',moves:[{sourceOwner:'vault',destinationOwner:'holder',destination:'holder-token',atomicAmount:'20000000'}]}]}});
test('observed holder balance separates sponsored purchase from airdrop; never verified age or entitlement',()=>{
 const [r]=reconcileObservedHolderPurchases(fixture());
 assert.equal(r.purchasedAtomic,'20000000');assert.equal(r.airdropAtomic,'10000000');assert.equal(r.observedClosingAtomic,'30000000');assert.equal(r.eligibleTraderVerified,false);assert.equal(r.holdingAgeVerified,false);assert.equal(r.spendableTokenAmount,'0');
});
test('fails closed on unexplained credit, mismatched purchase, holder outgoing transfer, wrong airdrop or missing evidence',()=>{
 for(const edit of [x=>x.buys[0].tokenCredit='20000001',x=>x.buys[0].baseAccount='wrong',x=>x.ledger.observations[0].moves[0].sourceOwner='wrong',x=>x.ledger.observations[1].moves.push({sourceOwner:'holder',destinationOwner:'treasury',atomicAmount:'1'}),x=>x.ledger.accounts[0].atomicAmount='30000001',x=>x.ledger.observations.pop(),x=>x.buys[0].eligibleTraderVerified=true]){
  const f=fixture();edit(f);assert.throws(()=>reconcileObservedHolderPurchases(f));
 }
});
