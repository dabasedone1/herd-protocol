import {test} from 'node:test';
import assert from 'node:assert/strict';
import {planAirdrop} from './airdrop-plan.mjs';
const plan = overrides => planAirdrop({pending:['a','b'], decimals:6,
  availableRaw:5000000n, walletLamports:100n, deliveryAndFeeReserve:30n,
  ...overrides});
const quote = {outRaw:15000000n,maxInLamports:70n};
test('deposits and sufficient inventory never initiate swaps',()=>{
  assert.equal(plan({pending:[]}).status,'idle');
  assert.equal(plan({availableRaw:21000000n}).status,'inventory-ready');
  assert.equal(plan({availableRaw:20000000n}).maxSwapLamports,0n);
});
test('only quote the deficit and preserve delivery SOL',()=>{
  assert.equal(plan({}).deficit,15000000n);
  assert.equal(plan({exactOutQuote:quote}).maxSwapLamports,70n);
  assert.equal(plan({exactOutQuote:quote,walletLamports:99n}).maxSwapLamports,0n);
  assert.throws(()=>plan({exactOutQuote:{...quote,outRaw:20000000n}}));
  assert.throws(()=>plan({pending:['a','a']}));
  assert.throws(()=>plan({availableRaw:-1n}));
});
