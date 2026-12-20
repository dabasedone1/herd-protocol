import {test} from 'node:test';
import assert from 'node:assert/strict';
import {Keypair,PublicKey} from '@solana/web3.js';
import {deriveDbcPoolAddress,deriveDbcTokenVaultAddress} from '@meteora-ag/dynamic-bonding-curve-sdk';
import {previewPartnerClaim,splitNetNativeFee} from './claim-preview.mjs';
function fixture(){
 const addr=()=>Keypair.generate().publicKey;
 const quoteMint=new PublicKey('So11111111111111111111111111111111111111112');
 const expected={execution:addr(),treasury:addr(),config:addr(),mint:addr()};
 expected.pool=deriveDbcPoolAddress(quoteMint,expected.mint,expected.config);
 const config={quoteMint,feeClaimer:expected.execution,creatorTradingFeePercentage:0,quoteTokenFlag:0,poolFees:{baseFee:{cliffFeeNumerator:33000000n,baseFeeMode:0,firstFactor:0,secondFactor:0,thirdFactor:0},dynamicFee:{initialized:0}},collectFeeMode:0,transferFeeBasisPoints:0,tokenType:0,migrationOption:1,migrationFeeOption:6,migratedPoolFeeBps:330,migratedDynamicFee:0,migratedPoolBaseFeeMode:0,migratedCollectFeeMode:0};
 const pool={config:expected.config,baseMint:expected.mint,creator:expected.treasury,isMigrated:0,baseVault:deriveDbcTokenVaultAddress(expected.pool,expected.mint),quoteVault:deriveDbcTokenVaultAddress(expected.pool,quoteMint),partnerBaseFee:0n,partnerQuoteFee:5000n};
 return {expected,config,pool,maxQuoteLamports:'1000'};
}
test('unsigned exact instruction, capped quote amount and only execution signer',async()=>{const x=fixture(),r=await previewPartnerClaim(x);assert.equal(r.maxQuoteLamports,'1000');assert.equal(r.spendableNativeLamports,'0');assert.equal(r.transactionsSent,0);assert.equal(r.instruction.accounts.filter(a=>a.signer).length,1);assert.equal(r.instruction.accounts.find(a=>a.signer).address,x.expected.execution.toBase58());assert.equal(Buffer.from(r.instruction.dataHex,'hex').readBigUInt64LE(16),1000n)});
test('never claims beyond observed fees',async()=>{const x=fixture();x.maxQuoteLamports='9000';assert.equal((await previewPartnerClaim(x)).maxQuoteLamports,'5000')});
test('reject incorrect vault, pool, authority, creator fees, migrated pool, base fees, no quote fees, zero cap, token program mismatch',async()=>{for(const mutate of [x=>x.pool.baseVault=x.expected.treasury,x=>x.expected.pool=x.expected.treasury,x=>x.config.feeClaimer=x.expected.treasury,x=>x.config.creatorTradingFeePercentage=100,x=>x.pool.isMigrated=1,x=>x.pool.partnerBaseFee=1n,x=>x.pool.partnerQuoteFee=0n,x=>x.maxQuoteLamports='0',x=>x.config.quoteTokenFlag=1,x=>x.maxQuoteLamports='1.5']){const x=fixture();mutate(x);await assert.rejects(previewPartnerClaim(x))}});
test('approved split exactly conserves received net lamports',()=>{assert.deepEqual(splitNetNativeFee('264000000'),{airdropLamports:'120000000',rewardLamports:'144000000',totalLamports:'264000000'});for(let i=0n;i<500n;i++){const r=splitNetNativeFee(i);assert.equal(BigInt(r.airdropLamports)+BigInt(r.rewardLamports),i)}assert.throws(()=>splitNetNativeFee('-1'))});
