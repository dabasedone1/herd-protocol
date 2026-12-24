import test from 'node:test';import assert from 'node:assert/strict';
import {mkdtempSync,rmSync,writeFileSync,readFileSync,symlinkSync,linkSync,unlinkSync,readdirSync} from 'node:fs';
import {tmpdir} from 'node:os';import {join} from 'node:path';import {createHash} from 'node:crypto';
import {initializeCandidateInventory,importCandidateInventory} from '../planner/candidate-inventory.mjs';
import {readStagedCandidateQueue} from './staged-candidate-bridge.mjs';
const h=b=>createHash('sha256').update(b).digest('hex');
const scope={network:'devnet',mode:'candidate-only',campaign:'fixture'};
const B58='123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';
function addr(i){let n=(42n<<248n)+BigInt(i),s='';while(n){s=B58[Number(n%58n)]+s;n/=58n}return s}
const header='priority_rank,wallet,inventory_cohort,evidenced_platforms,activity_as_reported,activity_hours_approx,activity_priority,profit_status,profit_window_days,volume_usd_approx,realized_pnl_usd_approx,profit_platform,source_rank,source_sort,source_displayed_trade_count,source,observed_date_Bali,ranking_score,eligibility_status,additional_evidence_json';
const row=(w,i)=>[i+1,w,'new candidate this collection','fomo','1h','1','within 24h','provider-reported positive realized PnL; not independently audited','7','20','1','fomo','1','realized','5','https://www.solanatracker.io/leaderboard/fomo','2026-12-21','1','candidate only; onchain payout eligibility, optout and delivery checks pending','[]'];
test('staged receipt, independent CSV and scope/exclusions compose to candidate-only queue; reject tamper, links and wrong scope',t=>{
 const dir=mkdtempSync(join(tmpdir(),'herd-stage-'));t.after(()=>rmSync(dir,{recursive:true,force:true}));
 const path=join(dir,'staged.sqlite'),csvPath=join(dir,'checkpoint.csv'),wallets=[addr(1),addr(2)];
 const csv=Buffer.from(header+'\n'+wallets.map((w,i)=>row(w,i).map(x=>'"'+String(x).replaceAll('"','""')+'"').join(',')).join('\n')+'\n');
 writeFileSync(csvPath,csv,{mode:0o600});initializeCandidateInventory(path,scope);
 importCandidateInventory(path,scope,{csvPath,revision:1});
 const bytes=readFileSync(path),manifest={sha256:h(bytes),bytes:bytes.length,candidates:2};
 const checkpoint={csvPath,revision:1,expectedDigest:h(csv),expectedExclusionRevision:0,expectedInitialCustodyWallets:[],expectedAdditionalExclusions:[]};
 const r=readStagedCandidateQueue(path,scope,{manifest,checkpoint});
 assert.equal(r.status.transferVerified,true);assert.equal(r.status.eligibleRecipients,0);assert.equal(r.status.transactionsSent,0);assert.deepEqual(r.rows.map(x=>x.wallet),wallets);
 assert.throws(()=>readStagedCandidateQueue(path,{...scope,network:'mainnet-beta'},{manifest,checkpoint}),/devnet/);
 assert.throws(()=>readStagedCandidateQueue(path,{...scope,campaign:'wrong'},{manifest,checkpoint}),/scope/);
 assert.throws(()=>readStagedCandidateQueue(path,scope,{manifest:{...manifest,candidates:3},checkpoint}),/count/);
 assert.throws(()=>readStagedCandidateQueue(path,scope,{manifest,checkpoint:{...checkpoint,expectedDigest:'a'.repeat(64)}}),/digest/);
 const link=join(dir,'link.sqlite');symlinkSync(path,link);assert.throws(()=>readStagedCandidateQueue(link,scope,{manifest,checkpoint}));
 const hard=join(dir,'hard.sqlite');linkSync(path,hard);assert.throws(()=>readStagedCandidateQueue(path,scope,{manifest,checkpoint}),/snapshot/);unlinkSync(hard);
 for(const suffix of ['-wal','-shm','-journal']){writeFileSync(path+suffix,'fixture',{mode:0o600});assert.throws(()=>readStagedCandidateQueue(path,scope,{manifest,checkpoint}),/sidecar/);unlinkSync(path+suffix)}
 assert.equal(readdirSync(dir).some(x=>x.startsWith('.audit-')),false);
 bytes[bytes.length-1]^=1;writeFileSync(path,bytes);assert.throws(()=>readStagedCandidateQueue(path,scope,{manifest,checkpoint}),/transfer receipt/);
});


// Exercise the actual offline acceptance entrypoint in a subprocess: no rows,
// source paths or raw error messages may escape through stdout/stderr.
test('private stage CLI emits only candidate aggregates, rejects stale manifest and stage without mutation',async t=>{
 const {spawnSync}=await import('node:child_process');
 const dir=mkdtempSync(join(tmpdir(),'herd-stage-cli-'));t.after(()=>rmSync(dir,{recursive:true,force:true}));
 const path=join(dir,'staged.sqlite'),csvPath=join(dir,'checkpoint.csv'),descriptor=join(dir,'manifest.json'),wallets=[addr(11),addr(12)];
 const csv=Buffer.from(header+'\n'+wallets.map((w,i)=>row(w,i).map(x=>'"'+String(x).replaceAll('"','""')+'"').join(',')).join('\n')+'\n');
 writeFileSync(csvPath,csv,{mode:0o600});initializeCandidateInventory(path,scope);importCandidateInventory(path,scope,{csvPath,revision:1});
 const bytes=readFileSync(path),manifest={scope,transfer:{sha256:h(bytes),bytes:bytes.length,candidates:2},checkpoint:{revision:1,expectedDigest:h(csv),expectedExclusionRevision:0,expectedInitialCustodyWallets:[],expectedAdditionalExclusions:[]}};
 const write=x=>{const b=Buffer.from(JSON.stringify(x));writeFileSync(descriptor,b,{mode:0o600});return h(b)};
 const cli=(sha,extra=[])=>spawnSync(process.execPath,[new URL('./audit-staged-candidates.mjs',import.meta.url).pathname,'--db',path,'--csv',csvPath,'--manifest',descriptor,'--manifest-sha256',sha,...extra],{encoding:'utf8'});
 const digest=write(manifest),good=cli(digest);assert.equal(good.status,0,good.stderr);
 const accepted=JSON.parse(good.stdout);assert.equal(accepted.candidateCount,2);assert.equal(accepted.activeRowsVerified,2);assert.equal(accepted.pendingCandidates,2);assert.equal(accepted.eligibleRecipients,0);assert.equal(accepted.transactionsEnabled,false);assert.equal(accepted.engineActivated,false);assert.equal(accepted.completeHistoryVerified,false);assert.equal(accepted.transactionsSent,0);
 assert.deepEqual(JSON.parse(cli(digest).stdout),accepted);
 for(const w of wallets)assert.ok(!good.stdout.includes(w));assert.ok(!good.stdout.includes(dir));
 const reject=r=>{assert.equal(r.status,1);assert.equal(r.stdout,'');assert.ok(r.stderr.includes('audit rejected'));for(const w of wallets)assert.ok(!r.stderr.includes(w));assert.ok(!r.stderr.includes(dir))};
 reject(cli('0'.repeat(64)));reject(cli(digest,['--fixed-export',csvPath]));reject(cli(digest,['--db',path]));
 reject(cli(write({...manifest,scope:{...scope,network:'mainnet-beta'}})));
 reject(cli(write({...manifest,checkpoint:{...manifest.checkpoint,expectedExclusionRevision:1}})));
 reject(cli(write({...manifest,transfer:{...manifest.transfer,candidates:3}})));
 reject(cli(write({...manifest,checkpoint:{...manifest.checkpoint,expectedDigest:'a'.repeat(64)}})));
 const restored=write(manifest);assert.equal(restored,digest);assert.deepEqual(readFileSync(path),bytes);assert.deepEqual(readFileSync(csvPath),csv);
 assert.equal(readdirSync(dir).some(x=>x.startsWith('.audit-')||x.startsWith('.historical-audit-')),false);
});

test('offline acceptance composes private historical receipt accounting with a synthetic candidate checkpoint', {skip:!process.env.HERD_PRIVATE_FIXED_EXPORT},async t=>{
 const {auditStagedCandidates}=await import('./audit-staged-candidates.mjs');
 const dir=mkdtempSync(join(tmpdir(),'herd-stage-archive-'));t.after(()=>rmSync(dir,{recursive:true,force:true}));
 const path=join(dir,'staged.sqlite'),csvPath=join(dir,'checkpoint.csv'),descriptor=join(dir,'manifest.json'),archive=join(dir,'archive.json'),wallets=[addr(31),addr(32)];
 const csv=Buffer.from(header+'\n'+wallets.map((w,i)=>row(w,i).map(x=>'"'+String(x).replaceAll('"','""')+'"').join(',')).join('\n')+'\n');
 writeFileSync(csvPath,csv,{mode:0o600});initializeCandidateInventory(path,scope);importCandidateInventory(path,scope,{csvPath,revision:1});
 const bytes=readFileSync(path),manifest={scope,transfer:{sha256:h(bytes),bytes:bytes.length,candidates:2},checkpoint:{revision:1,expectedDigest:h(csv),expectedExclusionRevision:0,expectedInitialCustodyWallets:[],expectedAdditionalExclusions:[]}};
 const manifestBytes=Buffer.from(JSON.stringify(manifest));writeFileSync(descriptor,manifestBytes,{mode:0o600});
 const evidence=readFileSync(process.env.HERD_PRIVATE_FIXED_EXPORT);writeFileSync(archive,evidence,{mode:0o600});
 const input={db:path,csv:csvPath,manifest:descriptor,manifestSha256:h(manifestBytes),fixedExport:archive,fixedSha256:h(evidence)};
 const r=await auditStagedCandidates(input);assert.equal(r.candidateCount,2);assert.equal(r.historical.observedBuybackCount,1);assert.equal(r.historical.observedDeliveryCount,1);assert.equal(r.historical.illustrativeWalletCeilingAtHistoricalCost,2);assert.equal(r.historical.spendableLamports,'0');assert.equal(r.historical.spendableTokenAmount,'0');assert.equal(r.historical.currentQuoteVerified,false);assert.equal(r.historical.rawReceiptSourceAuthenticated,false);assert.equal(r.eligibleRecipients,0);assert.equal(r.transactionsSent,0);
 await assert.rejects(auditStagedCandidates({...input,fixedSha256:'a'.repeat(64)}),/Pinned source/);
 const bad=Buffer.from('{}');writeFileSync(archive,bad);await assert.rejects(auditStagedCandidates({...input,fixedSha256:h(bad)}));
 assert.deepEqual(readFileSync(path),bytes);assert.deepEqual(readFileSync(csvPath),csv);assert.equal(readdirSync(dir).some(x=>x.startsWith('.audit-')||x.startsWith('.historical-audit-')),false);
});

test('scoped audit reuses only a byte-identical immutable generation and detects CSV or DB changes before return',async t=>{
 const {withPinnedCandidateAudit,readAuditedCandidateQueue}=await import('../planner/candidate-inventory.mjs');
 const dir=mkdtempSync(join(tmpdir(),'herd-scoped-audit-'));t.after(()=>rmSync(dir,{recursive:true,force:true}));
 const path=join(dir,'staged.sqlite'),csvPath=join(dir,'checkpoint.csv');
 const csv=Buffer.from(header+'\n'+row(addr(91),0).map(x=>'"'+String(x).replaceAll('"','""')+'"').join(',')+'\n');
 writeFileSync(csvPath,csv,{mode:0o600});initializeCandidateInventory(path,scope);importCandidateInventory(path,scope,{csvPath,revision:1});
 const bytes=readFileSync(path),manifest={sha256:h(bytes),bytes:bytes.length,candidates:1},checkpoint={csvPath,revision:1,expectedDigest:h(csv),expectedExclusionRevision:0,expectedInitialCustodyWallets:[],expectedAdditionalExclusions:[]};
 const run=fn=>withPinnedCandidateAudit(path,scope,checkpoint,manifest,fn),read=()=>readAuditedCandidateQueue(path,scope,structuredClone(checkpoint));
 let first;
 await run(async()=>{
  first=read();await Promise.resolve();assert.equal(read(),first);assert(Object.isFrozen(first.rows[0]));assert(Object.isFrozen(first.status));
  assert.throws(()=>readAuditedCandidateQueue(path,scope,{...checkpoint,expectedExclusionRevision:1}),/exclusion/);
 });
 assert.notEqual(read(),first); // no retained cross-review cache
 const changed=Buffer.from(csv);changed[changed.length-2]^=1;
 await assert.rejects(run(async()=>{writeFileSync(csvPath,changed);read()}),/audit bytes changed/);writeFileSync(csvPath,csv);
 const changedDb=Buffer.from(bytes);changedDb[changedDb.length-1]^=1;
 await assert.rejects(run(async()=>{writeFileSync(path,changedDb)}),/audit bytes changed/);writeFileSync(path,bytes);
 await assert.rejects(run(async()=>{writeFileSync(path+'-wal','fixture',{mode:0o600});read()}),/sidecar/);unlinkSync(path+'-wal');
 assert.deepEqual(readFileSync(path),bytes);assert.deepEqual(readFileSync(csvPath),csv);
});
