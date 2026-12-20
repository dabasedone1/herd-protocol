import test from 'node:test';
import assert from 'node:assert/strict';
import {replayMintObservations} from './mint-observation-ledger.mjs';
import {scope,mint,source,dest,owner,recipient,payer,authority,supplyAtomic,ix,opening,makeReceipt} from './mint-ledger-fixture.mjs';
const run=(receipts,extra={})=>replayMintObservations({...scope,opening,openingSlot:5,receipts,...extra});
test('exact cross-account transfer keeps total supply and endpoints, never confers eligibility',()=>{
 const r=run([makeReceipt()]);
 assert.equal(r.observedAtomic,supplyAtomic);assert.equal(r.checkedTransfers,1);assert.equal(r.accounts.find(a=>a.account===dest).atomicAmount,'30000000');assert.equal(r.eligibleTradersVerified,0);assert.equal(r.spendableTokenAmount,'0');assert.equal(r.completeHistoryVerified,false);assert.equal(r.transactionsSent,0);
});
test('mint genesis requires initialization, exact issuance, revocation and account creation',()=>{
 const tx=makeReceipt({accounts:[source],pre:[],post:[{account:source,owner,atomicAmount:supplyAtomic}],newAccounts:[source],instructions:[
  ix('initializeMint2',{mint,decimals:6,mintAuthority:authority}),
  ix('initializeAccount3',{mint,account:source,owner}),
  ix('mintTo',{mint,account:source,mintAuthority:authority,amount:supplyAtomic}),
  ix('setAuthority',{mint,authority,authorityType:'mintTokens',newAuthority:null})
 ]});
 const r=run([tx],{opening:[],genesis:true});assert.equal(r.createdAccounts,1);assert.equal(r.observedAtomic,supplyAtomic);
 // Mutate each critical field independently.
 for(const edit of [x=>x.tx.transaction.message.instructions.pop(),x=>x.tx.transaction.message.instructions[2].parsed.info.amount='99999999',x=>x.tx.transaction.message.instructions[0].parsed.info.freezeAuthority=authority,x=>x.tx.meta.preBalances[2]=1,x=>x.tx.transaction.message.instructions[1].parsed.info.owner=recipient]){
  const bad=structuredClone(tx);edit(bad);assert.throws(()=>run([bad],{opening:[],genesis:true}));
 }
});
test('rejects missing or changed balances, hidden owner, nonchecked transfer, unauthorized transfer, close/burn and extra token CPI',()=>{
 for(const edit of [
  x=>x.tx.meta.preTokenBalances.pop(),x=>x.tx.meta.postTokenBalances.pop(),
  x=>x.tx.meta.preTokenBalances[0].uiTokenAmount.amount='79999999',
  x=>x.tx.meta.postTokenBalances[1].owner=owner,
  x=>x.tx.meta.postTokenBalances[1].programId='different',
  x=>x.tx.meta.postTokenBalances[1].uiTokenAmount.amount='30000001',
  x=>x.tx.transaction.message.instructions[0].parsed.type='transfer',
  x=>x.tx.transaction.message.instructions[0].parsed.info.authority=recipient,
  x=>x.tx.transaction.message.instructions[0].parsed.info.tokenAmount.decimals=9,
  x=>x.tx.transaction.message.instructions.push(ix('closeAccount',{account:source,destination:payer})),
  x=>x.tx.transaction.message.instructions.push(ix('burn',{mint,account:dest,amount:'1'})),
  x=>x.tx.transaction.message.instructions.push(ix('approve',{source,delegate:payer,amount:'1'})),
  x=>x.tx.meta.innerInstructions.push({index:0,instructions:[ix('transferChecked',{mint,source,destination:dest,authority:owner,tokenAmount:{amount:'10000000',decimals:6}})]}),
  x=>x.tx.meta.err={failed:true},
  x=>x.tx.transaction.message.accountKeys[2].writable=false
 ]){const r=makeReceipt();edit(r);assert.throws(()=>run([r]));}
});
test('sequential same-slot receipts require explicit order, conserving complete observed balances',()=>{
 const a=makeReceipt(),b=makeReceipt({signature:'H'.repeat(64),order:1,pre:[{...opening[0],atomicAmount:'70000000'},{...opening[1],atomicAmount:'30000000'}],post:[{...opening[0],atomicAmount:'60000000'},{...opening[1],atomicAmount:'40000000'}]});
 assert.equal(run([a,b]).checkedTransfers,2);
 assert.throws(()=>run([b,a]));assert.throws(()=>run([a,a]));assert.throws(()=>run([a,{...b,order:0}]));assert.throws(()=>run([a],{opening:[opening[0]]}),/supply/);
});
