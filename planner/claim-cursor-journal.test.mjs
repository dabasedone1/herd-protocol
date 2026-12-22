import test from 'node:test';import assert from 'node:assert/strict';
import {mkdtemp,rm,readFile,writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';import {join} from 'node:path';
import {fixture} from './claim-fixture.mjs';
import {TESTNET} from '../analytics.mjs';
import {initializeClaimCursor,readClaimCursor,refreshClaimCursor} from './claim-cursor-journal.mjs';
import {createDevnetReadRpc} from "./read-only-rpc.mjs";
const S={network:'devnet',mode:'read-only',campaign:'fixture-claims'},TOKEN='TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA',SOL='So11111111111111111111111111111111111111112';
const old='C'.repeat(64),one='D'.repeat(64),two='E'.repeat(64),unknown='F'.repeat(64);
const filename='claim-cursor-readonly.json';
const addressNames=['config','pool','position','nft','receiver','baseVault','quoteVault','mint','claimer','baseProgram','event','unusedBaseReceiver','treasury'];
const map=new Map(addressNames.map((k,i)=>[k,('ABCDEFGHJKLMN'[i]).repeat(32)]));
function makeClaim(signature,slot,route='dbc'){
 const raw=fixture(route);const {receipt,scope}=JSON.parse(JSON.stringify(raw),(_k,v)=>map.get(v)??v);
 if(route==='dbc'){delete scope.position;delete scope.positionNft}else delete scope.config;
 Object.assign(scope,{payer:scope.claimer,treasury:map.get('treasury')});
 const tx=receipt.tx,m=tx.meta,msg=tx.transaction.message;
 tx.slot=slot;tx.blockTime=slot*10;tx.transaction.signatures=[signature];
 const oldKeys=msg.accountKeys.slice();msg.accountKeys=[oldKeys.find(k=>k.pubkey===scope.payer),...oldKeys.filter(k=>k.pubkey!==scope.payer),{pubkey:scope.treasury,signer:false}];
 const names=msg.accountKeys.map(k=>k.pubkey);
 for(const list of [m.preTokenBalances,m.postTokenBalances])for(const r of list)r.accountIndex=names.indexOf(oldKeys[r.accountIndex].pubkey);
 const ri=names.indexOf(scope.receiver),ti=names.indexOf(scope.treasury);
 m.preBalances=names.map(()=>0);m.postBalances=names.map(()=>0);m.preBalances[0]=10000000;m.postBalances[0]=9995000;m.fee=5000;m.preBalances[ri]=754475;m.postBalances[ti]=6034475;
 m.preTokenBalances.push({accountIndex:ri,mint:SOL,owner:scope.claimer,uiTokenAmount:{amount:'0'}});
 msg.instructions.push({programId:TOKEN,parsed:{type:'closeAccount',info:{account:scope.receiver,owner:scope.claimer,destination:scope.treasury}}});
 return {signature,slot,scope,tx};
}
const initial=makeClaim(one,10),scope=initial.scope,addresses=[scope.pool,scope.quoteVault,scope.treasury];
const config={...S,watermark:5,anchors:addresses.map(address=>({address,slot:5,signature:old})),scopes:[scope],limits:{pageSize:2,maxPages:10,maxReceipts:10}};
function adapter({watermark=10,claims=[initial],missingAnchor=false,omitAddress=null,wrongGenesis=false,wrongBlock=false,reverseIndex=null}={}){
 const calls=[];const indexed=new Map(claims.map(c=>[c.signature,c]));
 const rpc=async(method,params)=>{
  calls.push(method);
  if(method==='getGenesisHash')return wrongGenesis?'wrong':TESTNET.genesis;
  if(method==='getSlot')return watermark;
  if(method==='getSignaturesForAddress'){
   const [address,options]=params;assert.ok(addresses.includes(address));assert.equal(options.commitment,'finalized');assert.equal(options.minContextSlot,watermark);
   const rows=[...claims].filter(c=>omitAddress!==address||c.signature!==one).sort((a,b)=>b.slot-a.slot||(address===reverseIndex?claims.indexOf(a)-claims.indexOf(b):claims.indexOf(b)-claims.indexOf(a))).map(c=>({signature:c.signature,slot:c.slot,err:c.tx.meta.err,confirmationStatus:'finalized'}));
   if(!missingAnchor)rows.push({signature:old,slot:5,err:null,confirmationStatus:'finalized'});
   const start=options.before?rows.findIndex(r=>r.signature===options.before)+1:0;return rows.slice(start,start+options.limit);
  }
  if(method==='getTransaction'){assert.equal(params[1].commitment,'finalized');return indexed.get(params[0])?.tx??null}
  if(method==='getBlock'){assert.equal(params[1].commitment,'finalized');const block=claims.filter(c=>c.slot===params[0]);return {blockTime:block[0].tx.blockTime,signatures:wrongBlock?[unknown]:block.map(c=>c.signature)}}
  throw Error('Forbidden RPC method');
 };return {rpc,calls};
}
const refresh=(dir,f)=>refreshClaimCursor(dir,{...S,call:f.rpc});
async function isolated(fn){const dir=await mkdtemp(join(tmpdir(),'herd-claim-cursor-'));try{await fn(dir)}finally{await rm(dir,{recursive:true,force:true})}}
test('three-anchor scan deduplicates, settles net fee not rent, advances atomically and reopens',()=>isolated(async dir=>{
 await initializeClaimCursor(dir,config);const r=await refresh(dir,adapter());
 assert.equal(r.newClaimReceipts,1);assert.equal(r.observedFeeLamports,'5280000');assert.equal(r.spendableLamports,'0');assert.equal(r.transactionsSent,0);assert.equal(r.watermark,10);
 const bytes=await readFile(join(dir,filename),'utf8');assert.equal(bytes.includes('innerInstructions'),false);assert.equal(JSON.parse(bytes).records[0].claims[0].excludedAccountFundingLamports,'754475');
 const idle=await refresh(dir,adapter());assert.equal(idle.status,'unchanged');assert.equal(await readFile(join(dir,filename),'utf8'),bytes);
 const second=makeClaim(two,12),next=await refresh(dir,adapter({watermark:12,claims:[initial,second]}));assert.equal(next.claimReceipts,2);assert.equal(next.observedFeeLamports,'10560000');assert.equal(next.newClaimReceipts,1);assert.equal((await readClaimCursor(dir,S)).watermark,12);
}));
test('an unknown or failed receipt prevents even otherwise valid claim credit and cursor advancement',()=>isolated(async dir=>{
 await initializeClaimCursor(dir,config);const before=await readFile(join(dir,filename),'utf8');const bad=makeClaim(unknown,11);bad.tx.transaction.message.instructions[0].data='1';
 let r=await refresh(dir,adapter({watermark:11,claims:[initial,bad]}));assert.equal(r.status,'blocked-unclassified');assert.equal(r.unclassified[0].reason,'unsupported-or-ambiguous-claim');assert.equal(r.observedFeeLamports,'0');assert.equal(r.cursorCommitted,false);
 const failed=makeClaim(unknown,11);failed.tx.meta.err={InstructionError:[0,'Failed']};r=await refresh(dir,adapter({watermark:11,claims:[initial,failed]}));assert.equal(r.unclassified[0].reason,'failed-receipt-review-required');
 assert.equal(await readFile(join(dir,filename),'utf8'),before);
}));
test('cross-anchor indexing gap, missing anchor, wrong genesis, bad block and wrong network stop',()=>isolated(async dir=>{
 await initializeClaimCursor(dir,config);const before=await readFile(join(dir,filename),'utf8');
 const x=await refresh(dir,adapter({omitAddress:scope.pool}));assert.equal(x.unclassified[0].reason,'missing-cross-anchor-evidence');assert.equal(x.cursorCommitted,false);
 for(const f of [adapter({missingAnchor:true}),adapter({wrongGenesis:true}),adapter({wrongBlock:true})])await assert.rejects(refresh(dir,f));
 const f=adapter();await assert.rejects(refreshClaimCursor(dir,{...S,network:'mainnet-beta',call:f.rpc}),/Devnet/);assert.deepEqual(f.calls,[]);
 assert.equal(await readFile(join(dir,filename),'utf8'),before);
}));
test('late indexed older activity after empty scan requires backfill; watermark cannot regress',()=>isolated(async dir=>{
 await initializeClaimCursor(dir,config);const r=await refresh(dir,adapter({watermark:11,claims:[]}));assert.equal(r.watermark,11);assert.equal(r.claimReceipts,0);
 const before=await readFile(join(dir,filename),'utf8');const next=await refresh(dir,adapter({watermark:12}));assert.equal(next.unclassified[0].reason,'replay-or-delayed-history');assert.equal(next.cursorCommitted,false);
 await assert.rejects(refresh(dir,adapter({watermark:10,claims:[]})),/watermark regressed/);assert.equal(await readFile(join(dir,filename),'utf8'),before);
}));
test('journal rejects changed records, stale locks, duplicate initialization and missing required anchors',()=>isolated(async dir=>{
 await assert.rejects(initializeClaimCursor(dir,{...config,anchors:config.anchors.slice(0,2)}),/mandatory/);await initializeClaimCursor(dir,config);await assert.rejects(initializeClaimCursor(dir,config),/already exists/);
 await refresh(dir,adapter());const before=await readFile(join(dir,filename),'utf8');const modified=JSON.parse(before);modified.records[0].claims[0].verifiedFeeLamports='1';await writeFile(join(dir,filename),JSON.stringify(modified));
 await assert.rejects(readClaimCursor(dir,S),/checksum/);await writeFile(join(dir,filename),before);
 await writeFile(join(dir,'claim-cursor-readonly.lock'),'stale');await assert.rejects(refresh(dir,adapter()),{code:'EEXIST'});assert.equal(await readFile(join(dir,filename),'utf8'),before);
}));
test('concurrent refreshes cannot both advance; no implicit state creation',()=>isolated(async dir=>{
 await assert.rejects(refresh(dir,adapter()),{code:'ENOENT'});await initializeClaimCursor(dir,config);
 const result=await Promise.allSettled([refresh(dir,adapter()),refresh(dir,adapter())]);assert.equal(result.filter(x=>x.status==='fulfilled').length,1);assert.equal((await readClaimCursor(dir,S)).claimReceipts,1);
}));
test('unrelated outer instructions, unrecognized CPI and unaccounted-for base tokens halt the entire scan',()=>isolated(async dir=>{
 await initializeClaimCursor(dir,config);const before=await readFile(join(dir,filename),'utf8');
 const mutations=[
  c=>c.tx.transaction.message.instructions.push({programId:'P'.repeat(32),accounts:[],data:'1'}),
  c=>c.tx.meta.innerInstructions[0].instructions.push({programId:scope.program,accounts:[scope.eventAuthority],data:'1'}),
  c=>{const idx=c.tx.transaction.message.accountKeys.findIndex(k=>k.pubkey===map.get('unusedBaseReceiver'));c.tx.meta.postTokenBalances.push({accountIndex:idx,mint:scope.mint,owner:scope.treasury,uiTokenAmount:{amount:'1'}})}
 ];
 for(const mutate of mutations){const c=makeClaim(one,10);mutate(c);const r=await refresh(dir,adapter({claims:[c]}));assert.equal(r.status,'blocked-unclassified');assert.equal(r.observedFeeLamports,'0');assert.equal(r.cursorCommitted,false);assert.equal(await readFile(join(dir,filename),'utf8'),before)}
}));
test('bounded HTTP read adapter supplies a full scan; a rejected transport cannot commit',()=>isolated(async dir=>{
 await initializeClaimCursor(dir,config);
 const source=adapter(),call=createDevnetReadRpc({url:'https://api.devnet.solana.com',fetchImpl:async(_url,opts)=>{
  const body=JSON.parse(opts.body),result=await source.rpc(body.method,body.params);
  return new Response(JSON.stringify({jsonrpc:'2.0',id:body.id,result}));
 }});
 const r=await refreshClaimCursor(dir,{...S,call});assert.equal(r.claimReceipts,1);assert.equal(r.observedFeeLamports,'5280000');
 const before=await readFile(join(dir,filename),'utf8');let requests=0;
 const broken=createDevnetReadRpc({url:'https://api.devnet.solana.com',fetchImpl:async()=>{requests++;return new Response('unavailable',{status:503})}});
 await assert.rejects(refreshClaimCursor(dir,{...S,call:broken}),/no retry performed/);assert.equal(requests,1);assert.equal(await readFile(join(dir,filename),'utf8'),before);
}));

test('same-slot finalized claim order across page boundaries pins the last head, rejects one contradictory index atomically, and restarts without extra credit',()=>isolated(async dir=>{
 await initializeClaimCursor(dir,config);
 const before=await readFile(join(dir,filename),'utf8'),claims=[initial,makeClaim(two,10),makeClaim(unknown,10)];
 // 3 observations at one slot; page size 2 forces an intra-slot page boundary.
 await assert.rejects(refresh(dir,adapter({claims,reverseIndex:scope.pool})),/same-slot index\/anchor order mismatch/);
 assert.equal(await readFile(join(dir,filename),'utf8'),before);
 const result=await refresh(dir,adapter({claims}));
 assert.equal(result.newClaimReceipts,3);assert.equal(result.observedFeeLamports,'15840000');assert.equal(result.transactionsSent,0);
 const saved=await readFile(join(dir,filename),'utf8'),record=JSON.parse(saved).records[0];
 assert.deepEqual(record.claims.map(c=>[c.signature,c.order]),claims.map((c,i)=>[c.signature,i]));
 assert.ok(record.anchors.every(a=>a.signature===unknown&&a.slot===10));
 assert.equal((await refresh(dir,adapter({claims}))).status,'unchanged');
 assert.equal(await readFile(join(dir,filename),'utf8'),saved);
 // A same-slot delayed receipt returned after the latest head cannot earn
 // credit. Its position relative to the committed head must be proved.
 const late=makeClaim('G'.repeat(64),10);
 const delayed=await refresh(dir,adapter({claims:[...claims,late]}));
 assert.equal(delayed.status,'blocked-unclassified');assert.equal(delayed.unclassified[0].reason,'replay-or-delayed-history');
 assert.equal(await readFile(join(dir,filename),'utf8'),saved);
}));
