import test from 'node:test';
import assert from 'node:assert/strict';
import {GENESIS,MANIFEST} from './export-known-devnet-receipts.mjs';
import {TESTNET,classifyTestReceipt} from '../analytics.mjs';
import {SIGNER_SCOPE,inspectFixedBundle,reconcileFixedBundle} from './fixed-receipt-reconcile.mjs';
// SYNTHETIC RPC responses attached to the fixed public manifest solely for integration tests.
// No raw receipt below originated from Solana. No test data authorizes actual payments.
const json=result=>JSON.stringify({jsonrpc:'2.0',id:1,result});
const system='11111111111111111111111111111111';
const makeTransfer=(source,destination,lamports)=>({programId:system,parsed:{type:'transfer',info:{source,destination,lamports}}});
const holderKeys=['P','Q','R'].map(x=>x.repeat(32));
function makeTx(row,slot,payer,others,fee=10000){
 const keys=[...new Set([payer,...others])];
 return {slot,blockTime:row.blockTime,transaction:{signatures:[row.signature],message:{accountKeys:keys.map((pubkey,i)=>({pubkey,signer:i===0,writable:true})),instructions:[]}},meta:{err:null,fee,preBalances:keys.map(()=>1000000000),postBalances:keys.map(()=>1000000000),preTokenBalances:[],postTokenBalances:[],innerInstructions:[],logMessages:[]}};
}
function delta(t,w,n){const i=t.transaction.message.accountKeys.findIndex(k=>k.pubkey===w);assert.ok(i>=0);t.meta.postBalances[i]=t.meta.preBalances[i]+n}
function token(t,mint,owner,pre,post,account){
 const index=t.transaction.message.accountKeys.findIndex(k=>k.pubkey===account);assert.ok(index>=0);
 t.meta.preTokenBalances.push({accountIndex:index,mint,owner,uiTokenAmount:{amount:String(pre)}});
 t.meta.postTokenBalances.push({accountIndex:index,mint,owner,uiTokenAmount:{amount:String(post)}});
}
function fixture(){
 const actual={network:'devnet',transactionsEnabled:false,transactions:15,unclassified:[],funding:[],activity:[],volumeLamports:'0',claimedLamports:'0',paidLamports:'0'};
 const labels=['create','buy-a','buy-b','claim-1','buyback','airdrop','conversion','claim-2','reward'];
 const caps=[35000000,113000000,113000000,5000000,5000000,3000000,113000000,5000000,50000];
 const debit=[18406925,105518950,105518950,1513950,764475,764475,104764475,759475,10000];
 const fees=[15000,10000,10000,5000,10000,10000,10000,5000,10000];
 const steps=labels.map((label,i)=>{const m=MANIFEST.find(x=>x.campaign==='signer'&&x.label===label);return {label,signature:m.signature,cap:caps[i],debit:debit[i],fee:fees[i],time:m.blockTime*1000,lastValidBlockHeight:1000+i,buyer:null,payments:null}});
 Object.assign(steps[1],{buyer:holderKeys[0],tokens:'182315221355894'});
 Object.assign(steps[2],{buyer:holderKeys[1],tokens:'131464684392724'});
 Object.assign(steps[6],{buyer:holderKeys[2],tokens:'99258880580280'});
 Object.assign(steps[3],{received:5280000,treasuryCredit:6034475,rentRefund:754475,claimVaultVerified:true});
 Object.assign(steps[7],{received:2642640,treasuryCredit:3397115,rentRefund:754475,claimVaultVerified:true});
 steps[8].payments=[{wallet:holderKeys[2],lamports:'1009654'},{wallet:holderKeys[0],lamports:'1854497'},{wallet:holderKeys[1],lamports:'1337249'}];
 const status={network:'devnet',...SIGNER_SCOPE,status:'complete',next:null,capLamports:500000000,balanceLamports:161978325,journal:{steps,spent:338021675}};
 const tx=MANIFEST.map((m,i)=>{
  if(m.campaign==='analytics'){
   const payer=TESTNET.treasury,V='FhVo3mqL8PW5pH5U2CN4XE33DokiyZnUwuGpH2hmHLuM';
   const t=makeTx(m,m.slot,payer,[TESTNET.dbc,TESTNET.damm,TESTNET.mint,TESTNET.quote,V,...TESTNET.holders]);
   if(m.label==='launch')t.meta.logMessages=['Instruction: InitializeVirtualPoolWithSplToken'];
   else if(m.label==='migration')t.meta.logMessages=['Instruction: MigrationDammV2'];
   else if(m.label==='claim'){t.meta.logMessages=['Instruction: ClaimTradingFee'];delta(t,payer,9980000)}
   else if(m.label==='airdrop'){token(t,TESTNET.mint,TESTNET.holders[0],0,10000000,TESTNET.holders[0]);token(t,TESTNET.mint,payer,10000000,0,payer)}
   else if(m.label==='reward'||m.label==='ranked-reward'){
    const recipients=m.label==='reward'?TESTNET.holders.slice(0,1):TESTNET.holders;
    for(const h of recipients)delta(t,h,1000000);
    delta(t,payer,-1000000*recipients.length-t.meta.fee);
   }else{
    t.meta.logMessages=['Instruction: Swap2'];token(t,TESTNET.quote,V,0,10000000,V);
    if(m.label==='conversion'||m.label==='holder-buy'){const h=TESTNET.holders[m.label==='conversion'?0:1];token(t,TESTNET.mint,h,0,10000000,h)}
   }
   const r=classifyTestReceipt(m.label,m.signature,t);actual.activity.push(r);
   for(const [key,n] of [['volumeLamports',r.volume],['claimedLamports',r.claimed],['paidLamports',r.payments.reduce((s,p)=>s+BigInt(p.lamports),0n)]])actual[key]=String(BigInt(actual[key])+BigInt(n));
   return t;
  }
  if(m.label==='funding'){
   const t=makeTx(m,m.slot,TESTNET.treasury,[SIGNER_SCOPE.address]);
   delta(t,TESTNET.treasury,-500000000-t.meta.fee);delta(t,SIGNER_SCOPE.address,500000000);
   t.transaction.message.instructions=[makeTransfer(TESTNET.treasury,SIGNER_SCOPE.address,500000000)];
   actual.funding.push({type:'isolated-devnet-funding',signature:m.signature,slot:m.slot,time:m.blockTime*1000,lamports:'500000000',recipient:SIGNER_SCOPE.address});
   return t;
  }
  const step=steps.find(s=>s.label===m.label),t=makeTx(m,535000000+i,SIGNER_SCOPE.address,[SIGNER_SCOPE.pool,SIGNER_SCOPE.mint,SIGNER_SCOPE.treasury,...holderKeys],step.fee);
  delta(t,SIGNER_SCOPE.address,-step.debit);
  if(step.buyer)token(t,SIGNER_SCOPE.mint,step.buyer,0,step.tokens,step.buyer);
  if(step.label.startsWith('claim-'))delta(t,SIGNER_SCOPE.treasury,step.treasuryCredit);
  if(step.label==='reward'){
   for(const p of step.payments)delta(t,p.wallet,Number(p.lamports));
   delta(t,SIGNER_SCOPE.treasury,-step.payments.reduce((s,p)=>s+Number(p.lamports),0));
   t.transaction.message.instructions=step.payments.map(p=>makeTransfer(SIGNER_SCOPE.treasury,p.wallet,Number(p.lamports)));
  }
  return t;
 });
 const bundle={schema:1,network:'devnet',transactionsSent:0,genesis:json(GENESIS),statuses:json({value:tx.map(t=>({slot:t.slot,err:null,confirmationStatus:'finalized'}))}),receipts:MANIFEST.map((m,i)=>({...m,raw:json(tx[i])}))};
 return {bundle,snapshot:actual,status};
}
function editTx(x,label,edit,campaign='signer'){
 const r=x.bundle.receipts.find(r=>r.campaign===campaign&&r.label===label),t=JSON.parse(r.raw).result;
 edit(t);r.raw=json(t);
}
test('25 synthetic receipts reconcile both report scopes but grant no funds, authorization or authenticity',()=>{
 const x=fixture(),before=structuredClone(x),r=reconcileFixedBundle(x);
 assert.deepEqual(x,before);assert.equal(r.analyticsReceipts,15);assert.equal(r.signerReceipts,9);assert.equal(r.fundingReceipts,1);
 assert.equal(r.reportedSignerPaidLamports,'4201400');assert.equal(r.spendableLamports,'0');assert.equal(r.transactionsSent,0);assert.equal(r.rawReceiptSourceAuthenticated,false);assert.equal(r.completeHistoryVerified,false);assert.equal(r.programEntitlementVerified,false);
 assert.deepEqual(reconcileFixedBundle(x),r);
});
test('reject malformed or incomplete fixed manifest, metadata and RPC status',()=>{
 for(const edit of [x=>x.bundle.network='mainnet',x=>x.bundle.genesis=json('other'),x=>x.bundle.receipts.pop(),x=>x.bundle.receipts[0]=x.bundle.receipts[1],x=>x.bundle.receipts.reverse(),x=>x.bundle.receipts[0].label='claim',x=>{const j=JSON.parse(x.bundle.statuses);j.result.value[0].confirmationStatus='confirmed';x.bundle.statuses=JSON.stringify(j)},x=>editTx(x,'buy-a',t=>t.slot++),x=>editTx(x,'buy-a',t=>t.blockTime++),x=>editTx(x,'buy-a',t=>t.meta.err={failure:1}),x=>editTx(x,'buy-a',t=>t.transaction.signatures[0]='wrong')]){
  const x=fixture();edit(x);assert.throws(()=>reconcileFixedBundle(x));
 }
});
test('exact unsafe integer lexemes survive raw import without rounding',()=>{
 const x=fixture();const r=x.bundle.receipts[0];r.raw=r.raw.replace('"err":null','"err":null,"unsigned":18446744073709551615');
 const t=inspectFixedBundle(x.bundle).txs.get(r.signature);assert.equal(t.meta.unsigned,'18446744073709551615');
});
test('cross-report tampering and source fee/debit, pool, buyer amount and treasury credit conflicts halt',()=>{
 for(const edit of [x=>x.snapshot.activity[0].claimed='1',x=>x.snapshot.volumeLamports='0',x=>x.snapshot.activity[0].signature=x.snapshot.activity[1].signature,x=>x.status.journal.steps[1].signature='X'.repeat(80),x=>editTx(x,'buy-a',t=>t.meta.fee++),x=>editTx(x,'buy-a',t=>t.meta.postBalances[0]++),x=>editTx(x,'buy-a',t=>t.transaction.message.accountKeys[1].pubkey='Z'.repeat(32)),x=>editTx(x,'buy-a',t=>t.meta.postTokenBalances[0].uiTokenAmount.amount='1'),x=>editTx(x,'claim-1',t=>t.meta.postBalances[3]++),x=>editTx(x,'funding',t=>t.meta.postBalances[1]--)]){
  const x=fixture();edit(x);assert.throws(()=>reconcileFixedBundle(x));
 }
});
test('reward rejects extra transfer, underpayment, wrong source and missing instruction even if balance deltas agree',()=>{
 for(const edit of [t=>t.transaction.message.instructions.pop(),t=>t.transaction.message.instructions.push(t.transaction.message.instructions[0]),t=>t.transaction.message.instructions[0].parsed.info.source=SIGNER_SCOPE.address,t=>t.transaction.message.instructions[0].parsed.info.lamports--,t=>t.meta.postBalances[4]++]){
  const x=fixture();editTx(x,'reward',edit);assert.throws(()=>reconcileFixedBundle(x));
 }
});
