// Historical raw receipts only from the private export. The adapter,
// placeholder DAMM account, anchor rows and closing snapshots are fixtures.
import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync,readFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {TESTNET,TEST_RECEIPTS} from '../analytics.mjs';
import {MANIFEST} from './export-known-devnet-receipts.mjs';
import {inspectFixedBundle} from './fixed-receipt-reconcile.mjs';
import {fixedSelfPaidClaimScopes} from './fixed-self-paid-claims.mjs';
import {replayMintObservations} from './mint-observation-ledger.mjs';
import {initializeMixedCursor,readMixedCursorEvidence} from './mixed-cursor-journal.mjs';
import {initializeHolderCursor,readHolderCursorEvidence} from './holder-cursor-journal.mjs';
import {refreshAlignedObservations,readAlignedObservations} from './aligned-observation-review.mjs';
import {initializeDevnetReadModel,advanceDevnetReadModel,readDevnetReadModel} from './continuous-devnet-read-model.mjs';
import {initializeIndexedDevnetModel,deriveIndexedDevnetExpectedCheckpoint,advanceCheckpointBoundDevnetModel,auditIndexedDevnetGeneration,checkpointBoundDevnetReaders} from './indexed-devnet-read-model.mjs';
const TOKEN='TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA',SYSTEM='11111111111111111111111111111111';
test('paired archive claim, buyback, new ATA delivery and sponsored purchase/reward advance private trackers across an interrupted holder refresh',{skip:!process.env.HERD_PRIVATE_FIXED_EXPORT},async t=>{
 const root=mkdtempSync(join(tmpdir(),'herd-paired-expansion-'));t.after(()=>rmSync(root,{recursive:true,force:true}));
 const {txs,digest}=inspectFixedBundle(JSON.parse(readFileSync(process.env.HERD_PRIVATE_FIXED_EXPORT,'utf8')));
 assert.equal(digest,'dcf6bc94b32a11a83b8612d06711feed1813f08446f181db20c6f76d129fed41');
 const receipts=MANIFEST.filter(r=>r.campaign==='analytics').map(({signature})=>{const tx=txs.get(signature);return {signature,slot:tx.slot,time:tx.blockTime*1000,order:0,tx}}).sort((a,b)=>a.slot-b.slot);
 const byLabel=label=>receipts.find(o=>o.signature===TEST_RECEIPTS.find(([k])=>k===label)[1]);
 const claim=byLabel('claim'),buyback=byLabel('buyback'),drop=byLabel('airdrop'),conversion=byLabel('conversion'),reward=byLabel('reward');
 const s={network:'devnet',mode:'read-only',campaign:'archive-paired-expansion'},mint=TESTNET.mint,treasury=TESTNET.treasury,supplyAtomic='1000000000000000';
 const routes=fixedSelfPaidClaimScopes(),[dbc,damm]=routes,source=dbc.baseReceiver;
 const baseline={...s,mint,supplyAtomic,genesis:true,opening:[],openingSlot:receipts[0].slot-1};
 // DAMM has not yet been created. This zero row/anchor deliberately exercises
 // the two-route paired contract in a fixture, not a claimed real opening.
 const placeholder={account:damm.baseVault,owner:'HLnpSz9h2S4hiLQ43rnSD9XkcUThA7B8hQMKmDaiTLcC',atomicAmount:'0'};
 const holdings=slot=>[...replayMintObservations({...baseline,receipts:receipts.filter(o=>o.slot<=slot)}).accounts,placeholder];
 const slot=claim.slot-1,opening=holdings(slot),beforeDrop=holdings(buyback.slot),afterDrop=holdings(drop.slot);
 const added=afterDrop.filter(a=>!beforeDrop.some(b=>b.account===a.account));assert.equal(added.length,1);
 const recipient=added[0].owner,destination=added[0].account;
 assert.equal(recipient,TESTNET.holders[0]);
 const expansion=[{account:destination,owner:recipient,creationSignature:drop.signature,creationSlot:drop.slot}];
 const delivery={kind:'delivery',signature:drop.signature,notBefore:drop.time,expiresAt:drop.time+1000,maxFeeLamports:'6400',maxRentLamports:'754475',recipients:[{wallet:recipient,destination}]};
 const payment={kind:'reward',signature:reward.signature,notBefore:reward.time,expiresAt:reward.time+1000,maxFeeLamports:'6400',payments:[{wallet:recipient,lamports:'4200000'}]};
 const old='T'.repeat(64),anchor=address=>({address,signature:old,slot}),limits={pageSize:2,maxPages:10,maxReceipts:10};
 const addresses=[dbc.pool,dbc.baseVault,dbc.quoteVault,damm.pool,damm.baseVault,damm.quoteVault,treasury,damm.position,damm.positionNft,source];
 const native=(o,field)=>o.tx.meta[field][o.tx.transaction.message.accountKeys.findIndex(k=>k.pubkey===treasury)];
 const pair={...s,mixedDir:join(root,'mixed'),holderDir:join(root,'holder')},privateModel=join(root,'model'),indexed=join(root,'view.sqlite'),indexScope={...s,mint,pools:routes.map(q=>q.pool)};
 await initializeMixedCursor(pair.mixedDir,{...s,claimScopes:routes,opening:{slot,treasuryLamports:String(native(claim,'preBalances')),inventoryRaw:opening.find(a=>a.account===source).atomicAmount},anchors:addresses.map(anchor),supplyAtomic,limits});
 await initializeHolderCursor(pair.holderDir,{...s,mint,treasury,supplyAtomic,trackedOwners:[recipient],buyScopes:routes.map(q=>({...q,decimals:6})),opening:{slot,asOf:claim.time-1000,accounts:opening},anchors:[mint,...opening.map(a=>a.account)].map(anchor),limits});
 const window=receipts.filter(o=>o.slot>=claim.slot&&o.slot<=reward.slot);
 function rpc(last,{timeout=false,conflict=false,missing=false}={}){
  const calls=[],at=holdings(last.slot),rows=window.filter(o=>o.slot<=last.slot);
  return {calls,call:async(method,params)=>{
   calls.push(method);
   if(method==='getGenesisHash')return TESTNET.genesis;
   if(method==='getSlot')return last.slot;
   if(method==='getMultipleAccounts'){
    assert.equal(calls.filter(m=>m===method).length,1);assert.equal(params[1].commitment,'finalized');
    assert.equal(params[0].includes(destination),last.slot>=drop.slot);
    return {context:{slot:last.slot},value:params[0].map(k=>{
     if(k===treasury)return {owner:SYSTEM,executable:false,lamports:native(last,'postBalances'),data:['','base64'],space:0};
     if(k===mint)return {owner:TOKEN,executable:false,data:{parsed:{type:'mint',info:{isInitialized:true,supply:supplyAtomic,decimals:6,mintAuthority:null,freezeAuthority:null}}}};
     const a=at.find(x=>x.account===k);assert(a);return {owner:TOKEN,executable:false,data:{parsed:{type:'account',info:{state:'initialized',mint,owner:a.owner,tokenAmount:{decimals:6,amount:a.atomicAmount}}}}};
    })};
   }
   if(method==='getSignaturesForAddress'){
    const [key,opt]=params;if(timeout&&key===destination)throw Error('fixture creation-index timeout');
    const found=rows.filter(o=>o.tx.transaction.message.accountKeys.some(k=>k.pubkey===key)&&!(missing&&key===destination&&o===drop)).reverse().map(o=>({signature:o.signature,slot:o.slot,confirmationStatus:'finalized',err:conflict&&key===destination&&o===drop?{fixture:'failed'}:null}));
    if(key!==destination)found.push({signature:old,slot,err:null,confirmationStatus:'finalized'});
    return found.slice(opt.before?found.findIndex(x=>x.signature===opt.before)+1:0).slice(0,opt.limit);
   }
   if(method==='getTransaction'){const o=rows.find(o=>o.signature===params[0]);assert(o);return structuredClone(o.tx)}
   if(method==='getBlock'){const o=rows.find(o=>o.slot===params[0]);assert(o);return {blockTime:o.tx.blockTime,signatures:[o.signature]}}
   throw Error('unexpected read method');
  }};
 }
 const run=(r,expectedSettlements=[],expandedAccounts=[])=>refreshAlignedObservations({...pair,expectedSettlements,expandedAccounts,call:r.call});
 const first=await run(rpc(buyback));assert.equal(first.status,'aligned-observations-not-eligibility');assert.equal(first.matchedReceipts,2);
 assert.equal(first.observedTotals.grossClaimLamports,'7920000');
 const prior=await initializeDevnetReadModel(privateModel,pair),priorExpected=await deriveIndexedDevnetExpectedCheckpoint(indexScope,pair);
 initializeIndexedDevnetModel(indexed,indexScope);
 await advanceCheckpointBoundDevnetModel(indexed,indexScope,pair,{prior:null,next:priorExpected});
 const {startPrivateDevnetArchive}=await import('../ops/private-devnet-archive.mjs');
 const token='fixture-only-private-archive-token-v1';
 await assert.rejects(startPrivateDevnetArchive({file:indexed,scope:{...indexScope,network:'mainnet-beta'},expected:priorExpected,token}),/Private devnet/);
 await assert.rejects(startPrivateDevnetArchive({file:indexed,scope:{...indexScope,mint:treasury},expected:priorExpected,token}),/scope mismatch/i);
 await assert.rejects(startPrivateDevnetArchive({file:indexed,scope:indexScope,expected:{...priorExpected,contentDigest:'0'.repeat(64)},token}),/content mismatch/);
 const archive=await startPrivateDevnetArchive({file:indexed,scope:indexScope,expected:priorExpected,token});t.after(()=>archive.close());
 const request=(server,path,options={})=>fetch(server.url+path,{headers:{authorization:'Bearer '+token},...options});
 const path=(kind,pin,extra='')=>'/private/devnet/v1/archive/'+kind+'?viewDigest='+pin.viewDigest+extra;
 const priorPath=path('analytics',priorExpected);
 assert.equal((await request(archive,priorPath,{headers:{}})).status,401);
 assert.equal((await request(archive,priorPath,{headers:{authorization:'Bearer wrong'}})).status,401);
 assert.equal((await request(archive,priorPath,{method:'POST'})).status,405);
 assert.equal((await request(archive,priorPath,{headers:{authorization:'Bearer '+token,origin:'https://example.test'}})).status,403);
 assert.equal((await request(archive,priorPath,{headers:{authorization:'Bearer '+token,'x-forwarded-for':'127.0.0.1'}})).status,403);
 assert.equal((await request(archive,'/public/v1/analytics')).status,404);
 assert.equal((await request(archive,'/private/devnet/v1/archive/analytics')).status,409);
 assert.equal((await request(archive,priorPath+'&viewDigest='+priorExpected.viewDigest)).status,400);
 const priorResponse=await request(archive,priorPath);assert.equal(priorResponse.status,200);
 assert.equal(priorResponse.headers.get('cache-control'),'no-store');
 const priorData=await priorResponse.json();assert.equal(priorData.archive.live,false);assert.equal(priorData.archive.updatedAt,null);
 assert.equal(priorData.data.treasury.observedClaimedLamports,'7920000');
 const priorH=await readHolderCursorEvidence(pair.holderDir,s),priorM=await readMixedCursorEvidence(pair.mixedDir,s);
 // Invalid descriptors fail even before any RPC, leaving both cursors unchanged.
 const invalid=rpc(drop);await assert.rejects(run(invalid,[delivery],[{...expansion[0],account:treasury}]),/aliases a mixed index/);assert.deepEqual(invalid.calls,[]);
 const future=rpc(drop);await assert.rejects(run(future,[delivery],[{...expansion[0],creationSlot:drop.slot+1}]),/beyond paired snapshot/);
 assert.equal((await readMixedCursorEvidence(pair.mixedDir,s)).checksum,priorM.checksum);
 // A timeout after the mixed journal saved the observed delivery must not
 // allow a joined read, publish a generation, or resubmit the expectation.
 await assert.rejects(run(rpc(drop,{timeout:true}),[delivery],expansion),/creation-index timeout/);
 const partial=await readMixedCursorEvidence(pair.mixedDir,s);assert.equal(partial.checkpoint.slot,drop.slot);
 assert.equal((await readHolderCursorEvidence(pair.holderDir,s)).checksum,priorH.checksum);
 assert.equal((await readAlignedObservations(pair)).reason,'watermarks-not-aligned');
 await assert.rejects(advanceDevnetReadModel(privateModel,pair),/watermarks-not-aligned/);
 await assert.rejects(deriveIndexedDevnetExpectedCheckpoint(indexScope,pair),/watermarks-not-aligned/);
 assert.equal(auditIndexedDevnetGeneration(indexed,indexScope,priorExpected).viewDigest,prior.viewDigest);
 await assert.rejects(run(rpc(drop),[delivery],expansion),/already observed/);
 // Retry only read-only history, with the original creation witness still
 // outstanding and no already consumed settlement expectation.
 await assert.rejects(run(rpc(drop,{conflict:true}),[],expansion),/Conflicting indexed anchor metadata/);
 await assert.rejects(run(rpc(drop,{missing:true}),[],expansion),/anchor missing/);
 assert.equal((await readHolderCursorEvidence(pair.holderDir,s)).checksum,priorH.checksum);
 assert.equal((await readMixedCursorEvidence(pair.mixedDir,s)).checksum,partial.checksum);
 const second=await run(rpc(drop),[],expansion);assert.equal(second.status,'aligned-observations-not-eligibility');assert.equal(second.matchedReceipts,3);assert.equal(second.observedTotals.deliveredAtomic,'10000000');
 assert.equal(second.observedTotals.deliveryRentLamports,'754475');assert.equal(second.observedTotals.deliveryNetworkFeesLamports,'6400');
 const holderAfter=await readHolderCursorEvidence(pair.holderDir,s);assert.equal(holderAfter.summary.holders[0].unagedAtomic,'10000000');
 await assert.rejects(run(rpc(drop),[],expansion),/creation anchor/);
 assert.deepEqual(await run(rpc(drop)),second);
 // New account stays tracked in later windows. No repeated payout/delivery.
 const third=await run(rpc(reward),[payment]);assert.equal(third.status,'aligned-observations-not-eligibility',JSON.stringify(third));assert.equal(third.observedTotals.rewardPaidLamports,'4200000');
 assert.equal(third.observedTotals.deliveredAtomic,'10000000');assert.equal(third.observedTotals.buyReceipts,'2');
 assert.equal(third.eligibleRecipients,0);assert.equal(third.transactionsSent,0);assert.equal(third.completeHistoryVerified,false);
 const next=await advanceDevnetReadModel(privateModel,pair),view=await readDevnetReadModel(privateModel,pair),analytics=view.readAnalytics();
 assert.equal(next.slot,reward.slot);assert.equal(analytics.historyCounts.airdrops,1);assert.equal(analytics.historyCounts.payouts,1);
 assert.equal(analytics.treasury.observedClaimedLamports,'7920000');assert.equal(analytics.treasury.observedBuybackInputLamports,'100000');assert.equal(analytics.metrics.observedPaidLamports,'4200000');assert.equal(analytics.metrics.observedWalletsReached,1);
 // The archive's conversion purchase is sponsored, not genuine conversion.
 assert.equal(analytics.metrics.observedSelfFundedConversions,0);assert.equal(analytics.metrics.convertedBuyers,null);
 assert.equal(view.readWallet(recipient).records.observedPaidLamports,'4200000');
 const expected=await deriveIndexedDevnetExpectedCheckpoint(indexScope,pair);
 await advanceCheckpointBoundDevnetModel(indexed,indexScope,pair,{prior:priorExpected,next:expected});
 assert.equal(auditIndexedDevnetGeneration(indexed,indexScope,expected).contentDigest,expected.contentDigest);
 const reader=checkpointBoundDevnetReaders(indexed,indexScope,expected);t.after(()=>reader.close());
 assert.deepEqual(reader.readAnalytics(),analytics);assert.deepEqual(reader.readWallet(recipient),view.readWallet(recipient));
 assert.equal(reader.readHistory('airdrops').rows[0].signature,drop.signature);assert.equal(reader.readHistory('payouts').rows[0].signature,reward.signature);
 assert.equal(reader.readAnalytics().publicFeedEligible,false);
 // The retained previous witness cannot silently adopt the newer generation.
 assert.equal((await request(archive,priorPath)).status,503);
 assert.equal((await request(archive,path('analytics',expected))).status,409);
 await assert.rejects(startPrivateDevnetArchive({file:indexed,scope:indexScope,expected:priorExpected,token}),/checkpoint mismatch/);
 const updated=await startPrivateDevnetArchive({file:indexed,scope:indexScope,expected,token});t.after(()=>updated.close());
 const analyticsPath=path('analytics',expected),data=await (await request(updated,analyticsPath)).json();
 assert.deepEqual(data.data,analytics);assert.equal(data.archive.contentDigest,expected.contentDigest);
 assert.equal(data.archive.publicFeedEligible,false);assert.equal(data.archive.transactionsSent,0);
 assert.equal((await request(updated,priorPath)).status,409);
 const walletPath=path('wallet',expected,'&address='+recipient);
 const fetchedWallet=await (await request(updated,walletPath)).json();assert.deepEqual(fetchedWallet.data,view.readWallet(recipient));
 assert.equal((await request(updated,path('wallet',expected,'&address='+('A'.repeat(32))))).status,400);
 assert.equal((await request(updated,path('wallet',expected,'&address='+SYSTEM))).status,404);
 for(const args of ['&kind=ledger&limit=101','&kind=ledger&offset=-1','&kind=ledger&limit=01','&kind=unknown','&kind=ledger&extra=1'])
  assert.equal((await request(updated,path('history',expected,args))).status,400);
 const rows=[];let offset=0;
 do{
  const res=await request(updated,path('history',expected,'&kind=ledger&limit=1&offset='+offset));assert.equal(res.status,200);
  const page=(await res.json()).data;assert.equal(page.viewDigest,expected.viewDigest);
  assert.equal(page.rows.length,1);assert.equal(page.rows[0].transactionUrl,'https://explorer.solana.com/tx/'+page.rows[0].signature+'?cluster=devnet');
  rows.push(...page.rows);offset=page.nextOffset;
 }while(offset!==null);
 assert.deepEqual(rows,analytics.history.ledger);
 const payoutPage=(await (await request(updated,path('wallet-history',expected,'&address='+recipient+'&kind=payouts&limit=1'))).json()).data;
 assert.equal(payoutPage.rows[0].signature,reward.signature);assert.equal(payoutPage.rows[0].lamports,'4200000');
 const lookups=await Promise.all(Array.from({length:64},()=>request(updated,walletPath)));
 assert(lookups.every(r=>r.status===200));const bodies=await Promise.all(lookups.map(r=>r.json()));
 assert(bodies.every(x=>x.archive.viewDigest===expected.viewDigest&&x.data.records.observedPaidLamports==='4200000'));
 await updated.close();await archive.close();
});

// Actual historical signed anchor messages, synthetic closing RPC window:
// neither block membership nor completeness/current balances are authenticated.
test('fixed signed anchor transcript rehearses a no-new-receipt indexed generation',{skip:!process.env.HERD_PRIVATE_FIXED_EXPORT},async t=>{
 const {deriveFixedPairedOpening}=await import('./paired-opening-evidence.mjs');
 const {recordPairedValidation,pairedTranscriptDigest,derivePairedTranscriptCheckpoint,advancePairedTranscriptIndex,recordPairedContinuation,pairedTranscriptSequenceDigest,derivePairedSequenceCheckpoint,advancePairedSequenceIndex}=await import('./validate-live-pair.mjs');
 const bundle=JSON.parse(readFileSync(process.env.HERD_PRIVATE_FIXED_EXPORT,'utf8')), {txs}=inspectFixedBundle(bundle),p=deriveFixedPairedOpening(bundle);
 let slot=p.mixed.opening.slot+1,time=p.holder.opening.asOf+1000;
 const anchors=new Map([...p.mixed.anchors,...p.holder.anchors].map(a=>[a.address,a]));
 const accounts=new Map(p.holder.opening.accounts.map(a=>[a.account,a]));
 const call=async(method,params)=>{
  if(method==='getGenesisHash')return TESTNET.genesis;
  if(method==='getSlot')return slot;
  if(method==='getTransaction'){const tx=txs.get(params[0]);assert(tx);return structuredClone(tx)}
  if(method==='getBlock'){
   if(params[0]===slot)return {blockTime:time/1000,signatures:[]};
   const proofs=p.anchorProofs.filter(a=>a.slot===params[0]);assert(proofs.length);return {blockTime:proofs[0].time/1000,signatures:proofs.map(a=>a.signature)};
  }
  if(method==='getSignaturesForAddress'){const a=anchors.get(params[0]);assert(a);return [{signature:a.signature,slot:a.slot,err:null,confirmationStatus:'finalized'}]}
  if(method==='getMultipleAccounts')return {context:{slot},value:params[0].map(k=>{
   if(k===p.holder.treasury)return {owner:SYSTEM,executable:false,lamports:p.mixed.opening.treasuryLamports,data:['','base64'],space:0};
   if(k===p.holder.mint)return {owner:TOKEN,executable:false,data:{parsed:{type:'mint',info:{isInitialized:true,mintAuthority:null,freezeAuthority:null,supply:p.holder.supplyAtomic,decimals:6}}}};
   const a=accounts.get(k);assert(a);return {owner:TOKEN,executable:false,data:{parsed:{type:'account',info:{mint:p.holder.mint,owner:a.owner,state:'initialized',tokenAmount:{amount:a.atomicAmount,decimals:6}}}}};
  })};
  throw Error('Unexpected fixture RPC method');
 };
 const evidence=await recordPairedValidation(p,{call,clock:()=>time+1});
 assert.equal(evidence.summary.status,'aligned-no-shared-receipts');
 assert.equal(evidence.summary.signedMessageVerifiedReceipts,p.anchorProofs.length);
 assert.equal(evidence.summary.finalityIndependentlyVerified,false);
 const pin=pairedTranscriptDigest(evidence),{checkpoint}=await derivePairedTranscriptCheckpoint(p,evidence,pin);
 const root=mkdtempSync(join(tmpdir(),'herd-fixed-transcript-index-'));t.after(()=>rmSync(root,{recursive:true,force:true}));
 const file=join(root,'index.sqlite'),scope={network:'devnet',mode:'read-only',campaign:p.mixed.campaign,mint:p.holder.mint,pools:p.mixed.claimScopes.map(x=>x.pool)};
 initializeIndexedDevnetModel(file,scope);
 const transition={expectedTranscriptDigest:pin,prior:null,next:checkpoint};
 const committed=await advancePairedTranscriptIndex(file,p,evidence,transition);
 assert.equal(committed.eligibleRecipients,0);assert.equal(committed.spendableLamports,'0');
 const reader=checkpointBoundDevnetReaders(file,scope,checkpoint);
 try{assert.equal(reader.readAnalytics().treasury.observedClaimedLamports,'0');assert.equal(reader.readAnalytics().publicFeedEligible,false);assert.equal(reader.readHistory('receipts').rows.length,0)}finally{reader.close()}
 const changed=structuredClone(evidence);changed.reads.find(x=>x.method==='getTransaction').result.meta.fee++;
 const bytes=readFileSync(file);await assert.rejects(advancePairedTranscriptIndex(file,p,changed,{...transition,prior:checkpoint,expectedTranscriptDigest:pairedTranscriptDigest(changed)}));
 assert.deepEqual(readFileSync(file),bytes);
 // Replay the genuine historical inputs into a second synthetic quiet
 // closing window, preserving the first indexed commitment and its lineage.
 slot++;time+=1000;
 const windows=[evidence],prefix=pairedTranscriptSequenceDigest(windows);
 const next=await recordPairedContinuation(p,windows,prefix,{call,clock:()=>time+1});
 assert.equal(next.summary.priorWatermark,checkpoint.slot);assert.equal(next.summary.watermark,slot);
 assert.equal(next.summary.signedMessageVerifiedReceipts,0);assert.equal(next.summary.finalityIndependentlyVerified,false);
 assert.equal(next.summary.observedTotals.grossClaimLamports,'0');
 windows.push(next);const sequencePin=pairedTranscriptSequenceDigest(windows),{checkpoint:nextCheckpoint}=await derivePairedSequenceCheckpoint(p,windows,sequencePin);
 const guard={expectedSequenceDigest:sequencePin,prior:checkpoint,next:nextCheckpoint};
 await advancePairedSequenceIndex(file,p,windows,guard);
 const view=checkpointBoundDevnetReaders(file,scope,nextCheckpoint);
 try{assert.equal(view.readAnalytics().slot,slot);assert.equal(view.readAnalytics().historyCounts.receipts,0);assert.equal(view.readAnalytics().completeHistoryVerified,false);assert.equal(view.readAnalytics().publicFeedEligible,false)}finally{view.close()}
 const after=readFileSync(file);
 assert.equal((await advancePairedSequenceIndex(file,p,windows,{...guard,prior:nextCheckpoint})).status,'replay');assert.deepEqual(readFileSync(file),after);
});
