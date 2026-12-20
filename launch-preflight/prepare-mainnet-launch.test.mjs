import test from 'node:test';
import assert from 'node:assert/strict';
import {Keypair} from '@solana/web3.js';
import {prepareLaunchPreview,APPROVED} from './prepare-mainnet-launch.mjs';
const mint=Keypair.generate().publicKey.toBase58(),config=Keypair.generate().publicKey.toBase58();
const fixture={mint,config,metadataUri:'https://example.com/herd.json',solUsd:59.49,slippageBps:100,transactionsEnabled:false};
test('offline SDK builds two unsigned instruction previews matching approved scope',async()=>{
 const x=await prepareLaunchPreview(fixture);
 assert.equal(x.initialBuyLamports,'5000000000');
 assert.equal(x.startingMarketCapSol,30);
 assert.equal(x.migrationUsdTarget,33000);
 assert.deepEqual([x.grossFeeBps,x.airdropBps,x.rewardsBps,x.meteoraBps],[330,120,144,66]);
 assert.equal(x.permanentLiquidityLockPercent,100);
 assert.equal(x.transactions.length,2);
 assert.deepEqual(x.transactions[0].signers,[APPROVED.deployer,config]);
 assert.deepEqual(x.transactions[1].signers,[APPROVED.deployer,mint]);
 assert.equal(BigInt(x.minimumOutputAtomic),BigInt(x.expectedOutputAtomic)*9900n/10000n);
 assert.ok(x.transactions.every(t=>t.wireBytes<=1232&&t.messageSha256.length===64));
 assert.equal(x.transactionsSent,0);
 assert.equal(x.signingAuthorized,false);
 assert.equal(x.mainnetReady,false);
 assert.equal(x.liveSimulationVerified,false);
 assert.equal(x.liveFundingVerified,false);
 assert.equal(x.metadataVerified,false);
 assert.equal(x.requiresFreshBlockhash,true);
 assert.deepEqual(await prepareLaunchPreview(fixture),x);
});
test('blocks enabled or unspecified transactions',async()=>{
 for(const transactionsEnabled of [true,undefined,'false']) await assert.rejects(prepareLaunchPreview({...fixture,transactionsEnabled}));
});
test('rejects aliases and known devnet scope',async()=>{
 for(const change of [{mint:config},{mint:APPROVED.deployer},{config:APPROVED.execution},{mint:'5z9sLQn77dKb9rcHXNBAMLBQoXGkfsxskjrg8Jv3822j'}]) await assert.rejects(prepareLaunchPreview({...fixture,...change}));
});
test('rejects invalid metadata and slippage',async()=>{
 for(const change of [{metadataUri:'http://example.com/metadata'},{metadataUri:'https://u:p@example.com/metadata'},{slippageBps:101},{slippageBps:-1},{slippageBps:NaN},{slippageBps:0.1},{solUsd:0}]) await assert.rejects(prepareLaunchPreview({...fixture,...change}));
});
