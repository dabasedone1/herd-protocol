// Historical raw receipts only from the private export. The adapter,
// placeholder DAMM account, anchor rows and closing snapshots are fixtures.
import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync,readFileSync,writeFileSync,linkSync,unlinkSync,existsSync,statSync} from 'node:fs';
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
import {initializeIndexedDevnetModel,advanceIndexedDevnetModel,indexedDevnetReaders,deriveIndexedDevnetExpectedCheckpoint,advanceCheckpointBoundDevnetModel,auditIndexedDevnetGeneration,checkpointBoundDevnetReaders} from './indexed-devnet-read-model.mjs';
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
 await initializeMixedCursor(pair.mixedDir,{...s,requireSignedMessages:true,claimScopes:routes,opening:{slot,treasuryLamports:String(native(claim,'preBalances')),inventoryRaw:opening.find(a=>a.account===source).atomicAmount},anchors:addresses.map(anchor),supplyAtomic,limits});
 await initializeHolderCursor(pair.holderDir,{...s,requireSignedMessages:true,mint,treasury,supplyAtomic,trackedOwners:[recipient],buyScopes:routes.map(q=>({...q,decimals:6})),opening:{slot,asOf:claim.time-1000,accounts:opening},anchors:[mint,...opening.map(a=>a.account)].map(anchor),limits});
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
 const mixedPath=join(pair.mixedDir,'mixed-settlement-readonly.json'),holderPath=join(pair.holderDir,'holder-cursor-readonly.json');
 const openingMixed=readFileSync(mixedPath),openingHolder=readFileSync(holderPath);
 const invalidSignature=rpc(buyback);
 await assert.rejects(run({call:async(method,params)=>{
  const r=await invalidSignature.call(method,params);
  if(method==='getTransaction')r.transaction.message.recentBlockhash='1'.repeat(32);
  return r;
 }}),/Signed message verification failed/);
 assert.deepEqual(readFileSync(mixedPath),openingMixed);assert.deepEqual(readFileSync(holderPath),openingHolder);
 const first=await run(rpc(buyback));assert.equal(first.status,'aligned-observations-not-eligibility');assert.equal(first.matchedReceipts,2);assert.equal(first.signedMessageReviewMode,true);assert.equal(first.signedMessagesMatched,2);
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
 const priorPair={mixedChecksum:priorM.checksum,holderChecksum:priorH.checksum};
 const interruptedPair={...s,mixedDir:mkdtempSync(join(root,'acquisition-interrupted-mixed-')),holderDir:mkdtempSync(join(root,'acquisition-interrupted-holder-'))};
 writeFileSync(join(interruptedPair.mixedDir,'mixed-settlement-readonly.json'),openingMixed,{mode:0o600});
 writeFileSync(join(interruptedPair.holderDir,'holder-cursor-readonly.json'),openingHolder,{mode:0o600});
 const claimOnly=await refreshAlignedObservations({...interruptedPair,expectedSettlements:[],call:rpc(claim).call});
 assert.equal(claimOnly.observedTotals.grossClaimLamports,'7920000');
 const acquirePendingMixed=await readMixedCursorEvidence(interruptedPair.mixedDir,s),acquirePendingHolder=await readHolderCursorEvidence(interruptedPair.holderDir,s);
 const claimPairPin={mixedChecksum:acquirePendingMixed.checksum,holderChecksum:acquirePendingHolder.checksum,watermark:claimOnly.watermark,asOf:claimOnly.asOf};

 // Independent stale pair fails before RPC; untrusted restored files or active
 // writer markers cannot be used to initialize an aligned private view.
 const stale=rpc(buyback);
 await assert.rejects(refreshAlignedObservations({...pair,expectedSettlements:[],expectedPriorPair:{...priorPair,holderChecksum:'0'.repeat(64)},call:stale.call}),/Independent prior paired checkpoint/);
 assert.deepEqual(stale.calls,[]);
 for(const [path,opening] of [[mixedPath,openingMixed],[holderPath,openingHolder]]){
  const good=readFileSync(path),alias=path+'.alias';
  linkSync(path,alias);await assert.rejects(readAlignedObservations(pair),/unlinked/);unlinkSync(alias);
  writeFileSync(path+'.lock','',{mode:0o600});await assert.rejects(readAlignedObservations(pair),/active cursor/);unlinkSync(path+'.lock');
  writeFileSync(path+'.tmp','interrupted',{mode:0o600});await assert.rejects(readAlignedObservations(pair),/active cursor/);unlinkSync(path+'.tmp');
  const r=rpc(buyback);let rolledBack=false;
  await assert.rejects(refreshAlignedObservations({...pair,expectedPriorPair:priorPair,expectedSettlements:[],call:async(method,params)=>{
   if(method==='getMultipleAccounts'&&!rolledBack){rolledBack=true;writeFileSync(path,opening)}
   return r.call(method,params);
  }}),/Prior cursor checkpoint mismatch/);
  assert(rolledBack);assert.deepEqual(readFileSync(path),opening);writeFileSync(path,good);
 }
 assert.deepEqual(await refreshAlignedObservations({...pair,expectedPriorPair:priorPair,expectedSettlements:[],call:rpc(buyback).call}),first);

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
 const {verifyParsedSignedMessage}=await import('./signed-message-audit.mjs');
 for(const evidence of [await readMixedCursorEvidence(pair.mixedDir,s),await readHolderCursorEvidence(pair.holderDir,s)]){
  assert.equal(evidence.config.requireSignedMessages,true);
  for(const o of evidence.observations)assert.equal(o.signedMessageDigest,verifyParsedSignedMessage(txs.get(o.signature)).messageDigest);
 }
 assert.equal(third.signedMessagesMatched,third.matchedReceipts);
 const next=await advanceDevnetReadModel(privateModel,pair),view=await readDevnetReadModel(privateModel,pair),analytics=view.readAnalytics();
 assert.equal(next.slot,reward.slot);assert.equal(analytics.historyCounts.airdrops,1);assert.equal(analytics.historyCounts.payouts,1);
 assert.equal(analytics.signedMessageReviewMode,true);assert.equal(analytics.signedMessagesMatched,third.matchedReceipts);
 assert.equal(analytics.history.airdrops[0].signedMessageDigest,verifyParsedSignedMessage(drop.tx).messageDigest);
 assert.equal(analytics.history.payouts[0].signedMessageDigest,verifyParsedSignedMessage(reward.tx).messageDigest);
 assert.equal(analytics.treasury.observedClaimedLamports,'7920000');assert.equal(analytics.treasury.observedBuybackInputLamports,'100000');assert.equal(analytics.metrics.observedPaidLamports,'4200000');assert.equal(analytics.metrics.observedWalletsReached,1);
 // The archive's conversion purchase is sponsored, not genuine conversion.
 assert.equal(analytics.metrics.observedSelfFundedConversions,0);assert.equal(analytics.metrics.convertedBuyers,null);
 assert.equal(view.readWallet(recipient).records.observedPaidLamports,'4200000');
 // Check the receipt-time view against the retained token account snapshots
 // and the raw sponsored conversion delta, not the end-of-window rank.
 const beforePayment=holdings(reward.slot-1).filter(a=>a.owner===recipient).reduce((n,a)=>n+BigInt(a.atomicAmount),0n);
 const sponsoredDelta=holdings(conversion.slot).filter(a=>a.owner===recipient).reduce((n,a)=>n+BigInt(a.atomicAmount),0n)-holdings(conversion.slot-1).filter(a=>a.owner===recipient).reduce((n,a)=>n+BigInt(a.atomicAmount),0n);
 const paidView=view.readWallet(recipient).records.payouts[0].observedHolderAtPayment;
 assert.equal(paidView.observedBalanceAtomic,String(beforePayment));
 assert.equal(paidView.observedSponsoredAtomic,String(sponsoredDelta));
 assert.equal(paidView.observedSelfFundedAtomic,'0');
 assert.equal(paidView.observedSelfFundedWeightTimes100,'0');assert.equal(paidView.holdingAgeVerified,false);assert.equal(paidView.eligibleWeight,'0');
 const {compareObservedRewardReference}=await import('./candidate-funding-review.mjs');
 const ref=compareObservedRewardReference({...s,observations:(await readMixedCursorEvidence(pair.mixedDir,s)).observations});
 assert.equal(ref.historicalRewardReferenceAllocatedLamports,'4200000');assert.equal(ref.observedRewardPrincipalPaidLamports,'4200000');
 assert.equal(ref.retainedHistoricalRewardReferenceLamports,'0');assert.equal(ref.historicalRewardReferenceGap,false);assert.equal(ref.holderEntitlementVerified,false);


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

 // Reconstruct the same historical claim/buy/drop/reward sequence in the
 // disposable transcript harness. The opening/index membership here is an
 // explicit synthetic anchor (the pre-migration placeholder has no real
 // anchor). Only the historical settlement receipts have real signed bytes.
 const {anchorFactsDigest}=await import('./paired-opening-evidence.mjs');
 const {recordPairedValidation,recordPairedContinuation,pairedTranscriptSequenceDigest,derivePairedSequenceObservationPin,reviewReservedPairedSequence}=await import('./validate-live-pair.mjs');
 const holderAddresses=[mint,...opening.map(a=>a.account)],anchorAddresses=[...new Set([...addresses,...holderAddresses])],openingAt=claim.time-1000;
 const anchorTx={slot,blockTime:openingAt/1000,transaction:{signatures:[old],message:{accountKeys:anchorAddresses.map(pubkey=>({pubkey,signer:false,writable:false})),instructions:[]}},meta:{err:null,fee:0,innerInstructions:[],preBalances:anchorAddresses.map(()=>0),postBalances:anchorAddresses.map(()=>0),preTokenBalances:[],postTokenBalances:[]}};
 const proposal={mixed:{...s,claimScopes:routes,opening:{slot,treasuryLamports:String(native(claim,'preBalances')),inventoryRaw:opening.find(a=>a.account===source).atomicAmount},anchors:addresses.map(anchor),supplyAtomic,limits},
  holder:{...s,mint,treasury,supplyAtomic,trackedOwners:[recipient],buyScopes:routes.map(q=>({...q,decimals:6})),opening:{slot,asOf:openingAt,accounts:opening},anchors:holderAddresses.map(anchor),limits},
  anchorProofs:[{signature:old,slot,time:openingAt,digest:anchorFactsDigest(anchorTx),addresses:anchorAddresses}]};
 function replayAdapter(last){
  const adapter=rpc(last).call;
  return async(method,params)=>{
   if(method==='getTransaction'&&params[0]===old)return structuredClone(anchorTx);
   if(method==='getBlock'&&params[0]===slot)return {blockTime:openingAt/1000,signatures:[old]};
   return adapter(method,params);
  };
 }
 const firstTranscript=await recordPairedValidation(proposal,{call:replayAdapter(buyback),clock:()=>buyback.time+1});
 const chain=[firstTranscript];
 const nextTranscript=await recordPairedContinuation(proposal,chain,pairedTranscriptSequenceDigest(chain),{call:replayAdapter(drop),clock:()=>drop.time+1,expectedSettlements:[delivery],expandedAccounts:expansion});
 chain.push(nextTranscript);
 const lastTranscript=await recordPairedContinuation(proposal,chain,pairedTranscriptSequenceDigest(chain),{call:replayAdapter(reward),clock:()=>reward.time+1,expectedSettlements:[payment]});
 chain.push(lastTranscript);
 const sequenceDigest=pairedTranscriptSequenceDigest(chain),{expectedPair}=await derivePairedSequenceObservationPin(proposal,chain,sequenceDigest);
 assert.equal(expectedPair.watermark,reward.slot);assert.equal(lastTranscript.summary.observedTotals.deliveredAtomic,'10000000');assert.equal(lastTranscript.summary.observedTotals.rewardPaidLamports,'4200000');
 const {reviewBuybackReservationPairedSequence}=await import('./validate-live-pair.mjs');
 const {buybackReservationDigest,compareBuybackReservation,reviewPairedBuybackReservation,reviewBuybackUnsignedEnvelope}=await import('./buyback-reservation-review.mjs');
 const buyWire=verifyParsedSignedMessage(buyback.tx),buyEnvelope={version:buyback.tx.version,transaction:{signatures:['1'.repeat(64)],message:structuredClone(buyback.tx.transaction.message)}};
 const buyManifest={network:'devnet',mode:'read-only',campaign:s.campaign,mint,treasury,pool:dbc.pool,source,openingSlot:proposal.mixed.opening.slot,notBefore:buyback.time,expiresAt:buyback.time+1000,exactInputLamports:'100000',minimumOutputAtomic:'86251549697',maxFeeLamports:'6400',maxWrappedRentLamports:'754475',deliveryReserveLamports:'760875',reviewedNativeCeilingLamports:'1621750',maxPacketBytes:buyWire.packetBytes,expectedMessageDigest:buyWire.messageDigest};
 const buyGuard={manifest:buyManifest,expectedDigest:buybackReservationDigest(buyManifest),envelope:buyEnvelope,expectedPair};
 const strictBuyMixed=await readMixedCursorEvidence(pair.mixedDir,s),strictBuyHolder=await readHolderCursorEvidence(pair.holderDir,s);
 const buyPair={...expectedPair,mixedChecksum:strictBuyMixed.checksum,holderChecksum:strictBuyHolder.checksum};
 const buyReview=await reviewPairedBuybackReservation({...buyGuard,paired:pair,expectedPair:buyPair});
 await assert.rejects(reviewBuybackReservationPairedSequence(proposal,chain,sequenceDigest,buyGuard),/Strict paired acquisition scope mismatch/);
 assert.equal(buyReview.matchedReceiptCount,1);assert.equal(buyReview.observedNetDebitLamports,'106400');assert.equal(buyReview.observedTokenCredit,'87122777472');
 assert.equal(buyReview.retainedFullCeilingLamports,'860875');assert.equal(buyReview.protectedDeliveryReserveLamports,'760875');assert.equal(buyReview.spendableLamports,'0');assert.equal(buyReview.transactionsSent,0);
 // Re-pin changed fields to test independent shape and funding checks.
 assert.throws(()=>buybackReservationDigest({...buyManifest,reviewedNativeCeilingLamports:'1621749'}),/protected delivery reserve/);
 for(const edit of [
  m=>{m.minimumOutputAtomic='86251549698'},m=>{m.exactInputLamports='99999'},m=>{m.maxPacketBytes--}
 ]){
  const manifest=structuredClone(buyManifest);edit(manifest);
  assert.throws(()=>reviewBuybackUnsignedEnvelope({manifest,expectedDigest:buybackReservationDigest(manifest),envelope:buyEnvelope}));
 }
 const {measureParsedUnsignedMessage}=await import('./signed-message-audit.mjs');
 const wrong=structuredClone(buyEnvelope);wrong.transaction.message.instructions.at(-1).parsed.info.destination=dbc.baseReceiver;
 const wrongManifest={...buyManifest,expectedMessageDigest:measureParsedUnsignedMessage(wrong).messageDigest};
 assert.throws(()=>reviewBuybackUnsignedEnvelope({manifest:wrongManifest,expectedDigest:buybackReservationDigest(wrongManifest),envelope:wrong}),/Unexpected acquisition instruction/);
 const buyRows=strictBuyMixed.observations,observedBuy=buyRows.find(x=>x.kind==='treasury-buyback');
 for(const edit of [
  o=>o.tokenCredit='1',o=>o.transactionFeeLamports='6401',o=>o.wrappedAccountFundingLamports='754476',o=>o.signedMessageDigest='0'.repeat(64),o=>o.time=buyManifest.expiresAt
 ]){
  const observations=structuredClone(buyRows);edit(observations.find(x=>x.signature===observedBuy.signature));
  assert.throws(()=>compareBuybackReservation({...buyGuard,observations,watermark:expectedPair.watermark,asOf:expectedPair.asOf}));
 }
 assert.throws(()=>compareBuybackReservation({...buyGuard,observations:[...buyRows,observedBuy],watermark:expectedPair.watermark,asOf:expectedPair.asOf}),/Duplicate/);
 const noReceipt=compareBuybackReservation({...buyGuard,observations:[],watermark:expectedPair.watermark,asOf:expectedPair.asOf});
 assert.equal(noReceipt.status,'unresolved-acquisition-reservation-retained');assert.equal(noReceipt.retainedFullCeilingLamports,'860875');assert.equal(noReceipt.retryAuthorized,false);
 await assert.rejects(reviewBuybackReservationPairedSequence(proposal,chain,sequenceDigest,{...buyGuard,expectedPair:{...expectedPair,mixedChecksum:'0'.repeat(64)}}),/checkpoint mismatch/);
 const {reviewRewardDistributionPairedSequence}=await import('./validate-live-pair.mjs');
 const distribution=await reviewRewardDistributionPairedSequence(proposal,chain,sequenceDigest,expectedPair);
 assert.equal(distribution.observedBatches,1);assert.equal(distribution.observedPaidLamports,'4200000');assert.equal(distribution.observedFeeLamports,'6400');
 assert.equal(distribution.zeroObservedWeightPaidLamports,'4200000');assert.equal(distribution.untrackedPaidLamports,'0');assert.equal(distribution.comparisonBatches,0);
 assert.equal(distribution.zeroWeightBatches,1);assert.equal(distribution.holderEntitlementVerified,false);assert.equal(distribution.spendableLamports,'0');assert.equal(distribution.transactionsSent,0);
 await assert.rejects(reviewRewardDistributionPairedSequence(proposal,chain,sequenceDigest,{...expectedPair,holderChecksum:'0'.repeat(64)}),/checkpoint mismatch/);
 const {claimAllocationScenarioDigest}=await import('./claim-allocation-scenario.mjs');
 const {reviewClaimAllocationPairedSequence}=await import('./validate-live-pair.mjs');
 const boundary=Math.floor(claim.time/900000)*900000;
 const scenario={network:'devnet',mode:'hypothetical-claim-time',campaign:s.campaign,mint,treasury,pools:[dbc.pool,damm.pool],launchAt:boundary-900000,announcements:[{announcedAt:boundary-900000,policy:{version:2,effectiveAt:boundary,airdrop:60,reward:144,liquidity:60,reserve:0}}]};
 const scenarioInput={proposal:scenario,expectedDigest:claimAllocationScenarioDigest(scenario),expectedPair};
 const allocation=await reviewClaimAllocationPairedSequence(proposal,chain,sequenceDigest,scenarioInput);
 assert.equal(allocation.historicalPerClaimReference.gross,'7920000');assert.equal(allocation.historicalPerClaimReference.reward,'4200000');
 assert.equal(allocation.hypotheticalLaunchAllocation.airdrop,'1800000');assert.equal(allocation.hypotheticalLaunchAllocation.liquidity,'1800000');assert.equal(allocation.hypotheticalLaunchAllocation.reward,'4320000');
 assert.equal(allocation.actualObservedRewardPaidLamports,'4200000');assert.equal(allocation.spendableLamports,'0');assert.equal(allocation.transactionsSent,0);assert.equal(allocation.actualAllocationVerified,false);
 assert.equal(allocation.versions[0].amounts.claims,0);assert.equal(allocation.versions[1].amounts.claims,1);
 await assert.rejects(reviewClaimAllocationPairedSequence(proposal,chain,sequenceDigest,{...scenarioInput,expectedDigest:'0'.repeat(64)}),/Pinned scenario/);
 await assert.rejects(reviewClaimAllocationPairedSequence(proposal,chain,sequenceDigest,{...scenarioInput,expectedPair:{...expectedPair,mixedChecksum:'0'.repeat(64)}}),/checkpoint mismatch/);
 const {reservedCampaignDigest}=await import('./reserved-campaign-review.mjs');
 const {reservedSettlementManifestDigest}=await import('./reserved-settlement-review.mjs');
 const {calculateReservedReviewCheckpoint,initializeReservedReviewJournal,appendReservedReviewObservations}=await import('./reserved-settlement-checkpoint.mjs');
 const scope={network:'devnet',mode:'read-only',mint,treasury,source},budget={rewardPrincipalLamports:'4200000',rewardFeeLamports:'6400',airdropDeliveryLamports:'760875',inventoryRaw:'10000000'};
 const manifest={scope,windowId:'archive-fixture-round',opening:budget,priorReceiptSignatures:[],priorDeliveredWallets:[],reservations:[{id:'delivery',maxPacketBytes:439,expectation:delivery},{id:'reward',maxPacketBytes:269,expectation:payment}]};
 const unsignedMessages= [drop,reward].map((o,i)=>{
  const r=manifest.reservations[i],wire=verifyParsedSignedMessage(o.tx);
  r.expectedMessageDigest=wire.messageDigest;r.maxPacketBytes=wire.packetBytes;
  return {reservationId:r.id,envelope:{version:o.tx.version,transaction:{signatures:['1'.repeat(64)],message:structuredClone(o.tx.transaction.message)}}};
 });
 const manifestDigest=reservedSettlementManifestDigest(manifest),roundDir=mkdtempSync(join(root,'archive-reservation-'));
 const empty=calculateReservedReviewCheckpoint({manifest,expectedDigest:manifestDigest,observations:[],observedAt:drop.time,previousCheckpoint:null});
 initializeReservedReviewJournal(roundDir,{manifest,expectedDigest:manifestDigest,observedAt:drop.time,expectedOpeningCheckpoint:empty});
 const observations=[drop,reward].map(o=>({signature:o.signature,slot:o.slot,order:0,status:{slot:o.slot,confirmationStatus:'finalized',err:null},tx:o.tx}));
 const checkpoint=calculateReservedReviewCheckpoint({manifest,expectedDigest:manifestDigest,observations,observedAt:reward.time,previousCheckpoint:empty});
 appendReservedReviewObservations(roundDir,{manifest,expectedDigest:manifestDigest,expectedCurrentCheckpoint:empty,expectedNextCheckpoint:checkpoint,observedAt:reward.time,addedObservations:observations});
 const descriptor={scope,campaignId:s.campaign,openingAt,opening:budget,priorReceiptSignatures:[],priorDeliveredWallets:[],rounds:[{manifest,checkpoint}]};
 const reservation={descriptor,expectedDigest:reservedCampaignDigest(descriptor),roundDirectories:[roundDir],unsignedMessagesByRound:[unsignedMessages]};
 const reviewed=await reviewReservedPairedSequence(proposal,chain,sequenceDigest,{reservation,expectedPair});
 // Join the exact same already-signed reservations to the stricter live-style
 // journals (their opening and RPC adapter are still synthetic).
 const {reviewReservedPairedObservations}=await import('./reserved-paired-review.mjs');
 const strictM=await readMixedCursorEvidence(pair.mixedDir,s),strictH=await readHolderCursorEvidence(pair.holderDir,s);
 const strictPair={mixedChecksum:strictM.checksum,holderChecksum:strictH.checksum,watermark:third.watermark,asOf:third.asOf};
 const strictReview=await reviewReservedPairedObservations({reservation,paired:pair,expectedPair:strictPair});
 const {reviewCombinedHistoricalReservation}=await import('./combined-reservation-review.mjs');
 const combinedInput={paired:pair,expectedPair:strictPair,acquisition:{manifest:buyManifest,expectedDigest:buyGuard.expectedDigest,envelope:buyEnvelope},reservation};
 const combined=await reviewCombinedHistoricalReservation(combinedInput);
 assert.equal(combined.launchReference.launchGrowthLamports,'3600000');assert.equal(combined.launchReference.launchRewardLamports,'4320000');
 assert.equal(combined.launchReference.separateRewardFeeFundingRequiredLamports,'6400');assert.equal(combined.launchReference.allReferenceCeilingsCovered,false);
 const scenarioCombined=await reviewCombinedHistoricalReservation({...combinedInput,launchScenario:{proposal:scenario,expectedDigest:scenarioInput.expectedDigest}});
 assert.equal(scenarioCombined.launchScenarioReference.coverage.launchGrowthLamports,'1800000');assert.equal(scenarioCombined.launchScenarioReference.coverage.protectedLiquidityLamports,'1800000');
 assert.equal(scenarioCombined.launchScenarioReference.coverage.launchRewardLamports,'4320000');assert.equal(scenarioCombined.combinedRetainedNativeLamports,combined.combinedRetainedNativeLamports);assert.deepEqual(scenarioCombined.launchReference,combined.launchReference);
 await assert.rejects(reviewCombinedHistoricalReservation({...combinedInput,launchScenario:{proposal:scenario,expectedDigest:'0'.repeat(64)}}),/Pinned scenario/);
 const futureScenario={...scenario,launchAt:boundary+900000,announcements:[]};
 const futurePolicyReview=await reviewCombinedHistoricalReservation({...combinedInput,launchScenario:{proposal:futureScenario,expectedDigest:claimAllocationScenarioDigest(futureScenario)}});
 assert.equal(futurePolicyReview.launchScenarioReference.excludedPreLaunchClaims,1);assert.equal(futurePolicyReview.launchScenarioReference.coverage.launchGrossLamports,'0');assert.equal(futurePolicyReview.launchScenarioReference.coverage.growthShortfallLamports,'1621750');

 // The actual claim is observed, but the independently retained acquisition
 // and payment commitments are still pending. Continue the same private
 // journals in order; neither a restart nor a buy receipt releases ceilings.
 const pendingRound=mkdtempSync(join(root,'acquisition-pending-reservation-'));
 const pendingCheckpoint=calculateReservedReviewCheckpoint({manifest,expectedDigest:manifestDigest,observations:[],observedAt:claimOnly.asOf,previousCheckpoint:null});
 initializeReservedReviewJournal(pendingRound,{manifest,expectedDigest:manifestDigest,observedAt:claimOnly.asOf,expectedOpeningCheckpoint:pendingCheckpoint});
 const pendingDescriptor={...descriptor,rounds:[{manifest,checkpoint:pendingCheckpoint}]};
 const pendingReservation={descriptor:pendingDescriptor,expectedDigest:reservedCampaignDigest(pendingDescriptor),roundDirectories:[pendingRound],unsignedMessagesByRound:[unsignedMessages]};
 const pendingInput={...combinedInput,paired:interruptedPair,expectedPair:claimPairPin,reservation:pendingReservation};
 const waiting=await reviewCombinedHistoricalReservation(pendingInput);
 assert.equal(waiting.status,'unresolved-acquisition-full-ceilings-retained');assert.equal(waiting.matchedAcquisitionReceipts,0);assert.equal(waiting.unresolvedSettlementReservations,2);assert.equal(waiting.combinedRetainedNativeLamports,'5828150');assert.equal(waiting.retryAuthorized,false);
 assert.equal(waiting.rewardCohort.unmatchedReservedPrincipalLamports,'4200000');assert.equal(waiting.rewardCohort.comparison,null);assert.equal(waiting.rewardCohort.pendingPackets,1);
 assert.deepEqual(await reviewCombinedHistoricalReservation(pendingInput),waiting);
 const resumed=await refreshAlignedObservations({...interruptedPair,expectedPriorPair:{mixedChecksum:claimPairPin.mixedChecksum,holderChecksum:claimPairPin.holderChecksum},expectedSettlements:[],call:rpc(buyback).call});
 const resumedMixed=await readMixedCursorEvidence(interruptedPair.mixedDir,s),resumedHolder=await readHolderCursorEvidence(interruptedPair.holderDir,s);
 const resumedPin={mixedChecksum:resumedMixed.checksum,holderChecksum:resumedHolder.checksum,watermark:resumed.watermark,asOf:resumed.asOf};
 const resumedInput={...pendingInput,expectedPair:resumedPin};
 const settling=await reviewCombinedHistoricalReservation(resumedInput);
 assert.equal(settling.status,'unresolved-settlement-full-ceilings-retained');assert.equal(settling.matchedAcquisitionReceipts,1);assert.equal(settling.unresolvedSettlementReservations,2);assert.equal(settling.combinedRetainedNativeLamports,waiting.combinedRetainedNativeLamports);assert.equal(settling.reservationReleaseAuthorized,false);
 await assert.rejects(reviewCombinedHistoricalReservation(pendingInput),/checkpoint mismatch/);
 assert.deepEqual(await reviewCombinedHistoricalReservation(resumedInput),settling);
 // Split the same real settlement into two isolated packet windows, without
 // charging a new acquisition or creating a second payout obligation.
 const dropManifest={...manifest,windowId:'archive-delivery-window',reservations:[manifest.reservations[0]]};
 const rewardManifest={...manifest,windowId:'archive-reward-window',opening:{...budget,airdropDeliveryLamports:'0',inventoryRaw:'0'},priorReceiptSignatures:[drop.signature],priorDeliveredWallets:[recipient],reservations:[manifest.reservations[1]]};
 function splitJournal(m,initialAt,obs){
  const dir=mkdtempSync(join(root,'archive-split-')),digest=reservedSettlementManifestDigest(m);
  const initial=calculateReservedReviewCheckpoint({manifest:m,expectedDigest:digest,observations:[],observedAt:initialAt,previousCheckpoint:null});
  initializeReservedReviewJournal(dir,{manifest:m,expectedDigest:digest,observedAt:initialAt,expectedOpeningCheckpoint:initial});
  let current=initial;
  if(obs){current=calculateReservedReviewCheckpoint({manifest:m,expectedDigest:digest,observations:[obs],observedAt:obs.tx.blockTime*1000,previousCheckpoint:initial});
   appendReservedReviewObservations(dir,{manifest:m,expectedDigest:digest,expectedCurrentCheckpoint:initial,expectedNextCheckpoint:current,observedAt:obs.tx.blockTime*1000,addedObservations:[obs]});}
  return {dir,digest,initial,current,manifest:m};
 }
 const splitDrop=splitJournal(dropManifest,drop.time,observations[0]),splitReward=splitJournal(rewardManifest,delivery.expiresAt);
 const splitReservation=()=>{const descriptor={...pendingDescriptor,rounds:[splitDrop,splitReward].map(j=>({manifest:j.manifest,checkpoint:j.current}))};
  return {descriptor,expectedDigest:reservedCampaignDigest(descriptor),roundDirectories:[splitDrop.dir,splitReward.dir],unsignedMessagesByRound:[[unsignedMessages[0]],[unsignedMessages[1]]]};};
 const during=await refreshAlignedObservations({...interruptedPair,expectedPriorPair:{mixedChecksum:resumedPin.mixedChecksum,holderChecksum:resumedPin.holderChecksum},expectedSettlements:[delivery],expandedAccounts:expansion,call:rpc(conversion).call});
 const duringM=await readMixedCursorEvidence(interruptedPair.mixedDir,s),duringH=await readHolderCursorEvidence(interruptedPair.holderDir,s);
 const duringPin={mixedChecksum:duringM.checksum,holderChecksum:duringH.checksum,watermark:during.watermark,asOf:during.asOf};
 const splitInput={...combinedInput,paired:interruptedPair,expectedPair:duringPin,reservation:splitReservation()};
 const splitPending=await reviewCombinedHistoricalReservation(splitInput);
 assert.equal(splitPending.status,'unresolved-settlement-full-ceilings-retained');assert.equal(splitPending.settlementWindowCount,2);assert.equal(splitPending.completedSettlementWindowCount,1);assert.equal(splitPending.matchedAcquisitionReceipts,1);assert.equal(splitPending.matchedSettlementReceipts,1);assert.equal(splitPending.unresolvedSettlementReservations,1);assert.equal(splitPending.combinedRetainedNativeLamports,'5828150');assert.equal(splitPending.reservationReleaseAuthorized,false);
 assert.deepEqual(await reviewCombinedHistoricalReservation(splitInput),splitPending);
 const {combinedProgressPlanDigest,reviewCombinedProgress}=await import('./combined-progress-review.mjs');
 const fixedPlan=combinedProgressPlanDigest(splitInput);
 const progressOpening=await reviewCombinedProgress({reviewInput:splitInput,expectedPlanDigest:fixedPlan});
 assert.equal(progressOpening.witness.previousDigest,null);assert.equal(progressOpening.witness.matchedSettlementReceipts,1);assert.equal(progressOpening.witness.retainedNativeLamports,'5828150');
 const priorProgress={expectedPlanDigest:fixedPlan,prior:progressOpening.witness,expectedPriorDigest:progressOpening.witness.digest};
 assert.equal((await reviewCombinedProgress({reviewInput:splitInput,...priorProgress})).replayed,true);
 await assert.rejects(reviewCombinedProgress({reviewInput:splitInput,...priorProgress,expectedPriorDigest:'0'.repeat(64)}),/Independent prior/);
 const {initializeCombinedProgressStore,readCombinedProgressStore,advanceCombinedProgressStore}=await import('./combined-progress-store.mjs');
 const progressDir=mkdtempSync(join(root,'combined-progress-')),progressFile=join(progressDir,'combined-progress-readonly.json');
 const openingPins={reviewInput:splitInput,expectedPlanDigest:fixedPlan,expectedOpeningDigest:progressOpening.witness.digest};
 await assert.rejects(initializeCombinedProgressStore(progressDir,{...openingPins,expectedOpeningDigest:'0'.repeat(64)}),/opening combined progress digest mismatch/);
 assert(!existsSync(progressFile));
 await assert.rejects(initializeCombinedProgressStore(splitInput.paired.mixedDir,openingPins),/separate from source journals/);
 const durableOpening=await initializeCombinedProgressStore(progressDir,openingPins);
 assert.deepEqual(durableOpening.witness,progressOpening.witness);assert.equal(statSync(progressFile).mode&0o777,0o600);
 await assert.rejects(initializeCombinedProgressStore(progressDir,openingPins),/already exists/);
 const openingBytes=readFileSync(progressFile);
 assert.equal((await readCombinedProgressStore(progressDir,{reviewInput:splitInput,expectedPlanDigest:fixedPlan,expectedCurrentDigest:progressOpening.witness.digest})).replayed,true);
 // The independent indexed witness must bind the same pending receipt pair
 // AND fixed reservation cohort; it cannot be silently downgraded to a
 // generic tracker view or published as live/mainnet data.
 const guardedDir=mkdtempSync(join(root,'guarded-index-')),guardedFile=join(guardedDir,'view.sqlite'),guardedScope={...indexScope,requireSettlementProgress:true};
 const guardedSource=(reviewInput,witness)=>({...reviewInput.paired,combinedProgressStore:{directory:progressDir,reviewInput,expectedPlanDigest:fixedPlan,expectedCurrentDigest:witness.digest}});
 const pendingSource=guardedSource(splitInput,progressOpening.witness);
 initializeIndexedDevnetModel(guardedFile,guardedScope);
 await assert.rejects(advanceIndexedDevnetModel(guardedFile,guardedScope,pendingSource),/Independent indexed transition/);
 await assert.rejects(deriveIndexedDevnetExpectedCheckpoint(guardedScope,{...pendingSource,...pair}),/source directory mismatch/);
 const expectedPending=await deriveIndexedDevnetExpectedCheckpoint(guardedScope,pendingSource);
 await advanceCheckpointBoundDevnetModel(guardedFile,guardedScope,pendingSource,{prior:null,next:expectedPending});
 const pendingReader=checkpointBoundDevnetReaders(guardedFile,guardedScope,expectedPending);t.after(()=>pendingReader.close());
 const pendingAnalytics=pendingReader.readAnalytics();
 assert.equal(pendingAnalytics.settlementProgress.matchedSettlementReceipts,1);
 assert.equal(pendingAnalytics.settlementProgress.retainedNativeLamports,'5828150');
 assert.equal(pendingAnalytics.settlementProgress.reservationReleaseAuthorized,false);
 assert.equal(pendingAnalytics.publicFeedEligible,false);assert(!JSON.stringify(pendingAnalytics).includes(progressDir));



 splitReward.current=calculateReservedReviewCheckpoint({manifest:rewardManifest,expectedDigest:splitReward.digest,observations:[observations[1]],observedAt:reward.time,previousCheckpoint:splitReward.initial});
 appendReservedReviewObservations(splitReward.dir,{manifest:rewardManifest,expectedDigest:splitReward.digest,expectedCurrentCheckpoint:splitReward.initial,expectedNextCheckpoint:splitReward.current,observedAt:reward.time,addedObservations:[observations[1]]});
 const finished=await reviewCombinedHistoricalReservation({...combinedInput,reservation:splitReservation()});
 const guardedFinal=await refreshAlignedObservations({...interruptedPair,expectedPriorPair:{mixedChecksum:duringPin.mixedChecksum,holderChecksum:duringPin.holderChecksum},expectedSettlements:[payment],call:rpc(reward).call});
 const guardedMixed=await readMixedCursorEvidence(interruptedPair.mixedDir,s),guardedHolder=await readHolderCursorEvidence(interruptedPair.holderDir,s);
 const guardedPair={mixedChecksum:guardedMixed.checksum,holderChecksum:guardedHolder.checksum,watermark:guardedFinal.watermark,asOf:guardedFinal.asOf};
 const finishedInput={...combinedInput,paired:interruptedPair,expectedPair:guardedPair,reservation:splitReservation()};
 assert.equal(combinedProgressPlanDigest(finishedInput),fixedPlan);
 await assert.rejects(reviewCombinedProgress({reviewInput:{...combinedInput,reservation:splitReservation()},...priorProgress}),/journal lineage fork or rollback/);
 const completedProgress=await reviewCombinedProgress({reviewInput:finishedInput,...priorProgress});
 assert.equal(completedProgress.witness.schema,2);
 assert.equal(completedProgress.witness.previousDigest,progressOpening.witness.digest);assert.equal(completedProgress.witness.matchedSettlementReceipts,2);assert.equal(completedProgress.witness.retainedNativeLamports,progressOpening.witness.retainedNativeLamports);assert.equal(completedProgress.retryAuthorized,false);
 const completedPins={expectedPlanDigest:fixedPlan,prior:completedProgress.witness,expectedPriorDigest:completedProgress.witness.digest};
 assert.equal((await reviewCombinedProgress({reviewInput:finishedInput,...completedPins})).replayed,true);
 const advancePins={reviewInput:finishedInput,expectedPlanDigest:fixedPlan,expectedCurrentDigest:progressOpening.witness.digest,expectedNextDigest:completedProgress.witness.digest};
 await assert.rejects(advanceCombinedProgressStore(progressDir,{...advancePins,expectedNextDigest:'0'.repeat(64)}),/next combined progress digest mismatch/);
 assert.deepEqual(readFileSync(progressFile),openingBytes);
 const concurrent=await Promise.allSettled([advanceCombinedProgressStore(progressDir,advancePins),advanceCombinedProgressStore(progressDir,advancePins)]);
 assert.equal(concurrent.filter(r=>r.status==='fulfilled'&&!r.value.replayed).length,1);
 for(const result of concurrent)if(result.status==='rejected')assert.equal(result.reason.code,'EEXIST');
 const durableBytes=readFileSync(progressFile),currentStorePins={reviewInput:finishedInput,expectedPlanDigest:fixedPlan,expectedCurrentDigest:completedProgress.witness.digest};
 assert.equal((await advanceCombinedProgressStore(progressDir,advancePins)).replayed,true);assert.deepEqual(readFileSync(progressFile),durableBytes);
 await assert.rejects(readCombinedProgressStore(progressDir,{...currentStorePins,expectedCurrentDigest:progressOpening.witness.digest}),/Independent prior/);
 writeFileSync(progressFile,openingBytes);
 await assert.rejects(readCombinedProgressStore(progressDir,currentStorePins),/Independent prior/);
 writeFileSync(progressFile,durableBytes);
 linkSync(progressFile,progressFile+'.alias');
 await assert.rejects(readCombinedProgressStore(progressDir,currentStorePins),/unlinked cursor journal/);
 unlinkSync(progressFile+'.alias');
 writeFileSync(progressFile+'.tmp','interrupted',{mode:0o600});
 await assert.rejects(readCombinedProgressStore(progressDir,currentStorePins),/Interrupted/);
 await assert.rejects(advanceCombinedProgressStore(progressDir,advancePins),/Interrupted/);
 assert.deepEqual(readFileSync(progressFile),durableBytes);unlinkSync(progressFile+'.tmp');
 assert.deepEqual((await readCombinedProgressStore(progressDir,currentStorePins)).witness,completedProgress.witness);
 const completedSource=guardedSource(finishedInput,completedProgress.witness);
 const expectedCompleted=await deriveIndexedDevnetExpectedCheckpoint(guardedScope,completedSource);
 const expectedUnbound=await deriveIndexedDevnetExpectedCheckpoint(indexScope,finishedInput.paired);
 assert.notEqual(expectedCompleted.viewDigest,expectedUnbound.viewDigest);
 await assert.rejects(advanceCheckpointBoundDevnetModel(guardedFile,guardedScope,finishedInput.paired,{prior:expectedPending,next:expectedUnbound}),/progress scope and guard/);
 await assert.rejects(advanceCheckpointBoundDevnetModel(guardedFile,guardedScope,completedSource,{prior:expectedPending,next:expectedUnbound}),/independent next checkpoint/);
 await assert.rejects(deriveIndexedDevnetExpectedCheckpoint(guardedScope,{...completedSource,combinedProgressStore:{...completedSource.combinedProgressStore,expectedCurrentDigest:progressOpening.witness.digest}}),/Independent prior/);
 assert.equal(auditIndexedDevnetGeneration(guardedFile,guardedScope,expectedPending).contentDigest,expectedPending.contentDigest);
 await advanceCheckpointBoundDevnetModel(guardedFile,guardedScope,completedSource,{prior:expectedPending,next:expectedCompleted});
 assert.throws(()=>pendingReader.readAnalytics(),/generation changed/);
 assert.throws(()=>auditIndexedDevnetGeneration(guardedFile,guardedScope,expectedPending),/checkpoint mismatch/);
 const completedReader=checkpointBoundDevnetReaders(guardedFile,guardedScope,expectedCompleted);t.after(()=>completedReader.close());
 const completedAnalytics=completedReader.readAnalytics();
 assert.deepEqual(expectedCompleted.settlementProgress,completedAnalytics.settlementProgress);
 assert.throws(()=>indexedDevnetReaders(guardedFile,guardedScope),/Independent checkpoint required/);
 assert.throws(()=>indexedDevnetReaders(guardedFile,indexScope),/scope mismatch/);
 assert.throws(()=>auditIndexedDevnetGeneration(guardedFile,guardedScope,{...expectedCompleted,settlementProgress:{...expectedCompleted.settlementProgress,matchedSettlementReceipts:1}}),/content mismatch/);
 assert.throws(()=>auditIndexedDevnetGeneration(guardedFile,guardedScope,{...expectedCompleted,version:1}),/Independent devnet checkpoint required/);
 assert.equal(completedAnalytics.settlementProgress.previousDigest,progressOpening.witness.digest);
 assert.equal(completedAnalytics.settlementProgress.matchedSettlementReceipts,2);
 assert.equal(completedAnalytics.settlementProgress.retainedNativeLamports,pendingAnalytics.settlementProgress.retainedNativeLamports);
 assert.equal(completedAnalytics.treasury.observedClaimedLamports,'7920000');
 assert.equal(completedAnalytics.metrics.observedPaidLamports,'4200000');
 assert.equal(completedAnalytics.transactionsSent,0);assert.equal(completedAnalytics.publicFeedEligible,false);
 assert.equal((await advanceCheckpointBoundDevnetModel(guardedFile,guardedScope,completedSource,{prior:expectedCompleted,next:expectedCompleted})).status,'replay');
 await assert.rejects(advanceIndexedDevnetModel(guardedFile,guardedScope,finishedInput.paired),/Independent indexed transition/);
 const guardedArchive=await startPrivateDevnetArchive({file:guardedFile,scope:guardedScope,expected:expectedCompleted,token});t.after(()=>guardedArchive.close());
 const guardedResponse=await request(guardedArchive,path('analytics',expectedCompleted));
 assert.equal(guardedResponse.status,200);const guardedBody=await guardedResponse.json();assert.deepEqual(guardedBody.data,completedAnalytics);assert.deepEqual(guardedBody.archive.settlementProgress,expectedCompleted.settlementProgress);
 const guardedPage=await request(guardedArchive,path('history',expectedCompleted,'&kind=payouts'));assert.equal(guardedPage.status,200);assert.deepEqual((await guardedPage.json()).archive.settlementProgress,expectedCompleted.settlementProgress);
 await guardedArchive.close();


 await assert.rejects(reviewCombinedProgress({reviewInput:splitInput,...completedPins}),/checkpoint mismatch/);
 // Even an independently re-pinned replacement plan is not the continuation.
 const alternative=combinedProgressPlanDigest(combinedInput);
 assert.notEqual(alternative,fixedPlan);
 await assert.rejects(reviewCombinedProgress({reviewInput:combinedInput,...priorProgress,expectedPlanDigest:alternative}),/plan changed across restart/);
 const corrupt=structuredClone(progressOpening.witness);corrupt.mixed.receiptPrefixDigest='0'.repeat(64);
 await assert.rejects(reviewCombinedProgress({reviewInput:finishedInput,...priorProgress,prior:corrupt}),/digest mismatch/);
 const {createHash:progressHash}=await import('node:crypto');
 const sortedProgress=x=>Array.isArray(x)?x.map(sortedProgress):x&&typeof x==='object'?Object.fromEntries(Object.keys(x).sort().map(k=>[k,sortedProgress(x[k])])):x;
 for(const [edit,pattern] of [
  [p=>p.mixed.receiptPrefixDigest='0'.repeat(64),/receipt prefix changed/],
  [p=>p.mixed.lineageIndex=0,/journal lineage fork or rollback/],
  [p=>p.schema=1,/Independent prior/],
  [p=>p.holder.configDigest='0'.repeat(64),/receipt prefix changed/],
  [p=>p.rounds[1].digest='0'.repeat(64),/window checkpoint skipped/],
  [p=>p.pair.watermark=completedProgress.witness.pair.watermark+1,/watermark or time regressed/]
 ]){
  const altered=structuredClone(progressOpening.witness);edit(altered);delete altered.digest;
  altered.digest=progressHash('sha256').update(JSON.stringify(sortedProgress(altered))).digest('hex');
  await assert.rejects(reviewCombinedProgress({reviewInput:finishedInput,...priorProgress,prior:altered,expectedPriorDigest:altered.digest}),pattern);
 }
 assert(!JSON.stringify(completedProgress.witness).includes(recipient));assert(!JSON.stringify(completedProgress.witness).includes(drop.signature));


 assert.equal(finished.settlementWindowCount,2);assert.equal(finished.completedSettlementWindowCount,2);assert.equal(finished.uniqueReservedRewardRecipients,1);assert.equal(finished.matchedAcquisitionReceipts,1);assert.equal(finished.matchedSettlementReceipts,2);assert.equal(finished.combinedRetainedNativeLamports,combined.combinedRetainedNativeLamports);
 assert.equal(finished.rewardCohort.observedPaidLamports,'4200000');assert.equal(finished.rewardCohort.unmatchedReservedPrincipalLamports,'0');assert.equal(finished.rewardCohort.retainedFeeCeilingLamports,'6400');assert.equal(finished.rewardCohort.referenceStatus,'no-observed-self-funded-weight');assert.equal(finished.rewardCohort.comparison.zeroWeightReservedPrincipalLamports,'4200000');assert.deepEqual(finished.rewardCohort,combined.rewardCohort);
 await assert.rejects(reviewCombinedHistoricalReservation(splitInput),/checkpoint mismatch/);
 // A fresh descriptor/checkpoint cannot make a second payment obligation
 // out of the same reward wallet, nor move a settlement into the buy window.
 const doubled={...budget,rewardPrincipalLamports:'8400000',rewardFeeLamports:'12800'};
 const dupDrop=splitJournal({...dropManifest,opening:doubled},drop.time,observations[0]);
 const dupReward=splitJournal({...rewardManifest,opening:{...doubled,airdropDeliveryLamports:'0',inventoryRaw:'0'}},delivery.expiresAt,observations[1]);
 const duplicateEnvelope=structuredClone(unsignedMessages[1]);
 duplicateEnvelope.reservationId='duplicate-reward';
 const duplicatePacket={...manifest.reservations[1],id:duplicateEnvelope.reservationId,expectation:{...payment,signature:'1'.repeat(63)+'2',notBefore:payment.expiresAt,expiresAt:payment.expiresAt+1000}};
 const dupManifest={...rewardManifest,windowId:'archive-duplicate-reward',opening:{...budget,airdropDeliveryLamports:'0',inventoryRaw:'0'},priorReceiptSignatures:[drop.signature,reward.signature],reservations:[duplicatePacket]};
 const duplicateInput=(j)=>{const rounds=[dupDrop,dupReward,j],descriptor={...pendingDescriptor,opening:doubled,rounds:rounds.map(r=>({manifest:r.manifest,checkpoint:r.current}))};
  return {...combinedInput,reservation:{descriptor,expectedDigest:reservedCampaignDigest(descriptor),roundDirectories:rounds.map(r=>r.dir),unsignedMessagesByRound:[[unsignedMessages[0]],[unsignedMessages[1]],[duplicateEnvelope]]}};};
 await assert.rejects(reviewCombinedHistoricalReservation(duplicateInput(splitJournal(dupManifest,payment.expiresAt))),/Repeated unsigned message/);
 duplicateEnvelope.envelope.transaction.message.recentBlockhash='1'.repeat(32);
 duplicatePacket.expectedMessageDigest=measureParsedUnsignedMessage(duplicateEnvelope.envelope).messageDigest;
 await assert.rejects(reviewCombinedHistoricalReservation(duplicateInput(splitJournal(dupManifest,payment.expiresAt))),/Repeated reward recipient/);
 const overlapped={...manifest,reservations:[{...manifest.reservations[0],expectation:{...delivery,notBefore:buyManifest.notBefore}},manifest.reservations[1]]};
 const overlap=splitJournal(overlapped,claimOnly.asOf);
 const overlapDescriptor={...descriptor,rounds:[{manifest:overlapped,checkpoint:overlap.current}]};
 await assert.rejects(reviewCombinedHistoricalReservation({...combinedInput,reservation:{descriptor:overlapDescriptor,expectedDigest:reservedCampaignDigest(overlapDescriptor),roundDirectories:[overlap.dir],unsignedMessagesByRound:[unsignedMessages]}}),/starts before isolated acquisition/);



 assert.equal(combined.priorObservedClaimLamports,'7920000');
 assert.equal(combined.combinedRetainedNativeLamports,'5828150');
 assert.equal(combined.observedAcquisitionSurplusRaw,'87112777472');
 assert.equal(combined.matchedAcquisitionReceipts,1);assert.equal(combined.matchedSettlementReceipts,2);
 assert.equal(combined.inventoryFirstPurchaseVerified,false);assert.equal(combined.spendableLamports,'0');assert.equal(combined.retryAuthorized,false);assert.equal(combined.transactionsSent,0);
 assert.deepEqual(await reviewCombinedHistoricalReservation(combinedInput),combined);
 for(const deliveryReserveLamports of ['760874','3600000']){
  const manifest={...buyManifest,deliveryReserveLamports,reviewedNativeCeilingLamports:String(860875n+BigInt(deliveryReserveLamports))};
  await assert.rejects(reviewCombinedHistoricalReservation({...combinedInput,acquisition:{...combinedInput.acquisition,manifest,expectedDigest:buybackReservationDigest(manifest)}}),/protected delivery reserve shortfall|Prior historical claim allocation/);
 }
 const earlyManifest={...buyManifest,notBefore:claim.time};
 await assert.rejects(reviewCombinedHistoricalReservation({...combinedInput,acquisition:{...combinedInput.acquisition,manifest:earlyManifest,expectedDigest:buybackReservationDigest(earlyManifest)}}),/Prior historical claim allocation/);
 await assert.rejects(reviewCombinedHistoricalReservation({...combinedInput,expectedPair:{...strictPair,holderChecksum:'0'.repeat(64)}}),/checkpoint mismatch/);
 assert.equal(strictReview.pairedSignedPaymentReceipts,2);assert.equal(strictReview.pairedUnsignedPacketCount,2);assert.equal(strictReview.pairedUnsignedMaxPacketBytes,439);
 assert.equal(strictReview.pairedReservedAtaDerivationVerified,true);assert.equal(strictReview.feeQuoteVerified,false);assert.equal(strictReview.blockhashFreshnessVerified,false);
 for(const groups of [undefined,null,[],[[]],[[unsignedMessages[0],unsignedMessages[0]]]]){
  await assert.rejects(reviewReservedPairedObservations({reservation:{...reservation,unsignedMessagesByRound:groups},paired:pair,expectedPair:strictPair}),/Complete|repeated/);
 }
 const alteredMessages=structuredClone(reservation.unsignedMessagesByRound);
 alteredMessages[0][0].envelope.transaction.message.recentBlockhash='1'.repeat(32);
 await assert.rejects(reviewReservedPairedObservations({reservation:{...reservation,unsignedMessagesByRound:alteredMessages},paired:pair,expectedPair:strictPair}),/pinned message mismatch/);
 assert.equal(strictReview.pairedMatchedPaymentReceipts,2);
 assert.equal(strictReview.transactionsSent,0);assert.equal(strictReview.rawReceiptSourceAuthenticated,false);
 await assert.rejects(reviewReservedPairedObservations({reservation,paired:pair,expectedPair:{...strictPair,mixedChecksum:expectedPair.mixedChecksum}}),/Independent paired checkpoint mismatch/);

 assert.equal(reviewed.pairedMatchedPaymentReceipts,2);assert.equal(reviewed.unresolvedReservationCount,0);assert.equal(reviewed.observed.inventoryRaw,'10000000');
 assert.equal(reviewed.observed.rewardPrincipalLamports,'4200000');assert.equal(reviewed.maxObservedPacketBytes,439);assert.equal(reviewed.reservationReleaseAuthorized,false);assert.equal(reviewed.transactionsSent,0);
 assert.deepEqual(await reviewReservedPairedSequence(proposal,chain,sequenceDigest,{reservation,expectedPair}),reviewed);
 // A valid but unrelated/empty reservation commitment does not admit these
 // real payments, even though the transcript itself remains unchanged.
 const omitted={...descriptor,rounds:[]};
 await assert.rejects(reviewReservedPairedSequence(proposal,chain,sequenceDigest,{reservation:{descriptor:omitted,expectedDigest:reservedCampaignDigest(omitted),roundDirectories:[]},expectedPair}),/Missing or unexpected paired payment/);
 // Join those same real historical receipt shapes to a private candidate
 // snapshot. One historical delivered wallet and one synthetic candidate
 // must stay separate from eligibility; no new delivery is proposed.
 const {reviewStagedReservedPairedSequence,derivePairedSequenceDeliveryWitness,advancePairedSequenceDeliveryExclusions}=await import('./validate-live-pair.mjs');
 const {initializeCandidateInventory,importCandidateInventory}=await import('./candidate-inventory.mjs');
 const {initializeDeliveryExclusions,readDeliveryExclusions}=await import('./delivery-exclusion-index.mjs');
 const {createHash}=await import('node:crypto');
 const inventoryPath=join(root,'candidate.sqlite'),deliveryPath=join(root,'delivery.sqlite'),csvPath=join(root,'candidates.csv');
 const inventoryScope={network:'devnet',mode:'candidate-only',campaign:'archive-fixture-private-candidates'},deliveryScope={...scope,campaign:s.campaign,payer:treasury};
 const header='priority_rank,wallet,inventory_cohort,evidenced_platforms,activity_as_reported,activity_hours_approx,activity_priority,profit_status,profit_window_days,volume_usd_approx,realized_pnl_usd_approx,profit_platform,source_rank,source_sort,source_displayed_trade_count,source,observed_date_Bali,ranking_score,eligibility_status,additional_evidence_json';
 const candidateRows=[recipient,'1'.repeat(31)+'2'].map((wallet,i)=>[String(i+1),wallet,'new candidate this collection','fomo','1h','1','within 24h','provider-reported positive realized PnL; not independently audited','7','20','1','fomo',String(i+1),'realized','5','https://www.solanatracker.io/leaderboard/fomo','2026-12-21',String(2-i),'candidate only; onchain payout eligibility, optout and delivery checks pending','[]']);
 writeFileSync(csvPath,header+'\n'+candidateRows.map(row=>row.map(x=>'"'+x+'"').join(',')).join('\n')+'\n',{mode:0o600});
 initializeCandidateInventory(inventoryPath,inventoryScope);
 const imported=importCandidateInventory(inventoryPath,inventoryScope,{csvPath,revision:1});
 initializeDeliveryExclusions(deliveryPath,deliveryScope);
 const stagedBytes=readFileSync(inventoryPath),transfer={manifest:{sha256:createHash('sha256').update(stagedBytes).digest('hex'),bytes:stagedBytes.length,candidates:2},checkpoint:{csvPath,revision:1,expectedDigest:imported.digest,expectedExclusionRevision:0,expectedInitialCustodyWallets:[],expectedAdditionalExclusions:[]}};
 const candidateInput=()=>({...s,asOf:reward.time+1,inventoryPath,inventoryScope,deliveryPath,deliveryScope,reviewedAcquisitionSignatures:[buyback.signature],reservationReview:{reservation,expectedPair,expectedDeliveryRevision:readDeliveryExclusions(deliveryPath,deliveryScope).revision}});
 await assert.rejects(reviewStagedReservedPairedSequence(proposal,chain,sequenceDigest,candidateInput(),transfer),/Paired delivery receipt missing/);
 // Build independent exclusion commitments from the complete paired replay,
 // not from the destination index; no separate manually curated receipt list.
 const openingWitness=await derivePairedSequenceDeliveryWitness(proposal,[chain[0]],pairedTranscriptSequenceDigest([chain[0]]));
 assert.equal(openingWitness.receiptCount,0);assert.equal(openingWitness.prior,openingWitness.next);
 const witness=await derivePairedSequenceDeliveryWitness(proposal,chain,sequenceDigest,1);
 assert.equal(witness.receiptCount,1);assert.equal(witness.deliveryCount,1);assert.equal(witness.prior,openingWitness.next);
 assert.equal(witness.transactionsSent,0);assert.equal(witness.rawReceiptSourceAuthenticated,false);assert(!JSON.stringify(witness).includes(recipient));
 const transition={expectedSequenceDigest:sequenceDigest,prior:witness.prior,next:witness.next};
 assert.equal(readDeliveryExclusions(deliveryPath,deliveryScope).revision,witness.prior);
 await assert.rejects(advancePairedSequenceDeliveryExclusions(deliveryPath,proposal,chain,{...transition,expectedSequenceDigest:'0'.repeat(64)}),/digest mismatch/);
 await assert.rejects(advancePairedSequenceDeliveryExclusions(deliveryPath,proposal,chain,{...transition,next:'0'.repeat(64)}),/next delivery exclusion checkpoint mismatch/);
 assert.equal(readDeliveryExclusions(deliveryPath,deliveryScope).revision,witness.prior);
 const advanced=await advancePairedSequenceDeliveryExclusions(deliveryPath,proposal,chain,transition);
 assert.equal(advanced.newReceipts,1);assert.equal(advanced.checkpointTransitionVerified,true);assert.equal(advanced.revision,witness.next);
 assert.equal(advanced.eligibleRecipients,0);assert.equal(advanced.transactionsSent,0);
 await assert.rejects(advancePairedSequenceDeliveryExclusions(deliveryPath,proposal,chain,transition),/prior delivery exclusion checkpoint mismatch/);
 const continuationWitness=await derivePairedSequenceDeliveryWitness(proposal,chain,sequenceDigest,2);
 assert.equal(continuationWitness.prior,witness.next);assert.equal(continuationWitness.next,witness.next);
 const replay=await advancePairedSequenceDeliveryExclusions(deliveryPath,proposal,chain,{...transition,prior:continuationWitness.prior,next:continuationWitness.next});
 assert.equal(replay.replays,1);assert.equal(replay.newReceipts,0);
 const {DatabaseSync}=await import('node:sqlite');
 const db=new DatabaseSync(deliveryPath);try{db.prepare('UPDATE receipts SET time=time+1').run()}finally{db.close()}
 assert.notEqual(readDeliveryExclusions(deliveryPath,deliveryScope).revision,witness.next);
 await assert.rejects(advancePairedSequenceDeliveryExclusions(deliveryPath,proposal,chain,{...transition,prior:witness.next}),/prior delivery exclusion checkpoint mismatch/);
 const restore=new DatabaseSync(deliveryPath);try{restore.prepare('UPDATE receipts SET time=time-1').run()}finally{restore.close()}
 assert.equal(readDeliveryExclusions(deliveryPath,deliveryScope).revision,witness.next);
 // Strict delivery exclusion index uses both the archived signed bytes and
 // exact RPC receipt digest from the independently replayed paired journals.
 const {appendObservedDeliveryReceipts,appendCheckpointBoundDeliveryObservations,auditDeliveryExclusionCoverage}=await import('./delivery-exclusion-index.mjs');
 const {reviewStagedReservedAlignedFunding,reviewStagedReservedFundedObservation}=await import('../ops/staged-candidate-bridge.mjs');
 const strictDeliveryScope={...deliveryScope,requireSignedMessages:true},strictDeliveryPath=join(root,'strict-delivery.sqlite'),strictWitness=join(root,'strict-delivery-witness.sqlite');
 initializeDeliveryExclusions(strictDeliveryPath,strictDeliveryScope);initializeDeliveryExclusions(strictWitness,strictDeliveryScope);
 const initialPin=readDeliveryExclusions(strictWitness,strictDeliveryScope).revision;
 const receipt={signature:drop.signature,slot:drop.slot,time:drop.time,finalized:true,tx:drop.tx};
 appendObservedDeliveryReceipts(strictWitness,strictDeliveryScope,[receipt]);
 const strictDeliveryPin=readDeliveryExclusions(strictWitness,strictDeliveryScope).revision;
 const invalidReceipt=structuredClone(receipt);invalidReceipt.tx.transaction.message.recentBlockhash='1'.repeat(32);
 await assert.rejects(async()=>appendCheckpointBoundDeliveryObservations(strictDeliveryPath,strictDeliveryScope,[invalidReceipt],{prior:initialPin,next:strictDeliveryPin}),/Signed message verification failed/);
 assert.equal(readDeliveryExclusions(strictDeliveryPath,strictDeliveryScope).revision,initialPin);
 assert.throws(()=>appendCheckpointBoundDeliveryObservations(strictDeliveryPath,strictDeliveryScope,[receipt],{prior:initialPin,next:'0'.repeat(64)}),/next delivery exclusion checkpoint mismatch/);
 assert.equal(readDeliveryExclusions(strictDeliveryPath,strictDeliveryScope).revision,initialPin);
 assert.throws(()=>readDeliveryExclusions(strictDeliveryPath,deliveryScope),/scope mismatch/);
 const advance=appendCheckpointBoundDeliveryObservations(strictDeliveryPath,strictDeliveryScope,[receipt],{prior:initialPin,next:strictDeliveryPin});
 assert.equal(advance.deliveryCount,1);assert.equal(advance.transactionsSent,0);
 assert.equal(appendCheckpointBoundDeliveryObservations(strictDeliveryPath,strictDeliveryScope,[receipt],{prior:strictDeliveryPin,next:strictDeliveryPin}).replays,1);
 const strictDeliveryObservation=strictM.observations.find(x=>x.kind==='expected-delivery');
 const audit={expectedRevision:strictDeliveryPin,observations:[strictDeliveryObservation],priorDeliveredWallets:[]};
 assert.equal(auditDeliveryExclusionCoverage(strictDeliveryPath,strictDeliveryScope,audit).revisionSchema,3);
 for(const field of ['signedMessageDigest','receiptDigest']){
  const altered={...strictDeliveryObservation,[field]:'0'.repeat(64)};
  assert.throws(()=>auditDeliveryExclusionCoverage(strictDeliveryPath,strictDeliveryScope,{...audit,observations:[altered]}),/strict delivery digest mismatch/);
 }
 const strictInput={...candidateInput(),...pair,deliveryScope:strictDeliveryScope,deliveryPath:strictDeliveryPath,reservationReview:{reservation,expectedPair:strictPair,expectedDeliveryRevision:strictDeliveryPin},acquisitionReview:combinedInput.acquisition};
 const strictFunding=await reviewStagedReservedAlignedFunding(strictInput,transfer);
 assert.equal(strictFunding.pairedReservedAtaDerivationVerified,true);assert.equal(strictFunding.pairedUnsignedEnvelopeReview,true);assert.equal(strictFunding.pairedUnsignedPacketCount,2);assert.equal(strictFunding.observedDeliveredRaw,'10000000');assert.equal(strictFunding.missingDeliveryExclusions,0);assert.equal(strictFunding.eligibleRecipients,0);assert.equal(strictFunding.transactionsSent,0);
 assert.equal(strictFunding.combinedAcquisitionReview,true);assert.equal(strictFunding.acquisitionReservationDigest,buyGuard.expectedDigest);
 assert.equal(strictFunding.retainedCombinedNativeCeilingLamports,'5828150');assert.equal(strictFunding.observedAcquisitionSurplusRaw,'87112777472');assert.equal(strictFunding.observationTokenCeiling,0);
 assert.equal(strictFunding.reservationCoverageStatus,'combined-acquisition-full-ceilings-retained');assert.equal(strictFunding.remainingAccountingLamports,'0');assert.equal(strictFunding.remainingObservedAcquiredRaw,'0');
 assert.deepEqual(await reviewStagedReservedAlignedFunding(strictInput,transfer),strictFunding);
 const progressGuard={...priorProgress,expectedCurrentDigest:completedProgress.witness.digest};
 const splitFundingInput={...strictInput,...finishedInput.paired,reservationReview:{...strictInput.reservationReview,expectedPair:guardedPair,reservation:splitReservation()},combinedProgressReview:progressGuard};
 const splitFunding=await reviewStagedReservedAlignedFunding(splitFundingInput,transfer);
 const storeGuard={directory:progressDir,expectedPlanDigest:fixedPlan,expectedCurrentDigest:completedProgress.witness.digest};
 const storedFundingInput={...splitFundingInput,combinedProgressReview:undefined,combinedProgressStore:storeGuard};
 const storedFunding=await reviewStagedReservedAlignedFunding(storedFundingInput,transfer);
 assert.equal(storedFunding.combinedProgressStoreVerified,true);assert.equal(storedFunding.combinedProgressDigest,completedProgress.witness.digest);assert.equal(storedFunding.observationTokenCeiling,0);assert(!JSON.stringify(storedFunding).includes(progressDir));
 await assert.rejects(reviewStagedReservedAlignedFunding({...storedFundingInput,combinedProgressStore:{...storeGuard,expectedCurrentDigest:progressOpening.witness.digest}},transfer),/Independent prior/);
 await assert.rejects(reviewStagedReservedAlignedFunding({...storedFundingInput,combinedProgressReview:progressGuard},transfer),/do not mix progress guard forms/);

 assert.equal(splitFunding.combinedProgressDigest,completedProgress.witness.digest);assert.equal(splitFunding.combinedProgressPlanDigest,fixedPlan);
 await assert.rejects(reviewStagedReservedAlignedFunding({...splitFundingInput,combinedProgressReview:{...progressGuard,expectedCurrentDigest:'0'.repeat(64)}},transfer),/current combined progress digest mismatch/);
 assert.deepEqual(splitFunding.combinedRewardCohort,finished.rewardCohort);assert.deepEqual(splitFunding.combinedLaunchReference,finished.launchReference);assert.equal(splitFunding.combinedSettlementWindowCount,2);assert.equal(splitFunding.combinedCompletedSettlementWindowCount,2);assert.equal(splitFunding.observationTokenCeiling,0);assert.equal(splitFunding.retainedCombinedNativeCeilingLamports,strictFunding.retainedCombinedNativeCeilingLamports);

 assert(!JSON.stringify(strictFunding).includes(recipient));assert(!JSON.stringify(strictFunding).includes(inventoryPath));
 await assert.rejects(reviewStagedReservedAlignedFunding({...strictInput,acquisitionReview:undefined},transfer),/Strict funding requires independent acquisition/);
 const badGuard={...strictInput.acquisitionReview,expectedDigest:'0'.repeat(64)};
 await assert.rejects(reviewStagedReservedAlignedFunding({...strictInput,acquisitionReview:badGuard},transfer),/Pinned zero-signature acquisition/);
 const alternateGuard={...strictInput.acquisitionReview,expectedPair:strictPair};
 await assert.rejects(reviewStagedReservedAlignedFunding({...strictInput,acquisitionReview:alternateGuard},transfer),/Strict funding requires independent acquisition/);
 const lessDelivery={...buyManifest,deliveryReserveLamports:'760874',reviewedNativeCeilingLamports:'1621749'};
 await assert.rejects(reviewStagedReservedAlignedFunding({...strictInput,acquisitionReview:{...strictInput.acquisitionReview,manifest:lessDelivery,expectedDigest:buybackReservationDigest(lessDelivery)}},transfer),/protected delivery reserve shortfall/);
 let candidateCalls=0;
 const noNewDelivery=await reviewStagedReservedFundedObservation({...storedFundingInput,limit:1,assumedFeePerWalletLamports:'6400',clock:()=>strictInput.asOf,call:()=>{candidateCalls++;throw Error('No recipient RPC while full ceilings retained')}},transfer);
 assert.equal(noNewDelivery.combinedProgressStoreVerified,true);assert.equal(noNewDelivery.combinedProgressDigest,completedProgress.witness.digest);assert.deepEqual(noNewDelivery.combinedRewardCohort,combined.rewardCohort);assert.deepEqual(noNewDelivery.combinedLaunchReference,combined.launchReference);assert.equal(noNewDelivery.combinedAcquisitionReview,true);assert.equal(noNewDelivery.retainedCombinedNativeCeilingLamports,'5828150');assert.equal(noNewDelivery.illustrativeWalletCeiling,0);assert.equal(noNewDelivery.readCalls,0);assert.equal(candidateCalls,0);
 assert.equal(noNewDelivery.reservationReleaseAuthorized,false);assert.equal(noNewDelivery.retryAuthorized,false);assert.equal(noNewDelivery.paymentAuthorized,false);
 await assert.rejects(reviewStagedReservedAlignedFunding({...strictInput,deliveryScope,deliveryPath},transfer),/signed-message mode mismatch/);
 const tamperDb=new DatabaseSync(strictDeliveryPath);try{tamperDb.prepare('UPDATE receipts SET raw_receipt_digest=?').run('0'.repeat(64))}finally{tamperDb.close()}
 const badPin=readDeliveryExclusions(strictDeliveryPath,strictDeliveryScope).revision;assert.notEqual(badPin,strictDeliveryPin);
 await assert.rejects(reviewStagedReservedAlignedFunding({...strictInput,reservationReview:{...strictInput.reservationReview,expectedDeliveryRevision:badPin}},transfer),/strict delivery digest mismatch/);
 const funded=await reviewStagedReservedPairedSequence(proposal,chain,sequenceDigest,candidateInput(),transfer);
 assert.equal(funded.observedClaimLamports,'7920000');assert.equal(funded.observedBuybackCount,1);assert.equal(funded.observedDeliveredRaw,'10000000');assert.equal(funded.importedCandidates,2);
 assert.equal(funded.locallyExcludedCandidates+funded.alreadyObservedDeliveredCandidates,1);assert.equal(funded.remainingResearchCandidates,1);assert.equal(funded.missingDeliveryExclusions,0);assert.equal(funded.observationTokenCeiling,0);
 assert.equal(funded.eligibleRecipients,0);assert.equal(funded.spendableLamports,'0');assert.equal(funded.transactionsSent,0);assert.equal(funded.transferVerified,true);assert(!JSON.stringify(funded).includes(recipient));
 assert.deepEqual(readFileSync(inventoryPath),stagedBytes);

});

// Actual historical signed anchor messages, synthetic closing RPC window:
// neither block membership nor completeness/current balances are authenticated.
test('fixed signed anchor transcript rehearses a no-new-receipt indexed generation',{skip:!process.env.HERD_PRIVATE_FIXED_EXPORT},async t=>{
 const {deriveFixedPairedOpening}=await import('./paired-opening-evidence.mjs');
 const {recordPairedValidation,pairedTranscriptDigest,derivePairedTranscriptCheckpoint,advancePairedTranscriptIndex,recordPairedContinuation,pairedTranscriptSequenceDigest,derivePairedSequenceCheckpoint,advancePairedSequenceIndex}=await import('./validate-live-pair.mjs');
 const bundle=JSON.parse(readFileSync(process.env.HERD_PRIVATE_FIXED_EXPORT,'utf8')), {txs}=inspectFixedBundle(bundle),p=deriveFixedPairedOpening(bundle,{requireSignedMessages:true});
 const legacy=deriveFixedPairedOpening(bundle);assert.equal(legacy.mixed.requireSignedMessages,undefined);
 assert.equal(p.mixed.requireSignedMessages,true);assert.equal(p.holder.requireSignedMessages,true);
 assert(p.anchorProofs.every(a=>/^[a-f0-9]{64}$/.test(a.signedMessageDigest)));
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
 const legacyEvidence=await recordPairedValidation(legacy,{call,clock:()=>time+1});
 assert.equal(legacyEvidence.summary.signedMessageReviewMode,undefined);
 for(const patch of [
  x=>delete x.holder.requireSignedMessages,
  x=>delete x.anchorProofs[0].signedMessageDigest
 ]){
  const altered=structuredClone(p);patch(altered);let calls=0;
  await assert.rejects(recordPairedValidation(altered,{call:async(...args)=>{calls++;return call(...args)},clock:()=>time+1}),/signed-message review mode mismatch|pinned anchor message digest/);
  assert.equal(calls,0);
 }
 const bad=structuredClone(p);bad.anchorProofs[0].signedMessageDigest='0'.repeat(64);
 await assert.rejects(recordPairedValidation(bad,{call,clock:()=>time+1}),/Pinned anchor signed message mismatch/);
 const evidence=await recordPairedValidation(p,{call,clock:()=>time+1});
 assert.equal(evidence.summary.status,'aligned-no-shared-receipts');
 assert.equal(evidence.summary.signedMessageVerifiedReceipts,p.anchorProofs.length);
 assert.equal(evidence.summary.signedMessageReviewMode,true);assert.equal(evidence.summary.signedMessagesMatched,0);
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
 assert.equal(next.summary.signedMessageReviewMode,true);assert.equal(next.summary.signedMessagesMatched,0);assert.equal(next.summary.signedMessageVerifiedReceipts,0);assert.equal(next.summary.finalityIndependentlyVerified,false);
 assert.equal(next.summary.observedTotals.grossClaimLamports,'0');
 windows.push(next);const sequencePin=pairedTranscriptSequenceDigest(windows),{checkpoint:nextCheckpoint}=await derivePairedSequenceCheckpoint(p,windows,sequencePin);
 const guard={expectedSequenceDigest:sequencePin,prior:checkpoint,next:nextCheckpoint};
 await advancePairedSequenceIndex(file,p,windows,guard);
 const view=checkpointBoundDevnetReaders(file,scope,nextCheckpoint);
 try{assert.equal(view.readAnalytics().slot,slot);assert.equal(view.readAnalytics().historyCounts.receipts,0);assert.equal(view.readAnalytics().completeHistoryVerified,false);assert.equal(view.readAnalytics().publicFeedEligible,false)}finally{view.close()}
 const after=readFileSync(file);
 assert.equal((await advancePairedSequenceIndex(file,p,windows,{...guard,prior:nextCheckpoint})).status,'replay');assert.deepEqual(readFileSync(file),after);
 // The same bounded chain can now feed the private reservation and staged
 // candidate reviewers without exporting the disposable mixed/holder paths.
 const {derivePairedSequenceObservationPin,reviewReservedPairedSequence,reviewStagedReservedPairedSequence}=await import('./validate-live-pair.mjs');
 const {reservedCampaignDigest}=await import('./reserved-campaign-review.mjs');
 const {initializeCandidateInventory,importCandidateInventory}=await import('./candidate-inventory.mjs');
 const {initializeDeliveryExclusions,readDeliveryExclusions}=await import('./delivery-exclusion-index.mjs');
 const {createHash}=await import('node:crypto');
 const {expectedPair}=await derivePairedSequenceObservationPin(p,windows,sequencePin);
 const {expectedPair:priorPair}=await derivePairedSequenceObservationPin(p,[evidence],prefix);
 assert.equal(expectedPair.watermark,slot);assert.notEqual(priorPair.mixedChecksum,expectedPair.mixedChecksum);
 const source=p.mixed.claimScopes[0].baseReceiver,scopeBase={network:'devnet',mode:'read-only',treasury:p.holder.treasury,mint:p.holder.mint,source};
 const descriptor={scope:scopeBase,campaignId:p.mixed.campaign,openingAt:p.holder.opening.asOf,opening:{rewardPrincipalLamports:'500000',rewardFeeLamports:'10000',airdropDeliveryLamports:'1000000',inventoryRaw:'10000000'},priorReceiptSignatures:[],priorDeliveredWallets:[],rounds:[]};
 const reservation={descriptor,expectedDigest:reservedCampaignDigest(descriptor),roundDirectories:[]};
 const paired=await reviewReservedPairedSequence(p,windows,sequencePin,{reservation,expectedPair});
 assert.equal(paired.pairedMatchedPaymentReceipts,0);assert.equal(paired.pairedWatermark,slot);assert.equal(paired.spendableLamports,'0');
 await assert.rejects(reviewReservedPairedSequence(p,windows,sequencePin,{reservation,expectedPair:priorPair}),/Independent paired checkpoint mismatch/);
 await assert.rejects(reviewReservedPairedSequence(p,windows,sequencePin,{reservation:{...reservation,expectedDigest:'0'.repeat(64)},expectedPair}),/descriptor pin mismatch/);
 const inventoryPath=join(root,'candidate.sqlite'),deliveryPath=join(root,'delivered.sqlite'),csvPath=join(root,'candidates.csv');
 const inventoryScope={network:'devnet',mode:'candidate-only',campaign:'private-fixture'};
 const deliveryScope={...scopeBase,campaign:p.mixed.campaign,payer:p.holder.treasury,requireSignedMessages:true};
 const wallet='1'.repeat(31)+'2';
 const header='priority_rank,wallet,inventory_cohort,evidenced_platforms,activity_as_reported,activity_hours_approx,activity_priority,profit_status,profit_window_days,volume_usd_approx,realized_pnl_usd_approx,profit_platform,source_rank,source_sort,source_displayed_trade_count,source,observed_date_Bali,ranking_score,eligibility_status,additional_evidence_json';
 const row=['1',wallet,'new candidate this collection','fomo','1h','1','within 24h','provider-reported positive realized PnL; not independently audited','7','20','1','fomo','1','realized','5','https://www.solanatracker.io/leaderboard/fomo','2026-12-21','1','candidate only; onchain payout eligibility, optout and delivery checks pending','[]'];
 writeFileSync(csvPath,header+'\n'+row.map(x=>'"'+x+'"').join(',')+'\n',{mode:0o600});
 initializeCandidateInventory(inventoryPath,inventoryScope);
 const imported=importCandidateInventory(inventoryPath,inventoryScope,{csvPath,revision:1});
 initializeDeliveryExclusions(deliveryPath,deliveryScope);
 const stagedBytes=readFileSync(inventoryPath),transfer={manifest:{sha256:createHash('sha256').update(stagedBytes).digest('hex'),bytes:stagedBytes.length,candidates:1},checkpoint:{csvPath,revision:1,expectedDigest:imported.digest,expectedExclusionRevision:0,expectedInitialCustodyWallets:[],expectedAdditionalExclusions:[]}};
 const expectedDeliveryRevision=readDeliveryExclusions(deliveryPath,deliveryScope).revision;
 const {derivePairedSequenceDeliveryWitness,advancePairedSequenceDeliveryExclusions}=await import('./validate-live-pair.mjs');
 const strictWitness=await derivePairedSequenceDeliveryWitness(p,windows,sequencePin);
 assert.equal(strictWitness.prior,expectedDeliveryRevision);assert.equal(strictWitness.next,expectedDeliveryRevision);
 assert.equal((await advancePairedSequenceDeliveryExclusions(deliveryPath,p,windows,{expectedSequenceDigest:sequencePin,prior:strictWitness.prior,next:strictWitness.next})).newReceipts,0);
 const input={network:'devnet',mode:'read-only',campaign:p.mixed.campaign,asOf:time+1,inventoryPath,inventoryScope,deliveryPath,deliveryScope,reviewedAcquisitionSignatures:[],reservationReview:{reservation,expectedPair,expectedDeliveryRevision}};
 const result=await reviewStagedReservedPairedSequence(p,windows,sequencePin,input,transfer);
 assert.equal(result.transferVerified,true);assert.equal(result.reservationCheckpointVerified,true);assert.equal(result.candidateCheckpointVerified,true);assert.equal(result.importedCandidates,1);assert.equal(result.remoteImported,false);
 assert.equal(result.observationTokenCeiling,0);assert.equal(result.remainingObservedAcquiredRaw,'0');assert.equal(result.remainingAccountingLamports,'0');assert.equal(result.retainedRewardBudgetLamports,'510000');
 assert.equal(result.eligibleRecipients,0);assert.equal(result.transactionsSent,0);assert.equal(result.rawReceiptSourceAuthenticated,false);
 assert(!JSON.stringify(result).includes(wallet));assert.deepEqual(await reviewStagedReservedPairedSequence(p,windows,sequencePin,input,transfer),result);
 await assert.rejects(reviewStagedReservedPairedSequence(p,windows,sequencePin,{...input,mixedDir:'/not-the-replayed-journal'},transfer),/Explicit unsigned/);
 await assert.rejects(reviewStagedReservedPairedSequence(p,windows,sequencePin,{...input,asOf:time+300001},transfer),/Stale aligned/);
 await assert.rejects(reviewStagedReservedPairedSequence(p,windows,sequencePin,{...input,reservationReview:{...input.reservationReview,expectedDeliveryRevision:'0'.repeat(64)}},transfer),/Delivery exclusion checkpoint mismatch/);
 await assert.rejects(reviewStagedReservedPairedSequence(p,windows,sequencePin,input,{...transfer,manifest:{...transfer.manifest,sha256:'0'.repeat(64)}}),/transfer receipt|snapshot/);
 const badChain=structuredClone(windows);badChain[1].summary.watermark++;
 await assert.rejects(reviewStagedReservedPairedSequence(p,badChain,pairedTranscriptSequenceDigest(badChain),input,transfer),/contradictory continuation evidence/);
 // An unresolved reservation must survive reconstruction and restart;
 // no delivery budget or inventory may become available from opening funds.
 const {reservedSettlementManifestDigest}=await import('./reserved-settlement-review.mjs');
 const {calculateReservedReviewCheckpoint,initializeReservedReviewJournal}=await import('./reserved-settlement-checkpoint.mjs');
 const manifest={scope:scopeBase,windowId:'pending-fixture',opening:descriptor.opening,priorReceiptSignatures:[],priorDeliveredWallets:[],reservations:[{id:'delivery',maxPacketBytes:439,expectation:{kind:'delivery',signature:TEST_RECEIPTS.find(x=>x[0]==='airdrop')[1],notBefore:expectedPair.asOf,expiresAt:expectedPair.asOf+15000,maxFeeLamports:'7000',maxRentLamports:'755000',recipients:[{wallet:TESTNET.holders[0],destination:'E1jSU6bDYRBmJ9XnyG8rjjXsHKNGWJJDqfVnba8sLfUF'}]}}]};
 const {verifyParsedSignedMessage}=await import('./signed-message-audit.mjs');
 const archivedDelivery=txs.get(manifest.reservations[0].expectation.signature),wire=verifyParsedSignedMessage(archivedDelivery);
 manifest.reservations[0].expectedMessageDigest=wire.messageDigest;manifest.reservations[0].maxPacketBytes=wire.packetBytes;
 const unsignedMessagesByRound=[[{reservationId:'delivery',envelope:{version:archivedDelivery.version,transaction:{signatures:['1'.repeat(64)],message:structuredClone(archivedDelivery.transaction.message)}}}]];
 const pendingDir=mkdtempSync(join(root,'pending-')),manifestDigest=reservedSettlementManifestDigest(manifest);
 const pendingCheckpoint=calculateReservedReviewCheckpoint({manifest,expectedDigest:manifestDigest,observations:[],observedAt:expectedPair.asOf,previousCheckpoint:null});
 initializeReservedReviewJournal(pendingDir,{manifest,expectedDigest:manifestDigest,observedAt:expectedPair.asOf,expectedOpeningCheckpoint:pendingCheckpoint});
 const pending={...descriptor,rounds:[{manifest,checkpoint:pendingCheckpoint}]},pendingReservation={descriptor:pending,expectedDigest:reservedCampaignDigest(pending),roundDirectories:[pendingDir],unsignedMessagesByRound};
 await assert.rejects(reviewStagedReservedPairedSequence(p,windows,sequencePin,{...input,reservationReview:{...input.reservationReview,reservation:{...pendingReservation,unsignedMessagesByRound:undefined}}},transfer),/Complete pinned unsigned envelopes/);
 const blocked=await reviewStagedReservedPairedSequence(p,windows,sequencePin,{...input,reservationReview:{...input.reservationReview,reservation:pendingReservation}},transfer);
 assert.equal(blocked.pairedUnsignedPacketCount,1);assert.equal(blocked.unresolvedReservationCount,1);
assert.equal(blocked.reservationCoverageStatus,'unresolved-reservations-retained');
 assert.equal(blocked.retainedDeliveryCeilingLamports,'762000');assert.equal(blocked.retainedInventoryCeilingRaw,'10000000');assert.equal(blocked.observationTokenCeiling,0);
 assert.equal(blocked.spendableTokenAmount,'0');assert.equal(blocked.transactionsSent,0);
 assert.deepEqual(readFileSync(inventoryPath),stagedBytes);
 assert.deepEqual(readFileSync(file),after);

});
