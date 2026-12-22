import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,rm,readFile,writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createHash} from 'node:crypto';
import {TESTNET} from '../analytics.mjs';
import {FIXED_CUSTODY_SIGNATURE,inspectFixedCustodyProof} from './fixed-custody-proof.mjs';
import {fixedSelfPaidClaimScopes} from './fixed-self-paid-claims.mjs';
import {initializeMixedCursor,readMixedCursor} from './mixed-cursor-journal.mjs';
import {initializeHolderCursor} from './holder-cursor-journal.mjs';
import {refreshAlignedObservations,readAlignedObservations} from './aligned-observation-review.mjs';
const TOKEN='TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA',SYSTEM='11111111111111111111111111111111',SOURCE='FdAch9AJ35ZkJ1EWRJxiwT5rJ6BpXSV6gp1HFLMeCneQ';
const S={network:'devnet',mode:'read-only',mint:TESTNET.mint,treasury:TESTNET.treasury};
const proof=()=>({signature:FIXED_CUSTODY_SIGNATURE,status:'unclassified',addresses:[TESTNET.treasury],slot:101,time:101000,order:0,tx:{slot:101,blockTime:101,transaction:{signatures:[FIXED_CUSTODY_SIGNATURE],message:{accountKeys:[{pubkey:SOURCE,signer:true,writable:true},{pubkey:TESTNET.treasury,signer:false,writable:true},{pubkey:SYSTEM,signer:false,writable:false}],instructions:[{programId:SYSTEM,parsed:{type:'transfer',info:{source:SOURCE,destination:TESTNET.treasury,lamports:1000}}}]}},meta:{err:null,fee:5000,preBalances:[10000,200000,1],postBalances:[4000,201000,1],preTokenBalances:[],postTokenBalances:[],innerInstructions:[]}}});
test('fixed external proof requires exact receipt, devnet scope, flags, native deltas and sole treasury index',()=>{
 const r=inspectFixedCustodyProof(proof(),S);
 assert.equal(r.observedExternalCreditLamports,'1000');assert.equal(r.treasuryFeeLamports,'0');assert.equal(r.transactionFeeLamports,'5000');assert.equal(r.spendableLamports,'0');assert.equal(r.rawReceiptSourceAuthenticated,false);assert.equal(Object.hasOwn(r,'observedFeeLamports'),false);
 for(const change of [
  x=>x.signature='S'.repeat(64),x=>x.addresses.push(SOURCE),x=>x.status='failed',x=>x.tx.slot++,x=>x.order=-1,x=>x.time++,x=>x.tx.transaction.signatures.push('S'.repeat(64)),x=>x.tx.meta.err={},
  x=>x.tx.transaction.message.accountKeys[0].signer=false,x=>x.tx.transaction.message.accountKeys[2].writable=true,x=>x.tx.transaction.message.instructions.push({}),x=>x.tx.transaction.message.instructions[0].parsed.info.lamports=1001,
  x=>x.tx.transaction.message.instructions[0].parsed.info.source=TESTNET.treasury,x=>x.tx.meta.fee=5001,x=>x.tx.meta.postBalances[0]++,x=>x.tx.meta.postBalances[1]++,x=>x.tx.meta.postBalances[2]++,
  x=>x.tx.meta.preTokenBalances.push({}),x=>delete x.tx.meta.postTokenBalances,x=>x.tx.meta.innerInstructions.push({instructions:[{}]}),x=>x.tx.meta.loadedAddresses={writable:[SOURCE],readonly:[]}
 ]){const p=proof();change(p);assert.throws(()=>inspectFixedCustodyProof(p,S))}
 for(const s of [{...S,network:'mainnet-beta'},{...S,mode:'write'},{...S,treasury:SOURCE},{...S,mint:SOURCE}])assert.throws(()=>inspectFixedCustodyProof(proof(),s));
});

test('paired journals observe fixed external proof, preserve zero fees/eligibility, reject altered evidence and replay once',async t=>{
 const root=await mkdtemp(join(tmpdir(),'herd-fixed-custody-'));t.after(()=>rm(root,{recursive:true,force:true}));
 const scopes=fixedSelfPaidClaimScopes(),[dbc,damm]=scopes;
 const config={network:'devnet',mode:'read-only',campaign:'synthetic-fixed-custody'},limits={pageSize:2,maxPages:4,maxReceipts:10};
 const account='V'.repeat(32),holder=TESTNET.holders[0],supplyAtomic='100000000',opening=[
  {account:dbc.baseReceiver,owner:TESTNET.treasury,atomicAmount:'20000000'},
  {account:dbc.baseVault,owner:'FhVo3mqL8PW5pH5U2CN4XE33DokiyZnUwuGpH2hmHLuM',atomicAmount:'30000000'},
  {account:damm.baseVault,owner:'HLnpSz9h2S4hiLQ43rnSD9XkcUThA7B8hQMKmDaiTLcC',atomicAmount:'40000000'},
  {account,owner:holder,atomicAmount:'10000000'}
 ];
 const addresses=[dbc.pool,dbc.baseVault,dbc.quoteVault,damm.pool,damm.baseVault,damm.quoteVault,dbc.treasury,damm.position,damm.positionNft,dbc.baseReceiver],old='T'.repeat(64);
 const anchor=address=>({address,signature:old,slot:100});
 const mixedDir=join(root,'mixed'),holderDir=join(root,'holder'),cfg={...config,mixedDir,holderDir};
 await initializeMixedCursor(mixedDir,{...config,claimScopes:scopes,opening:{slot:100,treasuryLamports:'200000',inventoryRaw:'20000000'},anchors:addresses.map(anchor),supplyAtomic,limits});
 await initializeHolderCursor(holderDir,{...config,mint:TESTNET.mint,treasury:TESTNET.treasury,trackedOwners:[holder],buyScopes:scopes.map(s=>({...s,decimals:6})),opening:{slot:100,asOf:100000,accounts:opening},anchors:[TESTNET.mint,...opening.map(a=>a.account)].map(anchor),supplyAtomic,limits});
 const journal=join(mixedDir,'mixed-settlement-readonly.json'),before=await readFile(journal,'utf8');
 function rpc({mutation,closing=201000,omitted=false}={}){
  const r=proof();if(mutation)mutation(r);
  const calls=[];
  return {calls,call:async(method,params)=>{
   calls.push(method);
   if(method==='getGenesisHash')return TESTNET.genesis;
   if(method==='getSlot')return 101;
   if(method==='getMultipleAccounts')return {context:{slot:101},value:params[0].map(k=>{
    if(k===TESTNET.treasury)return {owner:SYSTEM,executable:false,lamports:closing,data:['','base64'],space:0};
    if(k===TESTNET.mint)return {owner:TOKEN,executable:false,data:{parsed:{type:'mint',info:{isInitialized:true,decimals:6,supply:supplyAtomic,mintAuthority:null,freezeAuthority:null}}}};
    const a=opening.find(x=>x.account===k);assert(a);return {owner:TOKEN,executable:false,data:{parsed:{type:'account',info:{state:'initialized',owner:a.owner,mint:TESTNET.mint,tokenAmount:{decimals:6,amount:a.atomicAmount}}}}};
   })};
   if(method==='getSignaturesForAddress'){const [address,options]=params;const rows=[...(address===TESTNET.treasury&&!omitted?[{signature:r.signature,slot:101,err:r.tx.meta.err,confirmationStatus:'finalized'}]:[]),{signature:old,slot:100,err:null,confirmationStatus:'finalized'}];return rows.slice(options.before?rows.findIndex(x=>x.signature===options.before)+1:0)}
   if(method==='getTransaction'){assert.equal(params[0],r.signature);return r.tx}
   if(method==='getBlock'){assert.equal(params[0],101);return {blockTime:101,signatures:[r.signature]}}
   throw Error('Unexpected RPC method');
  }};
 }
 const run=(r,expectedSettlements=[])=>refreshAlignedObservations({...cfg,expectedSettlements,call:r.call});
 for(const bad of [rpc({closing:201001}),rpc({omitted:true}),rpc({mutation:x=>x.tx.meta.postBalances[0]++}),rpc({mutation:x=>{x.signature='S'.repeat(64);x.tx.transaction.signatures[0]=x.signature}})]){
  const v=await run(bad);assert.equal(v.status,'blocked-paired-observation');assert.equal(v.transactionsSent,0);assert.equal(await readFile(journal,'utf8'),before);
 }
 const asReward={signature:FIXED_CUSTODY_SIGNATURE,kind:'reward',notBefore:100000,expiresAt:102000,maxFeeLamports:'6000',payments:[{wallet:holder,lamports:'1000'}]};
 assert.equal((await run(rpc(),[asReward])).status,'blocked-paired-observation');assert.equal(await readFile(journal,'utf8'),before);
 const good=rpc(),result=await run(good);
 assert.equal(result.status,'aligned-no-shared-receipts');assert.equal(result.mixedReceipts,1);assert.equal(result.holderReceipts,0);assert.equal(result.observedTreasuryLamports,'201000');assert.equal(result.observedInventoryAtomic,'20000000');assert.equal(result.observedTotals.externalCustodyCreditLamports,'1000');
 for(const k of ['grossClaimLamports','claimNetworkFeesLamports','rewardPaidLamports','rewardNetworkFeesLamports','deliveredAtomic','buyReceipts'])assert.equal(result.observedTotals[k],'0');
 assert.equal(result.eligibleRecipients,0);assert.equal(result.spendableLamports,'0');assert.equal(result.transactionsSent,0);assert.equal(result.rawReceiptSourceAuthenticated,false);
 assert.equal(good.calls.filter(x=>x==='getTransaction').length,1);
 assert.deepEqual(await readAlignedObservations(cfg),result);
 // End-to-end paired reservation readback on the custody-only fixture.
 // These pins are retained by the fixture harness, not a genuine witness.
 const {readAlignedObservationEvidence}=await import('./aligned-observation-review.mjs');
 const {reviewReservedPairedObservations}=await import('./reserved-paired-review.mjs');
 const {reservedCampaignDigest}=await import('./reserved-campaign-review.mjs');
 const pair=await readAlignedObservationEvidence(cfg);
 const descriptor={scope:{...S,source:dbc.baseReceiver},campaignId:cfg.campaign,openingAt:100000,opening:{rewardPrincipalLamports:'0',rewardFeeLamports:'0',airdropDeliveryLamports:'0',inventoryRaw:'0'},priorReceiptSignatures:[],priorDeliveredWallets:[],rounds:[]};
 const reservation={descriptor,expectedDigest:reservedCampaignDigest(descriptor),roundDirectories:[]};
 const expectedPair={mixedChecksum:pair.mixed.checksum,holderChecksum:pair.holder.checksum,watermark:pair.report.watermark,asOf:pair.report.asOf};
 const pairedInput={reservation,paired:cfg,expectedPair};
 const joined=await reviewReservedPairedObservations(pairedInput);
 assert.equal(joined.pairedMatchedPaymentReceipts,0);assert.equal(joined.spendableLamports,'0');assert.equal(joined.eligibleRecipients,0);assert.equal(joined.transactionsSent,0);assert.equal(joined.rawReceiptSourceAuthenticated,false);
 for(const k of ['mixedChecksum','holderChecksum'])await assert.rejects(reviewReservedPairedObservations({...pairedInput,expectedPair:{...expectedPair,[k]:'0'.repeat(64)}}),/checkpoint mismatch/);
 await assert.rejects(reviewReservedPairedObservations({...pairedInput,expectedPair:{...expectedPair,watermark:100}}),/checkpoint mismatch/);
 await assert.rejects(reviewReservedPairedObservations({...pairedInput,paired:{...cfg,campaign:'another'}}),/campaign mismatch/);
 const late={...descriptor,openingAt:102000};
 await assert.rejects(reviewReservedPairedObservations({...pairedInput,reservation:{...reservation,descriptor:late,expectedDigest:reservedCampaignDigest(late)}}),/cover reservation/);

 const {initializeDevnetReadModel,readDevnetReadModel}=await import('./continuous-devnet-read-model.mjs');
 const readDir=join(root,'private-model');await initializeDevnetReadModel(readDir,cfg);
 const view=(await readDevnetReadModel(readDir,cfg)).readAnalytics();
 assert.equal(view.treasury.observedExternalCreditLamports,'1000');assert.equal(view.treasury.observedClaimedLamports,'0');
 assert.equal(view.historyCounts.receipts,0);assert.equal(view.historyCounts.ledger,0);assert.equal(view.historyCounts.custodyCredits,1);
 assert.equal(view.transactionsSent,0);assert.equal(view.treasury.claimedLamports,null);
 // Connect the actual validated journal readback to a private candidate import.
 // The only synthetic receipt is external funding; it must create no buying budget.
 const {initializeCandidateInventory,importCandidateInventory}=await import('./candidate-inventory.mjs');
 const {initializeDeliveryExclusions}=await import('./delivery-exclusion-index.mjs');
 const {reviewAlignedCandidateFunding}=await import('./candidate-funding-review.mjs');
 const inventoryPath=join(root,'candidates.sqlite'),csvPath=join(root,'candidates.csv'),deliveryPath=join(root,'delivery.sqlite');
 const inventoryScope={network:'devnet',mode:'candidate-only',campaign:'fixture'},deliveryScope={network:'devnet',mode:'read-only',campaign:'fixture',mint:TESTNET.mint,treasury:TESTNET.treasury,payer:TESTNET.treasury,source:dbc.baseReceiver};
 const header='priority_rank,wallet,inventory_cohort,evidenced_platforms,activity_as_reported,activity_hours_approx,activity_priority,profit_status,profit_window_days,volume_usd_approx,realized_pnl_usd_approx,profit_platform,source_rank,source_sort,source_displayed_trade_count,source,observed_date_Bali,ranking_score,eligibility_status,additional_evidence_json';
 const candidate=['1','1'.repeat(31)+'2','new candidate this collection','fomo','1h','1','within 24h','provider-reported positive realized PnL; not independently audited','7','20','1','fomo','1','realized','5','https://www.solanatracker.io/leaderboard/fomo','2026-12-21','1','candidate only; onchain payout eligibility, optout and delivery checks pending','[]'];
 await writeFile(csvPath,header+'\n'+candidate.map(x=>'"'+x.replaceAll('"','""')+'"').join(',')+'\n',{mode:0o600});
 initializeCandidateInventory(inventoryPath,inventoryScope);
 const imported=importCandidateInventory(inventoryPath,inventoryScope,{csvPath,revision:1});initializeDeliveryExclusions(deliveryPath,deliveryScope);
 const candidateCheckpoint={csvPath,revision:1,expectedDigest:imported.digest,expectedExclusionRevision:0,expectedInitialCustodyWallets:[],expectedAdditionalExclusions:[]};
 const reviewInput={...cfg,asOf:101000,inventoryScope,inventoryPath,candidateCheckpoint,deliveryScope,deliveryPath,reviewedAcquisitionSignatures:[]};
 const funding=await reviewAlignedCandidateFunding(reviewInput);
 assert.equal(funding.importedCandidates,1);assert.equal(funding.remainingAccountingLamports,'0');assert.equal(funding.remainingObservedAcquiredRaw,'0');assert.equal(funding.observationTokenCeiling,0);assert.equal(funding.eligibleRecipients,0);assert.equal(funding.transactionsSent,0);
 const {reviewFundedCandidateObservation}=await import('./candidate-delivery-review.mjs');
 const noCoverage=await reviewFundedCandidateObservation({...reviewInput,limit:100,assumedFeePerWalletLamports:'5000',clock:()=>101000,call:()=>{throw Error('No RPC expected for external-only custody')}});
 assert.equal(noCoverage.status,'no-observed-acquisition-coverage');assert.equal(noCoverage.rpcObservationMade,false);assert.equal(noCoverage.illustrativeWalletCeiling,0);assert.equal(noCoverage.transactionsSent,0);

 await assert.rejects(reviewAlignedCandidateFunding({...reviewInput,asOf:401001}),/Stale/);
 await assert.rejects(reviewAlignedCandidateFunding({...reviewInput,reviewedAcquisitionSignatures:['unreviewed']}),/Unreviewed/);
 await assert.rejects(reviewAlignedCandidateFunding({...reviewInput,deliveryScope:{...deliveryScope,mint:TESTNET.dbc}}),/scope mismatch/);


 const after=await readFile(journal,'utf8'),again=rpc();assert.deepEqual(await run(again),result);assert.equal(again.calls.includes('getTransaction'),false);assert.equal(await readFile(journal,'utf8'),after);
 // A rehashed forged record still fails its normalized accounting checks.
 const state=JSON.parse(after),rec=state.records[0];rec.observations[0].observedExternalCreditLamports='1001';
 const canon=x=>Array.isArray(x)?x.map(canon):x&&typeof x==='object'?Object.fromEntries(Object.keys(x).sort().map(k=>[k,canon(x[k])])):x;
 const {checksum,...body}=rec;rec.checksum=createHash('sha256').update(JSON.stringify(canon(body))).digest('hex');
 await writeFile(journal,JSON.stringify(state));await assert.rejects(readMixedCursor(mixedDir,config),/Fixed custody observation accounting mismatch/);
});
