import {test} from 'node:test';
import assert from 'node:assert/strict';
import {inspectSelfPaidClaim} from './self-paid-claim.mjs';
import {reviewDualPoolHistory} from './dual-pool-review.mjs';
import {TESTNET} from '../analytics.mjs';
const TOKEN='TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA',SOL=TESTNET.quote,TOKEN22='TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb',SYSTEM='11111111111111111111111111111111',ATA='ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL',CB='ComputeBudget111111111111111111111111111111';
const DBC='dbcij3LWUppWqq96dh6gJWwBifmcGfLSB5D4DuSMaqN',DAMM='cpamdpZCGKUy5JxQXB4dcpGPiikHawvSWAd6mEn1sGG',AUTH='FhVo3mqL8PW5pH5U2CN4XE33DokiyZnUwuGpH2hmHLuM',DAUTH='HLnpSz9h2S4hiLQ43rnSD9XkcUThA7B8hQMKmDaiTLcC';
const a=k=>k.repeat(32),base={network:'devnet',mode:'read-only',mint:a('A'),treasury:a('B'),payer:a('B'),claimer:a('B'),baseReceiver:a('C'),receiver:a('D'),quoteMint:SOL,baseTokenProgram:TOKEN,quoteTokenProgram:TOKEN};
const dbc={...base,route:'dbc',program:DBC,pool:a('E'),config:a('F'),baseVault:a('G'),quoteVault:a('H'),eventAuthority:a('J')};
const damm={...base,route:'damm',program:DAMM,pool:a('K'),position:a('L'),positionNft:a('M'),positionNftMint:a('N'),baseVault:a('P'),quoteVault:a('Q'),eventAuthority:a('R')};
const p=(programId,type,info)=>({programId,parsed:{type,info}});
function encode(bytes){let n=BigInt('0x'+bytes.toString('hex')),s='';while(n){s='123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz'[Number(n%58n)]+s;n/=58n}for(const b of bytes){if(b)break;s='1'+s}return s}
function claim(s=dbc,{slot=10,signature='S'.repeat(64),fee=5000,claimed=100000}={}){
 const isDbc=s.route==='dbc',auth=isDbc?AUTH:DAUTH;
 const accounts=[auth,...(isDbc?[s.config,s.pool]:[s.pool,s.position]),s.baseReceiver,s.receiver,s.baseVault,s.quoteVault,s.mint,SOL,...(isDbc?[]:[s.positionNft]),s.claimer,TOKEN,TOKEN,s.eventAuthority,s.program];
 const names=[...new Set([s.treasury,...accounts,TOKEN,CB,SYSTEM,ATA])],accountKeys=names.map(pubkey=>({pubkey,signer:pubkey===s.treasury,writable:[s.treasury,s.baseReceiver,s.receiver,s.baseVault,s.quoteVault,isDbc?s.pool:s.position].includes(pubkey)}));
 const add=(type,info)=>p(TOKEN,type,info);
 const ata=(account,mint)=>p(ATA,'createIdempotent',{source:s.treasury,wallet:s.treasury,account,mint,systemProgram:SYSTEM,tokenProgram:TOKEN});
 const raw=Buffer.alloc(isDbc?24:8);Buffer.from(isDbc?[8,236,89,49,152,125,177,81]:[180,38,154,17,133,33,162,211]).copy(raw);
 if(isDbc)raw.writeBigUInt64LE(1000000n,16);
 const instructions=[{programId:CB,accounts:[],data:encode(Buffer.from([2,0,0,1,0]))},...(isDbc?[]:[ata(s.baseReceiver,s.mint)]),ata(s.receiver,SOL),{programId:s.program,accounts,data:encode(raw)},add('closeAccount',{account:s.receiver,owner:s.treasury,destination:s.treasury})];
 const ci=instructions.length-2,nativeIndex=ci-1,ev=Buffer.alloc(isDbc?64:128);
 Buffer.from(isDbc?'e445a52e51cb9a1d1a5375f05cca70fe':'e445a52e51cb9a1dc6b6b734610c3138','hex').copy(ev);
 const innerInstructions=[{index:nativeIndex,instructions:[add('getAccountDataSize',{mint:SOL}),p(SYSTEM,'createAccount',{source:s.treasury,newAccount:s.receiver,owner:TOKEN,space:165,lamports:754475}),add('initializeImmutableOwner',{account:s.receiver}),add('initializeAccount3',{account:s.receiver,mint:SOL,owner:s.treasury})]},{index:ci,instructions:[add('transferChecked',{source:s.quoteVault,destination:s.receiver,authority:auth,mint:SOL,tokenAmount:{decimals:9,amount:String(claimed)}}),{programId:s.program,accounts:[s.eventAuthority],data:encode(ev)}]}];
 const preBalances=names.map(k=>k===s.receiver?0:10000000),postBalances=[...preBalances];postBalances[0]+=claimed-fee;postBalances[names.indexOf(s.quoteVault)]-=claimed;
 const row=(account,mint,owner,decimals,n,programId=TOKEN)=>({accountIndex:names.indexOf(account),mint,owner,uiTokenAmount:{decimals,amount:String(n)},programId});
 const preTokenBalances=[row(s.baseReceiver,s.mint,s.treasury,6,40000000),row(s.baseVault,s.mint,auth,6,100000000),row(s.quoteVault,SOL,auth,9,2000000),...(isDbc?[]:[row(s.positionNft,s.positionNftMint,s.treasury,0,1,TOKEN22)])];
 const postTokenBalances=structuredClone(preTokenBalances);postTokenBalances[2].uiTokenAmount.amount=String(2000000-claimed);
 return {signature,slot,time:slot*1000,order:0,status:'unclassified',tx:{slot,blockTime:slot,transaction:{signatures:[signature],message:{accountKeys,instructions}},meta:{err:null,fee,innerInstructions,preBalances,postBalances,preTokenBalances,postTokenBalances}}};
}
test('synthetic DBC and DAMM self-paid fee income reconciles separately from network fee and refundable rent',()=>{
 for(const s of [dbc,damm]){
  const x=inspectSelfPaidClaim(claim(s),s);
  assert.equal(x.observedFeeLamports,'100000');assert.equal(x.transactionFeeLamports,'5000');assert.equal(x.observedNetTreasuryIncreaseLamports,'95000');assert.equal(x.refundedTemporaryFundingLamports,'754475');assert.equal(x.spendableLamports,'0');assert.equal(x.transactionsSent,0);
 }
});
test('reject unrelated native movement, preexisting wrapped funds, token credits, malformed NFT and incomplete CPI',()=>{
 for(const s of [dbc,damm]){
  const muts=[r=>r.tx.meta.postBalances[0]++,r=>r.tx.meta.postBalances[2]++,r=>r.tx.meta.preBalances[r.tx.transaction.message.accountKeys.findIndex(k=>k.pubkey===s.receiver)]=10,r=>r.tx.meta.postTokenBalances[0].uiTokenAmount.amount='40000001',r=>r.tx.meta.innerInstructions[0].instructions.pop(),r=>r.tx.meta.innerInstructions.at(-1).instructions[1].data='1',r=>r.tx.meta.innerInstructions.at(-1).instructions.push(r.tx.meta.innerInstructions.at(-1).instructions[0]),r=>r.tx.transaction.message.instructions.push(p(SYSTEM,'transfer',{source:s.treasury,destination:s.receiver,lamports:1})),r=>r.tx.meta.err={InstructionError:[0,'Failed']},r=>r.tx.meta.postTokenBalances[2].uiTokenAmount.decimals=6,r=>r.tx.transaction.message.accountKeys[1].signer=true];
  for(const f of muts){const r=claim(s);f(r);assert.throws(()=>inspectSelfPaidClaim(r,s))}
 }
 const nft=claim(damm);nft.tx.meta.preTokenBalances.at(-1).uiTokenAmount.amount='0';assert.throws(()=>inspectSelfPaidClaim(nft,damm));
 assert.throws(()=>inspectSelfPaidClaim(claim(),{...dbc,network:'mainnet-beta'}),/Devnet/);
 assert.throws(()=>inspectSelfPaidClaim(claim(),{...dbc,baseReceiver:dbc.quoteVault}),/aliased/);
});
const scopes=[dbc,damm],addresses=[dbc.pool,dbc.baseVault,dbc.quoteVault,damm.pool,damm.baseVault,damm.quoteVault,dbc.treasury,damm.position,damm.positionNft];
const old='T'.repeat(64),first=claim(dbc),second=claim(damm,{slot:11,signature:'U'.repeat(64),claimed:200000});
const config={network:'devnet',mode:'read-only',claimScopes:scopes,anchors:addresses.map(address=>({address,signature:old,slot:5})),priorWatermark:5,pageSize:2,maxPages:5,maxReceipts:5};
function adapter(receipts=[first,second],{omit=null,missingAnchor=false,finalized=11}={}){
 const calls=[];
 const call=async(method,[arg,options])=>{
  calls.push(method);
  if(method==='getGenesisHash')return TESTNET.genesis;
  if(method==='getSlot')return finalized;
  if(method==='getSignaturesForAddress'){
   const found=receipts.filter(r=>r.tx.transaction.message.accountKeys.some(k=>k.pubkey===arg)&&!(omit===arg&&r.signature===second.signature)).sort((a,b)=>b.slot-a.slot).map(r=>({signature:r.signature,slot:r.slot,err:r.tx.meta.err,confirmationStatus:'finalized'}));
   if(!missingAnchor)found.push({signature:old,slot:5,err:null,confirmationStatus:'finalized'});
   const offset=options.before?found.findIndex(r=>r.signature===options.before)+1:0;return found.slice(offset,offset+options.limit);
  }
  if(method==='getTransaction')return receipts.find(r=>r.signature===arg)?.tx;
  if(method==='getBlock'){const rows=receipts.filter(r=>r.slot===arg);return {blockTime:rows[0].tx.blockTime,signatures:rows.map(r=>r.signature)}}
  throw Error('Unexpected RPC');
 };
 return {call,calls};
}
test('both routes collected and deduplicated from nine anchored indexes; totals are observations not custody',async()=>{
 const f=adapter(),r=await reviewDualPoolHistory({...config,call:f.call});
 assert.equal(r.status,'observed-not-committed');assert.equal(r.observations.length,2);assert.equal(r.observedFeeLamports,'300000');assert.equal(r.claimFeeLamports,'10000');assert.equal(r.spendableLamports,'0');assert.equal(r.cursorCommitted,false);assert.equal(r.transactionsSent,0);
 assert.equal(f.calls.filter(m=>m==='getTransaction').length,2);
 const bounded=await reviewDualPoolHistory({...config,call:adapter().call,throughSlot:10});
 assert.equal(bounded.observedReceipts,1);assert.equal(bounded.observedFeeLamports,'100000');
});
test('unknown, failed, late or cross-index-missing evidence suppresses all candidate cursors and amounts',async()=>{
 const unknown=structuredClone(second);unknown.tx.transaction.message.instructions[0].data='1';
 const failed=structuredClone(second);failed.tx.meta.err={InstructionError:[0,'Failed']};
 for(const [f,reason] of [[adapter([first,unknown]),'unsupported-or-ambiguous-receipt'],[adapter([first,failed]),'failed-receipt-review-required'],[adapter([first,second],{omit:damm.positionNft}),'missing-cross-anchor-evidence']]){
  const r=await reviewDualPoolHistory({...config,call:f.call});assert.equal(r.status,'blocked-unclassified');assert.equal(r.unclassified[0].reason,reason);assert.equal(r.observedFeeLamports,'0');assert.deepEqual(r.candidateAnchors,[]);assert.deepEqual(r.observations,[]);
 }
 const late=await reviewDualPoolHistory({...config,priorWatermark:10,call:adapter().call});assert.equal(late.status,'blocked-unclassified');assert.equal(late.unclassified[0].reason,'late-or-replayed-history');
 await assert.rejects(reviewDualPoolHistory({...config,call:adapter([first,second],{missingAnchor:true}).call}),/anchor missing/);
 const f=adapter();await assert.rejects(reviewDualPoolHistory({...config,anchors:config.anchors.slice(0,-1),call:f.call}),/Missing pinned/);assert.deepEqual(f.calls,[]);
});

function mixedFixture(){
 const c1=claim(dbc),c2=claim(damm,{slot:11,signature:'U'.repeat(64),claimed:200000});
 c2.tx.meta.preBalances[0]=c1.tx.meta.postBalances[0];c2.tx.meta.postBalances[0]=c2.tx.meta.preBalances[0]+195000;
 const recipient=a('V'),dest=a('W'),rewardWallet=a('X'),deliverySig='Y'.repeat(64),rewardSig='Z'.repeat(64),inventorySource=dbc.baseReceiver;
 const payerBefore=c2.tx.meta.postBalances[0];
 const names=[dbc.treasury,inventorySource,dbc.mint,recipient,dest,TOKEN];
 const row=(account,owner,n)=>({accountIndex:names.indexOf(account),owner,mint:dbc.mint,programId:TOKEN,uiTokenAmount:{decimals:6,amount:String(n)}});
 const drop={signature:deliverySig,slot:12,time:12000,order:0,status:'unclassified',tx:{slot:12,blockTime:12,transaction:{signatures:[deliverySig],message:{accountKeys:names.map((pubkey,i)=>({pubkey,signer:i===0,writable:[0,1,4].includes(i)})),instructions:[p(TOKEN,'transferChecked',{source:inventorySource,destination:dest,authority:dbc.treasury,mint:dbc.mint,tokenAmount:{decimals:6,amount:'10000000'}})]}},meta:{err:null,fee:5000,innerInstructions:[],preBalances:[payerBefore,754475,1,0,754475,1],postBalances:[payerBefore-5000,754475,1,0,754475,1],preTokenBalances:[row(inventorySource,dbc.treasury,40000000),row(dest,recipient,0)],postTokenBalances:[row(inventorySource,dbc.treasury,30000000),row(dest,recipient,10000000)]}}};
 const reward={signature:rewardSig,slot:13,time:13000,order:0,status:'unclassified',tx:{slot:13,blockTime:13,transaction:{signatures:[rewardSig],message:{accountKeys:[dbc.treasury,rewardWallet,SYSTEM].map((pubkey,i)=>({pubkey,signer:i===0,writable:i!==2})),instructions:[p(SYSTEM,'transfer',{source:dbc.treasury,destination:rewardWallet,lamports:20000})]}},meta:{err:null,fee:5000,innerInstructions:[],preBalances:[payerBefore-5000,1000,1],postBalances:[payerBefore-30000,21000,1],preTokenBalances:[],postTokenBalances:[]}}};
 const all=[c1,c2,drop,reward],expected=[
  {signature:deliverySig,kind:'delivery',notBefore:11000,expiresAt:14000,maxFeeLamports:'6000',maxRentLamports:'0',recipients:[{wallet:recipient,destination:dest}]},
  {signature:rewardSig,kind:'reward',notBefore:11000,expiresAt:14000,maxFeeLamports:'6000',payments:[{wallet:rewardWallet,lamports:'20000'}]}
 ];
 const sr={source:inventorySource,opening:{slot:5,treasuryLamports:'10000000',inventoryRaw:'40000000'},closing:{slot:13,treasuryLamports:String(payerBefore-30000),inventoryRaw:'30000000'},expectedSettlements:expected};
 const mixedAnchors=[...config.anchors,{address:inventorySource,signature:old,slot:5}];
 return {all,expected,sr,mixedAnchors,payerBefore};
}
test('mixed continuous review checks two claims, an expected delivery and an expected reward against opening/closing balances',async()=>{
 const {all,expected,sr,mixedAnchors}=mixedFixture();
 const run=(receipts=all,review=sr,extra={})=>reviewDualPoolHistory({...config,anchors:mixedAnchors,settlementReview:review,call:adapter(receipts,{finalized:13}).call,...extra});
 const r=await run();
 assert.equal(r.status,'observed-not-committed');assert.deepEqual(r.observations.map(x=>x.kind),['self-paid-claim','self-paid-claim','expected-delivery','expected-reward']);
 assert.equal(r.observedFeeLamports,'300000');assert.equal(r.claimFeeLamports,'10000');assert.equal(r.observedDeliveryAtomic,'10000000');assert.equal(r.observedDeliveryNetworkFeesLamports,'5000');assert.equal(r.observedDeliveryRentLamports,'0');assert.equal(r.observedRewardPaidLamports,'20000');assert.equal(r.observedRewardNetworkFeesLamports,'5000');
 assert.equal(r.balanceSummary.observedTreasuryDeltaLamports,'260000');assert.equal(r.balanceSummary.observedInventoryDeltaAtomic,'-10000000');
 assert.equal(r.spendableLamports,'0');assert.equal(r.spendableTokenAmount,'0');assert.equal(r.transactionsSent,0);assert.equal(r.completeHistoryVerified,false);
 const badExpected=structuredClone(sr);badExpected.expectedSettlements[1].payments[0].lamports='20001';
 const overFee=structuredClone(sr);overFee.expectedSettlements[0].maxFeeLamports='4999';
 const wrongTime=structuredClone(sr);wrongTime.expectedSettlements[1].expiresAt=13000;
 const wrongRecipient=structuredClone(sr);wrongRecipient.expectedSettlements[0].recipients[0].wallet=a('2');
 const discontinuous=structuredClone(all);discontinuous[1].tx.meta.preBalances[0]++;discontinuous[1].tx.meta.postBalances[0]++;
 const wrongClose=structuredClone(sr);wrongClose.closing.inventoryRaw='30000001';
 for(const [rows,review,reason] of [[all,badExpected,'expected-settlement-mismatch'],[all,overFee,'expected-settlement-mismatch'],[all,wrongTime,'expected-settlement-mismatch'],[all,wrongRecipient,'expected-settlement-mismatch'],[discontinuous,sr,'balance-continuity-mismatch'],[all,wrongClose,'closing-checkpoint-mismatch'],[all.slice(0,-1),sr,'missing-expected-settlement'],[all,{...sr,expectedSettlements:[]},'unsupported-or-ambiguous-receipt']]){
  const denied=await run(rows,review);assert.equal(denied.status,'blocked-unclassified');assert(denied.unclassified.some(x=>x.reason===reason),reason);assert.deepEqual(denied.observations,[]);assert.deepEqual(denied.candidateAnchors,[]);assert.equal(denied.observedFeeLamports,'0');assert.equal(denied.transactionsSent,0);
 }
 await assert.rejects(run(all,sr,{anchors:config.anchors}),/Missing pinned/);
 await assert.rejects(run(all,{...sr,expectedSettlements:[...expected,expected[0]]}),/Duplicate/);
 await assert.rejects(run(all,sr,{throughSlot:12}),/window mismatch/);
});

test('snapshot-first mixed journal atomically advances claims then delivery and reward; restart, expiry, replay and tampering fail closed',async t=>{
 const {initializeMixedCursor,readMixedCursor,refreshMixedCursor}=await import('./mixed-cursor-journal.mjs');
 const {mkdtemp,rm,readFile,writeFile,stat}=await import('node:fs/promises'),{join}=await import('node:path'),{tmpdir}=await import('node:os');
 const dir=await mkdtemp(join(tmpdir(),'herd-mixed-cursor-'));t.after(()=>rm(dir,{recursive:true,force:true}));
 const {all,expected,sr,mixedAnchors,payerBefore}=mixedFixture();
 const scope={network:'devnet',mode:'read-only',campaign:'fixture-cursor'};
 const opening={...scope,claimScopes:scopes,opening:sr.opening,anchors:mixedAnchors,supplyAtomic:'1000000000000000',limits:{pageSize:2,maxPages:5,maxReceipts:5}};
 const snapshot=(slot,treasuryLamports,inventoryRaw)=>({context:{slot},value:[
  {owner:SYSTEM,executable:false,lamports:treasuryLamports,data:['','base64'],space:0},
  {owner:TOKEN,executable:false,data:{parsed:{type:'account',info:{state:'initialized',mint:dbc.mint,owner:dbc.treasury,tokenAmount:{decimals:6,amount:inventoryRaw}}}}},
  {owner:TOKEN,executable:false,data:{parsed:{type:'mint',info:{isInitialized:true,decimals:6,supply:opening.supplyAtomic,mintAuthority:null,freezeAuthority:null}}}}
 ]});
 const firstSnap=snapshot(11,String(payerBefore),'40000000'),lastSnap=snapshot(13,sr.closing.treasuryLamports,sr.closing.inventoryRaw);
 const make=(snap,rows=all,opts={})=>{
  const f=adapter(rows,{finalized:13,...opts}),calls=[];
  return {calls,call:async(method,params)=>{
   calls.push(method);
   if(method==='getMultipleAccounts'){assert.deepEqual(params[0],[dbc.treasury,dbc.baseReceiver,dbc.mint]);assert.equal(params[1].commitment,'finalized');return structuredClone(snap)}
   return f.call(method,params)
  }};
 };
 const run=(source,ex=[])=>refreshMixedCursor(dir,{...scope,expectedSettlements:ex,call:source.call});
 const journal=join(dir,'mixed-settlement-readonly.json');
 const init=await initializeMixedCursor(dir,opening);assert.equal(init.watermark,5);
 assert.equal((await stat(journal)).mode&0o777,0o600);
 assert.equal(init.spendableLamports,'0');assert.equal(init.transactionsSent,0);
 const f1=make(firstSnap),r1=await run(f1);
 assert.equal(r1.watermark,11);assert.equal(r1.newObservedReceipts,2);assert.equal(r1.observedTotals.grossClaimLamports,'300000');assert.equal(r1.observedTotals.claimNetworkFeesLamports,'10000');
 assert.equal(f1.calls.filter(m=>m==='getTransaction').length,2);
 assert.equal((await readMixedCursor(dir,scope)).observedCheckpoint.treasuryLamports,String(payerBefore));
 const before=await readFile(journal,'utf8');
 // Untracked or missing expected receipt, cost/identity errors and failures
 // must leave the durable checkpoint byte-for-byte unchanged.
 const incorrect=structuredClone(expected);incorrect[1].payments[0].lamports='20001';
 const deny=await run(make(lastSnap),incorrect);
 assert.equal(deny.status,'blocked-unclassified');assert.equal(deny.watermark,11);assert.equal(deny.cursorCommitted,false);assert.equal(await readFile(journal,'utf8'),before);
 const badSnap=structuredClone(lastSnap);badSnap.value[1].data.parsed.info.owner=a('2');
 await assert.rejects(run(make(badSnap),expected),/Invalid pinned inventory/);assert.equal(await readFile(journal,'utf8'),before);
 const badMint=structuredClone(lastSnap);badMint.value[2].data.parsed.info.mintAuthority=dbc.treasury;
 await assert.rejects(run(make(badMint),expected),/Mint supply or authority/);
 const wrongBalance=structuredClone(lastSnap);wrongBalance.value[0].lamports='1';
 const badClose=await run(make(wrongBalance),expected);assert.equal(badClose.status,'blocked-unclassified');assert.equal(await readFile(journal,'utf8'),before);
 await assert.rejects(run(make(lastSnap,all.slice(2),{missingAnchor:true}),expected),/anchor missing/);
 const timeout=make(lastSnap);await assert.rejects(refreshMixedCursor(dir,{...scope,expectedSettlements:expected,call:async(m,p)=>m==='getTransaction'?Promise.reject(Error('fixture timeout')):timeout.call(m,p)}),/fixture timeout/);
 assert.equal(await readFile(journal,'utf8'),before);
 // An existing lock or stale temporary file is not reset automatically and
 // should block before any RPC. The test removes only its own synthetic files.
 for(const suffix of ['.lock','.tmp']){
  const tmp=journal+suffix;await writeFile(tmp,'fixture',{flag:'wx',mode:0o600});const f=make(lastSnap);
  await assert.rejects(run(f,expected),/EEXIST|Interrupted mixed/);assert.deepEqual(f.calls,[]);await rm(tmp);
 }
 const r2=await run(make(lastSnap),expected);
 assert.equal(r2.watermark,13);assert.equal(r2.windows,2);assert.equal(r2.observedReceipts,4);assert.equal(r2.observedTotals.grossClaimLamports,'300000');assert.equal(r2.observedTotals.deliveredAtomic,'10000000');assert.equal(r2.observedTotals.rewardPaidLamports,'20000');
 assert.equal(r2.observedCheckpoint.inventoryRaw,'30000000');assert.equal(r2.spendableTokenAmount,'0');assert.equal(r2.completeHistoryVerified,false);assert.equal(r2.transactionsSent,0);
 const done=await readFile(journal,'utf8'),replay=make(lastSnap);await assert.rejects(run(replay,expected),/already observed/);assert.deepEqual(replay.calls,[]);
 const unchanged=await run(make(lastSnap));assert.equal(unchanged.status,'unchanged');assert.equal(await readFile(journal,'utf8'),done);
 const wrongScope=make(lastSnap);await assert.rejects(refreshMixedCursor(dir,{...scope,network:'mainnet-beta',expectedSettlements:[],call:wrongScope.call}),/Devnet/);assert.deepEqual(wrongScope.calls,[]);
 const tampered=JSON.parse(done);tampered.records[1].observations[0].deliveredTokenAtomic='10000001';
 await writeFile(journal,JSON.stringify(tampered));await assert.rejects(readMixedCursor(dir,scope),/checksum/);
});

test('paired cursor shares one finalized snapshot, reconciles inventory and overlapping receipts, and blocks partial or inconsistent observations',async t=>{
 const {initializeMixedCursor}=await import('./mixed-cursor-journal.mjs');
 const {initializeHolderCursor}=await import('./holder-cursor-journal.mjs');
 const {readAlignedObservations,refreshAlignedObservations}=await import('./aligned-observation-review.mjs');
 const {mkdtemp,rm,readFile}=await import('node:fs/promises'),{tmpdir}=await import('node:os'),{join}=await import('node:path');
 const root=await mkdtemp(join(tmpdir(),'herd-paired-cursor-'));t.after(()=>rm(root,{recursive:true,force:true}));
 const {all,expected,sr,mixedAnchors,payerBefore}=mixedFixture(),source=dbc.baseReceiver,recipient=a('V'),dest=a('W');
 const ctx={network:'devnet',mode:'read-only',campaign:'paired-fixture'};
 const supplyAtomic='240000000',limits={pageSize:2,maxPages:5,maxReceipts:5};
 const opening=[{account:source,owner:dbc.treasury,atomicAmount:'40000000'},{account:dbc.baseVault,owner:AUTH,atomicAmount:'100000000'},{account:damm.baseVault,owner:DAUTH,atomicAmount:'100000000'},{account:dest,owner:recipient,atomicAmount:'0'}];
 const mixed={...ctx,claimScopes:scopes,opening:sr.opening,anchors:mixedAnchors,supplyAtomic,limits};
 const holder={...ctx,mint:dbc.mint,treasury:dbc.treasury,trackedOwners:[recipient],buyScopes:scopes.map(q=>({...q,decimals:6})),opening:{slot:5,asOf:5000,accounts:opening},anchors:[dbc.mint,...opening.map(a=>a.account)].map(address=>({address,signature:old,slot:5})),supplyAtomic,limits};
 async function setup(label){
  const mixedDir=join(root,label,'mixed'),holderDir=join(root,label,'holder');
  await initializeMixedCursor(mixedDir,mixed);await initializeHolderCursor(holderDir,holder);
  return {...ctx,mixedDir,holderDir};
 }
 // Every RPC call is synthetic; the adapter rejects unexpected methods and
 // permits one snapshot for both cursors rather than two potentially different slots.
 function rpc(slot,{omitHolderClaim=false,alterHolderClaim=false,timeoutHolder=false}={}){
  const calls=[];let txReads=0,holderPhase=false;
  const f=adapter(all,{finalized:13});
  const call=async(method,params)=>{
   calls.push(method);
   if(method==='getMultipleAccounts'){
    assert.equal(calls.filter(x=>x===method).length,1);
    assert.equal(params[1].commitment,'finalized');
    return {context:{slot},value:params[0].map(k=>{
     if(k===dbc.treasury)return {owner:SYSTEM,executable:false,lamports:slot===11?String(payerBefore):sr.closing.treasuryLamports,data:['','base64'],space:0};
     if(k===dbc.mint)return {owner:TOKEN,executable:false,data:{parsed:{type:'mint',info:{isInitialized:true,supply:supplyAtomic,decimals:6,mintAuthority:null,freezeAuthority:null}}}};
     const r=opening.find(a=>a.account===k);assert(r);
     const amount=slot>=12&&k===source?'30000000':slot>=12&&k===dest?'10000000':r.atomicAmount;
     return {owner:TOKEN,executable:false,data:{parsed:{type:'account',info:{state:'initialized',mint:dbc.mint,owner:r.owner,tokenAmount:{decimals:6,amount}}}}};
    })};
   }
   if(method==='getSignaturesForAddress'&&params[0]===dbc.mint)holderPhase=true;
   if(method==='getSignaturesForAddress'&&holderPhase&&omitHolderClaim){
    // Omit the first claim from all the holder indexes only, without
    // changing the mint balances. The individual reconciliation can pass.
    const rows=all.filter(r=>r.signature!==all[0].signature);
    return adapter(rows,{finalized:13}).call(method,params);
   }
   if(method==='getTransaction'){
    txReads++;
    if(holderPhase&&timeoutHolder)throw Error('fixture holder transport timeout');
    const tx=await f.call(method,params);
    if(holderPhase&&alterHolderClaim&&params[0]===all[0].signature){const x=structuredClone(tx);x.meta.logMessages=['different representation'];return x}
    return tx;
   }
   if(method==='getBlock'&&holderPhase&&omitHolderClaim&&params[0]===10)return {blockTime:10,signatures:[all[0].signature]};
   return f.call(method,params);
  };
  return {call,calls};
 }
 const config=await setup('good'),run=(cfg,r,ex=[])=>refreshAlignedObservations({...cfg,call:r.call,expectedSettlements:ex});
 assert.equal((await readAlignedObservations(config)).reason,'opening-only-no-reviewed-window');
 const {initializeDevnetReadModel,advanceDevnetReadModel,readDevnetReadModel}=await import('./continuous-devnet-read-model.mjs');
 const {cleanAnalytics,cleanWallet}=await import('../worker/public-feed.mjs');
 const {writeFile,copyFile,mkdir}=await import('node:fs/promises');
 const readDir=join(root,'private-model'),cp=join(readDir,'private-devnet-read-model-checkpoint.json');
 const {initializeIndexedDevnetModel,advanceIndexedDevnetModel,advanceCheckpointBoundDevnetModel,indexedDevnetReaders,deriveIndexedDevnetExpectedCheckpoint,auditIndexedDevnetGeneration,checkpointBoundDevnetReaders}=await import('./indexed-devnet-read-model.mjs');
 const {DatabaseSync}=await import('node:sqlite');
 const indexedFile=join(root,'indexed.sqlite'),indexedScope={...ctx,mint:dbc.mint,pools:scopes.map(q=>q.pool)};
 assert.throws(()=>initializeIndexedDevnetModel(indexedFile,{...indexedScope,network:'mainnet-beta'}),/Devnet|devnet/);
 initializeIndexedDevnetModel(indexedFile,indexedScope);
 assert.throws(()=>initializeIndexedDevnetModel(indexedFile,indexedScope),/EEXIST/);
 await assert.rejects(advanceIndexedDevnetModel(indexedFile,indexedScope,config),/opening-only/);
 const empty=indexedDevnetReaders(indexedFile,indexedScope);assert.throws(()=>empty.readAnalytics(),/No indexed generation/);empty.close();

 await assert.rejects(initializeDevnetReadModel(readDir,config),/opening-only/);
 await assert.rejects(advanceDevnetReadModel(readDir,config),/ENOENT/);
 const first=rpc(11),r1=await run(config,first);
 assert.equal(first.calls.filter(x=>x==='getMultipleAccounts').length,1);
 assert.equal(r1.status,'aligned-observations-not-eligibility');assert.equal(r1.sharedIndexReceipts,2);assert.equal(r1.observedInventoryAtomic,'40000000');
 const initial=await initializeDevnetReadModel(readDir,config),model1=await readDevnetReadModel(readDir,config),view1=model1.readAnalytics();
 assert.equal(initial.slot,11);assert.equal(view1.historyCounts.receipts,2);assert.equal(view1.treasury.observedClaimedLamports,'300000');assert.equal(view1.metrics.observedPaidLamports,'0');
 assert.equal(view1.metrics.paidLamports,null);assert.equal(view1.treasury.claimedLamports,null);assert.equal(view1.publicFeedEligible,false);
 // Independently derive the checkpoint before creating any DB generation.
 const independentlyExpected1=await deriveIndexedDevnetExpectedCheckpoint(indexedScope,config);
 assert.equal(independentlyExpected1.slot,11);assert.equal(independentlyExpected1.transactionsSent,0);
 assert.throws(()=>auditIndexedDevnetGeneration(indexedFile,indexedScope,independentlyExpected1),/checkpoint mismatch/);
 await assert.rejects(advanceCheckpointBoundDevnetModel(indexedFile,indexedScope,config),/prior and next/);
 await assert.rejects(advanceCheckpointBoundDevnetModel(indexedFile,indexedScope,config,{prior:null,next:{...independentlyExpected1,contentDigest:'0'.repeat(64)}}),/independent next/);
 await assert.rejects(advanceCheckpointBoundDevnetModel(indexedFile,indexedScope,config,{prior:independentlyExpected1,next:independentlyExpected1}),/prior checkpoint missing/);
 const i1=await advanceCheckpointBoundDevnetModel(indexedFile,indexedScope,config,{prior:null,next:independentlyExpected1});
 assert.equal(i1.checkpointTransitionVerified,true);
 await assert.rejects(advanceCheckpointBoundDevnetModel(indexedFile,indexedScope,config,{prior:null,next:independentlyExpected1}),/requires empty/);
 assert.equal((await advanceCheckpointBoundDevnetModel(indexedFile,indexedScope,config,{prior:independentlyExpected1,next:independentlyExpected1})).status,'replay');
 const snapshot1=join(root,'indexed-prior.sqlite');await copyFile(indexedFile,snapshot1);
 const audited1=auditIndexedDevnetGeneration(indexedFile,indexedScope,independentlyExpected1);
 assert.throws(()=>checkpointBoundDevnetReaders(indexedFile,indexedScope),/Independent devnet checkpoint required/);
 assert.throws(()=>checkpointBoundDevnetReaders(indexedFile,indexedScope,{...independentlyExpected1,contentDigest:'0'.repeat(64)}),/content mismatch/);
 const bound1=checkpointBoundDevnetReaders(indexedFile,indexedScope,independentlyExpected1);t.after(()=>bound1.close());
 assert.deepEqual(bound1.readAnalytics(),view1);
 assert.deepEqual(bound1.readHistory('receipts',{limit:1}),model1.readHistory('receipts',{limit:1}));

 assert.deepEqual(audited1,{status:'matches-independent-devnet-checkpoint',...independentlyExpected1});
 assert.throws(()=>auditIndexedDevnetGeneration(indexedFile,indexedScope,null),/Independent devnet checkpoint required/);
 assert.throws(()=>auditIndexedDevnetGeneration(indexedFile,{...indexedScope,network:'mainnet-beta'},independentlyExpected1),/devnet/);

 assert.equal(i1.viewDigest,initial.viewDigest);
 const indexed=indexedDevnetReaders(indexedFile,indexedScope);t.after(()=>indexed.close());
 assert.deepEqual(indexed.readAnalytics(),view1);
 assert.equal((await advanceIndexedDevnetModel(indexedFile,indexedScope,config)).status,'replay');
 const firstPage=indexed.readHistory('receipts',{limit:1});
 assert.equal(firstPage.total,2);assert.equal(firstPage.nextOffset,1);
 assert.deepEqual(indexed.readHistory('receipts',{offset:1,limit:1,viewDigest:firstPage.viewDigest}),model1.readHistory('receipts',{offset:1,limit:1}));
 assert.throws(()=>indexed.readHistory('receipts',{offset:1,limit:1}),/missing generation digest/);
 assert.throws(()=>indexedDevnetReaders(indexedFile,{...indexedScope,mint:a('Z')}),/scope mismatch/);
 assert.throws(()=>indexedDevnetReaders(indexedFile,{...indexedScope,pools:[indexedScope.pools[0],a('Z')]}),/scope mismatch/);

 assert.deepEqual(model1.readHistory('receipts',{limit:1}).rows,[view1.history.receipts[0]]);
 assert.equal(model1.readHistory('receipts',{offset:1,limit:1}).nextOffset,null);
 const mfile=join(config.mixedDir,'mixed-settlement-readonly.json'),hfile=join(config.holderDir,'holder-cursor-readonly.json');
 const oldM=await readFile(mfile,'utf8'),oldH=await readFile(hfile,'utf8'),oldCP=await readFile(cp,'utf8');
 assert.equal((await advanceDevnetReadModel(readDir,config)).status,'unchanged-private-observation');assert.equal(await readFile(cp,'utf8'),oldCP);
 await assert.rejects(initializeDevnetReadModel(readDir,config),/already exists/);
 const last=rpc(13),r2=await run(config,last,expected);
 await assert.rejects(readDevnetReadModel(readDir,config),/behind journals/);
 const advanced=await advanceDevnetReadModel(readDir,config),model2=await readDevnetReadModel(readDir,config),view2=model2.readAnalytics();
 const independentlyExpected2=await deriveIndexedDevnetExpectedCheckpoint(indexedScope,config);
 // Emulate a separately retained source checkpoint across process reopen;
 // there is no expected-checkpoint export from the indexed DB.
 const retainedDir=join(root,'retained-checkpoint');await mkdir(retainedDir,{mode:0o700});
 const retainedPath=join(retainedDir,'expected.json');await writeFile(retainedPath,JSON.stringify(independentlyExpected2),{mode:0o600,flag:'wx'});

 assert.equal(independentlyExpected2.slot,13);
 assert.notEqual(independentlyExpected2.contentDigest,independentlyExpected1.contentDigest);
 assert.throws(()=>auditIndexedDevnetGeneration(indexedFile,indexedScope,independentlyExpected2),/checkpoint mismatch/);

 assert.equal(advanced.slot,13);assert.notEqual(advanced.viewDigest,initial.viewDigest);assert.equal(view2.treasury.observedClaimedLamports,'300000');
 // Fault after deletion, during new row insertion: the old snapshot remains
 // fully visible, with no independently advanced watermark or partial rows.
 const fault=new DatabaseSync(indexedFile);
 // A concurrent SQL reader sees the committed generation, never the writer's
 // intermediate removal. Roll back this isolated fixture before fault injection.
 fault.exec('BEGIN IMMEDIATE; DELETE FROM history;');
 assert.deepEqual(indexed.readHistory('receipts',{limit:1}),firstPage);
 fault.exec('ROLLBACK');
 fault.exec("CREATE TRIGGER reject_generation BEFORE INSERT ON wallet BEGIN SELECT RAISE(ABORT,'fixture write failure'); END;");
 await assert.rejects(advanceCheckpointBoundDevnetModel(indexedFile,indexedScope,config,{prior:independentlyExpected1,next:independentlyExpected2}),/fixture write failure/);
 assert.deepEqual(indexed.readAnalytics(),view1);
 assert.deepEqual(indexed.readHistory('receipts',{limit:1}),firstPage);
 assert.equal(auditIndexedDevnetGeneration(indexedFile,indexedScope,independentlyExpected1).contentDigest,independentlyExpected1.contentDigest);

 fault.exec('DROP TRIGGER reject_generation');
 // Silent corruption during write must fail full precommit readback, not
 // advance metadata while compromising the projection.
 fault.exec("CREATE TRIGGER silently_corrupt AFTER INSERT ON generation BEGIN UPDATE history SET body='{}'; END;");
 await assert.rejects(advanceCheckpointBoundDevnetModel(indexedFile,indexedScope,config,{prior:independentlyExpected1,next:independentlyExpected2}),/checksum mismatch/);
 assert.equal(auditIndexedDevnetGeneration(indexedFile,indexedScope,independentlyExpected1).contentDigest,independentlyExpected1.contentDigest);
 fault.exec('DROP TRIGGER silently_corrupt');fault.close();

 // A valid old generation with a recomputed row checksum may not be
 // replaced by a valid next generation without auditing the prior first.
 const changed=new DatabaseSync(indexedFile),priorRow=changed.prepare("SELECT * FROM history WHERE owner='' AND kind='receipts' AND ordinal=0").get();
 const {createHash:hashPrior}=await import('node:crypto'),fakeBody='{}',fakeDigest=hashPrior('sha256').update(JSON.stringify([independentlyExpected1.viewDigest,'','receipts',0,fakeBody])).digest('hex');
 const rewrite=changed.prepare("UPDATE history SET body=?,checksum=? WHERE owner='' AND kind='receipts' AND ordinal=0");rewrite.run(fakeBody,fakeDigest);
 await assert.rejects(advanceCheckpointBoundDevnetModel(indexedFile,indexedScope,config,{prior:independentlyExpected1,next:independentlyExpected2}),/content mismatch/);
 rewrite.run(priorRow.body,priorRow.checksum);changed.close();
 const i2=await advanceCheckpointBoundDevnetModel(indexedFile,indexedScope,config,{prior:independentlyExpected1,next:independentlyExpected2});
 assert.equal(i2.checkpointTransitionVerified,true);
 await assert.rejects(advanceCheckpointBoundDevnetModel(indexedFile,indexedScope,config,{prior:independentlyExpected1,next:independentlyExpected2}),/checkpoint mismatch/);
 assert.equal((await advanceCheckpointBoundDevnetModel(indexedFile,indexedScope,config,{prior:independentlyExpected2,next:independentlyExpected2})).status,'replay');
 assert.equal(i2.slot,13);assert.equal(i2.viewDigest,advanced.viewDigest);assert.equal(i2.transactionsSent,0);
 assert.throws(()=>indexed.readHistory('receipts',{offset:1,limit:1,viewDigest:firstPage.viewDigest}),/generation changed/);
 assert.deepEqual(indexed.readAnalytics(),view2);
 const restarted=indexedDevnetReaders(indexedFile,indexedScope);assert.deepEqual(restarted.readAnalytics(),view2);restarted.close();
 assert.deepEqual(auditIndexedDevnetGeneration(indexedFile,indexedScope,independentlyExpected2),{status:'matches-independent-devnet-checkpoint',...independentlyExpected2});
 const retained=JSON.parse(await readFile(retainedPath,'utf8'));
 assert.throws(()=>bound1.readAnalytics(),/Audited devnet generation changed/);
 assert.throws(()=>checkpointBoundDevnetReaders(snapshot1,indexedScope,retained),/checkpoint mismatch/);
 const bound2=checkpointBoundDevnetReaders(indexedFile,indexedScope,retained);t.after(()=>bound2.close());
 assert.deepEqual(bound2.readAnalytics(),view2);
 for(const k of Object.keys(view2.historyCounts))assert.deepEqual(bound2.readHistory(k),model2.readHistory(k));
 assert.deepEqual(bound2.readHistory('receipts',{offset:1,limit:1,viewDigest:retained.viewDigest}),model2.readHistory('receipts',{offset:1,limit:1}));
 for(const w of [a('X'),recipient,a('K')])assert.deepEqual(bound2.readWallet(w),model2.readWallet(w));
 assert.deepEqual(bound2.readWalletHistory(a('X'),'payouts'),model2.readWalletHistory(a('X'),'payouts'));

 assert.deepEqual(retained,independentlyExpected2);
 assert.deepEqual(auditIndexedDevnetGeneration(indexedFile,indexedScope,retained),{status:'matches-independent-devnet-checkpoint',...retained});
 assert.throws(()=>auditIndexedDevnetGeneration(snapshot1,indexedScope,retained),/checkpoint mismatch/); // restored older DB
 await assert.rejects(advanceCheckpointBoundDevnetModel(snapshot1,indexedScope,config,{prior:retained,next:retained}),/checkpoint mismatch/);

 assert.throws(()=>auditIndexedDevnetGeneration(indexedFile,indexedScope,independentlyExpected1),/checkpoint mismatch/);
 assert.throws(()=>auditIndexedDevnetGeneration(indexedFile,indexedScope,{...independentlyExpected2,contentDigest:'0'.repeat(64)}),/content mismatch/);
 assert.throws(()=>auditIndexedDevnetGeneration(indexedFile,indexedScope,{...independentlyExpected2,walletCount:independentlyExpected2.walletCount+1}),/wallet count mismatch/);
 const bytesBeforeAudit=await readFile(indexedFile);
 auditIndexedDevnetGeneration(indexedFile,indexedScope,independentlyExpected2);
 assert.deepEqual(await readFile(indexedFile),bytesBeforeAudit); // offline audit never writes


 assert.equal(view2.metrics.observedPaidLamports,'20000');assert.equal(view2.treasury.observedAirdroppedTokens,'10.000000');assert.equal(view2.treasury.observedInventoryTokens,'30.000000');
 assert.equal(view2.metrics.observedWalletsReached,1);assert.equal(view2.metrics.observedSelfFundedConversions,0);assert.equal(view2.metrics.conversionRate,null);
 assert.equal(view2.historyCounts.payouts,1);assert.equal(view2.historyCounts.airdrops,1);assert.equal(view2.historyCounts.receipts,2);assert.equal(view2.historyCounts.ledger,5);
 assert.equal(view2.history.payouts[0].transactionUrl,'https://explorer.solana.com/tx/'+all[3].signature+'?cluster=devnet');
 const paid=model2.readWallet(a('X')),dropped=model2.readWallet(recipient);
 assert.equal(paid.records.observedPaidLamports,'20000');assert.equal(paid.records.observedClosingBalance,null);assert.equal(dropped.records.observedClosingBalance,'10.000000');
 assert.equal(paid.records.earnedLamports,null);assert.equal(dropped.records.rank,null);assert.equal(dropped.records.observedPaidLamports,'0');assert.equal(model2.readWallet(a('K')),null);
 for(const w of [a('X'),recipient,a('K')])assert.deepEqual(indexed.readWallet(w),model2.readWallet(w));
 for(const k of Object.keys(view2.historyCounts))assert.deepEqual(indexed.readHistory(k),model2.readHistory(k));
 assert.deepEqual(indexed.readWalletHistory(a('X'),'payouts'),model2.readWalletHistory(a('X'),'payouts'));
 assert.throws(()=>cleanAnalytics({...indexed.readAnalytics(),pool:dbc.pool,updatedAt:Date.now()},envForIndexed()),/Unverified/);
 function envForIndexed(){return {HERD_PUBLIC_MINT:dbc.mint,HERD_PUBLIC_POOL:dbc.pool}}

 assert.equal(model2.readWalletHistory(a('X'),'payouts',{limit:1}).rows[0].wallet,a('X'));assert.equal(model2.readWalletHistory(recipient,'payouts').total,0);
 assert.equal(view2.updatedAt,null);assert.equal(model2.readHistory('receipts').viewDigest,advanced.viewDigest);
 const env={HERD_PUBLIC_MINT:dbc.mint,HERD_PUBLIC_POOL:dbc.pool};
 assert.throws(()=>cleanAnalytics({...view2,pool:dbc.pool,updatedAt:Date.now()},env),/Unverified/);
 assert.throws(()=>cleanWallet({...paid,pool:dbc.pool,updatedAt:Date.now()},env,paid.address),/Unverified/);
 assert.throws(()=>model2.readHistory('unknown'));assert.throws(()=>model2.readHistory('payouts',{limit:101}));
 const newCP=await readFile(cp,'utf8'),newM=await readFile(mfile,'utf8'),newH=await readFile(hfile,'utf8');
 assert.equal((await advanceDevnetReadModel(readDir,config)).status,'unchanged-private-observation');
 assert.equal(await readFile(cp,'utf8'),newCP);
 // Restore older valid source journals: the durable projection detects rollback.
 await writeFile(mfile,oldM);await writeFile(hfile,oldH);
 await assert.rejects(advanceDevnetReadModel(readDir,config),/regressed/);await assert.rejects(readDevnetReadModel(readDir,config),/regressed/);
 await assert.rejects(advanceIndexedDevnetModel(indexedFile,indexedScope,config),/regressed/);
 // Restoring both source journals and a former valid DB still cannot roll
 // back the witness kept outside those stores.
 await assert.rejects(advanceCheckpointBoundDevnetModel(snapshot1,indexedScope,config,{prior:retained,next:retained}),/independent next/);
 await assert.rejects(advanceCheckpointBoundDevnetModel(snapshot1,indexedScope,config,{prior:retained,next:independentlyExpected1}),/checkpoint mismatch/);
 assert.deepEqual(indexed.readAnalytics(),view2);

 assert.equal(await readFile(cp,'utf8'),newCP);await writeFile(mfile,newM);await writeFile(hfile,newH);
 await writeFile(cp+'.tmp','interrupted');await assert.rejects(advanceDevnetReadModel(readDir,config),/Interrupted/);await assert.rejects(readDevnetReadModel(readDir,config),/Interrupted/);await rm(cp+'.tmp');
 await writeFile(cp+'.lock','busy');await assert.rejects(advanceDevnetReadModel(readDir,config),/EEXIST/);await assert.rejects(readDevnetReadModel(readDir,config),/busy/);await rm(cp+'.lock');
 await writeFile(cp,newCP.replace(advanced.viewDigest,'0'.repeat(64)));await assert.rejects(readDevnetReadModel(readDir,config),/checksum/);await writeFile(cp,newCP);
 await assert.rejects(readDevnetReadModel(readDir,{...config,network:'mainnet-beta'}),/Devnet/);
 assert.deepEqual((await readDevnetReadModel(readDir,config)).readAnalytics(),view2);
 assert.equal(model1.readAnalytics().slot,11); // immutable historic generation, not restamped current
 // A different valid journal window partition can reach the same slot with
 // identical totals, but may not replace the original durable lineage.
 const fork=await setup('fork');const forkResult=await run(fork,rpc(13),expected);
 assert.equal(forkResult.watermark,13);assert.deepEqual(forkResult.observedTotals,r2.observedTotals);
 await assert.rejects(advanceDevnetReadModel(readDir,fork),/lineage fork or rollback/);
 await assert.rejects(advanceIndexedDevnetModel(indexedFile,indexedScope,fork),/lineage fork or rollback/);
 assert.deepEqual(indexed.readAnalytics(),view2);
 const forkCheckpoint=await deriveIndexedDevnetExpectedCheckpoint(indexedScope,fork);
 assert.notEqual(forkCheckpoint.sourceCheckpoint,independentlyExpected2.sourceCheckpoint);
 assert.throws(()=>auditIndexedDevnetGeneration(indexedFile,indexedScope,forkCheckpoint),/checkpoint mismatch/);
 const tamper=new DatabaseSync(indexedFile);
 const {createHash}=await import('node:crypto'),sha=x=>createHash('sha256').update(x).digest('hex');
 const oldRow=tamper.prepare("SELECT * FROM history WHERE owner='' AND kind='receipts' AND ordinal=0").get();
 const changedBody='{}',changedChecksum=sha(JSON.stringify([independentlyExpected2.viewDigest,'','receipts',0,changedBody]));
 const update=tamper.prepare("UPDATE history SET body=?,checksum=? WHERE owner='' AND kind='receipts' AND ordinal=0");
 // A recomputed local row checksum passes the normal fast reader but fails
 // the independently derived complete generation commitment and source replay.
 update.run(changedBody,changedChecksum);
 assert.deepEqual(indexed.readHistory('receipts',{limit:1}).rows,[{}]);
 assert.throws(()=>bound2.readHistory('receipts',{limit:1}),/Audited devnet history mismatch/);
 assert.throws(()=>checkpointBoundDevnetReaders(indexedFile,indexedScope,retained),/content mismatch/);

 assert.throws(()=>auditIndexedDevnetGeneration(indexedFile,indexedScope,independentlyExpected2),/content mismatch/);
 await assert.rejects(advanceIndexedDevnetModel(indexedFile,indexedScope,config),/content mismatch/);
 update.run(oldRow.body,oldRow.checksum);
 assert.equal(auditIndexedDevnetGeneration(indexedFile,indexedScope,independentlyExpected2).status,'matches-independent-devnet-checkpoint');
 const oldWallet=tamper.prepare('SELECT * FROM wallet ORDER BY address LIMIT 1').get();
 const walletBody=JSON.parse(oldWallet.body);walletBody.records.observedPaidLamports='999999';
 const walletAltered=JSON.stringify(walletBody);
 tamper.prepare('UPDATE wallet SET body=?,checksum=? WHERE address=?').run(walletAltered,sha(JSON.stringify([independentlyExpected2.viewDigest,oldWallet.address,walletAltered])),oldWallet.address);
 assert.throws(()=>bound2.readWallet(oldWallet.address),/Audited devnet wallet mismatch/);

 assert.throws(()=>auditIndexedDevnetGeneration(indexedFile,indexedScope,independentlyExpected2),/content mismatch/);
 tamper.prepare('UPDATE wallet SET body=?,checksum=? WHERE address=?').run(oldWallet.body,oldWallet.checksum,oldWallet.address);
 const storedGeneration=tamper.prepare('SELECT metadata,metadata_hash,analytics,analytics_hash FROM generation WHERE id=1').get();
 const analyticsAltered=JSON.parse(storedGeneration.analytics);analyticsAltered.metrics.observedPaidLamports='123456';
 const analyticsBody=JSON.stringify(analyticsAltered);
 tamper.prepare('UPDATE generation SET analytics=?,analytics_hash=? WHERE id=1').run(analyticsBody,sha(analyticsBody));
 assert.throws(()=>bound2.readAnalytics(),/Audited devnet generation changed/);

 assert.throws(()=>auditIndexedDevnetGeneration(indexedFile,indexedScope,independentlyExpected2),/content mismatch/);
 tamper.prepare('UPDATE generation SET analytics=?,analytics_hash=? WHERE id=1').run(storedGeneration.analytics,storedGeneration.analytics_hash);
 const metadataAltered=JSON.parse(storedGeneration.metadata);metadataAltered.holder.head='0'.repeat(64);
 const metadataBody=JSON.stringify(metadataAltered);
 tamper.prepare('UPDATE generation SET metadata=?,metadata_hash=? WHERE id=1').run(metadataBody,sha(metadataBody));
 assert.throws(()=>auditIndexedDevnetGeneration(indexedFile,indexedScope,independentlyExpected2),/checkpoint mismatch/);
 tamper.prepare('UPDATE generation SET metadata=?,metadata_hash=? WHERE id=1').run(storedGeneration.metadata,storedGeneration.metadata_hash);

 tamper.prepare('DELETE FROM wallet WHERE address=?').run(oldWallet.address);
 assert.throws(()=>bound2.readWallet(oldWallet.address),/Audited devnet wallet mismatch/);

 assert.throws(()=>auditIndexedDevnetGeneration(indexedFile,indexedScope,independentlyExpected2),/wallet count mismatch/);
 tamper.prepare('INSERT INTO wallet VALUES(?,?,?)').run(oldWallet.address,oldWallet.body,oldWallet.checksum);
 const injectedAddress=a('K'),injectedBody=JSON.stringify({...JSON.parse(oldWallet.body),address:injectedAddress});
 tamper.prepare('INSERT INTO wallet VALUES(?,?,?)').run(injectedAddress,injectedBody,sha(JSON.stringify([retained.viewDigest,injectedAddress,injectedBody])));
 assert.throws(()=>bound2.readWallet(injectedAddress),/Audited devnet wallet mismatch/);
 tamper.prepare('DELETE FROM wallet WHERE address=?').run(injectedAddress);
 assert.deepEqual(bound2.readAnalytics(),view2);assert.equal(bound2.readWallet(injectedAddress),null);

 const oldHistory=tamper.prepare('SELECT * FROM history ORDER BY owner,kind,ordinal LIMIT 1').get();
 tamper.prepare('INSERT INTO history VALUES(?,?,?,?,?)').run(oldHistory.owner,oldHistory.kind,99999,oldHistory.body,sha(JSON.stringify([independentlyExpected2.viewDigest,oldHistory.owner,oldHistory.kind,99999,oldHistory.body])));
 assert.throws(()=>auditIndexedDevnetGeneration(indexedFile,indexedScope,independentlyExpected2),/history count mismatch|content mismatch/);
 tamper.prepare('DELETE FROM history WHERE ordinal=99999').run();
 assert.equal(auditIndexedDevnetGeneration(indexedFile,indexedScope,independentlyExpected2).status,'matches-independent-devnet-checkpoint');

 tamper.exec("UPDATE history SET body='{}' WHERE owner='' AND kind='receipts' AND ordinal=0;");
 assert.throws(()=>indexed.readHistory('receipts'),/checksum/);tamper.close();

 assert.equal(await readFile(cp,'utf8'),newCP);


 assert.equal(r2.watermark,13);assert.equal(r2.mixedReceipts,4);assert.equal(r2.holderReceipts,3);assert.equal(r2.matchedReceipts,3);
 assert.equal(r2.observedInventoryAtomic,'30000000');assert.equal(r2.observedTotals.rewardPaidLamports,'20000');assert.equal(r2.observedSponsoredAtomic,'0');assert.equal(r2.eligibleRecipients,0);assert.equal(r2.transactionsSent,0);
 assert.deepEqual(await readAlignedObservations(config),r2);
 assert.deepEqual(await run(config,rpc(13)),r2); // no duplicate recorded or sent
 const timeout=await setup('timeout');await assert.rejects(run(timeout,rpc(11,{timeoutHolder:true})),/fixture holder transport timeout/);
 assert.equal((await readAlignedObservations(timeout)).reason,'watermarks-not-aligned');
 await assert.rejects(initializeDevnetReadModel(join(root,'timeout-model'),timeout),/watermarks-not-aligned/);
 await assert.rejects(advanceIndexedDevnetModel(indexedFile,indexedScope,timeout),/watermarks-not-aligned/);


 // Explicit later review, with no repeated settlement expectations, recovers
 // the read-only lagging cursor without replaying a completed action.
 assert.equal((await run(timeout,rpc(11))).sharedIndexReceipts,2);
 const omitted=await setup('omitted'),missing=await run(omitted,rpc(11,{omitHolderClaim:true}));
 assert.equal(missing.status,'blocked-paired-observation');assert.match(missing.reason,/shared-(closing-anchors-mismatch|receipt-missing)/);
 assert.equal(missing.transactionsSent,0);assert.equal(Object.hasOwn(missing,'observedTotals'),false);
 const altered=await setup('altered'),mismatch=await run(altered,rpc(11,{alterHolderClaim:true}));
 assert.equal(mismatch.reason,'shared-receipt-evidence-mismatch');assert.equal(Object.hasOwn(mismatch,'observedInventoryAtomic'),false);
 const wrong=rpc(11);await assert.rejects(run({...config,network:'mainnet-beta'},wrong),/Devnet/);assert.equal(wrong.calls.length,0);
 // No local evidence contains full raw transaction objects or private RPC URLs.
 const stored=await readFile(join(config.holderDir,'holder-cursor-readonly.json'),'utf8');
 assert.equal(stored.includes('preTokenBalances'),false);
});

test('historical endpoint proposal corroborates exact finalized anchors and captures/replays a fresh paired claim window without payments',async t=>{
 const {proposePairedOpening,anchorFactsDigest}=await import('./paired-opening-evidence.mjs');
 const {recordPairedValidation,replayPairedValidation}=await import('./validate-live-pair.mjs');
 const {all,sr}=mixedFixture(),source=dbc.baseReceiver,recipient=a('V'),dest=a('W');
 const accounts=[{account:source,owner:dbc.treasury,atomicAmount:'30000000'},{account:dbc.baseVault,owner:AUTH,atomicAmount:'100000000'},{account:damm.baseVault,owner:DAUTH,atomicAmount:'100000000'},{account:dest,owner:recipient,atomicAmount:'10000000'}];
 const opts={network:'devnet',mode:'read-only',campaign:'historical-fixture',claimScopes:scopes,accounts,supplyAtomic:'240000000',trackedOwners:[recipient],knownTransactions:all.map(x=>x.tx),openingSlot:13,openingAsOf:13000,treasuryLamports:sr.closing.treasuryLamports};
 const p=proposePairedOpening(opts);
 assert.equal(p.mixed.opening.inventoryRaw,'30000000');assert.equal(p.holder.opening.accounts.length,4);assert.equal(p.mixed.anchors.length,10);assert.equal(p.holder.anchors.length,5);
 assert.equal(p.rawReceiptSourceAuthenticated,false);assert.equal(p.transactionsSent,0);
 assert.equal(p.mixed.anchors.find(x=>x.address===dbc.treasury).signature,all[3].signature);
 assert.equal(p.holder.anchors.find(x=>x.address===source).signature,all[2].signature);
 const display=structuredClone(all[0].tx);display.meta.preTokenBalances[0].uiTokenAmount.uiAmount=40;
 assert.equal(anchorFactsDigest(display),anchorFactsDigest(all[0].tx));
 display.meta.preTokenBalances[0].uiTokenAmount.amount='40000001';assert.notEqual(anchorFactsDigest(display),anchorFactsDigest(all[0].tx));
 for(const change of [
  x=>x.network='mainnet-beta',x=>x.treasuryLamports='1',x=>x.openingAsOf=12999,x=>x.knownTransactions.pop(),
  x=>x.knownTransactions.push(x.knownTransactions[0]),x=>{x.accounts[0].atomicAmount='30000001';x.accounts[3].atomicAmount='9999999'}
 ]){const x=structuredClone(opts);change(x);assert.throws(()=>proposePairedOpening(x))}
 const next=claim(dbc,{slot:14,signature:'2'.repeat(64),claimed:100000});
 next.tx.meta.preBalances[0]=Number(sr.closing.treasuryLamports);next.tx.meta.postBalances[0]=next.tx.meta.preBalances[0]+95000;
 for(const rows of [next.tx.meta.preTokenBalances,next.tx.meta.postTokenBalances])rows[0].uiTokenAmount.amount='30000000';
 const rows=[...all,next];
 function mock({alterAnchor=false,wrongGenesis=false,missingBlock=false,badSnapshot=false,closing=next,sourceRows=rows,omitHistory=false,failHolder=false}={}){
  const calls=[];
  const call=async(method,params)=>{
   calls.push(method);
   if(method==='getGenesisHash')return wrongGenesis?'wrong':TESTNET.genesis;
   if(method==='getSlot')return closing.slot;
   if(method==='getTransaction'){
    const refined=structuredClone(sourceRows.find(x=>x.signature===params[0])?.tx);
    if(alterAnchor&&params[0]===p.anchorProofs[0].signature)refined.meta.fee++;
    return refined;
   }
   if(method==='getBlock'){
    const r=sourceRows.find(x=>x.slot===params[0]);assert(r);
    return {blockTime:r.tx.blockTime,signatures:missingBlock&&params[0]===p.anchorProofs[0].slot?[]:[r.signature]};
   }
   if(method==='getMultipleAccounts'){
    assert.equal(params[1].commitment,'finalized');
    return {context:{slot:closing.slot},value:params[0].map(k=>{
     if(k===dbc.treasury)return {owner:SYSTEM,executable:false,lamports:String(closing.tx.meta.postBalances[0]+(badSnapshot?1:0)),data:['','base64'],space:0};
     if(k===dbc.mint)return {owner:TOKEN,executable:false,data:{parsed:{type:'mint',info:{isInitialized:true,decimals:6,supply:opts.supplyAtomic,mintAuthority:null,freezeAuthority:null}}}};
     const a=accounts.find(x=>x.account===k);assert(a);
     return {owner:TOKEN,executable:false,data:{parsed:{type:'account',info:{state:'initialized',mint:dbc.mint,owner:a.owner,tokenAmount:{decimals:6,amount:a.atomicAmount}}}}};
    })};
   }
   if(method==='getSignaturesForAddress'){
    const [key,options]=params;if(failHolder&&key===dest)throw Error('fixture holder history interrupted');const found=sourceRows.filter(r=>!omitHistory&&r.tx.transaction.message.accountKeys.some(k=>k.pubkey===key)).sort((a,b)=>b.slot-a.slot).map(r=>({signature:r.signature,slot:r.slot,err:null,confirmationStatus:'finalized'}));
    const start=options.before?found.findIndex(r=>r.signature===options.before)+1:0;return found.slice(start,start+options.limit);
   }
   throw Error('Unexpected method');
  };
  return {call,calls};
 }
 const f=mock(),evidence=await recordPairedValidation(p,{call:f.call,clock:()=>14001}),r=evidence.summary;
 assert.equal(r.status,'aligned-observations-not-eligibility');assert.equal(r.anchorReceiptsCorroborated,p.anchorProofs.length);assert.equal(r.mixedReceipts,1);assert.equal(r.holderReceipts,1);assert.equal(r.observedTotals.grossClaimLamports,'100000');assert.equal(r.observedInventoryAtomic,'30000000');assert.equal(r.observedSelfFundedAtomic,'0');assert.equal(r.transactionsSent,0);assert.equal(r.completeHistoryVerified,false);
 assert.equal(f.calls.filter(x=>x==='getMultipleAccounts').length,1);
 const replay=await replayPairedValidation(p,evidence);assert.equal(replay.replayedOperatorEvidence,true);assert.equal(replay.observedTotals.grossClaimLamports,'100000');
 const {derivePairedTranscriptCheckpoint,advancePairedTranscriptIndex,pairedTranscriptDigest}=await import('./validate-live-pair.mjs');
 const {initializeIndexedDevnetModel,checkpointBoundDevnetReaders,auditIndexedDevnetGeneration}=await import('./indexed-devnet-read-model.mjs');
 const {mkdtempSync,rmSync,readFileSync}=await import('node:fs'),{tmpdir}=await import('node:os'),{join}=await import('node:path');
 const dir=mkdtempSync(join(tmpdir(),'herd-transcript-index-'));t.after(()=>rmSync(dir,{recursive:true,force:true}));
 const file=join(dir,'index.sqlite'),scope={network:'devnet',mode:'read-only',campaign:p.mixed.campaign,mint:p.holder.mint,pools:p.mixed.claimScopes.map(x=>x.pool)};
 const pin=pairedTranscriptDigest(evidence),proposed=await derivePairedTranscriptCheckpoint(p,evidence,pin),nextCheckpoint=proposed.checkpoint;
 assert.equal(proposed.rawReceiptSourceAuthenticated,false);assert.equal(proposed.publicFeedEligible,false);
 assert.equal(nextCheckpoint.slot,14);assert.equal(nextCheckpoint.transactionsSent,0);assert.equal(proposed.transcriptDigest,pin);
 initializeIndexedDevnetModel(file,scope);const original=readFileSync(file),guard={expectedTranscriptDigest:pin,prior:null,next:nextCheckpoint};
 await assert.rejects(advancePairedTranscriptIndex(file,p,evidence,{...guard,expectedTranscriptDigest:'0'.repeat(64)}),/transcript digest mismatch/);
 await assert.rejects(advancePairedTranscriptIndex(file,p,evidence,{...guard,next:{...nextCheckpoint,contentDigest:'0'.repeat(64)}}),/next checkpoint/);
 for(const change of [x=>x.reads.push(x.reads[0]),x=>x.summary.transactionsSent=1,x=>x.ticks.pop()]){
  const changed=structuredClone(evidence);change(changed);await assert.rejects(advancePairedTranscriptIndex(file,p,changed,{...guard,expectedTranscriptDigest:pairedTranscriptDigest(changed)}));
 }
 assert.deepEqual(readFileSync(file),original);
 const written=await advancePairedTranscriptIndex(file,p,evidence,guard);assert.equal(written.checkpointTransitionVerified,true);assert.equal(written.eligibleRecipients,0);
 const after=readFileSync(file),read=checkpointBoundDevnetReaders(file,scope,nextCheckpoint);
 try{assert.equal(read.readAnalytics().treasury.observedClaimedLamports,'100000');assert.equal(read.readHistory('receipts').rows[0].signature,next.signature);assert.equal(read.readAnalytics().publicFeedEligible,false);assert.equal(read.readWallet(recipient).records.balance,null)}finally{read.close()}
 assert.equal(auditIndexedDevnetGeneration(file,scope,nextCheckpoint).contentDigest,nextCheckpoint.contentDigest);
 await assert.rejects(advancePairedTranscriptIndex(file,p,evidence,guard),/empty indexed generation/);
 const again=await advancePairedTranscriptIndex(file,p,evidence,{...guard,prior:nextCheckpoint});assert.equal(again.status,'replay');assert.deepEqual(readFileSync(file),after);


 // Continue from the actual first-generation journal lineage after restart.
 // A second independent claim must add once, without re-crediting the first.
 const {recordPairedContinuation,pairedTranscriptSequenceDigest,derivePairedSequenceCheckpoint,advancePairedSequenceIndex}=await import('./validate-live-pair.mjs');
 const second=claim(damm,{slot:15,signature:'3'.repeat(64),claimed:200000});
 second.tx.meta.preBalances[0]=next.tx.meta.postBalances[0];second.tx.meta.postBalances[0]=second.tx.meta.preBalances[0]+195000;
 for(const balances of [second.tx.meta.preTokenBalances,second.tx.meta.postTokenBalances])balances[0].uiTokenAmount.amount='30000000';
 const moreRows=[...rows,second],prefix=[evidence],prefixPin=pairedTranscriptSequenceDigest(prefix);
 const adapter=extra=>mock({closing:second,sourceRows:moreRows,...extra}).call;
 const record=async extra=>recordPairedContinuation(p,prefix,prefixPin,{call:adapter(extra),clock:()=>15001});
 const continuation=await record();
 assert.equal(continuation.summary.priorWatermark,14);assert.equal(continuation.summary.watermark,15);
 assert.equal(continuation.summary.observedTotals.grossClaimLamports,'300000');assert.equal(continuation.summary.mixedReceipts,2);
 assert.equal(continuation.summary.transactionsSent,0);
 const windows=[evidence,continuation],sequencePin=pairedTranscriptSequenceDigest(windows);
 const {checkpoint:seqNext}=await derivePairedSequenceCheckpoint(p,windows,sequencePin);
 assert.equal(seqNext.slot,15);
 const advance={expectedSequenceDigest:sequencePin,prior:nextCheckpoint,next:seqNext};
 // Fail before any permanent write, even when the altered transcript has
 // an updated outer digest (the prior remains independently pinned).
 for(const change of [
  x=>x.reverse(),x=>x.push(x[1]),x=>x[1].priorTranscriptDigest='0'.repeat(64),
  x=>x[1].reads.push(x[1].reads[0]),x=>x[1].ticks[0]=14000,
  x=>x[1].summary.observedTotals.grossClaimLamports='400000',
  x=>x[1].descriptors.expandedAccounts.push({account:source}),
  x=>x[1].reads.find(r=>r.method==='getMultipleAccounts').result.value[0].lamports='1'
 ]){
  const bad=structuredClone(windows);change(bad);
  await assert.rejects(advancePairedSequenceIndex(file,p,bad,{...advance,expectedSequenceDigest:pairedTranscriptSequenceDigest(bad)}));
  assert.deepEqual(readFileSync(file),after);
 }
 await assert.rejects(advancePairedSequenceIndex(file,p,windows,{...advance,expectedSequenceDigest:'0'.repeat(64)}),/sequence digest mismatch/);
 await assert.rejects(advancePairedSequenceIndex(file,p,windows,{...advance,prior:null}),/empty indexed generation/);
 await assert.rejects(record({badSnapshot:true}),/Blocked/);
 await assert.rejects(record({omitHistory:true}),/anchor missing/);
 await assert.rejects(record({failHolder:true}),/holder history interrupted/);
 assert.deepEqual(await record(),continuation);
 await assert.rejects(recordPairedContinuation(p,prefix,prefixPin,{call:mock().call,clock:()=>15001}),/watermark must advance/);
 await assert.rejects(recordPairedContinuation(p,prefix,prefixPin,{call:adapter(),clock:()=>13000}),/clock regressed/);
 assert.deepEqual(readFileSync(file),after);
 const updated=await advancePairedSequenceIndex(file,p,windows,advance);assert.equal(updated.slot,15);assert.equal(updated.checkpointTransitionVerified,true);
 const afterSecond=readFileSync(file),seqRead=checkpointBoundDevnetReaders(file,scope,seqNext);
 try{
  assert.equal(seqRead.readAnalytics().treasury.observedClaimedLamports,'300000');
  assert.deepEqual(seqRead.readHistory('receipts').rows.map(x=>x.signature),[second.signature,next.signature]);
  assert.equal(seqRead.readAnalytics().publicFeedEligible,false);
 }finally{seqRead.close()}
 await assert.rejects(advancePairedSequenceIndex(file,p,prefix,{expectedSequenceDigest:prefixPin,prior:seqNext,next:nextCheckpoint}),/regressed/);
 await assert.rejects(advancePairedSequenceIndex(file,p,windows,advance),/Independent indexed checkpoint mismatch/);
 assert.equal((await advancePairedSequenceIndex(file,p,windows,{...advance,prior:seqNext})).status,'replay');
 assert.deepEqual(readFileSync(file),afterSecond);
 // A third window consumes an explicit reward receipt shape from a
 // synthetic fixture; no payment authorization or signing is involved.
 const reward=structuredClone(all[3]);reward.signature='4'.repeat(64);reward.slot=16;reward.time=16000;
 reward.tx.slot=16;reward.tx.blockTime=16;reward.tx.transaction.signatures[0]=reward.signature;
 reward.tx.meta.preBalances[0]=second.tx.meta.postBalances[0];reward.tx.meta.postBalances[0]=reward.tx.meta.preBalances[0]-25000;
 const expectedReward={signature:reward.signature,kind:'reward',notBefore:15000,expiresAt:17000,maxFeeLamports:'5000',payments:[{wallet:reward.tx.transaction.message.accountKeys[1].pubkey,lamports:'20000'}]};
 const rewardAdapter=()=>mock({closing:reward,sourceRows:[...moreRows,reward]}).call;
 const recordReward=expectedSettlements=>recordPairedContinuation(p,windows,sequencePin,{call:rewardAdapter(),clock:()=>16001,expectedSettlements});
 await assert.rejects(recordReward([]),/Blocked/);
 await assert.rejects(recordReward([{...expectedReward,payments:[{...expectedReward.payments[0],lamports:'20001'}]}]),/Blocked/);
 const third=await recordReward([expectedReward]);assert.equal(third.summary.observedTotals.rewardPaidLamports,'20000');
 const finalWindows=[...windows,third],finalPin=pairedTranscriptSequenceDigest(finalWindows);
 const {checkpoint:finalCheckpoint}=await derivePairedSequenceCheckpoint(p,finalWindows,finalPin);
 const thirdGuard={expectedSequenceDigest:finalPin,prior:seqNext,next:finalCheckpoint};
 const reclassified=structuredClone(finalWindows);reclassified[2].descriptors.expectedSettlements=[];
 await assert.rejects(advancePairedSequenceIndex(file,p,reclassified,{...thirdGuard,expectedSequenceDigest:pairedTranscriptSequenceDigest(reclassified)}),/Blocked/);
 assert.deepEqual(readFileSync(file),afterSecond);
 const races=await Promise.allSettled([advancePairedSequenceIndex(file,p,finalWindows,thirdGuard),advancePairedSequenceIndex(file,p,finalWindows,thirdGuard)]);
 assert.equal(races.filter(x=>x.status==='fulfilled').length,1);assert.equal(races.filter(x=>x.status==='rejected').length,1);
 const finalBytes=readFileSync(file),finalRead=checkpointBoundDevnetReaders(file,scope,finalCheckpoint);
 try{assert.equal(finalRead.readAnalytics().metrics.observedPaidLamports,'20000');assert.equal(finalRead.readAnalytics().treasury.observedClaimedLamports,'300000');assert.equal(finalRead.readHistory('payouts').rows[0].signature,reward.signature);assert.equal(finalRead.readAnalytics().transactionsSent,0)}finally{finalRead.close()}
 assert.equal((await advancePairedSequenceIndex(file,p,finalWindows,{...thirdGuard,prior:finalCheckpoint})).status,'replay');assert.deepEqual(readFileSync(file),finalBytes);

 for(const options of [{alterAnchor:true},{wrongGenesis:true},{missingBlock:true}]){
  const f=mock(options);await assert.rejects(recordPairedValidation(p,{call:f.call,clock:()=>14001}));assert.equal(f.calls.includes('getMultipleAccounts'),false);
 }
 const blocked=await recordPairedValidation(p,{call:mock({badSnapshot:true}).call,clock:()=>14001});
 assert.equal(blocked.summary.status,'blocked-paired-observation');assert.equal(blocked.summary.transactionsSent,0);
 const blockedPin=pairedTranscriptDigest(blocked);await assert.rejects(derivePairedTranscriptCheckpoint(p,blocked,blockedPin),/Blocked paired evidence/);
 await assert.rejects(advancePairedTranscriptIndex(file,p,blocked,{...guard,prior:nextCheckpoint,expectedTranscriptDigest:blockedPin}),/Blocked paired evidence/);assert.deepEqual(readFileSync(file),finalBytes);

 // The actual fixed-campaign path requires the reviewed digest and signature
 // verification before accepting anchor evidence. Synthetic receipts may not
 // bypass it merely by changing the campaign name.
 const fixedProposal=structuredClone(p);
 fixedProposal.mixed.campaign=fixedProposal.holder.campaign='herdtest-fixed-observation';
 const beforeRpc=mock();
 await assert.rejects(recordPairedValidation(fixedProposal,{call:beforeRpc.call,clock:()=>14001}),/Fixed paired proposal digest required/);
 assert.equal(beforeRpc.calls.length,0);
 fixedProposal.sourceDigest='dcf6bc94b32a11a83b8612d06711feed1813f08446f181db20c6f76d129fed41';
 const fixedRpc=mock();
 await assert.rejects(recordPairedValidation(fixedProposal,{call:fixedRpc.call,clock:()=>14001}),/Unsupported signed message structure/);
 assert.equal(fixedRpc.calls.includes('getMultipleAccounts'),false);
 const missing=structuredClone(p);missing.anchorProofs.pop();const notCalled=mock();await assert.rejects(recordPairedValidation(missing,{call:notCalled.call,clock:()=>14001}),/Missing anchor proofs/);assert.equal(notCalled.calls.length,0);
 for(const change of [x=>x.reads.pop(),x=>x.reads.push(x.reads[0]),x=>x.reads[0].method='sendTransaction',x=>x.summary.transactionsSent=1,x=>x.openingFingerprint='0'.repeat(64),x=>x.ticks.pop()]){
  const e=structuredClone(evidence);change(e);await assert.rejects(replayPairedValidation(p,e));
 }
});

test('synthetic paired new ATA delivery conserves inventory/rent and survives an explicit read-only catch-up',async t=>{
 const {initializeMixedCursor,readMixedCursorEvidence}=await import('./mixed-cursor-journal.mjs');
 const {initializeHolderCursor,readHolderCursorEvidence}=await import('./holder-cursor-journal.mjs');
 const {readAlignedObservations,refreshAlignedObservations}=await import('./aligned-observation-review.mjs');
 const {mkdtemp,rm}=await import('node:fs/promises'),{tmpdir}=await import('node:os'),{join}=await import('node:path');
 const root=await mkdtemp(join(tmpdir(),'herd-paired-new-ata-'));t.after(()=>rm(root,{recursive:true,force:true}));
 const {all,expected,payerBefore,mixedAnchors}=mixedFixture(),drop=all[2],recipient=a('V'),dest=a('W'),source=dbc.baseReceiver;
 const t0=drop.tx,m=t0.meta,msg=t0.transaction.message,rent=754475;
 msg.accountKeys.push({pubkey:ATA,signer:false,writable:false},{pubkey:SYSTEM,signer:false,writable:false});
 m.preBalances.push(1,1);m.postBalances.push(1,1);m.preBalances[4]=0;m.postBalances[4]=rent;m.postBalances[0]-=rent;m.preTokenBalances.pop();
 msg.instructions.unshift(p(ATA,'createIdempotent',{source:dbc.treasury,wallet:recipient,account:dest,mint:dbc.mint,systemProgram:SYSTEM,tokenProgram:TOKEN}));
 m.innerInstructions=[{index:0,instructions:[p(TOKEN,'getAccountDataSize',{mint:dbc.mint}),p(SYSTEM,'createAccount',{newAccount:dest,owner:TOKEN,source:dbc.treasury,space:165,lamports:rent}),p(TOKEN,'initializeImmutableOwner',{account:dest}),p(TOKEN,'initializeAccount3',{account:dest,mint:dbc.mint,owner:recipient})]}];
 const settlement={...expected[0],maxRentLamports:String(rent)},expansion=[{account:dest,owner:recipient,creationSignature:drop.signature,creationSlot:drop.slot}];
 const s={network:'devnet',mode:'read-only',campaign:'synthetic-paired-new-ata'},pair={...s,mixedDir:join(root,'mixed'),holderDir:join(root,'holder')};
 const supplyAtomic='240000000',limits={pageSize:2,maxPages:4,maxReceipts:5},opening=[{account:source,owner:dbc.treasury,atomicAmount:'40000000'},{account:dbc.baseVault,owner:AUTH,atomicAmount:'100000000'},{account:damm.baseVault,owner:DAUTH,atomicAmount:'100000000'}];
 const closing=[{...opening[0],atomicAmount:'30000000'},...opening.slice(1),{account:dest,owner:recipient,atomicAmount:'10000000'}];
 await initializeMixedCursor(pair.mixedDir,{...s,claimScopes:scopes,opening:{slot:11,treasuryLamports:String(payerBefore),inventoryRaw:'40000000'},anchors:mixedAnchors.map(a=>({...a,slot:11})),supplyAtomic,limits});
 await initializeHolderCursor(pair.holderDir,{...s,mint:dbc.mint,treasury:dbc.treasury,supplyAtomic,trackedOwners:[recipient],buyScopes:scopes.map(q=>({...q,decimals:6})),opening:{slot:11,asOf:11000,accounts:opening},anchors:[dbc.mint,...opening.map(a=>a.account)].map(address=>({address,signature:old,slot:11})),limits});
 function rpc(omitAnchor=false){
  return async(method,params)=>{
   if(method==='getGenesisHash')return TESTNET.genesis;
   if(method==='getSlot')return drop.slot;
   if(method==='getMultipleAccounts')return {context:{slot:drop.slot},value:params[0].map(k=>{
    if(k===dbc.treasury)return {owner:SYSTEM,executable:false,lamports:m.postBalances[0],data:['','base64'],space:0};
    if(k===dbc.mint)return {owner:TOKEN,executable:false,data:{parsed:{type:'mint',info:{isInitialized:true,supply:supplyAtomic,decimals:6,mintAuthority:null,freezeAuthority:null}}}};
    const a=closing.find(x=>x.account===k);assert(a);return {owner:TOKEN,executable:false,data:{parsed:{type:'account',info:{state:'initialized',mint:dbc.mint,owner:a.owner,tokenAmount:{decimals:6,amount:a.atomicAmount}}}}};
   })};
   if(method==='getSignaturesForAddress'){
    const [key,opt]=params,rows=msg.accountKeys.some(k=>k.pubkey===key)&&!(omitAnchor&&key===dest)?[{signature:drop.signature,slot:drop.slot,err:null,confirmationStatus:'finalized'}]:[];
    if(key!==dest)rows.push({signature:old,slot:11,err:null,confirmationStatus:'finalized'});
    return rows.slice(opt.before?rows.findIndex(x=>x.signature===opt.before)+1:0).slice(0,opt.limit);
   }
   if(method==='getTransaction'){assert.equal(params[0],drop.signature);return structuredClone(t0)}
   if(method==='getBlock'){assert.equal(params[0],drop.slot);return {blockTime:t0.blockTime,signatures:[drop.signature]}}
   throw Error('Unexpected RPC');
  }
 }
 const initialH=await readHolderCursorEvidence(pair.holderDir,s);
 await assert.rejects(refreshAlignedObservations({...pair,expectedSettlements:[settlement],expandedAccounts:expansion,call:rpc(true)}),/anchor missing/);
 const partial=await readMixedCursorEvidence(pair.mixedDir,s);assert.equal(partial.checkpoint.slot,12);
 assert.equal((await readHolderCursorEvidence(pair.holderDir,s)).checksum,initialH.checksum);
 assert.equal((await readAlignedObservations(pair)).reason,'watermarks-not-aligned');
 const done=await refreshAlignedObservations({...pair,expectedSettlements:[],expandedAccounts:expansion,call:rpc()});
 assert.equal(done.status,'aligned-observations-not-eligibility');assert.equal(done.matchedReceipts,1);assert.equal(done.observedTotals.deliveredAtomic,'10000000');assert.equal(done.observedTotals.deliveryRentLamports,String(rent));assert.equal(done.observedInventoryAtomic,'30000000');
 const held=await readHolderCursorEvidence(pair.holderDir,s);assert.equal(held.summary.holders[0].unagedAtomic,'10000000');assert.equal(held.summary.holders[0].eligibleWeight,'0');assert.equal(done.transactionsSent,0);
 assert.deepEqual(await refreshAlignedObservations({...pair,expectedSettlements:[],call:rpc()}),done);
});
