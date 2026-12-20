import test from 'node:test';
import assert from 'node:assert/strict';
import {TESTNET} from '../analytics.mjs';
import {previewDevnetAirdrop as preview} from './devnet-airdrop-preview.mjs';

const owner='TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA';
const account=(type,info)=>({owner,data:{parsed:{type,info}}});
const context={slot:100};
function fixture(overrides={}) {
  const data={
    getGenesisHash:TESTNET.genesis,
    getMinimumBalanceForRentExemption:100,
    getAccountInfo:{context,value:account('mint',{decimals:6,isInitialized:true,freezeAuthority:null})},
    getBalance:{context,value:500},
    getTokenAccountsByOwner:{context,value:[{account:account('account',{
      mint:TESTNET.mint,owner:TESTNET.treasury,state:'initialized',tokenAmount:{amount:'10000000',decimals:6}
    })}]},...overrides
  };
  return {pending:['a','b','c','d'],acquisitionLamports:390n,inventoryLimitRaw:10000000n,
    deliveryFeeCeilingPerWallet:10n,buyFeeCeiling:10n,
    quoteExactOut:async q=>({...q,issuedAt:Date.now(),expiresAt:Date.now()+60000,maxInLamports:q.outRaw/1000000n*2n}),
    rpc:async (method,params)=>{
      assert.ok(Object.hasOwn(data,method));
      if(method==='getMinimumBalanceForRentExemption')assert.equal(params[0],165);
      return data[method];
    }};
}
test('reserve new accounts and fees, buy shortfall only within acquisition share',async()=>{
  const p=await preview(fixture());
  assert.deepEqual(p.recipients,['a','b','c']);
  assert.equal(p.deliveryAndFeeReserve,340n);
  assert.equal(p.maxSwapLamports,40n);
  assert.equal(p.remainingLamports,10n);
  assert.equal(p.transactionsSent,0);
  assert.equal(p.previewOnly,true);
});
test('existing inventory requires delivery funds but no quote',async()=>{
  const p=await preview({...fixture(),acquisitionLamports:110n,quoteExactOut:undefined});
  assert.equal(p.status,'inventory-ready');
  assert.equal(p.remainingLamports,0n);
  assert.equal(p.deferredCount,3);
});
test('reject wrong network, missing rent, stale inventory and excessive allocations',async()=>{
  for(const input of [fixture({getGenesisHash:'other'}),fixture({getMinimumBalanceForRentExemption:0}),
    fixture({getTokenAccountsByOwner:{context:{slot:99},value:[]}}),
    {...fixture(),acquisitionLamports:501n},{...fixture(),inventoryLimitRaw:10000001n},
    {...fixture(),buyFeeCeiling:0n}]) await assert.rejects(preview(input));
});
test('no fallback buy without matching exact-output quote',async()=>{
  await assert.rejects(preview({...fixture(),quoteExactOut:undefined}),/provider/);
  await assert.rejects(preview({...fixture(),quoteExactOut:q=>({...q,issuedAt:Date.now(),expiresAt:Date.now()+60000,mint:'wrong',maxInLamports:1n})}),/mismatch/);
});

test('reject expired quote and wrong input mint',async()=>{
  for (const change of [{expiresAt:0},{inputMint:'other'}]) {
    const f=fixture();
    await assert.rejects(preview({...f,quoteExactOut:async q=>({...await f.quoteExactOut(q),...change})}),/expired/);
  }
});
