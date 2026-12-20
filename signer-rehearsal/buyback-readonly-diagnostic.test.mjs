import {test} from 'node:test';
import assert from 'node:assert/strict';
import {diagnoseBuyback} from './buyback-readonly-diagnostic.mjs';
test('read-only diagnostic refuses mainnet, enabled settlement, and missing configuration before RPC',async()=>{
 let calls=0;
 const conn={getGenesisHash:async()=>{calls++;throw Error('unreachable')}};
 const env={HERD_NETWORK:'devnet',HERD_ENABLE_TRANSACTIONS:'false',HERD_FUNDED_BUYBACK_MODE:'disabled',HERD_FUNDED_CLAIM_MODE:'disabled',HERD_FUNDED_UNWRAP_MODE:'disabled',HERD_FUNDED_DUAL_MODE:'disabled',HERD_DUAL_PROOF_MODE:'disabled',HERD_DEVNET_SETTLEMENT:'false',HERD_TURNKEY_POLICY_PROOF:'false',RAILWAY_VOLUME_MOUNT_PATH:'/signer-data'};
 for(const variant of [{...env,HERD_NETWORK:'mainnet'},{...env,HERD_ENABLE_TRANSACTIONS:'true'},{...env,HERD_FUNDED_BUYBACK_MODE:'signer'},{}]){
  const r=await diagnoseBuyback({env:variant,conn});assert.equal(r.stage,'configuration');assert.equal(r.transactionsSent,0);
 }
 assert.equal(calls,0);
});
