import {test} from 'node:test';
import assert from 'node:assert/strict';
import {Keypair} from '@solana/web3.js';
import {draftLaunch} from './launch-draft.mjs';
const args=()=>({executionWallet:Keypair.generate().publicKey.toBase58(),treasuryWallet:Keypair.generate().publicKey.toBase58()});
test('confirmed fixed supply, lock and fee settings validate for sample SOL prices',()=>{for(const price of [75,100,150,200,250]){const d=draftLaunch({...args(),solUsd:price});assert.equal(d.totalSupply,1e9);assert.equal(d.initialMarketCapSol,30);assert.equal(d.migrationMarketCapSol,33000/price);assert.equal(d.partnerPermanentLockedLiquidityPercentage,100);assert.equal(d.initialBuyTradingFeeLamports,'165000000');assert.equal(d.initialBuyProtocolFeeLamports,'33000000');assert.equal(d.mainnetReady,false);assert.equal(d.transactionsSent,0)}});
test('reject invalid quote or inverted migration',()=>{for(const price of [0,NaN,Infinity,1100,1200])assert.throws(()=>draftLaunch({...args(),solUsd:price}))});
test('reject combined custody',()=>{const a=args();assert.throws(()=>draftLaunch({...a,treasuryWallet:a.executionWallet,solUsd:100}))});
