import test from 'node:test';
import assert from 'node:assert/strict';
import {reviewTrackedMintWindow} from './mint-window-review.mjs';
import {TESTNET} from '../analytics.mjs';
import {TOKEN,scope,mint,source,dest,owner,recipient,opening,supplyAtomic,ix,makeReceipt} from './mint-ledger-fixture.mjs';
const anchorSig='J'.repeat(64),newerSig='K'.repeat(64);
const anchors=[mint,source,dest].map(address=>({address,signature:anchorSig,slot:5}));
const checkpoint={slot:5,accounts:opening};
const row=(signature,slot,err=null)=>({signature,slot,err,confirmationStatus:'finalized'});
const mintSnapshot=()=>({owner:TOKEN,executable:false,data:{parsed:{type:'mint',info:{isInitialized:true,decimals:6,supply:supplyAtomic,mintAuthority:null,freezeAuthority:null}}}});
const accountSnapshot=(r,n)=>({owner:TOKEN,executable:false,data:{parsed:{type:'account',info:{mint,owner:r.owner,state:'initialized',tokenAmount:{amount:n,decimals:6}}}}});
function mock({missingIndex=false,missingAnchor=false,wrongGenesis=false,mismatch=false,newAccount=false,late=false,failed=false,wrongAuthority=false,slotTooNew=false,wrongOwner=false,delegated=false}={}){
 const a=makeReceipt(),fresh='L'.repeat(32);
 const tx=newAccount?makeReceipt({accounts:[source,dest,fresh],pre:opening,post:[{...opening[0],atomicAmount:'70000000'},opening[1],{account:fresh,owner:recipient,atomicAmount:'10000000'}],newAccounts:[fresh],instructions:[ix('initializeAccount3',{mint,account:fresh,owner:recipient}),ix('transferChecked',{mint,source,destination:fresh,authority:owner,tokenAmount:{amount:'10000000',decimals:6}})]}):a;
 if(late){tx.slot=tx.tx.slot=4;}
 if(failed)tx.tx.meta.err={failed:true};
 const calls=[];
 const history=Object.fromEntries(anchors.map(x=>[x.address,[row(newerSig,11),...(missingIndex&&x.address===dest?[]:[row(tx.signature,tx.slot,tx.tx.meta.err)]),...(missingAnchor?[]:[row(anchorSig,5)])]]));
 // A late item can sit between anchor and checkpoint (anchor at 3 below).
 if(late)for(const h of Object.values(history))h.at(-1).slot=3;
 const call=async(method,params)=>{
  calls.push({method,params});
  switch(method){
   case 'getGenesisHash':return wrongGenesis?'wrong':TESTNET.genesis;
   case 'getMultipleAccounts':{
    assert.deepEqual(params,[[mint,source,dest],{commitment:'finalized',encoding:'jsonParsed',minContextSlot:5}]);
    const m=mintSnapshot(),s=accountSnapshot(opening[0],mismatch?'70000001':'70000000'),d=accountSnapshot(opening[1],newAccount?'20000000':'30000000');
    if(wrongAuthority)m.data.parsed.info.mintAuthority=owner;
    if(wrongOwner)d.data.parsed.info.owner=owner;
    if(delegated)d.data.parsed.info.delegate=owner;
    return {context:{slot:slotTooNew?13:10},value:[m,s,d]};
   }
   case 'getSlot':return 12;
   case 'getSignaturesForAddress':{const [key,opt]=params;assert.equal(opt.minContextSlot,10);const h=history[key];const start=opt.before?h.findIndex(x=>x.signature===opt.before)+1:0;return h.slice(start,start+opt.limit);}
   case 'getTransaction':assert.equal(params[0],tx.signature);return tx.tx;
   case 'getBlock':assert.equal(params[0],tx.slot);return {blockTime:tx.tx.blockTime,signatures:[tx.signature]};
   default:throw Error('Unexpected RPC');
  }
 };
 return {call,calls};
}
const run=(m,extra={})=>reviewTrackedMintWindow({...scope,checkpoint,anchors,call:m.call,pageSize:2,maxPages:4,maxReceipts:5,...extra});
test('snapshot-first alignment defers newer finalized activity and deduplicates all indexes',async()=>{
 const m=mock(),r=await run(m);
 assert.equal(r.status,'tracked-window-consistent-not-committed');assert.equal(r.snapshotSlot,10);assert.equal(r.observedReceipts,1);assert.equal(r.candidateCheckpoint.slot,10);assert.equal(r.candidateAnchors.length,3);
 assert.equal(m.calls.filter(x=>x.method==='getTransaction').length,1);
 assert.equal(r.transactionsSent,0);assert.equal(r.cursorCommitted,false);assert.equal(r.completeHistoryVerified,false);assert.equal(r.eligibleTradersVerified,0);
});
test('missing cross-index, new account, failed receipt, snapshot mismatch and late history all suppress checkpoint',async()=>{
 for(const [flags,reason,extra] of [[{missingIndex:true},'missing-cross-anchor-evidence'],[{newAccount:true},'new-account-history-scope-required'],[{failed:true},'failed-receipt'],[{mismatch:true},'closing-snapshot-mismatch'],[{late:true},'late-history-or-replay',{anchors:anchors.map(a=>({...a,slot:3}))}]]){
  const r=await run(mock(flags),extra);assert.equal(r.status,'blocked-review-required');assert.equal(r.reason,reason);assert.deepEqual(r.candidateAnchors,[]);assert.equal(r.candidateCheckpoint,null);assert.deepEqual(r.observations,[]);assert.equal(r.transactionsSent,0);
 }
});
test('wrong scope/genesis, unfinalized snapshot and missing anchors fail before candidate advancement',async()=>{
 const m=mock();await assert.rejects(run(m,{network:'mainnet'}));assert.equal(m.calls.length,0);
 await assert.rejects(run(mock(),{anchors:anchors.slice(1)}),/anchored/);
 for(const f of [{wrongGenesis:true},{wrongAuthority:true},{wrongOwner:true},{delegated:true},{slotTooNew:true},{missingAnchor:true}])await assert.rejects(run(mock(f)));
});

test('reviewed creation anchor retains later new-account activity and rejects index gaps',async()=>{
 const fresh='L'.repeat(32),created={account:fresh,owner:recipient,atomicAmount:'10000000'},later={...created,atomicAmount:'5000000'},initialDest=opening[1],finalDest={...initialDest,atomicAmount:'25000000'};
 const create=makeReceipt({slot:8,accounts:[source,dest,fresh],pre:opening,post:[{...opening[0],atomicAmount:'70000000'},initialDest,created],newAccounts:[fresh],instructions:[ix('initializeAccount3',{mint,account:fresh,owner:recipient}),ix('transferChecked',{mint,source,destination:fresh,authority:owner,tokenAmount:{amount:'10000000',decimals:6}})]});
 const transfer=makeReceipt({slot:10,signature:'H'.repeat(64),accounts:[fresh,dest],pre:[created,initialDest],post:[later,finalDest],instructions:[ix('transferChecked',{mint,source:fresh,destination:dest,authority:recipient,tokenAmount:{amount:'5000000',decimals:6}})]});
 const expansion=[{account:fresh,owner:recipient,creationSignature:create.signature,creationSlot:create.slot}];
 function adapter({omitLater=false,omitCreation=false,omitOldCreation=false}={}){
  return {call:async(method,params)=>{
   if(method==='getGenesisHash')return TESTNET.genesis;
   if(method==='getSlot')return 10;
   if(method==='getMultipleAccounts'){assert.deepEqual(params[0],[mint,source,dest,fresh]);return {context:{slot:10},value:[mintSnapshot(),accountSnapshot(opening[0],'70000000'),accountSnapshot(finalDest,'25000000'),accountSnapshot(later,'5000000')]}}
   if(method==='getSignaturesForAddress'){
    const [key,opt]=params,rs=[transfer,create].filter(r=>r.tx.transaction.message.accountKeys.some(k=>k.pubkey===key)&&!(key===fresh&&((omitLater&&r===transfer)||(omitCreation&&r===create)))&&!(omitOldCreation&&key!==fresh&&r===create)).map(r=>row(r.signature,r.slot));
    if(key!==fresh)rs.push(row(anchorSig,5));return rs.slice(opt.before?rs.findIndex(x=>x.signature===opt.before)+1:0).slice(0,opt.limit);
   }
   if(method==='getTransaction')return [create,transfer].find(r=>r.signature===params[0]).tx;
   if(method==='getBlock'){const r=[create,transfer].find(r=>r.slot===params[0]);return {blockTime:r.tx.blockTime,signatures:[r.signature]}}
   throw Error('Unexpected RPC');
  }};
 }
 const result=await run(adapter(),{expandedAccounts:expansion});
 assert.equal(result.status,'tracked-window-consistent-not-committed');assert.equal(result.observedReceipts,2);
 assert.deepEqual(result.candidateAnchors.find(a=>a.address===fresh),{address:fresh,signature:transfer.signature,slot:10});
 assert.equal(result.candidateCheckpoint.accounts.find(a=>a.account===fresh).atomicAmount,'5000000');
 assert.equal((await run(adapter({omitLater:true}),{expandedAccounts:expansion})).reason,'missing-cross-anchor-evidence');
 assert.equal((await run(adapter({omitOldCreation:true}),{expandedAccounts:expansion})).reason,'new-account-creation-anchor-not-reconciled');
 await assert.rejects(run(adapter({omitCreation:true}),{expandedAccounts:expansion}),/anchor missing/);
 await assert.rejects(run(adapter(),{expandedAccounts:[...expansion,...expansion]}),/creation anchor/);
 await assert.rejects(run(adapter(),{expandedAccounts:[{...expansion[0],creationSlot:9}]}),/Anchor slot mismatch/);
});
