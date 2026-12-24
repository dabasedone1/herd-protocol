// Isolated private SQLite projection of paired, independently replayed journals.
// No arbitrary feed import, network, signer, payout planning or public endpoint.
import {DatabaseSync} from 'node:sqlite';
import {createHash} from 'node:crypto';
import {lstatSync,realpathSync,openSync,closeSync} from 'node:fs';
import {dirname,resolve,sep} from 'node:path';
import {derivePairedDevnetProjection,assertDevnetProjectionAdvance} from './continuous-devnet-read-model.mjs';
import {readCombinedProgressStore} from './combined-progress-store.mjs';
import {readLaunchBudgetProgress} from './launch-budget-progress.mjs';

const check=(v,m)=>{if(!v)throw Error(m)};
const sha=s=>createHash('sha256').update(s).digest('hex');
const canonical=x=>Array.isArray(x)?x.map(canonical):x&&typeof x==='object'?Object.fromEntries(Object.keys(x).sort().map(k=>[k,canonical(x[k])])):x;
const json=x=>JSON.stringify(canonical(x));
const digest=x=>typeof x==='string'&&/^[a-f0-9]{64}$/.test(x);
const address=x=>typeof x==='string'&&/^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(x);
const nat=x=>Number.isSafeInteger(x)&&x>=0;
const HISTORY=['receipts','buybacks','airdrops','payouts','ledger','custodyCredits','observedBuys','observedPaymentBatches'];
const WALLET_HISTORY=['payouts','airdrops','observedBuys','observedLots'];
const MAX_ROWS=500000,MAX_BYTES=256*1024*1024,MAX_ROW_BYTES=512000;
function validProgress(p){
 const keys=['planDigest','digest','previousDigest','matchedAcquisitionReceipts','matchedSettlementReceipts','retainedNativeLamports','reservedInventoryRaw','reservationReleaseAuthorized','retryAuthorized'];
 return p&&typeof p==='object'&&Object.keys(p).length===keys.length&&keys.every(k=>Object.hasOwn(p,k))&&digest(p.planDigest)&&digest(p.digest)&&(p.previousDigest===null||digest(p.previousDigest))&&nat(p.matchedAcquisitionReceipts)&&p.matchedAcquisitionReceipts<=1&&nat(p.matchedSettlementReceipts)&&p.matchedSettlementReceipts<=10000&&[p.retainedNativeLamports,p.reservedInventoryRaw].every(n=>typeof n==='string'&&/^(0|[1-9][0-9]{0,24})$/.test(n))&&p.reservationReleaseAuthorized===false&&p.retryAuthorized===false;
}
function validBudget(p){
 const keys=['scenarioDigest','digest','previousDigest','reviewDigest','reservationReleaseAuthorized','retryAuthorized'];
 return p&&typeof p==='object'&&Object.keys(p).length===keys.length&&keys.every(k=>Object.hasOwn(p,k))&&[p.scenarioDigest,p.digest,p.reviewDigest].every(digest)&&(p.previousDigest===null||digest(p.previousDigest))&&p.reservationReleaseAuthorized===false&&p.retryAuthorized===false;
}
const bound=s=>s.requireSettlementProgress===true||s.requireLaunchBudgetProgress===true;
const version=s=>s.requireLaunchBudgetProgress===true?3:s.requireSettlementProgress===true?2:1;
function scope(s){
 check(s?.network==='devnet'&&s.mode==='read-only'&&typeof s.campaign==='string'&&/^[A-Za-z0-9_-]{1,100}$/.test(s.campaign)&&address(s.mint)&&Array.isArray(s.pools)&&s.pools.length===2&&s.pools.every(address)&&new Set(s.pools).size===2&&!s.pools.includes(s.mint),'Private devnet indexed scope required');
 check(s.requireSettlementProgress===undefined||s.requireSettlementProgress===true,'Explicit indexed settlement progress scope required');
 check(s.requireLaunchBudgetProgress===undefined||s.requireLaunchBudgetProgress===true,'Explicit indexed launch budget scope required');
 return json({network:s.network,mode:s.mode,campaign:s.campaign,mint:s.mint,pools:[...s.pools].sort(),...(s.requireSettlementProgress===true?{requireSettlementProgress:true}:{}),...(s.requireLaunchBudgetProgress===true?{requireLaunchBudgetProgress:true}:{})});
}
function privatePath(file,create=false){
 const path=resolve(file),parent=dirname(path),dir=lstatSync(parent);
 check(dir.isDirectory()&&realpathSync(parent)===parent&&(dir.mode&0o077)===0,'Private non-symlink indexed directory required');
 if(create)closeSync(openSync(path,'wx',0o600));
 const f=lstatSync(path);check(f.isFile()&&f.nlink===1&&(f.mode&0o077)===0,'Private unlinked indexed database required');return path;
}
function open(file,readOnly=false){
 const db=new DatabaseSync(privatePath(file),{readOnly});
 try{db.exec('PRAGMA busy_timeout=5000; PRAGMA foreign_keys=ON; PRAGMA trusted_schema=OFF;');return db}catch(e){db.close();throw e}
}
function tx(db,write,fn){
 db.exec(write?'BEGIN IMMEDIATE':'BEGIN');
 try{const x=fn();db.exec('COMMIT');return x}catch(e){db.exec('ROLLBACK');throw e}
}
function assertScope(db,s){check(db.prepare('SELECT scope FROM deployment WHERE id=1').get()?.scope===scope(s),'Indexed campaign scope mismatch')}
function readHead(db,s){
 assertScope(db,s);const row=db.prepare('SELECT * FROM generation WHERE id=1').get();
 if(!row)return null;
 check(Buffer.byteLength(row.metadata)<=MAX_ROW_BYTES&&Buffer.byteLength(row.analytics)<=MAX_ROW_BYTES&&sha(row.metadata)===row.metadata_hash&&sha(row.analytics)===row.analytics_hash,'Indexed generation checksum mismatch');
 const meta=JSON.parse(row.metadata),analytics=JSON.parse(row.analytics);
 check(digest(meta.viewDigest)&&scope(meta)===scope(s)&&meta.slot===row.slot&&nat(meta.observedThrough)&&analytics.viewDigest===meta.viewDigest&&analytics.slot===meta.slot&&analytics.observedThrough===meta.observedThrough&&analytics.network==='devnet'&&analytics.campaign===s.campaign&&analytics.mint===s.mint&&json([...analytics.pools].sort())===json([...s.pools].sort())&&analytics.publicFeedEligible===false&&analytics.transactionsEnabled===false&&analytics.transactionsSent===0&&analytics.updatedAt===null,'Invalid indexed generation stamp');
 for(const k of ['mixed','holder'])check(nat(meta[k]?.index)&&digest(meta[k]?.opening)&&digest(meta[k]?.head),'Invalid indexed lineage');
 check((s.requireSettlementProgress===true?validProgress(meta.settlementProgress):meta.settlementProgress===undefined)&&json(meta.settlementProgress??null)===json(analytics.settlementProgress??null),'Indexed progress stamp mismatch');
 check((s.requireLaunchBudgetProgress===true?validBudget(meta.launchBudgetProgress):meta.launchBudgetProgress===undefined)&&json(meta.launchBudgetProgress??null)===json(analytics.launchBudgetProgress??null),'Indexed launch budget stamp mismatch');
 check(nat(meta.slot)&&json(meta)===row.metadata&&json(analytics)===row.analytics,'Noncanonical indexed generation');
 return {meta,analytics,metadataBody:row.metadata,analyticsBody:row.analytics};
}
export function initializeIndexedDevnetModel(file,s){
 const pinned=scope(s);privatePath(file,true);const db=open(file);
 try{
  db.exec('PRAGMA journal_mode=DELETE; PRAGMA synchronous=FULL;');
  tx(db,true,()=>{
   db.exec(`CREATE TABLE deployment(id INTEGER PRIMARY KEY CHECK(id=1),scope TEXT NOT NULL) STRICT;
   CREATE TABLE generation(id INTEGER PRIMARY KEY CHECK(id=1),slot INTEGER NOT NULL,metadata TEXT NOT NULL,metadata_hash TEXT NOT NULL,analytics TEXT NOT NULL,analytics_hash TEXT NOT NULL) STRICT;
   CREATE TABLE wallet(address TEXT PRIMARY KEY,body TEXT NOT NULL,checksum TEXT NOT NULL) STRICT;
   CREATE TABLE history(owner TEXT NOT NULL,kind TEXT NOT NULL,ordinal INTEGER NOT NULL,body TEXT NOT NULL,checksum TEXT NOT NULL,PRIMARY KEY(owner,kind,ordinal)) STRICT;`);
   db.prepare('INSERT INTO deployment VALUES(1,?)').run(pinned);
  });
 }finally{db.close()}
}
async function pairedProjection(s,input){
 const pinned=scope(s);
 check(input?.network===s.network&&input.mode===s.mode&&input.campaign===s.campaign,'Indexed source scope mismatch');
 const source=structuredClone(input),guard=source.combinedProgressStore,budgetGuard=source.launchBudgetProgressStore;
 check((s.requireSettlementProgress===true)===(guard!==undefined),'Indexed settlement progress scope and guard must agree');
 check((s.requireLaunchBudgetProgress===true)===(budgetGuard!==undefined),'Indexed launch budget scope and guard must agree');
 const next=await derivePairedDevnetProjection(source);
 if(guard!==undefined){
  // The private store is independently pinned and freshly reviewed; the
  // projected receipt pair must be exactly the pair that witness reviewed.
  const {directory,reviewInput,expectedPlanDigest,expectedCurrentDigest}=guard;
  check(reviewInput?.paired&&['mixedDir','holderDir'].every(k=>realpathSync(reviewInput.paired[k])===realpathSync(source[k])),'Indexed progress source directory mismatch');
  const {witness:w}=await readCombinedProgressStore(directory,{reviewInput,expectedPlanDigest,expectedCurrentDigest});
  const meta=next.metadata;
  check(w.pair.mixedChecksum===meta.mixed.head&&w.pair.holderChecksum===meta.holder.head&&w.pair.watermark===meta.slot&&w.pair.asOf===meta.observedThrough,'Indexed progress paired checkpoint mismatch');
  // Bind count-only retained obligations into the private generation. Never
  // project a plan, path, candidate identity or claimed spend authority.
  const progress={planDigest:w.planDigest,digest:w.digest,previousDigest:w.previousDigest,matchedAcquisitionReceipts:w.matchedAcquisitionReceipts,matchedSettlementReceipts:w.matchedSettlementReceipts,retainedNativeLamports:w.retainedNativeLamports,reservedInventoryRaw:w.reservedInventoryRaw,reservationReleaseAuthorized:false,retryAuthorized:false};
  check(validProgress(progress)&&['mixed','holder'].every(k=>w[k].lineageIndex===meta[k].index&&w[k].lineageOpening===meta[k].opening&&w[k].lineageHead===meta[k].head),'Indexed progress journal lineage mismatch');
  meta.requireSettlementProgress=true;meta.settlementProgress=progress;
  meta.viewDigest=sha(json({observationViewDigest:meta.viewDigest,settlementProgress:progress}));
  next.analytics.settlementProgress=progress;
 }
 if(budgetGuard!==undefined){
  const {directory,reviewInput,expectedCurrentDigest}=budgetGuard;
  check(reviewInput&&['mixedDir','holderDir'].every(k=>realpathSync(reviewInput[k])===realpathSync(source[k])),'Indexed launch budget source directory mismatch');
  const {witness:w}=await readLaunchBudgetProgress(directory,{reviewInput,expectedCurrentDigest});
  const meta=next.metadata;
  check(w.pair.mixedChecksum===meta.mixed.head&&w.pair.holderChecksum===meta.holder.head&&w.pair.watermark===meta.slot&&w.pair.asOf===meta.observedThrough,'Indexed launch budget paired checkpoint mismatch');
  check(['mixed','holder'].every(k=>w[k].lineageIndex===meta[k].index&&w[k].lineageOpening===meta[k].opening&&w[k].lineageHead===meta[k].head),'Indexed launch budget journal lineage mismatch');
  const stamp={scenarioDigest:w.scenarioDigest,digest:w.digest,previousDigest:w.previousDigest,reviewDigest:w.reviewDigest,reservationReleaseAuthorized:false,retryAuthorized:false};
  check(validBudget(stamp),'Invalid launch budget stamp');
  meta.requireLaunchBudgetProgress=true;meta.launchBudgetProgress=stamp;
  meta.viewDigest=sha(json({observationViewDigest:meta.viewDigest,launchBudgetProgress:stamp}));
  next.analytics.launchBudgetProgress=stamp;
 }
 check(scope(next.metadata)===pinned,'Indexed projection scope mismatch');return next;
}
function guardBudgetAdvance(prior,next){
 const p=prior.launchBudgetProgress,n=next.launchBudgetProgress;
 if(p===undefined&&n===undefined)return;
 check(validBudget(p)&&validBudget(n)&&p.scenarioDigest===n.scenarioDigest,'Indexed launch budget scenario changed');
 check(json(p)===json(n)||n.previousDigest===p.digest,'Indexed launch budget checkpoint skipped or rolled back');
}
function guardProgressAdvance(prior,next){
 const p=prior.settlementProgress,n=next.settlementProgress;
 if(p===undefined&&n===undefined)return;
 check(p!==undefined&&n!==undefined,'Separate indexed progress-bound generation required; cannot add or remove guard');
 check(p.planDigest===n.planDigest&&p.retainedNativeLamports===n.retainedNativeLamports&&p.reservedInventoryRaw===n.reservedInventoryRaw&&n.matchedAcquisitionReceipts>=p.matchedAcquisitionReceipts&&n.matchedSettlementReceipts>=p.matchedSettlementReceipts,'Indexed progress plan or retained obligations changed');
 check(json(p)===json(n)||n.previousDigest===p.digest,'Indexed progress checkpoint skipped or rolled back');
}
function boundedRows(){
 let rows=0,bytes=0;
 return str=>{check(typeof str==='string','Invalid indexed body');const size=Buffer.byteLength(str);bytes+=size;check(++rows<=MAX_ROWS&&size<=MAX_ROW_BYTES&&bytes<=MAX_BYTES,'Indexed projection size bound');return str};
}
const sortKeys=xs=>[...xs].sort();
function* projectionRows(next){
 const meta=next.metadata,bounded=boundedRows();
 yield ['metadata',bounded(json(meta))];
 yield ['analytics',bounded(json({...next.analytics,viewDigest:meta.viewDigest}))];
 const wallets=sortKeys(next.wallets.keys());
 function parts(w){
  const r=next.wallets.get(w);check(address(w)&&r.address===w,'Invalid indexed wallet');
  const {records,...base}=r,{payouts,airdrops,observedBuys,observedLots,...fields}=records;
  return {base,fields,lists:{payouts,airdrops,observedBuys,observedLots}};
 }
 for(const w of wallets){
  const {base,fields,lists}=parts(w),counts=Object.fromEntries(WALLET_HISTORY.map(k=>[k,lists[k]===null?null:lists[k].length]));
  const body=bounded(json({...base,viewDigest:meta.viewDigest,records:fields,historyCounts:counts}));
  yield ['wallet',w,body,sha(json([meta.viewDigest,w,body]))];
 }
 function* history(owner,kind,items){
  check(Array.isArray(items),'Invalid indexed history');
  for(let i=0;i<items.length;i++){const body=bounded(json(items[i]));yield ['history',owner,kind,i,body,sha(json([meta.viewDigest,owner,kind,i,body]))]}
 }
 for(const k of sortKeys(HISTORY))yield* history('',k,next.histories[k]);
 for(const w of wallets){const {lists}=parts(w);for(const k of sortKeys(WALLET_HISTORY))if(lists[k]!==null)yield* history(w,k,lists[k])}
}
// The expected checkpoint is computed over ordered, framed canonical rows
// from paired source journals, not from database metadata or stored checksums.
function commitRows(meta,rows){
 const hash=createHash('sha256');hash.update('herd-private-devnet-indexed-checkpoint-v1\n');
 const bounded=boundedRows();let walletCount=0,historyCount=0,headers=0,sourceCheckpoint;
 for(const row of rows){
  const kind=row[0],body=bounded(row.at(kind==='metadata'||kind==='analytics'?1:-2));
  if(kind==='metadata'||kind==='analytics'){
   check(headers===(kind==='metadata'?0:1),'Invalid indexed commitment headers');headers++;
   if(kind==='metadata')sourceCheckpoint=sha(body);
  }else if(kind==='wallet'){
   check(headers===2&&address(row[1])&&row[3]===sha(json([meta.viewDigest,row[1],body])),'Indexed wallet checksum mismatch');walletCount++;
  }else{
   check(headers===2&&kind==='history'&&(row[1]===''?HISTORY.includes(row[2]):address(row[1])&&WALLET_HISTORY.includes(row[2]))&&nat(row[3])&&row[5]===sha(json([meta.viewDigest,row[1],row[2],row[3],body])),'Indexed history checksum mismatch');historyCount++;
  }
  // JSON framing binds every field and the complete row body; even a
  // recomputed row checksum cannot replace the separately kept digest.
  hash.update(JSON.stringify(row)+'\n');
 }
 check(headers===2,'Missing indexed commitment headers');
 return Object.freeze({version:version(meta),...JSON.parse(scope(meta)),slot:meta.slot,observedThrough:meta.observedThrough,viewDigest:meta.viewDigest,sourceCheckpoint,contentDigest:hash.digest('hex'),walletCount,historyCount,publicFeedEligible:false,transactionsSent:0,...(meta.requireSettlementProgress===true?{settlementProgress:structuredClone(meta.settlementProgress)}:{}),...(meta.requireLaunchBudgetProgress===true?{launchBudgetProgress:structuredClone(meta.launchBudgetProgress)}:{})});
}
export async function deriveIndexedDevnetExpectedCheckpoint(s,input){
 const next=await pairedProjection(s,input);
 return commitRows(next.metadata,projectionRows(next));
}
function auditInTransaction(db,s,expected,{captureProof=false}={}){
 check(expected?.version===version(s)&&(s.requireLaunchBudgetProgress===true?validBudget(expected.launchBudgetProgress):expected.launchBudgetProgress===undefined)&&(s.requireSettlementProgress===true?validProgress(expected.settlementProgress):expected.settlementProgress===undefined)&&scope(expected)===scope(s)&&nat(expected.slot)&&nat(expected.observedThrough)&&digest(expected.viewDigest)&&digest(expected.sourceCheckpoint)&&digest(expected.contentDigest)&&nat(expected.walletCount)&&nat(expected.historyCount)&&expected.walletCount+expected.historyCount+2<=MAX_ROWS&&expected.publicFeedEligible===false&&expected.transactionsSent===0,'Independent devnet checkpoint required');
 const g=readHead(db,s);check(g&&g.meta.slot===expected.slot&&g.meta.observedThrough===expected.observedThrough&&g.meta.viewDigest===expected.viewDigest&&sha(g.metadataBody)===expected.sourceCheckpoint,'Independent indexed checkpoint mismatch');
 const walletProof=captureProof?new Map():null,historyProof=captureProof?new Map():null;
 function* storedRows(){
  yield ['metadata',g.metadataBody];yield ['analytics',g.analyticsBody];
  let count=0;
  for(const r of db.prepare('SELECT address,body,checksum FROM wallet ORDER BY address COLLATE BINARY').iterate()){
   check(++count<=expected.walletCount,'Independent indexed wallet count mismatch');
   if(walletProof)walletProof.set(r.address,r.checksum);
   yield ['wallet',r.address,r.body,r.checksum];
  }
  check(count===expected.walletCount,'Independent indexed wallet count mismatch');count=0;
  for(const r of db.prepare('SELECT owner,kind,ordinal,body,checksum FROM history ORDER BY owner COLLATE BINARY,kind COLLATE BINARY,ordinal').iterate()){
   check(++count<=expected.historyCount,'Independent indexed history count mismatch');
   if(historyProof)historyProof.set(json([r.owner,r.kind,r.ordinal]),r.checksum);
   yield ['history',r.owner,r.kind,r.ordinal,r.body,r.checksum];
  }
  check(count===expected.historyCount,'Independent indexed history count mismatch');
 }
 const actual=commitRows(g.meta,storedRows());
 check(json(actual)===json(expected),'Independent indexed content mismatch');
 if(!captureProof)return Object.freeze({status:'matches-independent-devnet-checkpoint',...actual});
 // Proofs never leave the private reader. They bind row bodies to an
 // independently supplied commitment that was fully audited in one snapshot.
 const metadataDigest=sha(g.metadataBody),analyticsDigest=sha(g.analyticsBody);
 return Object.freeze({
  head(x){check(sha(x.metadataBody)===metadataDigest&&sha(x.analyticsBody)===analyticsDigest,'Audited devnet generation changed; obtain a new independent checkpoint')},
  wallet(w,row){check(walletProof.has(w)?row&&row.checksum===walletProof.get(w):row===undefined,'Audited devnet wallet mismatch')},
  history(owner,kind,row){check(historyProof.get(json([owner,kind,row.ordinal]))===row.checksum,'Audited devnet history mismatch')}
 });
}
// Offline, read-only, single SQL snapshot. The expected argument must be
// retained independently, or re-derived from independently validated evidence.
// No database method can produce a new trusted expected checkpoint.
export function auditIndexedDevnetGeneration(file,s,expected){
 scope(s);const db=open(file,true);
 try{return tx(db,false,()=>auditInTransaction(db,s,expected))}finally{db.close()}
}
// Legacy local projection rebuild, useful for diagnostics only. A writer that
// must defend against restored DB/source history needs the explicit witness
// transition below; neither DB metadata nor a locally rehashed row is a witness.
export async function advanceIndexedDevnetModel(file,s,input){
 return advanceIndexed(file,s,input,null);
}
// The two separately retained checkpoints must be obtained from a trusted
// external observation/review process. This function checks consistency, not
// authenticity of that process. Null prior is explicit first generation only.
export async function advanceCheckpointBoundDevnetModel(file,s,input,transition){
 check(transition&&Object.hasOwn(transition,'prior')&&Object.hasOwn(transition,'next')&&(transition.prior===null||transition.prior&&typeof transition.prior==='object')&&transition.next&&typeof transition.next==='object','Explicit independent prior and next checkpoints required');
 const pinned=JSON.parse(scope(s)),guard=structuredClone({prior:transition.prior,next:transition.next});
 return advanceIndexed(file,pinned,input,guard);
}
async function advanceIndexed(file,s,input,guard){
 check(!bound(s)||guard!==null,'Independent indexed transition required for progress-bound generation');
 const source=structuredClone(input),parent=dirname(privatePath(file));
 const contains=(a,b)=>a===b||b.startsWith(a+sep);
 check(parent!==realpathSync(source.mixedDir)&&parent!==realpathSync(source.holderDir),'Separate indexed projection directory required');
 if(source.launchBudgetProgressStore!==undefined){
  check(guard!==null,'Independent indexed transition required for launch budget generation');
  for(const dir of [source.mixedDir,source.holderDir,source.launchBudgetProgressStore.directory]){
   const p=realpathSync(dir);check(!contains(p,parent)&&!contains(parent,p),'Separate indexed launch budget directory required');
  }
 }
 if(source.combinedProgressStore!==undefined){
  check(guard!==null,'Independent indexed transition required for progress-bound generation');
  // The database must not be placed in the source or progress journal
  // tree. Sibling private directories are sufficient for local isolation.
  const progress=source.combinedProgressStore;
  for(const dir of [source.mixedDir,source.holderDir,progress.directory,...(progress.reviewInput?.reservation?.roundDirectories??[])]){
   const p=realpathSync(dir);check(!contains(p,parent)&&!contains(parent,p),'Separate indexed progress directory required');
  }
 }
 const next=await pairedProjection(s,source),meta=next.metadata;
 // Recompute the proposed full generation from the paired journals. A
 // separate witness must agree before any DB write is attempted.
 const proposed=commitRows(meta,projectionRows(next));
 if(guard)check(json(proposed)===json(guard.next),'Proposed generation differs from independent next checkpoint');
 const db=open(file);
 try{
  db.exec('PRAGMA synchronous=FULL;');
  return tx(db,true,()=>{
   const prior=readHead(db,s);
   if(prior?.meta.settlementProgress!==undefined)check(guard!==null,'Independent indexed transition required for progress-bound generation');
   if(guard){
    if(guard.prior===null){
     check(prior===null&&db.prepare('SELECT COUNT(*) AS n FROM wallet').get().n===0&&db.prepare('SELECT COUNT(*) AS n FROM history').get().n===0,'Independent initial checkpoint requires empty indexed generation');
    }else{
     check(prior!==null,'Independent prior checkpoint missing from indexed generation');
     const audited=auditInTransaction(db,s,guard.prior),{status,...actual}=audited;
     check(json(actual)===json(guard.prior),'Independent prior checkpoint differs');
    }
   }
   if(prior){
    guardProgressAdvance(prior.meta,meta);guardBudgetAdvance(prior.meta,meta);
    assertDevnetProjectionAdvance(prior.meta,next);
    if(prior.meta.slot===meta.slot){
     // A replay is successful only if every row still agrees with the source.
     auditInTransaction(db,s,guard?guard.next:proposed);
     return {status:'replay',slot:meta.slot,viewDigest:meta.viewDigest,transactionsSent:0,...(guard?{checkpointTransitionVerified:true}:{} )}
    }
   }
   db.exec('DELETE FROM history; DELETE FROM wallet;');
   const insert=db.prepare('INSERT INTO history VALUES(?,?,?,?,?)'),wallet=db.prepare('INSERT INTO wallet VALUES(?,?,?)');
   let metadata,analytics;
   for(const row of projectionRows(next)){
    const [kind,...fields]=row;
    if(kind==='metadata')metadata=fields[0];else if(kind==='analytics')analytics=fields[0];
    else if(kind==='wallet')wallet.run(...fields);else insert.run(...fields);
   }
   db.prepare('INSERT OR REPLACE INTO generation VALUES(1,?,?,?,?,?)').run(meta.slot,metadata,sha(metadata),analytics,sha(analytics));
   // Read back every row in the same uncommitted transaction; silent storage
   // corruption or incomplete inserts cannot move the published watermark.
   auditInTransaction(db,s,guard?guard.next:proposed);

   return {status:'indexed-private-observation',slot:meta.slot,viewDigest:meta.viewDigest,walletCount:next.wallets.size,transactionsSent:0,...(guard?{checkpointTransitionVerified:true}:{} )};
  });
 }finally{db.close()}
}
// Read a single consistent SQL snapshot per call; require the same digest for
// subsequent pages. No re-stamping, no evidence replay and no public route.
export function indexedDevnetReaders(file,s){
 return openPrivateReaders(file,s);
}
// A separate unsigned local rehearsal of witness-bound serving. The retained
// expected checkpoint must come from the paired journals or an independent
// trusted source, never the database. This is a static archived generation,
// not an authenticated live witness or public endpoint. Explicit reopen is
// necessary to use an independently reviewed newer generation.
export function checkpointBoundDevnetReaders(file,s,expected){
 check(expected&&typeof expected==='object','Independent devnet checkpoint required');
 return openPrivateReaders(file,s,structuredClone(expected));
}
function openPrivateReaders(file,s,expectedCheckpoint){
 const pinned=JSON.parse(scope(s));
 check(!bound(pinned)||expectedCheckpoint!==undefined,'Independent checkpoint required for progress-bound reader');
 const db=open(file,true);let proof=null;
 try{
  assertScope(db,pinned);
  if(expectedCheckpoint!==undefined)proof=tx(db,false,()=>auditInTransaction(db,pinned,expectedCheckpoint,{captureProof:true}));
 }catch(e){db.close();throw e}let closed=false;
 function read(fn,expected){
  check(!closed,'Indexed reader closed');
  return tx(db,false,()=>{
   const g=readHead(db,pinned);check(g,'No indexed generation');
   if(proof)proof.head(g);
   check(expected===undefined||expected===g.meta.viewDigest,'Indexed generation changed; restart pagination');
   return fn(g)
  });
 }
 function page(g,owner,kind,total,options={}){
  const {offset=0,limit=100,viewDigest}=options;
  check(nat(total)&&nat(offset)&&offset<=total&&Number.isSafeInteger(limit)&&limit>=1&&limit<=100&&(offset===0||viewDigest===g.meta.viewDigest),'Invalid indexed page or missing generation digest');
  const rows=db.prepare('SELECT ordinal,body,checksum FROM history WHERE owner=? AND kind=? AND ordinal>=? ORDER BY ordinal LIMIT ?').all(owner,kind,offset,limit);
  check(rows.length===Math.min(limit,total-offset),'Indexed history count mismatch');
  return {rows:rows.map((r,i)=>{check(r.ordinal===offset+i&&r.checksum===sha(json([g.meta.viewDigest,owner,kind,r.ordinal,r.body])),'Indexed history checksum mismatch');if(proof)proof.history(owner,kind,r);return JSON.parse(r.body)}),total,nextOffset:offset+rows.length<total?offset+rows.length:null,viewDigest:g.meta.viewDigest};
 }
 function wallet(g,w){
  check(address(w),'Invalid indexed wallet');const r=db.prepare('SELECT body,checksum FROM wallet WHERE address=?').get(w);
  if(proof)proof.wallet(w,r);
  if(!r)return null;
  check(r.checksum===sha(json([g.meta.viewDigest,w,r.body])),'Indexed wallet checksum mismatch');
  const x=JSON.parse(r.body);check(x.address===w&&x.slot===g.meta.slot&&x.viewDigest===g.meta.viewDigest&&x.network==='devnet'&&x.publicFeedEligible===false&&x.transactionsSent===0,'Invalid indexed wallet stamp');return x;
 }
 return Object.freeze({
  readAnalytics:expected=>read(g=>g.analytics,expected),
  readHistory:(kind,opts={})=>read(g=>{check(HISTORY.includes(kind),'Unknown indexed history');return page(g,'',kind,g.analytics.historyCounts[kind],opts)},opts.viewDigest),
  readWallet:(w,expected)=>read(g=>{const x=wallet(g,w);if(!x)return null;const {historyCounts,...base}=x;
   for(const k of WALLET_HISTORY)base.records[k]=historyCounts[k]===null?null:page(g,w,k,historyCounts[k]).rows;return base},expected),
  readWalletHistory:(w,kind,opts={})=>read(g=>{check(WALLET_HISTORY.includes(kind),'Unknown indexed wallet history');const x=wallet(g,w);if(!x||x.historyCounts[kind]===null)return null;return page(g,w,kind,x.historyCounts[kind],opts)},opts.viewDigest),
  close:()=>{if(!closed){closed=true;proof=null;db.close()}}
 });
}
