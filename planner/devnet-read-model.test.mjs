import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {createFixedDevnetReadModel,devnetTransactionLink,readFixedDevnetPage} from './devnet-read-model.mjs';
import {TESTNET,TEST_RECEIPTS} from '../analytics.mjs';
import {cleanAnalytics,cleanWallet} from '../worker/public-feed.mjs';

test('bounded history pages preserve order without duplication even with 50k fixture records',()=>{
 const rows=Array.from({length:50000},(_,i)=>({index:i}));
 let offset=0,count=0;
 do{const p=readFixedDevnetPage(rows,{offset,limit:100});assert.equal(p.total,50000);assert.ok(p.rows.length<=100);for(const row of p.rows)assert.equal(row.index,count++);offset=p.nextOffset}while(offset!==null);
 assert.equal(count,50000);
 for(const options of [{limit:101},{limit:0},{offset:-1},{offset:50001},{offset:0.5}])assert.throws(()=>readFixedDevnetPage(rows,options));
});
test('transaction links are pinned to devnet and reject arbitrary URLs',()=>{
 const sig=TEST_RECEIPTS[0][1];assert.equal(devnetTransactionLink(sig),'https://explorer.solana.com/tx/'+sig+'?cluster=devnet');
 for(const bad of ['https://fake.invalid','../../evil','a?cluster=mainnet',''])assert.throws(()=>devnetTransactionLink(bad));
});
test('actual operator export projects historic tracker values without fabricating current or production data',{skip:!process.env.HERD_PRIVATE_FIXED_EXPORT},async()=>{
 const bundle=JSON.parse(await readFile(process.env.HERD_PRIVATE_FIXED_EXPORT,'utf8'));
 const model=createFixedDevnetReadModel(bundle),a=model.readAnalytics();
 assert.deepEqual(createFixedDevnetReadModel(bundle).readAnalytics(),a);
 assert.equal(a.network,'devnet');assert.equal(a.publicFeedEligible,false);assert.equal(a.updatedAt,null);assert.equal(a.transactionsSent,0);
 assert.equal(a.rawReceiptSourceAuthenticated,false);assert.equal(a.completeHistoryVerified,false);
 assert.equal(a.receiptCount,15);assert.equal(a.history.observedReceipts.length,15);
 assert.equal(a.metrics.historicalVolumeLamports,'1224126164');assert.equal(a.metrics.paidLamports,'14757766');
 assert.equal(a.metrics.walletsReached,1);assert.equal(a.metrics.convertedBuyers,1);assert.equal(a.metrics.conversionRate,1);
 assert.equal(a.treasury.claimedLamports,'27828931');assert.equal(a.treasury.observedBuybackInputLamports,'100000');assert.equal(a.history.buybacks[0].tokens,'87122.777472');assert.equal(a.treasury.airdroppedTokens,'10.000000');
 for(const k of ['volumeLamports','retention24h','averageHoldMs','roundPot','walletsEarning','nextRoundAt','rounds','leaderboard','groups'])assert.equal(a.metrics[k],null,k);
 for(const k of ['spentLamports','acquisitionLamports','vaultLamports','owedLamports','pendingLamports','reserveLamports','carryLamports'])assert.equal(a.treasury[k],null,k);
 assert.equal(a.history.receipts.length,3);assert.equal(a.history.payouts.length,4);assert.equal(a.metrics.observedPaymentBatches.length,2);
 const allPaid=TESTNET.holders.reduce((n,w)=>{
  const r=model.readWallet(w);
  assert.equal(r.address,w);assert.equal(r.records.balance,null);assert.equal(r.records.rank,null);assert.equal(r.records.power,null);assert.equal(r.records.earnedLamports,null);
  assert.equal(r.records.holdingAgeVerified,false);assert.equal(r.records.eligibleTraderVerified,false);
  assert.ok(r.records.payouts.every(p=>p.wallet===w));assert.equal(r.records.observedLots.length,1);
  return n+BigInt(r.records.observedPaidLamports);
 },0n);assert.equal(allPaid,14757766n);
 assert.equal(model.readWallet(TESTNET.damm),null);
 for(const r of a.history.observedReceipts)assert.equal(r.transactionUrl,devnetTransactionLink(r.signature));
 // Mutating a returned view cannot change the model or turn a replay into a second payment.
 a.history.payouts[0].lamports='0';assert.notEqual(model.readAnalytics().history.payouts[0].lamports,'0');
 const env={HERD_PUBLIC_MINT:TESTNET.mint,HERD_PUBLIC_POOL:TESTNET.damm};
 assert.throws(()=>cleanAnalytics({...model.readAnalytics(),updatedAt:Date.now(),pool:TESTNET.damm},env),/Unverified/);
 const wallet=model.readWallet(TESTNET.holders[0]);
 assert.throws(()=>cleanWallet({...wallet,updatedAt:Date.now(),pool:TESTNET.damm},env,wallet.address),/Unverified/);
 for(const edit of [b=>b.network='mainnet-beta',b=>b.receipts.pop(),b=>b.receipts[0]=b.receipts[1],b=>b.receipts[0].raw=b.receipts[0].raw.replace('"err":null','"err":null,"mutation":true')]){
  const modified=structuredClone(bundle);edit(modified);assert.throws(()=>createFixedDevnetReadModel(modified));
 }
});

test('production contract rejects duplicate settlement history instead of displaying replayed amounts',()=>{
 // This is a synthetic validator test, not production evidence.
 const now=Date.now(),mint=TESTNET.mint,pool=TESTNET.damm,env={HERD_PUBLIC_MINT:mint,HERD_PUBLIC_POOL:pool};
 const r={schemaVersion:1,network:'mainnet-beta',commitment:'finalized',mint,pool,slot:1,updatedAt:now,
  metrics:{walletsReached:0,convertedBuyers:0,conversionRate:null,retention24h:null,averageHoldMs:null,paidLamports:'0',roundPot:'0',walletsEarning:0,volumeLamports:'0',nextRoundAt:null,rounds:[],activity:[],leaderboard:[],groups:[]},
  treasury:{claimedLamports:'0',buybacks:0,spentLamports:'0',airdroppedTokens:'0',acquisitionLamports:'0',vaultLamports:'0',owedLamports:'0',pendingLamports:'0',reserveLamports:'0',carryLamports:'0'},history:{receipts:[],buybacks:[],airdrops:[],payouts:[],ledger:[]}};
 const signature='2'.repeat(87),p={signature,time:now,round:1,wallet:TESTNET.holders[0],lamports:'1'};
 r.history.payouts=[p,{...p,wallet:TESTNET.holders[1]}];assert.equal(cleanAnalytics(r,env).history.payouts.length,2);
 r.history.payouts.push(p);assert.throws(()=>cleanAnalytics(r,env),/Duplicate/);
 r.history.payouts=[];const fee={signature,time:now,lamports:'1',acquisitionLamports:'0',rewardLamports:'1',round:null};r.history.receipts=[fee,fee];assert.throws(()=>cleanAnalytics(r,env),/Duplicate/);
});
