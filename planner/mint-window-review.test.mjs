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
