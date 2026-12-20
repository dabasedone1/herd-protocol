import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {TESTNET} from '../analytics.mjs';
import {recordRuntimeIncident,replayRuntimeIncident} from './validate-runtime-incident.mjs';
const signature='U'.repeat(64),newer='T'.repeat(64),other='V'.repeat(64);
const fixture=({wrongGenesis=false,missing=false,outside=false,badBlock=false,badIndex=false,omit=false,fail=false}={})=>{
 const tx={slot:100,blockTime:100,transaction:{signatures:[signature],message:{accountKeys:outside?[TESTNET.mint]:[TESTNET.treasury,TESTNET.dbc]}},meta:{err:null}};
 const calls=[],call=async(method,params)=>{
  calls.push(method);
  if(method==='getGenesisHash')return wrongGenesis?'wrong':TESTNET.genesis;
  if(method==='getSlot')return 101;
  if(method==='getTransaction'){if(fail)throw Error('fixture transport failure');return missing?null:tx}
  if(method==='getBlock')return {blockTime:100,signatures:[badBlock?other:signature]};
  if(method==='getSignaturesForAddress'){
   const [index,opts]=params;
   const row={signature,slot:badIndex?99:100,err:null,confirmationStatus:'finalized'};
   const rows=[{signature:newer,slot:101,err:null,confirmationStatus:'finalized'},...(omit&&index===TESTNET.dbc?[]:[row])];
   return opts.before?[]:rows;
  }
  throw Error('Unexpected RPC');
 };return {calls,call};
};
const run=f=>recordRuntimeIncident({signature,call:f.call,clock:()=>101000});
function rehash(e){const {digest,...body}=e;return {...body,digest:createHash('sha256').update(JSON.stringify(body)).digest('hex')}}
test('single unknown receipt capture validates finalized block and every referenced fixed index but does not classify or clear it',async()=>{
 const f=fixture(),r=await run(f);assert.equal(r.summary.status,'incident-receipt-observed-not-classified');assert.equal(r.summary.classification,'unclassified-review-required');assert.equal(r.summary.signedMessageVerified,false);assert.equal(r.summary.rawReceiptSourceAuthenticated,false);assert.equal(r.summary.spendableLamports,'0');assert.equal(r.summary.transactionsSent,0);
 assert.equal(r.summary.matchedIndexes.length,2);assert.equal(f.calls.filter(x=>x==='getTransaction').length,1);
 assert.deepEqual(await replayRuntimeIncident(r),{...r.summary,replayedOperatorEvidence:true});
 const incomplete=await run(fixture({omit:true}));assert.equal(incomplete.summary.status,'incident-index-evidence-incomplete');assert.equal(incomplete.summary.matchedIndexes.filter(x=>x.found).length,1);
});
test('wrong genesis, missing receipt, outside scope, block/index conflict or read failure stop instead of retry',async()=>{
 for(const o of [{wrongGenesis:true},{missing:true},{outside:true},{badBlock:true},{badIndex:true},{fail:true}]){const f=fixture(o);await assert.rejects(run(f));assert(f.calls.filter(x=>x==='getTransaction').length<=1)}
});
test('replay rejects altered digest, params, summary, extra reads and unavailable evidence',async()=>{
 const e=await run(fixture());
 const bad=structuredClone(e);bad.reads[0].result='wrong';await assert.rejects(replayRuntimeIncident(bad),/digest/);
 for(const change of [x=>x.reads[0].method='sendTransaction',x=>x.reads[2].params[0]=other,x=>x.summary.classification='known',x=>x.reads.push(x.reads[0]),x=>x.reads.pop()]){const r=structuredClone(e);change(r);await assert.rejects(replayRuntimeIncident(rehash(r)))}
});
