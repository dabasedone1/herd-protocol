import test from 'node:test';import assert from 'node:assert/strict';import {collectFinalized} from './receipt-scan.mjs';import {TESTNET} from '../analytics.mjs';
const a='A'.repeat(32),b='B'.repeat(32),old='C'.repeat(64),oldB='D'.repeat(64),one='E'.repeat(64),two='F'.repeat(64),future='G'.repeat(64);
const anchors=[{address:a,signature:old,slot:5},{address:b,signature:oldB,slot:5}];
const row=(signature,slot,err=null)=>({signature,slot,confirmationStatus:'finalized',err});
function fake({missing=false,wrongGenesis=false,badTx=false,missingBlock=false,wrongStatus=false}={}){
 const calls=[];const history={[a]:[row(future,11),row(two,10),row(one,10),...(missing?[]:[row(old,5)])],[b]:[row(one,10),row(oldB,5)]};
 const rpc=async(method,params)=>{calls.push(method);if(method==='getGenesisHash')return wrongGenesis?'wrong':TESTNET.genesis;if(method==='getSlot')return 10;if(method==='getSignaturesForAddress'){const [key,opt]=params;assert.equal(opt.commitment,'finalized');assert.equal(opt.minContextSlot,10);const h=history[key];const i=opt.before?h.findIndex(x=>x.signature===opt.before)+1:0;const r=h.slice(i,i+opt.limit);return wrongStatus?r.map(x=>({...x,confirmationStatus:'confirmed'})):r}if(method==='getTransaction'){assert.equal(params[1].commitment,'finalized');return {slot:10,blockTime:100,transaction:{signatures:[badTx?future:params[0]],message:{accountKeys:[a,b]}},meta:{err:null}}}if(method==='getBlock')return missingBlock?null:{blockTime:100,signatures:[one,two]};throw Error('Unexpected method')};return {rpc,calls};
}
const run=(f,extra={})=>collectFinalized({call:f.rpc,network:'devnet',anchors,pageSize:2,maxPages:4,maxReceipts:5,...extra});
test('pages to exact anchors, deduplicates cross-address observations, orders by block, defers new slots',async()=>{const f=fake(),out=await run(f);assert.deepEqual(out.receipts.map(x=>x.signature),[one,two]);assert.deepEqual(out.receipts[0].addresses,[a,b]);assert.deepEqual(out.candidateAnchors,[{address:a,signature:two,slot:10},{address:b,signature:one,slot:10}]);assert.equal(f.calls.filter(x=>x==='getTransaction').length,2);assert.equal(f.calls.filter(x=>x==='getBlock').length,1);assert.equal(out.cursorCommitted,false);assert.equal(out.transactionsSent,0);assert.ok(out.receipts.every(x=>x.status==='unclassified'))});
test('fails closed on missing anchors, page/receipt budget, bad finality, missing block or mismatched transaction',async()=>{for(const options of [{missing:true},{badTx:true},{missingBlock:true},{wrongStatus:true}])await assert.rejects(run(fake(options)));await assert.rejects(run(fake(),{maxPages:1}),/anchor missing/);await assert.rejects(run(fake(),{maxReceipts:1}),/budget/)});
test('wrong network, wrong genesis and missing anchors cannot start collection',async()=>{const f=fake();await assert.rejects(run(f,{network:'mainnet-beta'}),/Devnet only/);assert.deepEqual(f.calls,[]);await assert.rejects(run(fake({wrongGenesis:true})),/genesis/);await assert.rejects(run(fake(),{anchors:[]}),/anchors/)});

test('same-slot starting anchor requires exact later block position; wrong order and absent anchor cannot advance',async()=>{
 const scoped=[{address:a,signature:old,slot:10}];
 const make=(block,history=[row(two,10),row(old,10)])=>{
  const calls=[];
  return {calls,rpc:async(method,params)=>{
   calls.push(method);
   if(method==='getGenesisHash')return TESTNET.genesis;
   if(method==='getSlot')return 10;
   if(method==='getSignaturesForAddress'){const before=params[1].before;return history.slice(before?history.findIndex(r=>r.signature===before)+1:0,before?undefined:1)}
   if(method==='getTransaction')return {slot:10,blockTime:100,transaction:{signatures:[params[0]],message:{accountKeys:[a]}},meta:{err:null}};
   if(method==='getBlock')return {blockTime:100,signatures:block};
   throw Error('Unexpected method');
  }};
 };
 const f=make([old,two]);const r=await run(f,{anchors:scoped,pageSize:1});
 assert.deepEqual(r.candidateAnchors,[{address:a,signature:two,slot:10}]);assert.equal(r.receipts[0].order,1);
 assert.equal(f.calls.filter(x=>x==='getBlock').length,1);assert.equal(r.transactionsSent,0);
 for(const block of [[two,old],[two],[old,two,two],[old,'bad',two]])await assert.rejects(run(make(block),{anchors:scoped,pageSize:1}));
});

test('quiet conflicting shared anchor metadata, malformed transaction keys and oversized block membership fail closed',async()=>{
 const scoped=[{address:a,signature:old,slot:5},{address:b,signature:old,slot:5}];
 const quiet=async(method,params)=>{
  if(method==='getGenesisHash')return TESTNET.genesis;
  if(method==='getSlot')return 10;
  if(method==='getSignaturesForAddress')return [row(old,5,params[0]===a?null:{fixture:'conflict'})];
  throw Error('Unexpected method');
 };
 await assert.rejects(collectFinalized({call:quiet,network:'devnet',anchors:scoped}),/Conflicting indexed anchor metadata/);
 const source=fake();
 for(const keys of [[a,a,b],[a,b,'invalid']]){
  const rpc=async(method,params)=>{
   const r=await source.rpc(method,params);
   if(method==='getTransaction')r.transaction.message.accountKeys=keys;
   return r;
  };
  await assert.rejects(run({rpc}),/Invalid transaction keys/);
 }
 await assert.rejects(run({rpc:async(method,params)=>method==='getBlock'?{blockTime:100,signatures:new Array(1000001)}:source.rpc(method,params)}),/membership budget exceeded/);
});

test('strict receipt scan rejects unsupported or unsigned synthetic messages without advancing a cursor',async()=>{
 await assert.rejects(run(fake(),{requireSignedMessages:true}),/Unsupported signed message structure/);
 const f=fake();await assert.rejects(run(f,{requireSignedMessages:'true'}),/Invalid signed-message review mode/);
 assert.deepEqual(f.calls,[]);
});
