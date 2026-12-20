import {test} from 'node:test';
import assert from 'node:assert/strict';
import {Keypair} from '@solana/web3.js';
import {reviewDbcConfig,inspectMainnetDbc} from './review.mjs';
function f(){
 const address=()=>Keypair.generate().publicKey;
 const expected={execution:address(),treasury:address(),config:address(),mint:address()};
 const config={quoteMint:'So11111111111111111111111111111111111111112',feeClaimer:expected.execution,creatorTradingFeePercentage:50,poolFees:{baseFee:{cliffFeeNumerator:33000000n,baseFeeMode:0,firstFactor:0,secondFactor:0,thirdFactor:0},dynamicFee:{initialized:0}},collectFeeMode:0,transferFeeBasisPoints:0,tokenType:0,migrationOption:1,migrationFeeOption:6,migratedPoolFeeBps:330,migratedDynamicFee:0,migratedPoolBaseFeeMode:0,migratedCollectFeeMode:0};
 const pool={poolState:{config:expected.config,baseMint:expected.mint,creator:expected.execution,isMigrated:0}};
 return {expected,config,pool};
}
test('matching static fee and both claim roles; still not a launch authorization',()=>{const r=reviewDbcConfig(f());assert.equal(r.status,'dbc-read-only-configuration-matches');assert.equal(r.mainnetReady,false);assert.equal(r.migratedPositionAuthorityVerified,false)});
test('wrong fee claimer, creator, fee and migration block',()=>{const x=f();x.config.feeClaimer=x.expected.treasury;x.pool.poolState.creator=x.expected.treasury;x.config.poolFees.baseFee.cliffFeeNumerator=30000000n;x.config.migratedPoolFeeBps=300;const r=reviewDbcConfig(x);assert.equal(r.status,'dbc-config-review-blocked');for(const k of ['partnerClaimAuthority','creatorClaimAuthority','static330Bps','migrationStatic330Bps'])assert.equal(r.checks[k],false)});
test('missing pool or different mint cannot be ready',()=>{const x=f();x.pool.poolState.baseMint=x.expected.treasury;assert.equal(reviewDbcConfig(x).checks.mintIdentity,false);delete x.pool;assert.equal(reviewDbcConfig(x).status,'dbc-config-review-blocked')});
test('missing config blocks before network',async()=>{const r=await inspectMainnetDbc({env:{HERD_ENABLE_TRANSACTIONS:'false'},fetchImpl:()=>{throw Error('must not call')}});assert.equal(r.status,'dbc-read-only-preflight-blocked');assert.equal(r.transactionsSent,0)});
