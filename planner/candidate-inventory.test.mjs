import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync,writeFileSync,statSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {TESTNET} from '../analytics.mjs';
import {canonicalWallet,parseCandidateInventory,initializeCandidateInventory,importCandidateInventory,readCandidateInventory,appendCandidateExclusions,readCandidatePage,readImportedCandidateObservationPage,previewImportedCandidateFixtures} from './candidate-inventory.mjs';
import {initializeDiscoveryIndex,ingestDiscoveryFixture} from './discovery-index.mjs';
import {initializeDeliveryExclusions,appendDeliveryFixtures,readDeliveryExclusions} from './delivery-exclusion-index.mjs';
const scope={network:'devnet',mode:'candidate-only',campaign:'fixture'};
const alphabet='123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';
const wallet=i=>{let n=(42n<<248n)+BigInt(i),s='';while(n){s=alphabet[Number(n%58n)]+s;n/=58n}return s};
const header='priority_rank,wallet,inventory_cohort,evidenced_platforms,activity_as_reported,activity_hours_approx,activity_priority,profit_status,profit_window_days,volume_usd_approx,realized_pnl_usd_approx,profit_platform,source_rank,source_sort,source_displayed_trade_count,source,observed_date_Bali,ranking_score,eligibility_status,additional_evidence_json';
const row=(w,i)=>[i+1,w,'new candidate this collection','fomo','1h','1','within 24h','provider-reported positive realized PnL; not independently audited','7','20','1','fomo','1','realized','5','https://www.solanatracker.io/leaderboard/fomo','2026-12-21','1','candidate only; onchain payout eligibility, optout and delivery checks pending','[]'];
const csv=(wallets,edit)=>Buffer.from(header+'\r\n'+wallets.map((w,i)=>{const r=row(w,i);edit?.(r,i);return r.map(x=>'"'+String(x).replaceAll('"','""')+'"').join(',')}).join('\r\n')+'\r\n');
const setup=t=>{const dir=mkdtempSync(join(tmpdir(),'herd-candidates-'));t.after(()=>rmSync(dir,{recursive:true,force:true}));const path=join(dir,'private.sqlite'),csvPath=join(dir,'checkpoint.csv');initializeCandidateInventory(path,scope);const put=(wallets,revision,edit)=>{writeFileSync(csvPath,csv(wallets,edit));return importCandidateInventory(path,scope,{csvPath,revision})};return {dir,path,put}};
test('strict canonical wallet decoding, candidate-only CSV and duplicate validation',()=>{
 assert(canonicalWallet(wallet(1)));assert(canonicalWallet('1'.repeat(32)));assert(!canonicalWallet('1'.repeat(33)));assert(!canonicalWallet('z'.repeat(44)));assert(!canonicalWallet('0'.repeat(32)));
 assert.equal(parseCandidateInventory(csv([wallet(1)])).rows.length,1);
 for(const edit of [r=>r[0]=2,r=>r[1]='1'.repeat(33),r=>r[18]='eligible',r=>r[15]='https://example.com',r=>r[19]='[{}]',r=>r[16]='2026-02-30'])assert.throws(()=>parseCandidateInventory(csv([wallet(1)],edit)));
 assert.throws(()=>parseCandidateInventory(csv([wallet(1),wallet(1)])),/duplicate/);
});
test('atomic revision replay, privacy, stale page, refreshed rank, retired wallets, exclusions persist on reopen',t=>{
 const {path,put}=setup(t),[a,b,c]=[1,2,3].map(wallet);
 let x=put([a,b,c,TESTNET.treasury],1);assert.equal(x.pendingCandidates,3);assert.equal(x.excluded,1);assert.equal(statSync(path).mode&0o777,0o600);
 const old=readCandidatePage(path,scope,{limit:1});assert.equal(old.rows[0].wallet,a);
 assert.equal(put([a,b,c,TESTNET.treasury],1).inserted,0);
 assert.throws(()=>put([a,c],1),/Conflicting/);
 appendCandidateExclusions(path,scope,[{wallet:b,reason:'optout'},{wallet:c,reason:'reserved'}]);
 assert.throws(()=>readCandidatePage(path,scope,{afterRank:old.nextRank,revision:old.revision,exclusionRevision:old.exclusionRevision}),/Stale/);
 x=put([c,b,wallet(4),TESTNET.treasury],2);assert.equal(x.pendingCandidates,1);
 assert.equal(readCandidatePage(path,scope).rows[0].rank,3);
 assert.equal(readCandidatePage(path,scope).rows[0].wallet,wallet(4));
 assert.throws(()=>put([a],1),/regressed/);assert.throws(()=>put([a,a],3),/duplicate/);
 assert.equal(readCandidateInventory(path,scope).revision,2);
 assert.throws(()=>readCandidateInventory(path,{...scope,network:'mainnet'}),/Devnet/);
 assert.throws(()=>readCandidateInventory(path,{...scope,campaign:'other'}),/scope mismatch/);
 assert.equal(readCandidateInventory(path,scope).eligibleRecipients,0);
});
test('40,497 distinct synthetic research wallets, bounded pagination, bulk replay and restart',t=>{
 const {path,put}=setup(t),wallets=Array.from({length:40497},(_,i)=>wallet(i));
 const x=put(wallets,1);assert.equal(x.candidates,40497);assert.equal(x.eligibleRecipients,0);
 assert.equal(put(wallets,1).inserted,0);
 let afterRank=0,seen=new Set(),next;
 do{const p=readCandidatePage(path,scope,{limit:5000,afterRank,revision:x.revision,exclusionRevision:x.exclusionRevision});assert(p.rows.length<=5000);for(const r of p.rows){assert(!seen.has(r.wallet));seen.add(r.wallet)}next=p.nextRank;afterRank=next??0}while(next!==null);
 assert.equal(seen.size,40497);assert.equal(readCandidateInventory(path,scope).transactionsSent,0);
});
const TOKEN='TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA';
function delivered(w){
 const signature='fixture-drop',slot=2,time=2000;
 const keys=['treasury','source','mint',w,'dest',TOKEN];
 const token=(index,owner,amount)=>({accountIndex:index,owner,mint:'mint',programId:TOKEN,uiTokenAmount:{decimals:6,amount:String(amount)}});
 return {signature,slot,time,finalized:true,tx:{slot,blockTime:2,transaction:{signatures:[signature],message:{accountKeys:keys.map((pubkey,i)=>({pubkey,signer:i===0,writable:[0,1,4].includes(i)})),instructions:[{programId:TOKEN,parsed:{type:'transferChecked',info:{source:'source',destination:'dest',authority:'treasury',mint:'mint',tokenAmount:{decimals:6,amount:'10000000'}}}}]}},meta:{err:null,fee:5000,innerInstructions:[],preBalances:[100000,754475,1,0,754475,1],postBalances:[95000,754475,1,0,754475,1],preTokenBalances:[token(1,'treasury',20000000),token(4,w,0)],postTokenBalances:[token(1,'treasury',10000000),token(4,w,10000000)]}}};
}
test('unsigned fixture preview intersects finalized trade and delivery journals, reserves SOL, rejects stale state',async t=>{
 const {dir,path,put}=setup(t),wallets=Array.from({length:9},(_,i)=>wallet(i));
 put(wallets,1);const asOf=120*86400000,discoveryPath=join(dir,'discovery.sqlite'),deliveryPath=join(dir,'delivery.sqlite'),discoveryScope={network:'devnet',mode:'fixture-only',sources:[{id:'a',watermark:0}]},deliveryScope={network:'devnet',mode:'fixture-only',campaign:'fixture',mint:'mint',treasury:'treasury',payer:'treasury',source:'source'};
 initializeDiscoveryIndex(discoveryPath,discoveryScope);initializeDeliveryExclusions(deliveryPath,deliveryScope);
 ingestDiscoveryFixture(discoveryPath,discoveryScope,'a',{priorWatermark:0,proposedWatermark:1,asOf,observations:wallets.slice(0,8).map((w,i)=>({wallet:w,signature:'fixture-'+i,slot:1,time:asOf,order:i}))});
 assert.equal(appendDeliveryFixtures(deliveryPath,deliveryScope,[delivered(wallets[0])]).newReceipts,1);
 assert.equal(appendDeliveryFixtures(deliveryPath,deliveryScope,[delivered(wallets[0])]).replays,1);
 appendCandidateExclusions(path,scope,[{wallet:wallets[1],reason:'optout'}]);
 const screening=new Map(wallets.map(w=>[w,{screening:'clear',alreadyHolds:false,observedAt:asOf,balanceLamports:1000n}]));screening.get(wallets[7]).observedAt=asOf-300001;
 const opts={discoveryPath,discoveryScope,deliveryPath,deliveryScope,asOf,limit:5000,excludedWallets:[],screening,minBalanceLamports:1n,availableRaw:10000000n,walletLamports:1000n,estimateReserve:(p,buy)=>100n*BigInt(p.length)+(buy?30n:0n),quoteExactOut:outRaw=>({outRaw,maxInLamports:outRaw/100000n})};
 const p=await previewImportedCandidateFixtures(path,scope,opts);assert.deepEqual(p.recipients,wallets.slice(2,7));assert.equal(p.deficit,40000000n);assert.equal(p.remainingLamports,70n);assert.equal(p.eligibleRecipients,0);assert.equal(p.transactionsSent,0);
 assert.equal(readDeliveryExclusions(deliveryPath,deliveryScope).receiptCount,1);
 await assert.rejects(()=>previewImportedCandidateFixtures(path,scope,{...opts,estimateReserve:async p=>{appendCandidateExclusions(path,scope,[{wallet:wallets[2],reason:'blocked'}]);return 100n*BigInt(p.length)}}),/state changed/);
 assert.equal(readCandidateInventory(path,scope).eligibleRecipients,0);
});

test('40,497 candidate intersection pages reopen without duplicates and invalidate on rank, opt-out, discovery and delivery changes',t=>{
 const {dir,path,put}=setup(t),wallets=Array.from({length:40497},(_,i)=>wallet(i));
 put(wallets,1);
 const asOf=120*86400000,discoveryPath=join(dir,'scale-discovery.sqlite'),deliveryPath=join(dir,'scale-delivery.sqlite'),discoveryScope={network:'devnet',mode:'fixture-only',sources:[{id:'a',watermark:0}]},deliveryScope={network:'devnet',mode:'fixture-only',campaign:'fixture',mint:'mint',treasury:'treasury',payer:'treasury',source:'source'};
 initializeDiscoveryIndex(discoveryPath,discoveryScope);initializeDeliveryExclusions(deliveryPath,deliveryScope);
 for(let i=0;i<9;i++){
  const observations=wallets.slice(i*5000,(i+1)*5000).map((w,j)=>({wallet:w,signature:'scale-'+i+'-'+j,slot:i+1,time:asOf,order:j}));
  assert.equal(ingestDiscoveryFixture(discoveryPath,discoveryScope,'a',{priorWatermark:i,proposedWatermark:i+1,asOf,observations}).inserted,observations.length);
 }
 const opts={discoveryPath,discoveryScope,deliveryPath,deliveryScope,asOf,limit:5000,excludedWallets:[wallets[0]]};
 const read=(cursor=null)=>readImportedCandidateObservationPage(path,scope,{...opts,cursor});
 const first=read(),seen=new Set();let page=first;
 assert.equal(first.matchedTotal,40496);assert.equal(first.wallets[0],wallets[1]);
 do{
  assert(page.wallets.length<=5000);assert.equal(page.offset,seen.size);for(const w of page.wallets){assert(!seen.has(w));seen.add(w)}
  if(!page.nextCursor)break;
  const cursor=structuredClone(page.nextCursor);page=read(cursor);assert.deepEqual(read(cursor),page)
 }while(true);
 assert.equal(seen.size,40496);
 for(const cursor of [{...first.nextCursor,offset:100},{...first.nextCursor,previousRank:9},{...first.nextCursor,generation:'0'.repeat(64)}])assert.throws(()=>read(cursor),/cursor/);
 assert.throws(()=>readImportedCandidateObservationPage(path,scope,{...opts,limit:4,cursor:first.nextCursor}),/cursor/);
 appendCandidateExclusions(path,scope,[{wallet:wallets[5001],reason:'optout'}]);assert.throws(()=>read(first.nextCursor),/cursor/);assert.equal(read().matchedTotal,40495);
 const beforeDelivery=read();appendDeliveryFixtures(deliveryPath,deliveryScope,[delivered(wallets[5002])]);assert.throws(()=>read(beforeDelivery.nextCursor),/cursor/);
 const beforeDiscovery=read();ingestDiscoveryFixture(discoveryPath,discoveryScope,'a',{priorWatermark:9,proposedWatermark:10,asOf,observations:[]});assert.throws(()=>read(beforeDiscovery.nextCursor),/cursor/);
 const beforeRank=read();put(wallets.slice().reverse(),2);assert.throws(()=>read(beforeRank.nextCursor),/cursor/);
 assert.equal(read().wallets[0],wallets.at(-1));assert.equal(read().transactionsSent,0);assert.equal(read().eligibleRecipients,0);
});

test('historical actual buyback and delivery receipt bind candidate budget review without crediting opening custody', {skip:!process.env.HERD_PRIVATE_FIXED_EXPORT},async t=>{
 const {readFileSync}=await import('node:fs');
 const {reviewFixedImportedFunding}=await import('./candidate-funding-review.mjs');
 const {readFixedDeliveryObservation}=await import('./buyback-delivery-evidence.mjs');
 const {importFixedDeliveryHistory}=await import('./delivery-exclusion-index.mjs');
 const {dir,path,put}=setup(t);
 put([wallet(100),wallet(101),TESTNET.holders[0]],1);
 const bundle=JSON.parse(readFileSync(process.env.HERD_PRIVATE_FIXED_EXPORT,'utf8')),deliveryScope=readFixedDeliveryObservation(bundle,'analytics').scope,deliveryPath=join(dir,'delivery.sqlite');
 initializeDeliveryExclusions(deliveryPath,deliveryScope);
 const input={network:'devnet',mode:'read-only',inventoryPath:path,inventoryScope:scope,deliveryPath,deliveryScope};
 const missing=reviewFixedImportedFunding(input,bundle);
 assert.equal(missing.missingDeliveryExclusions,1);assert.equal(missing.observationTokenCeiling,0);
 assert.equal(importFixedDeliveryHistory(deliveryPath,deliveryScope,bundle,'analytics').newReceipts,1);
 const r=reviewFixedImportedFunding(input,bundle);
 assert.equal(r.observedBuybackCount,1);assert.equal(r.observedBuybackRaw,'87122777472');assert.equal(r.observedDeliveredRaw,'10000000');assert.equal(r.remainingObservedAcquiredRaw,'87112777472');
 assert.equal(r.observedClaimLamports,'27828931');assert.equal(r.observedOneWalletHistoricalDeliveryCostLamports,'760875');assert.equal(r.missingDeliveryExclusions,0);
 assert.equal(r.importedCandidates,3);assert.equal(r.locallyExcludedCandidates,1);assert.equal(r.observationTokenCeiling,2);assert.equal(r.illustrativeWalletCeilingAtHistoricalCost,2);
 assert.equal(r.spendableLamports,'0');assert.equal(r.spendableTokenAmount,'0');assert.equal(r.eligibleRecipients,0);assert.equal(r.transactionsSent,0);
 assert.equal(importFixedDeliveryHistory(deliveryPath,deliveryScope,bundle,'analytics').replays,1);
 assert.deepEqual(reviewFixedImportedFunding(input,bundle),r);
 assert.throws(()=>reviewFixedImportedFunding({...input,deliveryScope:{...deliveryScope,mint:TESTNET.dbc}},bundle),/scope mismatch/);
 assert.throws(()=>reviewFixedImportedFunding({...input,network:'mainnet-beta'},bundle),/Devnet|devnet/);
 assert.throws(()=>reviewFixedImportedFunding(input,{...bundle,receipts:bundle.receipts.slice(1)}));
});
