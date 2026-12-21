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

