import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync,writeFileSync,statSync,readFileSync,chmodSync,copyFileSync} from 'node:fs';
import {DatabaseSync} from 'node:sqlite';
import {createHash} from 'node:crypto';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {TESTNET} from '../analytics.mjs';
import {canonicalWallet,parseCandidateInventory,initializeCandidateInventory,importCandidateInventory,auditCandidateInventory,readAuditedCandidateQueue,readCandidateInventory,appendCandidateExclusions,readCandidatePage,readImportedCandidateObservationPage,previewImportedCandidateFixtures} from './candidate-inventory.mjs';
import {readStagedCandidateQueue} from '../ops/staged-candidate-bridge.mjs';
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
test('attributed 24h board candidates require matched provider evidence, never an individual last-trade assertion',t=>{
 const {dir,path,put}=setup(t),[a,b]=[wallet(871),wallet(872)];
 const old=put([a],1),source='https://thrive.fi/leaderboards/photon',platform='photon; provider fee attribution',activity='at least five swaps in 24h board updated Dec 21 13:46 UTC; individual last trade time unknown';
 const e={source,observed_date_Bali:'2026-12-21',board_updated_utc:'2026-12-21T13:46:00Z',activity_as_reported:activity,activity_hours_approx:25,platform,source_displayed_platform:'photon',period_days:1,selected_period_days:1,metric_window_verified:true,source_sort:'realized',source_displayed_trade_count:'12',source_rank:1,coverage_caveat:'provider-declared board; coverage and PnL not independently audited'};
 const edit=(row,i,override={},rowOverride={})=>{if(i===0){Object.assign(row,{3:platform,4:activity,5:25,6:'within 7d',7:'provider-reported not independently audited',8:1,11:platform,14:'12',15:source,19:JSON.stringify([{...e,...override}])},rowOverride)}};
 for(const override of [{period_days:7},{selected_period_days:7},{source_displayed_trade_count:'4'},{source_displayed_platform:'bloom'},{source:'https://thrive.fi/leaderboards/bloom'},{board_updated_utc:'2026-12-22T13:46:00Z'},{board_updated_utc:'2026-12-21T13:47:00Z'},{metric_window_verified:false},{activity_hours_approx:1},{coverage_caveat:'verified profit'}]){
  assert.throws(()=>put([b,a],2,(r,i)=>edit(r,i,override)),/evidence/);
  assert.equal(readCandidateInventory(path,scope).digest,old.digest);
 }
 for(const override of [{4:'1h'},{14:'13'},{19:'[]'},{5:1},{15:'https://thrive.fi/leaderboards/unknown'}]){
  assert.throws(()=>put([b,a],2,(r,i)=>edit(r,i,{},override)),/evidence|research row/);
 }
 const result=put([b,a],2,edit);assert.equal(result.candidates,2);assert.equal(result.eligibleRecipients,0);assert.equal(result.transactionsSent,0);
 const csvPath=join(dir,'checkpoint.csv');chmodSync(csvPath,0o600);
 assert.equal(auditCandidateInventory(path,scope,{csvPath,revision:2,expectedDigest:result.digest}).activeRowsVerified,2);
 assert.equal(put([b,a],2,edit).inserted,0);
 const sevenActivity='at least 20 swaps in selected 7d board, latest included swap globally Dec 21 12:46 UTC; individual last trade time unknown';
 const seven={period_days:7,selected_period_days:7,board_updated_utc:'2026-12-21T12:46:13Z',activity_as_reported:sevenActivity,activity_hours_approx:172,source_displayed_trade_count:21};
 const sevenRow={4:sevenActivity,5:172,6:'7d board; conservative age within 30d',8:7,14:'21'};
 for(const bad of [{source_displayed_trade_count:19},{source_displayed_trade_count:'21'},{period_days:1},{selected_period_days:1},{activity_hours_approx:24},{activity_as_reported:activity}]){
  assert.throws(()=>put([b,a],3,(r,i)=>edit(r,i,{...seven,...bad},sevenRow)),/evidence/);
 }
 const sevenDay=put([b,a],3,(r,i)=>edit(r,i,seven,sevenRow));
 assert.equal(sevenDay.candidates,2);assert.equal(sevenDay.eligibleRecipients,0);assert.equal(sevenDay.transactionsSent,0);

});
test('cached SOL research remains candidate-only and rejects forged USD, stale activity and mismatched provider windows',t=>{
 const {path,put}=setup(t),a=wallet(982),source='https://app.dedge.pro/wallets',platform='pumpfun/pumpswap; dEdge provider coverage';
 const report='2026-12-20T02:00:00Z',activity=`dEdge last trade displayed 2d; cached report updated ${report}; conservative age bound estimates report lag and rounding; 200 closed trades over 15d`;
 const e={source,platform,period_days:7,metric_window_verified:true,coverage_caveat:'dEdge 7d closed-position realized SOL from cached report; 15d net SOL is not realized PnL; provider copy-check pass, independent cost basis not audited; USD profit and volume unknown',realized_pnl_sol_approx:12,realized_pnl_usd_approx:null,volume_usd_approx:null,activity_as_reported:activity,activity_hours_approx:110,source_displayed_trade_count:200,trade_count_window_days:15,source_rank:2,source_sort:'net_sol_15d',source_methodology:'https://app.dedge.pro/developers',report_updated_utc:report,observed_date_Bali:'2026-12-21',provider_copy_check:'pass',win_rate_pct:65};
 const edit=(r,override={},primary={})=>Object.assign(r,{3:platform,4:activity,5:110,6:'within 7d; conservative age estimate',7:'provider-reported positive realized SOL over 7d; USD equivalent unknown; cost basis not independently audited',8:'7',9:'',10:'',11:platform,12:'2',13:'net_sol_15d',14:'200',15:source,19:JSON.stringify([{...e,...override}])},primary);
 const old=put([a],1);
 for(const override of [{period_days:15},{trade_count_window_days:7},{realized_pnl_usd_approx:100},{volume_usd_approx:0},{realized_pnl_sol_approx:0},{report_updated_utc:'2026-12-22T01:00:00Z'},{activity_hours_approx:1},{activity_hours_approx:169},{source_displayed_trade_count:201},{source_rank:3},{provider_copy_check:'fail'},{coverage_caveat:'verified'}]){
  assert.throws(()=>put([a],2,r=>edit(r,override)),/evidence/);
  assert.equal(readCandidateInventory(path,scope).digest,old.digest);
 }
 for(const primary of [{9:'0'},{10:'1'},{7:'verified profit'},{8:'15'},{13:'realized'},{19:'[]'},{14:'201'},{5:'111'}])assert.throws(()=>put([a],2,r=>edit(r,{},primary)),/evidence|research row/);
 const next=put([a],2,r=>edit(r));assert.equal(next.pendingCandidates,1);assert.equal(next.eligibleRecipients,0);assert.equal(next.transactionsSent,0);assert.equal(put([a],2,r=>edit(r)).inserted,0);
});
test('broad research accepts negative and unknown PnL without giving eligibility or fabricated score',t=>{
 const {path,put}=setup(t),w=wallet(9999),source='https://www.solanatracker.io/leaderboard/pnl',platform='solana-general';
 const e={source,platform,period_days:90,volume_usd_approx:20,provider_realized_pnl_usd_approx:-2,activity_as_reported:'42d',activity_hours_approx:1008,source_displayed_trade_count:'5',source_rank:'1',source_sort:'tokens',observed_date_Bali:'2026-12-21'};
 const edit=(r,over={},p={})=>Object.assign(r,{2:'new candidate 2026-12-21; broad activity criteria',3:platform,4:'42d',5:1008,6:'within 90d',7:'provider-reported negative realized PnL; not independently audited',8:90,9:20,10:-2,11:platform,13:'tokens',15:source,17:'',19:JSON.stringify([{...e,...over}])},p);
 for(const p of [{5:1},{6:'within 24h'},{7:'provider-reported positive realized PnL; not independently audited'},{17:5},{18:'eligible'},{10:1}])assert.throws(()=>put([w],1,r=>edit(r,{},p)));
 const r=put([w],1,x=>edit(x));assert.equal(r.eligibleRecipients,0);assert.equal(r.transactionsSent,0);
 const u={platform:'solana-general; venue not verified',period_days:undefined,selected_period_days:1,metric_window_verified:false,source_displayed_platform:'solana-general',source_displayed_volume:'$20',source_displayed_realized_pnl:'-$2',activity_as_reported:'1h',activity_hours_approx:1,coverage_caveat:'Freshly collected public leaderboard rows, selected filter attribution and metric window unverified; amounts not used as verified PnL/volume.'};
 const row={3:u.platform,4:'1h',5:1,6:'within 24h at observation',7:'unknown; provider displayed amounts with unverified metric window; not independently audited',8:'',9:'',10:'',11:u.platform};
 for(const p of [{9:20},{10:0},{8:1}])assert.throws(()=>put([w],2,x=>edit(x,u,{...row,...p})));
 assert.throws(()=>put([w],2,x=>edit(x,{...u,metric_window_verified:true},row)));
 assert.equal(put([w],2,x=>edit(x,u,row)).pendingCandidates,1);
 assert.equal(readCandidateInventory(path,scope).eligibleRecipients,0);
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
test('independent private staging audit verifies every active row, exclusions and exact revision without editing the DB',t=>{
 const {dir,path,put}=setup(t),[a,b,c]=[100,101,102].map(wallet),csvPath=join(dir,'checkpoint.csv');
 const import1=put([a,b,c,TESTNET.treasury],1);chmodSync(csvPath,0o600);
 const first=join(dir,'old.sqlite');copyFileSync(path,first);
 const ex=[{wallet:b,reason:'optout'}];
 appendCandidateExclusions(path,scope,ex);
 const r=put([c,a,b,TESTNET.treasury],2),opts={csvPath,revision:2,expectedDigest:r.digest,expectedExclusionRevision:1,expectedAdditionalExclusions:ex};
 const audit=()=>auditCandidateInventory(path,scope,opts),before=readFileSync(path);
 const result=audit();assert.equal(result.activeRowsVerified,4);assert.equal(result.excluded,2);assert.equal(result.pendingCandidates,2);
 assert.equal(result.eligibleRecipients,0);assert.equal(result.transactionsSent,0);assert.equal(result.remoteImported,false);
 assert.deepEqual(readFileSync(path),before);
 const checkpoint={...opts,expectedInitialCustodyWallets:[]},queue=readAuditedCandidateQueue(path,scope,checkpoint);
 assert.deepEqual(queue.rows.map(x=>x.wallet),[c,a]);assert.equal(queue.status.pendingCandidates,2);
 assert.throws(()=>readAuditedCandidateQueue(path,scope,opts),/Explicit independent/);

 assert.throws(()=>auditCandidateInventory(first,scope,opts),/revision mismatch/);
 assert.throws(()=>auditCandidateInventory(path,{...scope,campaign:'other'},opts),/scope/);
 assert.throws(()=>auditCandidateInventory(path,scope,{...opts,expectedDigest:'0'.repeat(64)}),/digest mismatch/);
 assert.throws(()=>auditCandidateInventory(path,scope,{...opts,expectedAdditionalExclusions:[]}),/exclusion revision mismatch/);
 assert.throws(()=>auditCandidateInventory(path,scope,{...opts,expectedAdditionalExclusions:[{wallet:a,reason:'optout'}]}),/exclusion differs/);
 const db=new DatabaseSync(path);t.after(()=>db.close());
 db.prepare('UPDATE candidates SET score=1234 WHERE wallet=?').run(a);
 assert.throws(audit,/Persisted candidate row differs/);
 assert.throws(()=>readAuditedCandidateQueue(path,scope,checkpoint),/Persisted candidate row differs/);
 assert.throws(()=>put([c,a,b,TESTNET.treasury],2),/Persisted candidate row differs/);
 db.prepare('UPDATE candidates SET score=1 WHERE wallet=?').run(a);
 const oldRow=db.prepare('SELECT * FROM candidates WHERE wallet=?').get(a);
 db.prepare('UPDATE candidates SET wallet=?,row_digest=? WHERE wallet=?').run(wallet(999),createHash('sha256').update('forged').digest('hex'),a);
 assert.throws(audit,/Persisted candidate row differs/);
 db.prepare('UPDATE candidates SET wallet=?,row_digest=? WHERE wallet=?').run(a,oldRow.row_digest,wallet(999));
 db.prepare('DELETE FROM exclusions WHERE wallet=?').run(b);
 assert.throws(audit,/exclusion count/);
 assert.throws(()=>readAuditedCandidateQueue(path,scope,checkpoint),/exclusion count/);
 db.prepare('INSERT INTO exclusions VALUES(?,?)').run(a,'optout');
 assert.throws(()=>readAuditedCandidateQueue(path,scope,checkpoint),/exclusion differs/);
 db.prepare('DELETE FROM exclusions WHERE wallet=?').run(a);
 db.prepare('INSERT INTO exclusions VALUES(?,?)').run(b,'optout');
 db.prepare('DELETE FROM exclusions WHERE wallet=?').run(TESTNET.treasury);
 assert.throws(audit,/exclusion count/);
 assert.throws(()=>readCandidateInventory(path,scope),/custody exclusion/);
 assert.throws(()=>readCandidatePage(path,scope),/custody exclusion/);
 db.prepare('INSERT INTO exclusions VALUES(?,?)').run(TESTNET.treasury,'custody');
 db.exec("CREATE TRIGGER reject_staging BEFORE INSERT ON candidates BEGIN SELECT RAISE(ABORT,'fixture'); END;");
 assert.throws(audit,/Unexpected candidate-only database schema/);
 db.exec('DROP TRIGGER reject_staging');
 // A silent mutation in the import transaction cannot become a new active revision.
 db.exec('CREATE TRIGGER alter_candidate AFTER UPDATE OF revision ON candidates BEGIN UPDATE candidates SET score=99 WHERE wallet=NEW.wallet; END;');
 assert.throws(()=>put([a,b,c,TESTNET.treasury],3),/Persisted candidate row differs/);
 db.exec('DROP TRIGGER alter_candidate');
 assert.equal(readCandidateInventory(path,scope).revision,2);
 assert.equal(put([c,a,b,TESTNET.treasury],2).inserted,0);
 assert.equal(audit().activeRowsVerified,4);
});
test('operator-pinned private initial custody exclusions are verified independently at revision zero',t=>{
 const dir=mkdtempSync(join(tmpdir(),'herd-custody-exclusions-'));t.after(()=>rmSync(dir,{recursive:true,force:true}));
 const path=join(dir,'private.sqlite'),csvPath=join(dir,'checkpoint.csv'),initial=[wallet(400),wallet(401),wallet(402)];
 initializeCandidateInventory(path,scope,{initialCustodyWallets:initial});
 writeFileSync(csvPath,csv([initial[0],wallet(499)]),{mode:0o600});
 const r=importCandidateInventory(path,scope,{csvPath,revision:1});
 const opts={csvPath,revision:1,expectedDigest:r.digest,expectedInitialCustodyWallets:initial};
 assert.equal(auditCandidateInventory(path,scope,opts).exclusionRevision,0);
 assert.equal(auditCandidateInventory(path,scope,opts).pendingCandidates,1);
 assert.throws(()=>auditCandidateInventory(path,scope,{...opts,expectedInitialCustodyWallets:[]}),/exclusion differs/);
 assert.throws(()=>auditCandidateInventory(path,scope,{...opts,expectedInitialCustodyWallets:[...initial,initial[0]]}),/Invalid private initial custody/);
 assert.throws(()=>auditCandidateInventory(path,scope,{...opts,expectedInitialCustodyWallets:[...initial,TESTNET.treasury]}),/Invalid private initial custody/);
 assert.equal(readCandidatePage(path,scope).rows[0].wallet,wallet(499));
});
test('125,724 distinct synthetic research wallets, bounded pagination, bulk replay and restart',t=>{
 const {dir,path,put}=setup(t),wallets=Array.from({length:125724},(_,i)=>wallet(i));
 const x=put(wallets,1);assert.equal(x.candidates,125724);assert.equal(x.eligibleRecipients,0);
 const csvPath=join(dir,'checkpoint.csv');chmodSync(csvPath,0o600);const audited=auditCandidateInventory(path,scope,{csvPath,revision:1,expectedDigest:x.digest});assert.equal(audited.activeRowsVerified,125724);assert.equal(audited.eligibleRecipients,0);
 const queue=readAuditedCandidateQueue(path,scope,{csvPath,revision:1,expectedDigest:x.digest,expectedExclusionRevision:0,expectedInitialCustodyWallets:[],expectedAdditionalExclusions:[]});assert.equal(queue.rows.length,125724);assert.equal(new Set(queue.rows.map(r=>r.wallet)).size,125724);
 const manifest={sha256:createHash('sha256').update(readFileSync(path)).digest('hex'),bytes:statSync(path).size,candidates:125724};
 const checkpoint={csvPath,revision:1,expectedDigest:x.digest,expectedExclusionRevision:0,expectedInitialCustodyWallets:[],expectedAdditionalExclusions:[]};
 const staged=readStagedCandidateQueue(path,scope,{manifest,checkpoint});assert.equal(staged.status.activeRowsVerified,125724);assert.equal(staged.status.eligibleRecipients,0);assert.equal(staged.status.transactionsSent,0);assert.deepEqual(staged.rows,queue.rows);
 assert.throws(()=>readStagedCandidateQueue(path,scope,{manifest:{...manifest,candidates:160001},checkpoint}),/manifest/);
 assert.equal(put(wallets,1).inserted,0);
 let afterRank=0,seen=new Set(),next;
 do{const p=readCandidatePage(path,scope,{limit:5000,afterRank,revision:x.revision,exclusionRevision:x.exclusionRevision});assert(p.rows.length<=5000);for(const r of p.rows){assert(!seen.has(r.wallet));seen.add(r.wallet)}next=p.nextRank;afterRank=next??0}while(next!==null);
 assert.equal(seen.size,125724);assert.equal(readCandidateInventory(path,scope).transactionsSent,0);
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
 const strictScope={...deliveryScope,requireSignedMessages:true},strictPath=join(dir,'strict-delivery.sqlite');
 initializeDeliveryExclusions(strictPath,strictScope);
 assert.equal(importFixedDeliveryHistory(strictPath,strictScope,bundle,'analytics').newReceipts,1);
 assert.equal(importFixedDeliveryHistory(strictPath,strictScope,bundle,'analytics').replays,1);
 const strict=reviewFixedImportedFunding({...input,deliveryScope:strictScope,deliveryPath:strictPath},bundle);
 assert.equal(strict.observationTokenCeiling,r.observationTokenCeiling);assert.equal(strict.eligibleRecipients,0);

 const {reviewStagedFixedFunding}=await import('../ops/staged-candidate-bridge.mjs');
 const bytes=readFileSync(path),csvPath=join(dir,'checkpoint.csv');chmodSync(csvPath,0o600);
 const manifest={sha256:createHash('sha256').update(bytes).digest('hex'),bytes:bytes.length,candidates:3};
 const checkpoint={csvPath,revision:1,expectedDigest:createHash('sha256').update(readFileSync(csvPath)).digest('hex'),expectedExclusionRevision:0,expectedInitialCustodyWallets:[],expectedAdditionalExclusions:[]};
 const staged=await reviewStagedFixedFunding(input,{manifest,checkpoint},bundle);
 assert.equal(staged.transferVerified,true);assert.equal(staged.candidateCheckpointVerified,true);assert.equal(staged.illustrativeWalletCeilingAtHistoricalCost,2);assert.equal(staged.transactionsSent,0);assert.equal(staged.eligibleRecipients,0);assert.deepEqual(readFileSync(path),bytes);
 await assert.rejects(reviewStagedFixedFunding(input,{manifest,checkpoint:{...checkpoint,revision:2}},bundle),/revision mismatch/);

 assert.throws(()=>reviewFixedImportedFunding({...input,deliveryScope:{...deliveryScope,mint:TESTNET.dbc}},bundle),/scope mismatch/);
 assert.throws(()=>reviewFixedImportedFunding({...input,network:'mainnet-beta'},bundle),/Devnet|devnet/);
 assert.throws(()=>reviewFixedImportedFunding(input,{...bundle,receipts:bundle.receipts.slice(1)}));
});

test('broad recent provider trade-count evidence imports without asserting individualized last trade, profit or eligibility',t=>{
 const {path,put,dir}=setup(t),keys=Array.from({length:6},(_,i)=>wallet(9000+i)),old=put(keys.slice(0,1),1);
 function recent(r,i,over={},primary={}){
  const venues=['photon','bloom','gmgn'],sorts=['wallets','bots','win-rate'],venue=venues[i],sort=venue?'provider PnL ranking':sorts[i-3];
  const source=venue?'https://thrive.fi/leaderboards/'+venue:'https://app.dedge.pro/wallets'+(sort==='wallets'?'':'/'+sort);
  const platform=venue?venue+'; provider fee attribution':'pumpfun/pumpswap; provider coverage';
  const time=venue?'2026-12-21T18:00:00+00:00':'2026-12-20T02:00:00+00:00',count=venue?12:45,age=venue?25:403;
  const activity=venue?`${count} provider-reported swaps in displayed 24h board; board last included swap Dec 21, 18:00 UTC; individual last trade unknown`:`${count} provider-reported closed trades in 15d report updated 2026-12-20T02:00:00Z; individual last trade unknown`;
  const e={platform,source,wallet_link:(venue?'https://thrive.fi/leaderboards/wallet/solana/':'https://app.dedge.pro/w/')+r[1],source_rank:3,source_sort:sort,source_displayed_trade_count:count,trade_count_window_days:venue?1:15,board_or_report_updated_utc:time,activity_as_reported:activity,activity_hours_approx:age,coverage_caveat:venue?'Provider credits trade signers through app fee attribution; board coverage may be shorter than 24h; wallet detail link resolves the full public address. PnL/volume not independently verified and not used.':'Provider 15d closed trade history and cached report date; exact individual last-trade time, USD volume and profitability unverified.',observed_date_Bali:'2026-12-22'};
  Object.assign(r,{2:'new candidate 2026-12-22; broad recent trade evidence',3:platform,4:activity,5:age,6:venue?'within 7d; conservative provider window bound':'within 30d; conservative provider window bound',7:'unknown; not independently audited',8:'',9:'',10:'',11:platform,12:3,13:sort,14:count,15:source,16:'2026-12-22',17:'',19:JSON.stringify([{...e,...over}])},primary);
 }
 for(const i of [0,3]){
  for(const e of [{wallet_link:'https://app.dedge.pro/w/'+wallet(2)},{source_rank:4},{source_displayed_trade_count:1},{trade_count_window_days:90},{board_or_report_updated_utc:'2026-12-23T00:00:00+00:00'},{activity_hours_approx:1},{coverage_caveat:'verified profit'},{profit_usd:100},{source:'https://example.invalid'}]){
   assert.throws(()=>put(keys,2,(r,j)=>recent(r,j,j===i?e:{})),/evidence/);
   assert.equal(readCandidateInventory(path,scope).digest,old.digest);
  }
 }
 for(const p of [{8:'7'},{9:'12'},{10:'5'},{17:'2'},{18:'eligible'},{4:'1h'},{5:1},{6:'within 24h'},{15:'https://thrive.fi/leaderboards/fake'},{19:'[]'}]){
  assert.throws(()=>put(keys,2,(r,j)=>recent(r,j,{},j===0?p:{})),/evidence/);
  assert.equal(readCandidateInventory(path,scope).digest,old.digest);
 }
 const r=put(keys,2,recent);assert.equal(r.candidates,6);assert.equal(r.eligibleRecipients,0);assert.equal(r.transactionsSent,0);
 const csvPath=join(dir,'checkpoint.csv');chmodSync(csvPath,0o600);
 assert.equal(auditCandidateInventory(path,scope,{csvPath,revision:2,expectedDigest:r.digest}).activeRowsVerified,6);
 assert.equal(put(keys,2,recent).inserted,0);
 const db=new DatabaseSync(path,{readOnly:true});try{assert.equal(db.prepare('SELECT COUNT(*) AS n FROM candidates WHERE score=0').get().n,6)}finally{db.close()}
});

test('SolRadar archive research imports both exact evidence formats without granting eligibility, survives replay and rejects cross-schema or altered evidence',t=>{
 const {dir,path,put}=setup(t),[a,b,c]=[90201,90202,90203].map(wallet);
 const base='https://www.sol-radar.com/top-solana-traders',legacyCaveat='SolRadar observed trade archive; not complete trade history, not verified profitability or full volume, no individual RPC validation',modernCaveat='SolRadar observed trade archive; not complete trade history, no verified profitability or volume, no individual RPC validation';
 const edit=(r,i,override={},primary={})=>{
  if(i===0)return;
  const legacy=i===1,url=base+(legacy?'?page=2&window=7d':'?window=30d&page=24'),activity=legacy?'4m ago':'28d ago';
  const e={source:url,source_displayed_trade_count:12,source_activity_window:legacy?'7 days':'30 days',source_rank:2,source_reported_last_active:activity,coverage_caveat:legacy?legacyCaveat:modernCaveat,...(legacy?{source_wallet_url:'https://www.sol-radar.com/wallet?address='+r[1],source_displayed_volume:'$1K',source_sort:'activity rank',source_reported_tokens:3}:{})};
  Object.assign(r,{2:'new candidate 2026-12-21; SolRadar observed activity',3:'Solana; venue not verified',4:activity,5:legacy?'0.0667':'672',6:legacy?'within 24h at observation':'within 30d at observation',7:'unknown; activity archive does not establish PnL',8:'',9:'',10:'',11:'',12:'2',13:legacy?'observed trades / activity':'observed trade count',14:'12',15:url,17:'',19:JSON.stringify({...e,...override})},primary);
 };
 const old=put([a],1);
 for(const [override,primary] of [
  [{source_rank:3},{}],[{source_displayed_trade_count:13},{}],[{source_reported_last_active:'1m ago'},{}],[{source_activity_window:'24 hours'},{}],[{source_wallet_url:'https://www.sol-radar.com/wallet?address='+c},{}],[{coverage_caveat:'verified'},{}],[{extra:'unrecognized'},{}],[{source_reported_tokens:-1},{}],
  [{},{8:'7'}],[{},{10:'1'}],[{},{11:'Solana'}],[{},{17:'1'}],[{},{18:'eligible'}],[{},{5:'0.1'}],[{},{6:'within 30d at observation'}],[{},{2:'new candidate this collection'}],[{},{19:'[]'}],
  [{source:base+'?window=7d&window=7d'},{15:base+'?window=7d&window=7d'}],[{source:base+'?window=7d&redirect=x'},{15:base+'?window=7d&redirect=x'}],[{source:base+'?page=0002&window=7d'},{15:base+'?page=0002&window=7d'}]
 ]){
  assert.throws(()=>put([a,b,c],2,(r,i)=>edit(r,i,i===1?override:{},i===1?primary:{})));
  assert.equal(readCandidateInventory(path,scope).digest,old.digest);
 }
 assert.throws(()=>put([a,b,c],2,(r,i)=>edit(r,i,i===2?{source_displayed_volume:'$1'}:{})));
 const result=put([a,b,c],2,(r,i)=>edit(r,i));
 assert.equal(result.pendingCandidates,3);assert.equal(result.eligibleRecipients,0);assert.equal(result.transactionsSent,0);
 const csvPath=join(dir,'checkpoint.csv');chmodSync(csvPath,0o600);
 assert.equal(auditCandidateInventory(path,scope,{csvPath,revision:2,expectedDigest:result.digest}).activeRowsVerified,3);
 assert.equal(put([a,b,c],2,(r,i)=>edit(r,i)).inserted,0);
 const blank=parseCandidateInventory(csv([a,b],(r,i)=>edit(r,i,i===1?{source_wallet_url:''}:{})));
 assert.equal(blank.rows[1].score,0);
});

test('activity-only tracker and Vybe evidence imports exact private-style schemas with conservative unknown age and no profit or eligibility',t=>{
 const {dir,path,put}=setup(t),ws=[wallet(80001),wallet(80002),wallet(80003),wallet(80004)],asOf='2026-12-22',tracker='https://www.solanatracker.io/leaderboard/pnl',vybe='https://solana-top-traders-api.vybenetwork.com/';
 const caveat='Provider indexed wallet trader data; not independent RPC account validation, cost basis, or payout eligibility.';
 const rows=[
  {kind:'tracker observed trade activity',activity:'3h',hours:'3.0',priority:'within 24h at observation',sort:'trades',trades:'125.2K',source:tracker,e:{window_days:14,source_rank:1,last_active_as_reported:'3h',displayed_trades:'125.2K',source:tracker,observation_date:asOf,coverage_caveat:caveat}},
  {kind:'vybe observed trade activity',activity:'traded within 30d (provider); exact last trade unknown',hours:'',priority:'within 30d at observation',sort:'realized PnL; activity only recorded',trades:'25',source:vybe,e:{window_days:30,token_mint:wallet(888),source_rank:1,source_trade_count_30d:25,source_trade_count_24h:0,source:vybe,observation_date:asOf,coverage_caveat:caveat}},
  {kind:'vybe observed trade activity',activity:'traded within 24h (provider)',hours:'',priority:'within 24h at observation',sort:'realized PnL; activity only recorded',trades:'25',source:vybe,e:{window_days:30,token_mint:wallet(888),source_rank:1,source_trade_count_30d:25,source_trade_count_24h:5,source:vybe,observation_date:asOf,coverage_caveat:caveat}},
  {kind:'SolanaTracker 14D',activity:'4m ago',hours:'0.0667',priority:'within 24h at observation',profit:'unknown; numeric PnL not captured',sort:'ROI descending, 14D',trades:'191',source:tracker,e:{source:tracker,source_activity_window:'14 days',source_rank:1,source_displayed_trade_count:'191',source_reported_last_active:'4m ago',coverage_caveat:'provider leaderboard; not complete trade history, no verified profitability or volume, no individual RPC validation'}}
 ];
 const edit=(r,i)=>{const q=rows[i];Object.assign(r,{2:'new candidate '+asOf+'; '+q.kind,3:'Solana; venue not verified',4:q.activity,5:q.hours,6:q.priority,7:q.profit??'unknown; only provider trade activity recorded',8:'',9:'',10:'',11:'',12:'1',13:q.sort,14:q.trades,15:q.source,16:asOf,17:'',19:JSON.stringify(q.e)})};
 const parsed=parseCandidateInventory(csv(ws,edit));assert.deepEqual(parsed.rows.map(r=>r.activityHours),[3,720,24,0.0667]);assert(parsed.rows.every(r=>r.score===0));
 const original=put(ws,1,edit),csvPath=join(dir,'checkpoint.csv');chmodSync(csvPath,0o600);
 assert.equal(original.pendingCandidates,4);assert.equal(original.eligibleRecipients,0);assert.equal(original.transactionsSent,0);
 assert.equal(auditCandidateInventory(path,scope,{csvPath,revision:1,expectedDigest:original.digest}).activeRowsVerified,4);
 assert.equal(put(ws,1,edit).inserted,0);
 const mutateEvidence=(r,k,v)=>{const e=JSON.parse(r[19]);e[k]=v;r[19]=JSON.stringify(e)};
 for(const [i,mutate] of [
  [0,r=>mutateEvidence(r,'window_days',90)],[0,r=>mutateEvidence(r,'displayed_trades','2')],[0,r=>r[5]='0'],[0,r=>r[17]='1'],
  [1,r=>mutateEvidence(r,'source_trade_count_24h',26)],[1,r=>mutateEvidence(r,'source_trade_count_30d',26)],[1,r=>mutateEvidence(r,'token_mint','invalid')],
  [1,r=>r[5]='1'],[1,r=>r[6]='within 24h at observation'],[2,r=>mutateEvidence(r,'source_trade_count_24h',0)],
  [3,r=>mutateEvidence(r,'source_activity_window','7 days')],[3,r=>r[5]='0.01'],[3,r=>r[10]='9'],
  [3,r=>mutateEvidence(r,'source_rank',3)],[3,r=>mutateEvidence(r,'profit_usd',100)],[3,r=>r[18]='eligible'],
  [3,r=>r[15]='https://example.com']
 ]){
  assert.throws(()=>put(ws,2,(r,j)=>{edit(r,j);if(i===j)mutate(r)}));
  assert.equal(readCandidateInventory(path,scope).digest,original.digest);
 }
 assert.equal(put(ws,2,edit).pendingCandidates,4);
});

test('explicit ascending and descending 14D activity-only sort companion binds the primary row without inferring profitability',t=>{
 const {path,put,dir}=setup(t),ws=[wallet(80201),wallet(80202),wallet(80203)],source='https://www.solanatracker.io/leaderboard/pnl';
 const edit=(r,i)=>{
  const sort=i===0?'ROI ascending, 14D':'ROI descending, 14D',e={source,source_activity_window:'14 days',source_rank:1,source_displayed_trade_count:'25',source_reported_last_active:'2h ago',coverage_caveat:'provider leaderboard; not complete trade history, no verified profitability or volume, no individual RPC validation'};
  if(i!==2)e.source_sort=sort;
  Object.assign(r,{2:'new candidate 2026-12-22; SolanaTracker 14D',3:'Solana; venue not verified',4:'2h ago',5:'2',6:'within 24h at observation',7:'unknown; numeric PnL not captured',8:'',9:'',10:'',11:'',12:'1',13:sort,14:'25',15:source,16:'2026-12-22',17:'',19:JSON.stringify(e)});
 };
 const original=put(ws,1,edit);assert.equal(original.pendingCandidates,3);
 for(const mutate of [
  r=>{const e=JSON.parse(r[19]);delete e.source_sort;r[19]=JSON.stringify(e)},
  r=>r[13]='ROI descending, 14D',
  r=>{const e=JSON.parse(r[19]);e.source_sort='profit';r[19]=JSON.stringify(e)},
  r=>r[10]='100',r=>r[17]='99',r=>r[18]='eligible'
 ]){assert.throws(()=>put(ws,2,(r,i)=>{edit(r,i);if(!i)mutate(r)}));assert.equal(readCandidateInventory(path,scope).digest,original.digest)}
 const r=put(ws,2,edit);assert.equal(r.eligibleRecipients,0);assert.equal(r.transactionsSent,0);assert.equal(put(ws,2,edit).inserted,0);
 const csvPath=join(dir,'checkpoint.csv');chmodSync(csvPath,0o600);
 assert.equal(auditCandidateInventory(path,scope,{csvPath,revision:2,expectedDigest:r.digest}).activeRowsVerified,3);
});

test('provider archive candidates stay research-only and reject overclaims',()=>{
 const url='https://replay.shrine.trade/pump/2026/12/22/03.jsonl.zst',ts=Date.parse('2026-12-22T03:59:59Z')/1000;
 const e={source:url,signature:'1'.repeat(64),slot:5,timestamp:ts,action:'buy',protocol:'PUMPSWAP',mint:wallet(2),pool:wallet(3),quoteMint:wallet(4),tokenAmountRaw:'100',quoteAmountRaw:'10',evidence:'fee payer agrees with tradersInvolved and breakdown.trader; provider decoded swap; not independently verified on-chain'};
 const edit=(r,over={},primary={})=>Object.assign(r,{2:'new candidate 2026-12-22; Shrine decoded swap',3:'PUMPSWAP; Shrine provider reported',4:'2026-12-22T03:59:59+00:00',5:'1.0003',6:'within 24h at observation',7:'unknown; no PnL or cost basis',8:'',9:'',10:'',11:'',12:'',13:'latest matched signer/trader swap first',14:'',15:url,16:'2026-12-22',17:'',18:'candidate only; payout eligibility, optout, delivery, onchain account and behavior checks pending',19:JSON.stringify({...e,...over})},primary);
 const parse=(over={},primary={})=>parseCandidateInventory(csv([wallet(1)],r=>edit(r,over,primary)));
 assert.equal(parse().rows.length,1);
 for(const over of [{signature:'1'},{timestamp:ts+1},{mint:''},{mint:'bad'},{pool:'bad'},{quoteAmountRaw:'18446744073709551616'},{evidence:'verified'}])assert.throws(()=>parse(over));
 for(const p of [{5:'2'},{10:'10'},{14:'100'},{18:'eligible'}])assert.throws(()=>parse({},p));
 assert.equal(parse({protocol:'BONK',mint:''},{3:'BONK; Shrine provider reported'}).rows.length,1);
 const source='https://huggingface.co/datasets/fengwbd/solana-pumpfun-unbiased-ticks';
 const sale={source,source_dataset:'SolNook curated 500-row daily Pump.fun launch samples',source_revision:'a'.repeat(40),archive_date_utc:'2026-12-21',creator_sale_within_60s:true,creator_first_sell_ms:987,token_mint:wallet(2),curve:wallet(3),launch_at_utc:'2026-12-21T23:53:10.550455126Z',pool_total_swaps:23,coverage_caveat:'provider recorded creator sale, not independently confirmed on-chain; pool total_swaps is not wallet trade count; curated nonrepresentative sample; rapid creator exits may be bots or serial launchers; PnL and recipient eligibility unknown'};
 const sol=(over={},p={})=>parseCandidateInventory(csv([wallet(1)],r=>edit(r,{}, {2:'new candidate 2026-12-22; SolNook reported creator sale',3:'Pump.fun; SolNook provider reported',4:'2026-12-21T23:53:11.537455+00:00 (estimated from launch time + first sell ms)',5:'4.113',13:'latest reported creator sale first',15:source,19:JSON.stringify({...sale,...over}),...p})));
 assert.equal(sol().rows.length,1);
 assert.equal(sol({archive_date_utc:'2026-12-22'}).rows.length,1);
 assert.throws(()=>sol({archive_date_utc:'2026-12-20'}));
 for(const over of [{source_revision:'bad'},{creator_first_sell_ms:60001},{creator_sale_within_60s:false},{token_mint:'bad'},{archive_date_utc:'2026-12-10'}])assert.throws(()=>sol(over));
 for(const p of [{5:'1'},{14:'23'},{18:'eligible'}])assert.throws(()=>sol({},p));
});

test('streaming CSV preserves escaped quotes, CRLF and multibyte text across exact chunk boundaries',()=>{
 const boundary=256*1024,ws=Array.from({length:10},(_,i)=>wallet(99000+i));
 function generate(marker,field,adjust=0){
  const fixture=csv(ws,(r,i)=>{if(i<8)r[19]=' '.repeat(30000)+'[]';if(i===8)r[19]=' '.repeat(adjust)+'[]';if(i===9&&field!==null)r[field]=marker});
  return fixture;
 }
 // The same input is valid regardless of where a delimiter or UTF-8 sequence
 // crosses the fixed-size reader boundary. Tune only harmless JSON whitespace.
 for(const [marker,field,needle] of [['x"y',3,Buffer.from('""')],['xéy',3,Buffer.from('é')],['',null,Buffer.from('\r\n')]]){
  const start=generate(marker,field);
  const location=start.lastIndexOf(needle);
  const padding=boundary-1-location;assert(padding>=0&&padding<32760);
  const bytes=generate(marker,field,padding);
  assert(bytes.subarray(boundary-1,boundary-1+needle.length).equals(needle));
  const result=parseCandidateInventory(bytes);assert.equal(result.rows.length,10);
  assert.equal(result.digest,createHash('sha256').update(bytes).digest('hex'));
  if(field===null){const bad=Buffer.from(bytes);bad[boundary]=0x20;assert.throws(()=>parseCandidateInventory(bad),/line ending/)}
  if(marker.includes('é')){const bad=Buffer.from(bytes);bad[boundary]=0xff;assert.throws(()=>parseCandidateInventory(bad))}
 }
 assert.throws(()=>parseCandidateInventory(csv([wallet(1)],r=>r[19]=' '.repeat(32768)+'[]')),/field extent/);
 assert.throws(()=>parseCandidateInventory(csv([wallet(1)],r=>r[19]='[not-json]')),/Invalid candidate supplemental JSON/);
});
