import {test} from 'node:test';
import assert from 'node:assert/strict';
import {custodyConfig,isSolanaAddress} from './custody-config.mjs';
const execution='So11111111111111111111111111111111111111112',treasury='EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v'; // public test fixtures, not actual custody addresses
test('public configuration validates distinct 32-byte base58 keys and never authorizes signing',()=>{
 assert.equal(custodyConfig({}).status,'public-wallets-not-configured');
 const x=custodyConfig({HERD_EXECUTION_WALLET:execution,HERD_TREASURY_WALLET:treasury});
 assert.equal(x.exclusions.length,2);assert.equal(x.signingEnabled,false);assert.equal(x.ownershipVerified,false);
 for(const env of [{HERD_EXECUTION_WALLET:execution},{HERD_EXECUTION_WALLET:execution,HERD_TREASURY_WALLET:execution},{HERD_EXECUTION_WALLET:'1'.repeat(32),HERD_TREASURY_WALLET:treasury},{HERD_EXECUTION_WALLET:'z'.repeat(44),HERD_TREASURY_WALLET:treasury}])assert.throws(()=>custodyConfig(env),/distinct/);
 assert.equal(isSolanaAddress('1'.repeat(33)),false);
});
