import test from 'node:test';
import assert from 'node:assert/strict';
import {reconcileHolderFixture} from './holder-history.mjs';
const account=(name,owner,amount)=>({account:name,owner,mint:'HERDTEST',amount:String(amount)});
const change=(name,owner,before,after)=>({account:name,owner,mint:'HERDTEST',before:String(before),after:String(after)});
const event=(wallet,type,amount)=>({wallet,type,amount:String(amount)});
const receipt=(id,slot,order,changes,events)=>({id,slot,order,finalized:true,classified:true,execution:'succeeded',changes,events});
const fixture=()=>({network:'devnet',mode:'fixture-only',mint:'HERDTEST',startSlot:10,endSlot:15,complete:true,unclassified:[],
 opening:[account('a','alice',0),account('b','bob',0),account('c','alice',0)],
 closing:[account('a','alice',70),account('b','bob',45),account('c','alice',0)],
 expectedReceipts:['buy1','drop1','transfer1','fee1'],
 receipts:[receipt('buy1',11,0,[change('a','alice',0,100)],[event('alice','buy',100)]),
 receipt('drop1',11,1,[change('b','bob',0,15)],[event('bob','airdrop',15)]),
 receipt('transfer1',12,0,[change('a','alice',100,70),change('b','bob',15,45)],[event('alice','transferOut',30),event('bob','transferIn',30)]),
 receipt('fee1',15,0,[],[])]});
test('fixture reconciles separate purchases, airdrops and transfers without granting eligibility or moving funds',()=>{
 const f=fixture(),copy=structuredClone(f),r=reconcileHolderFixture(f);
 assert.deepEqual(f,copy);assert.equal(r.receiptCount,4);assert.equal(r.events.length,4);
 assert.deepEqual(r.events.map(x=>x.type),['buy','airdrop','transferOut','transferIn']);
 assert.equal(r.liveHistoryVerified,false);assert.equal(r.cursorCommitted,false);assert.equal(r.transactionsSent,0);
});
test('missing, repeated, unclassified and out-of-order receipts fail closed',()=>{
 for(const edit of [
  f=>f.receipts.pop(),
  f=>f.expectedReceipts[0]='missing',
  f=>f.receipts[1].id=f.receipts[0].id,
  f=>f.receipts[1].order=0,
  f=>f.receipts[1].slot=10,
  f=>f.receipts[1].classified=false,
  f=>f.receipts[1].finalized=false,
  f=>f.unclassified.push('unknown'),
  f=>f.complete=false
 ]){const f=fixture();edit(f);assert.throws(()=>reconcileHolderFixture(f))}
});
test('reject discontinuity, unknown accounts, duplicate account changes and changing token owner',()=>{
 for(const edit of [
  f=>f.receipts[2].changes[0].before='99',
  f=>f.receipts[0].changes[0].account='unknown',
  f=>f.receipts[0].changes.push(f.receipts[0].changes[0]),
  f=>f.receipts[2].changes[0].owner='bob',
  f=>f.closing[0].owner='bob',
  f=>f.closing[0].amount='71',
  f=>f.closing.pop(),
  f=>f.receipts[2].changes[0].mint='OTHER'
 ]){const f=fixture();edit(f);assert.throws(()=>reconcileHolderFixture(f))}
});
test('reject unexplained or contradictory classification and same-owner opposing changes',()=>{
 for(const edit of [
  f=>f.receipts[2].events.pop(),
  f=>f.receipts[2].events[0].type='buy',
  f=>f.receipts[2].events[0].amount='29',
  f=>f.receipts[2].events.push(f.receipts[2].events[0]),
  f=>f.receipts[2].events[0].type='other',
  f=>f.receipts[2].changes.push(change('c','alice',0,30)),
  f=>f.receipts[2].events[0].amount='0',
  f=>f.network='mainnet-beta'
 ]){const f=fixture();edit(f);assert.throws(()=>reconcileHolderFixture(f))}
});
test('preserves exact token base units above Number.MAX_SAFE_INTEGER',()=>{
 const f=fixture();f.opening[0].amount='9007199254740993';f.receipts[0].changes[0].before='9007199254740993';f.receipts[0].changes[0].after='9007199254741093';f.receipts[2].changes[0].before='9007199254741093';f.receipts[2].changes[0].after='9007199254741063';f.closing[0].amount='9007199254741063';
 assert.equal(reconcileHolderFixture(f).events[0].amount,'100');
});

test('failed receipts may be observed but cannot classify token movement',()=>{
 const f=fixture();f.receipts[3].execution='failed';f.receipts[3].changes=[change('a','alice',70,70)];
 assert.equal(reconcileHolderFixture(f).receiptCount,4);
 f.receipts[3].changes[0].after='69';assert.throws(()=>reconcileHolderFixture(f),/Failed receipt claims/);
 const missing=fixture();delete missing.receipts[0].execution;assert.throws(()=>reconcileHolderFixture(missing),/Missing execution status/);
 const bad=fixture();bad.receipts[0].execution='failed';assert.throws(()=>reconcileHolderFixture(bad),/Failed receipt claims/);
});
