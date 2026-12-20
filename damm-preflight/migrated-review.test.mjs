import {test} from 'node:test';import assert from 'node:assert/strict';
import {Keypair,PublicKey} from '@solana/web3.js';
import {CP_AMM_PROGRAM_ID,derivePoolAddress,derivePositionAddress,derivePositionNftAccount,deriveTokenVaultAddress} from '@meteora-ag/cp-amm-sdk';
import {TOKEN_2022_PROGRAM_ID} from '@solana/spl-token';import BN from 'bn.js';import {reviewMigratedPosition} from './migrated-review.mjs';
const wsol=new PublicKey('So11111111111111111111111111111111111111112'),bn=x=>new BN(x),zero=()=>bn(0),key=()=>Keypair.generate().publicKey;
function fixture(){
 const expected={execution:key(),treasury:key(),mint:key(),nftMint:key(),migrationConfig:key(),poolAccountOwner:CP_AMM_PROGRAM_ID,positionAccountOwner:CP_AMM_PROGRAM_ID};
 expected.pool=derivePoolAddress(expected.migrationConfig,expected.mint,wsol);expected.position=derivePositionAddress(expected.nftMint);expected.nftAccount=derivePositionNftAccount(expected.nftMint);
 const data=Buffer.alloc(32);data.writeBigUInt64LE(33000000n);
 const pool={tokenAMint:expected.mint,tokenBMint:wsol,tokenAVault:deriveTokenVaultAddress(expected.mint,expected.pool),tokenBVault:deriveTokenVaultAddress(wsol,expected.pool),collectFeeMode:1,tokenAFlag:0,tokenBFlag:0,poolStatus:0,poolFees:{baseFee:{baseFeeInfo:{data}},protocolFeePercent:20,dynamicFee:{initialized:0},compoundingFeeBps:0},permanentLockLiquidity:bn(100),liquidity:bn(100),feeAPerLiquidity:Buffer.alloc(32),feeBPerLiquidity:Buffer.alloc(32),rewardInfos:[{initialized:0},{initialized:0}]};
 const position={pool:expected.pool,nftMint:expected.nftMint,unlockedLiquidity:zero(),vestedLiquidity:zero(),permanentLockedLiquidity:bn(100),delegatePermission:0,feeAPending:zero(),feeBPending:bn(120),feeAPerTokenCheckpoint:Buffer.alloc(32),feeBPerTokenCheckpoint:Buffer.alloc(32),rewardInfos:[{rewardPendings:zero()},{rewardPendings:zero()}]};
 const account=Buffer.alloc(165);expected.nftMint.toBuffer().copy(account,0);expected.execution.toBuffer().copy(account,32);account.writeBigUInt64LE(1n,64);account[108]=1;
 const mint=Buffer.alloc(82);mint.writeBigUInt64LE(1n,36);mint[45]=1;
 const info=data=>({owner:TOKEN_2022_PROGRAM_ID,data,executable:false,lamports:1000});
 return {pool,position,expected,nftAccount:info(account),nftMintAccount:info(mint),maxClaimLamports:200};
}
test('correct permanent position and NFT ownership can match offline; no claim authority granted',()=>{const r=reviewMigratedPosition(fixture());assert.equal(r.status,'offline-damm-position-check-matches',JSON.stringify(r));assert.equal(r.nativeSpendableLamports,'0');assert.equal(r.mainnetReady,false);assert.equal(r.claimInstructionHasOnChainAmountCap,false)});
test('reject incorrect role, vault, mint, position, fee, protocol share, lock, delegation, wrong account and excess fees',()=>{for(const change of [x=>x.expected.execution=key(),x=>x.pool.tokenAVault=key(),x=>x.pool.tokenAMint=key(),x=>x.position.pool=key(),x=>x.pool.collectFeeMode=0,x=>x.pool.poolFees.baseFee.baseFeeInfo.data.writeBigUInt64LE(30000000n),x=>x.pool.poolFees.protocolFeePercent=19,x=>x.position.unlockedLiquidity=bn(1),x=>x.position.delegatePermission=1,x=>x.nftAccount.data[108]=2,x=>x.nftAccount.data.writeUInt32LE(1,72),x=>x.position.feeBPending=bn(201),x=>x.position.feeAPending=bn(1),x=>x.expected.migrationConfig=key(),x=>x.expected.positionAccountOwner=key()]){const x=fixture();change(x);assert.equal(reviewMigratedPosition(x).status,'damm-position-review-blocked')}});
