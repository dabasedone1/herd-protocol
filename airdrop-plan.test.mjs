import {test} from 'node:test';
import assert from 'node:assert/strict';
import {planAirdrop} from './airdrop-plan.mjs';
const plan = overrides => planAirdrop({pending:['a','b'], decimals:6,
  availableRaw:5000000n, walletLamports:100n, deliveryAndFeeReserve:30n,
  ...overrides});
const quote = {outRaw:35000000n,maxInLamports:70n};
test('deposits and sufficient inventory never initiate swaps',()=>{
  assert.equal(plan({pending:[]}).status,'idle');
  assert.equal(plan({availableRaw:41000000n}).status,'inventory-ready');
  assert.equal(plan({availableRaw:40000000n}).maxSwapLamports,0n);
});
test('only quote the deficit and preserve delivery SOL',()=>{
  assert.equal(plan({}).deficit,35000000n);
  assert.equal(plan({exactOutQuote:quote}).maxSwapLamports,70n);
  assert.equal(plan({exactOutQuote:quote,walletLamports:99n}).maxSwapLamports,0n);
  assert.throws(()=>plan({exactOutQuote:{...quote,outRaw:20000000n}}));
  assert.throws(()=>plan({pending:['a','a']}));
  assert.throws(()=>plan({availableRaw:-1n}));
});

test('cap at 15000 without consuming the next wallet or buying for it',()=>{
  for (const count of [14999,15000,15001]) {
    const pending=Array.from({length:count},(_,i)=>String(i));
    const batch=plan({pending,availableRaw:0n});
    assert.deepEqual(batch.recipients,pending.slice(0,15000));
    assert.equal(batch.deferredCount,Math.max(0,count-15000));
    assert.equal(batch.deficit,BigInt(Math.min(count,15000))*20000000n);
    assert.equal(pending.length,count);
    if(count===15001) assert.throws(()=>plan({pending,availableRaw:0n,
      exactOutQuote:{outRaw:300020000000n,maxInLamports:1n}}));
  }
});
