// Private offline evidence journal; does not authorize or reserve any payouts.
import {DatabaseSync} from 'node:sqlite';
import {mkdirSync,openSync,closeSync,lstatSync} from 'node:fs';
import {join} from 'node:path';
import {createHash} from 'node:crypto';
import {reviewClaimAndUnwrap} from './receipt-review.mjs';
import {PublicKey} from '@solana/web3.js';
import {splitNetNativeFee} from './claim-preview.mjs';
import {initialLaunchState,planRound} from './fixture-planner/planner.mjs';
const check=(x,m)=>{if(!x)throw Error(m)};
const ordered=x=>Array.isArray(x)?x.map(ordered):x&&typeof x==='object'?Object.fromEntries(Object.keys(x).sort().map(k=>[k,ordered(x[k])])):x;
const digest=x=>createHash('sha256').update(JSON.stringify(ordered(x))).digest('hex');
const INTERVAL=900000;
const nat=x=>Number.isSafeInteger(x)&&x>=0;
const campaign=scope=>{
 const keys=['mint','execution','treasury'].map(k=>new PublicKey(scope[k]).toBase58());
 check(new Set(keys).size===3&&!keys.includes(PublicKey.default.toBase58()),'Invalid campaign scope');
 return digest({mint:keys[0],execution:keys[1],treasury:keys[2],mode:'offline-only'});
};
const dueAt=seconds=>{check(nat(seconds)&&nat(seconds*1000),'Invalid receipt time');const due=(Math.floor(seconds*1000/INTERVAL)+1)*INTERVAL;check(nat(due),'Invalid receipt boundary');return due};
function open(directory){
 mkdirSync(directory,{recursive:true,mode:0o700});
 const d=lstatSync(directory);check(d.isDirectory()&&!d.isSymbolicLink()&&(d.mode&0o077)===0,'Private journal directory required');
 const path=join(directory,'offline-receipt-review.sqlite');
 try{const fd=openSync(path,'wx',0o600);closeSync(fd)}catch(e){if(e.code!=='EEXIST')throw e}
 const f=lstatSync(path);check(f.isFile()&&!f.isSymbolicLink()&&(f.mode&0o077)===0,'Private journal file required');
 const db=new DatabaseSync(path);
 db.exec('PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL; PRAGMA foreign_keys=ON; PRAGMA busy_timeout=5000; CREATE TABLE IF NOT EXISTS evidence(id TEXT PRIMARY KEY,digest TEXT NOT NULL,summary TEXT NOT NULL); CREATE TABLE IF NOT EXISTS signatures(signature TEXT PRIMARY KEY,evidence_id TEXT NOT NULL REFERENCES evidence(id)); CREATE TABLE IF NOT EXISTS dry_rounds(campaign TEXT NOT NULL,boundary INTEGER NOT NULL,summary TEXT NOT NULL,PRIMARY KEY(campaign,boundary)); CREATE TABLE IF NOT EXISTS dry_budget(evidence_id TEXT PRIMARY KEY REFERENCES evidence(id),campaign TEXT NOT NULL,due_at INTEGER NOT NULL,airdrop TEXT NOT NULL,reward TEXT NOT NULL,fee TEXT NOT NULL,network_fee TEXT NOT NULL,assigned_boundary INTEGER, FOREIGN KEY(campaign,assigned_boundary) REFERENCES dry_rounds(campaign,boundary)); CREATE TABLE IF NOT EXISTS dry_fixture_plans(campaign TEXT NOT NULL,boundary INTEGER NOT NULL,input_hash TEXT NOT NULL,state TEXT NOT NULL,summary TEXT NOT NULL,PRIMARY KEY(campaign,boundary),FOREIGN KEY(campaign,boundary) REFERENCES dry_rounds(campaign,boundary));');
 return db;
}
export async function recordOfflineReceiptPair({directory,input,route='dbc'}){
 check(['dbc','damm'].includes(route),'Unsupported offline receipt route');
 const review=route==='dbc'?await reviewClaimAndUnwrap(input):(await import('../damm-preflight/migrated-receipt.mjs')).reviewMigratedClaimAndUnwrap(input);
 // JSON-RPC receipt objects contain only JSON values. Hash both raw receipts and
 // the reviewed allocation to detect any changed evidence on replay.
 const id=review.claimSignature,hash=digest({claim:input.claim,unwrap:input.unwrap,review});
 const c=campaign(input.scope.expected),due=dueAt(input.unwrap.blockTime);
 const allocation=splitNetNativeFee(review.quoteFeeLamports);
 check(JSON.stringify(allocation)===JSON.stringify(review.proposedAllocation),'Receipt allocation differs');
 const db=open(directory);
 try{
  db.exec('BEGIN IMMEDIATE');
  try{
   const prior=db.prepare('SELECT digest,summary FROM evidence WHERE id=?').get(id);
   if(prior){check(prior.digest===hash,'Conflicting claim evidence');const row=db.prepare('SELECT campaign,due_at FROM dry_budget WHERE evidence_id=?').get(id);check(!row||(row.campaign===c&&row.due_at===due),'Conflicting campaign or due boundary');const stored=JSON.parse(prior.summary);db.exec('COMMIT');return {...stored,journalStatus:'already-recorded',budgetRecorded:Boolean(row),newSpendableLamports:'0'}}
   const summary={...review,journalStatus:'offline-evidence-recorded',newSpendableLamports:'0'};
   db.prepare('INSERT INTO evidence VALUES(?,?,?)').run(id,hash,JSON.stringify(summary));
   const insert=db.prepare('INSERT INTO signatures VALUES(?,?)');
   insert.run(review.claimSignature,id);insert.run(review.unwrapSignature,id);
   db.prepare('INSERT INTO dry_budget(evidence_id,campaign,due_at,airdrop,reward,fee,network_fee) VALUES(?,?,?,?,?,?,?)').run(id,c,due,allocation.airdropLamports,allocation.rewardLamports,review.quoteFeeLamports,review.networkFeesLamports);
   db.exec('COMMIT');return {...summary,budgetRecorded:true};
  }catch(e){db.exec('ROLLBACK');throw e}
 }finally{db.close()}
}


// A simulated accounting assignment, NOT a payable obligation. Scope is bound
// to mint/execution/treasury and every fee receipt can enter at most one round.
export function planOfflineBudgetRound({directory,scope,boundary,asOf,transactionsEnabled}){
 check(transactionsEnabled===false&&nat(boundary)&&boundary%INTERVAL===0&&nat(asOf)&&asOf>=boundary,'Disabled transactions and valid UTC boundary required');
 const c=campaign(scope),db=open(directory);
 try{
  db.exec('BEGIN IMMEDIATE');
  try{
   const prior=db.prepare('SELECT summary FROM dry_rounds WHERE campaign=? AND boundary=?').get(c,boundary);
   if(prior){db.exec('COMMIT');return {...JSON.parse(prior.summary),roundStatus:'already-planned',newSpendableLamports:'0'}}
   const last=db.prepare('SELECT MAX(boundary) AS b FROM dry_rounds WHERE campaign=?').get(c).b;
   check(boundary===Math.floor(asOf/INTERVAL)*INTERVAL&&(last===null||boundary>last),'Cannot create retroactive rounds');
   const rows=db.prepare('SELECT evidence_id,airdrop,reward,fee,network_fee FROM dry_budget WHERE campaign=? AND assigned_boundary IS NULL AND due_at<=? ORDER BY due_at,evidence_id LIMIT 10001').all(c,boundary);
   check(rows.length<=10000,'Offline review batch limit exceeded');
   const totals={airdrop:0n,reward:0n,fee:0n,network_fee:0n};
   for(const row of rows){const allocation=splitNetNativeFee(row.fee);check(row.airdrop===allocation.airdropLamports&&row.reward===allocation.rewardLamports,'Stored allocation mismatch');for(const field of Object.keys(totals)){check(/^(0|[1-9][0-9]{0,19})$/.test(row[field]),'Invalid stored amount');totals[field]+=BigInt(row[field])}}
   check(totals.airdrop+totals.reward===totals.fee,'Allocation does not conserve fees');
   const result={status:'offline-budget-round-planned',roundStatus:'new-round',boundary,receiptCount:rows.length,quoteFeeLamports:String(totals.fee),buybackAirdropBudgetLamports:String(totals.airdrop),holderRewardBudgetLamports:String(totals.reward),separateNetworkCostsLamports:String(totals.network_fee),spendableNativeLamports:'0',newSpendableLamports:'0',eligibleRecipients:0,transactionsSent:0,mainnetReady:false};
   db.prepare('INSERT INTO dry_rounds VALUES(?,?,?)').run(c,boundary,JSON.stringify(result));
   const assign=db.prepare('UPDATE dry_budget SET assigned_boundary=? WHERE evidence_id=? AND assigned_boundary IS NULL');
   for(const row of rows)check(assign.run(boundary,row.evidence_id).changes===1,'Receipt already assigned');
   db.exec('COMMIT');return result;
  }catch(e){db.exec('ROLLBACK');throw e}
 }finally{db.close()}
}


// Connect the offline claim budget to the existing fixture-only holder-lot,
// reward and airdrop reservation planner. No real wallet destinations allowed.
export function simulateOfflineSettlementRound({directory,scope,boundary,activity,candidates,excluded=[],rewardMin,maxRewardBatch,maxAirdropBatch,airdropRoundCap,transactionsEnabled}){
 const label=x=>typeof x==='string'&&/^fixture-[A-Za-z0-9_-]{1,100}$/.test(x);
 check(transactionsEnabled===false&&nat(boundary)&&boundary>=INTERVAL&&boundary%INTERVAL===0&&Array.isArray(activity)&&activity.length<=10000&&Array.isArray(candidates)&&candidates.length<=10000&&Array.isArray(excluded)&&excluded.every(label),'Invalid fixture round input');
 check(activity.every(e=>label(e.id)&&label(e.wallet)&&['buy','sell','transferOut','transferIn','airdrop'].includes(e.type)&&nat(e.slot)&&e.slot<Number.MAX_SAFE_INTEGER-1)&&candidates.every(c=>label(c.wallet)),'Only synthetic activity and recipients permitted; fee events come from review journal');
 const c=campaign(scope),name='fixture-'+c;
 const inputHash=digest({activity,candidates,excluded,rewardMin,maxRewardBatch,maxAirdropBatch,airdropRoundCap});
 const db=open(directory);
 try{
  db.exec('BEGIN IMMEDIATE');
  try{
   const budget=db.prepare('SELECT summary FROM dry_rounds WHERE campaign=? AND boundary=?').get(c,boundary);
   check(budget,'No reviewed budget round');
   const prior=db.prepare('SELECT input_hash,summary FROM dry_fixture_plans WHERE campaign=? AND boundary=?').get(c,boundary);
   if(prior){check(prior.input_hash===inputHash,'Conflicting fixture round replay');db.exec('COMMIT');return {...JSON.parse(prior.summary),fixtureStatus:'already-planned'}}
   const before=db.prepare('SELECT boundary,state FROM dry_fixture_plans WHERE campaign=? ORDER BY boundary DESC LIMIT 1').get(c);
   check(!before||before.boundary===boundary-INTERVAL,'Fixture rounds must be consecutive');
   if(!before)check(!db.prepare('SELECT 1 FROM dry_budget WHERE campaign=? AND assigned_boundary<? LIMIT 1').get(c,boundary),'Earlier assigned fee receipts require simulation first');
   const previous=before?JSON.parse(before.state):initialLaunchState(name,boundary-INTERVAL);
   const rows=db.prepare('SELECT evidence_id,fee FROM dry_budget WHERE campaign=? AND assigned_boundary=? ORDER BY evidence_id').all(c,boundary);
   const slot=activity.reduce((max,e)=>Math.max(max,e.slot),0)+1;
   const feeEvents=rows.map((r,i)=>({id:'fixture-fee-'+digest(r.evidence_id),type:'fee',time:boundary-1,slot,order:i,amount:r.fee,finalized:true}));
   const out=planRound(previous,{network:'devnet',mode:'fixture-only',campaign:name,boundary,complete:true,unclassified:[],events:[...activity,...feeEvents],candidates,excluded,rewardMin,maxRewardBatch,maxAirdropBatch,airdropRoundCap});
   const b=JSON.parse(budget.summary);
   check(String(BigInt(out.state.fees)-BigInt(previous.fees))===b.quoteFeeLamports,'Planner and reviewed budget differ');
   const airdropTotal=s=>BigInt(s.airdrop)+BigInt(s.airdropReserved);
   const rewardTotal=s=>BigInt(s.reward)+BigInt(s.rewardReserved)+s.owed.reduce((n,x)=>n+BigInt(x.amount),0n);
   check(String(airdropTotal(out.state)-airdropTotal(previous))===b.buybackAirdropBudgetLamports&&String(rewardTotal(out.state)-rewardTotal(previous))===b.holderRewardBudgetLamports,'Planner allocation differs from reviewed budget');
   const result={status:'offline-settlement-simulation',fixtureStatus:'new-plan',boundary,receiptCount:b.receiptCount,rewardReservedLamports:String(BigInt(out.state.rewardReserved)-BigInt(previous.rewardReserved)),airdropReservedLamports:String(BigInt(out.state.airdropReserved)-BigInt(previous.airdropReserved)),rewardBatchCount:out.round.rewardBatches.length,airdropBatchCount:out.round.airdropBatches.length,syntheticAirdropRecipients:out.round.airdropBatches.reduce((n,x)=>n+x.entries.length,0),unallocatedRewardLamports:out.state.reward,unallocatedAirdropLamports:out.state.airdrop,accruedRewardLamports:String(out.state.owed.reduce((n,x)=>n+BigInt(x.amount),0n)),spendableNativeLamports:'0',eligibleRecipients:0,transactionsSent:0,mainnetReady:false};
   db.prepare('INSERT INTO dry_fixture_plans VALUES(?,?,?,?,?)').run(c,boundary,inputHash,JSON.stringify(out.state),JSON.stringify(result));db.exec('COMMIT');return result;
  }catch(e){db.exec('ROLLBACK');throw e}
 }finally{db.close()}
}

// Connect reviewed, assigned fee evidence to the synthetic cohort/quote review.
// Cumulative offline evidence assumes ZERO actual spending; this is explicitly
// not a settlement balance. A production ledger must debit finalized outflows,
// reserve in-flight obligations and independently verify every receipt.
export async function previewOfflineFeeFundedCohort({directory,scope,boundary,balances,costs,candidates,quotes,pool,observedSlot,maxQuoteAgeSlots,transactionsEnabled}){
 check(transactionsEnabled===false&&nat(boundary)&&boundary%INTERVAL===0,'Disabled fixture boundary required');
 const c=campaign(scope),db=open(directory);
 let budget;
 try{
  db.exec('BEGIN');
  try{
   check(db.prepare('SELECT 1 FROM dry_rounds WHERE campaign=? AND boundary=?').get(c,boundary),'No reviewed budget round');
   check(db.prepare('SELECT MAX(boundary) AS b FROM dry_rounds WHERE campaign=?').get(c).b===boundary,'Old budget round cannot be previewed');
   const rows=db.prepare('SELECT fee,airdrop,reward FROM dry_budget WHERE campaign=? AND assigned_boundary<=? ORDER BY evidence_id').all(c,boundary);
   let air=0n,reward=0n;
   for(const r of rows){const split=splitNetNativeFee(r.fee);check(r.airdrop===split.airdropLamports&&r.reward===split.rewardLamports,'Stored allocation mismatch');air+=BigInt(r.airdrop);reward+=BigInt(r.reward)}
   budget={airdropBudgetLamports:String(air),holderRewardLiabilityLamports:String(reward)};
   db.exec('COMMIT');
  }catch(e){db.exec('ROLLBACK');throw e}
 }finally{db.close()}
 const {reviewFixtureCohort}=await import('../signer-rehearsal/fee-funded-cohort.mjs');
 const result=reviewFixtureCohort({budget,balances,costs,candidates,quotes,pool,observedSlot,maxQuoteAgeSlots,transactionsEnabled:false});
 return {...result,boundary,source:'offline-assigned-receipts-zero-actual-spend',notASettlementBalance:true};
}
