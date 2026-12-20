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

test('cap at 5000 without consuming the next wallet or buying for it',()=>{
  for (const count of [4999,5000,5001]) {
    const pending=Array.from({length:count},(_,i)=>String(i));
    const batch=plan({pending,availableRaw:0n});
    assert.deepEqual(batch.recipients,pending.slice(0,5000));
    assert.equal(batch.deferredCount,Math.max(0,count-5000));
    assert.equal(batch.deficit,BigInt(Math.min(count,5000))*10000000n);
    assert.equal(pending.length,count);
    if(count===5001) assert.throws(()=>plan({pending,availableRaw:0n,
      exactOutQuote:{outRaw:50010000000n,maxInLamports:1n}}));
  }
});

const adaptive = overrides => planAirdrop({
  pending: Array.from({length: 5001}, (_, i) => String(i)),
  decimals: 0, availableRaw: 2000n, walletLamports: 8401n,
  estimateReserve: keys => BigInt(keys.length) * 3n,
  quoteExactOut: async outRaw => ({outRaw, maxInLamports: outRaw}),
  ...overrides
});
test('fund delivery for 800 wallets, buy 6000 of 8000 and leave change', async () => {
  const p = await adaptive();
  assert.equal(p.recipients.length, 800);
  assert.equal(p.deferredCount, 4201);
  assert.equal(p.deliveryAndFeeReserve, 2400n);
  assert.equal(p.maxSwapLamports, 6000n);
  assert.equal(p.remainingLamports, 1n);
  assert.equal(p.transactionsSent, 0);
  assert.equal((await adaptive({walletLamports:8399n})).recipients.length,799);
  assert.equal((await adaptive({walletLamports:63000n})).recipients.length,5000);
});
test('never buy when inventory covers affordable prefix or delivery is unaffordable', async () => {
  const quoteExactOut = () => assert.fail('unnecessary quote');
  for (const [walletLamports, n] of [[2n,0],[3n,1],[600n,200]]) {
    const p = await adaptive({walletLamports, quoteExactOut});
    assert.equal(p.recipients.length,n);
    assert.equal(p.maxSwapLamports,0n);
    assert.equal(p.status,n ? 'inventory-ready' : 'wait-for-sol');
  }
  assert.equal((await adaptive({pending:[]})).status,'idle');
});
test('reject unknown costs and mismatched quotes', async () => {
  await assert.rejects(adaptive({estimateReserve:()=>0n}),/reserve/);
  await assert.rejects(adaptive({quoteExactOut:()=>null}),/Missing/);
  await assert.rejects(adaptive({quoteExactOut:()=>quote}),/Invalid exact/);
});
test('variable costs and inventory match exhaustive affordable prefix',async()=>{
  const pending=['a','b','c','d','e'];
  const costs=[0n,2n,9n,10n,14n,25n];
  for(let budget=0n;budget<=90n;budget++){
    const p=await adaptive({pending,walletLamports:budget,availableRaw:15n,
      estimateReserve:(keys,swap)=>costs[keys.length]+(swap?2n:0n)});
    const expected=[0n,2n,16n,27n,41n,62n].filter(v=>v<=budget).length-1;
    assert.deepEqual(p.recipients,pending.slice(0,expected));
    assert.equal(p.remainingLamports+p.maxSwapLamports+p.deliveryAndFeeReserve,budget);
  }
});
