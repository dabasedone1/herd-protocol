// Local devnet observation index. Private SQLite data; no signer, transaction or recipient reservation.
// Remote candidates remain observations only. Budget preview accepts synthetic screening only.
import {DatabaseSync} from 'node:sqlite';
import {createHash} from 'node:crypto';
import {openSync,closeSync,lstatSync,mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {DAY,validateDiscoveryScope,validateDiscoveryAnchors,scanDevnetTraderWindow} from './trader-discovery.mjs';
import {planAirdrop} from '../airdrop-plan.mjs';
const check=(ok,m)=>{if(!ok)throw Error(m)};
const uint=x=>Number.isSafeInteger(x)&&x>=0;
const ident=x=>typeof x==='string'&&/^[A-Za-z0-9_-]{1,128}$/.test(x);
const hash=x=>createHash('sha256').update(JSON.stringify(x)).digest('hex');
const str=x=>JSON.stringify(x);
const base58=(x,min,max)=>typeof x==='string'&&x.length>=min&&x.length<=max&&/^[1-9A-HJ-NP-Za-km-z]+$/.test(x);
function config(input){
 check(input?.network==='devnet'&&['fixture-only','read-only'].includes(input.mode)&&Array.isArray(input.sources)&&input.sources.length>0&&input.sources.length<=128,'Devnet discovery configuration required');
 const strict=Object.hasOwn(input,'requireSignedMessages');
 check(!strict||input.requireSignedMessages===true&&input.mode==='read-only','Invalid discovery signed-message mode');
 const sources=input.sources.map(s=>{
  check(ident(s.id)&&uint(s.watermark),'Invalid discovery source');
  if(input.mode==='fixture-only'){check(s.scope===undefined&&s.anchors===undefined,'Fixtures must not contain live scope');return {id:s.id,watermark:s.watermark,scope:null,anchors:[]}}
  const scope=validateDiscoveryScope(s.scope);
  return {id:s.id,watermark:s.watermark,scope,anchors:validateDiscoveryAnchors(scope,s.anchors,s.watermark)};
 }).sort((a,b)=>a.id<b.id?-1:a.id>b.id?1:0);
 check(new Set(sources.map(s=>s.id)).size===sources.length,'Duplicate source');
 if(input.mode==='read-only')check(new Set(sources.map(s=>s.scope.pool)).size===sources.length,'Duplicate pool');
 return {network:'devnet',mode:input.mode,sources,...(strict?{requireSignedMessages:true}:{})};
}
function open(path,readOnly=false){
 const f=lstatSync(path);check(f.isFile()&&!f.isSymbolicLink()&&f.nlink===1&&(f.mode&0o077)===0,'Private regular index file required');
 const db=new DatabaseSync(path,{readOnly});db.exec('PRAGMA foreign_keys=ON; PRAGMA busy_timeout=5000;'+(readOnly?'':' PRAGMA synchronous=FULL;'));return db;
}
function tx(db,write,fn){db.exec(write?'BEGIN IMMEDIATE':'BEGIN');try{const r=fn();db.exec('COMMIT');return r}catch(e){db.exec('ROLLBACK');throw e}}
function use(path,input,fn,readOnly=false){const c=config(input),db=open(path,readOnly);try{const row=db.prepare('SELECT version, config_hash FROM metadata').get();check(row?.version===(c.requireSignedMessages?2:1)&&row.config_hash===hash(c),'Index configuration mismatch');return fn(db,c)}finally{db.close()}}
export function initializeDiscoveryIndex(path,input){
 const c=config(input);const fd=openSync(path,'wx',0o600);closeSync(fd);
 const db=open(path);try{
  db.exec('PRAGMA journal_mode=WAL');
  tx(db,true,()=>{
   db.exec(`
    CREATE TABLE metadata(version INTEGER NOT NULL, config_hash TEXT NOT NULL, mode TEXT NOT NULL);
    CREATE TABLE sources(id TEXT PRIMARY KEY, watermark INTEGER NOT NULL, anchors TEXT NOT NULL, observed_at INTEGER);
    CREATE TABLE trades(signature TEXT PRIMARY KEY, wallet TEXT NOT NULL, slot INTEGER NOT NULL, time INTEGER NOT NULL, position INTEGER NOT NULL${c.requireSignedMessages?', signed_message_digest TEXT NOT NULL':''});
    CREATE INDEX trade_time_wallet ON trades(time,wallet);
    CREATE TABLE trade_sources(signature TEXT NOT NULL REFERENCES trades(signature),source_id TEXT NOT NULL REFERENCES sources(id),PRIMARY KEY(signature,source_id));
    CREATE TABLE windows(source_id TEXT NOT NULL REFERENCES sources(id), prior INTEGER NOT NULL, watermark INTEGER NOT NULL, fingerprint TEXT NOT NULL, PRIMARY KEY(source_id,prior,watermark));
   `);
   db.prepare('INSERT INTO metadata VALUES(?,?,?)').run(c.requireSignedMessages?2:1,hash(c),c.mode);
   const ins=db.prepare('INSERT INTO sources VALUES(?,?,?,NULL)');for(const s of c.sources)ins.run(s.id,s.watermark,str(s.anchors));
  });
 }finally{db.close()}
}
function readSource(db,id){const s=db.prepare('SELECT * FROM sources WHERE id=?').get(id);check(s,'Unknown discovery source');return {watermark:s.watermark,anchors:JSON.parse(s.anchors),observedAt:s.observed_at}}
function normalize(c,sourceId,w){
 const source=c.sources.find(s=>s.id===sourceId);check(source,'Unknown discovery source');
 check(uint(w.priorWatermark)&&uint(w.proposedWatermark)&&w.proposedWatermark>=w.priorWatermark&&uint(w.asOf)&&w.asOf>=90*DAY&&Array.isArray(w.observations)&&w.observations.length<=5000,'Invalid bounded discovery window');
 check(c.requireSignedMessages?w.signedMessageReviewMode===true&&uint(w.signedMessagesVerified)&&w.signedMessagesVerified>=w.observations.length&&w.signedMessagesVerified<=5000&&hex(w.signedEvidenceDigest):!Object.hasOwn(w,'signedMessageReviewMode'),'Missing or unexpected signed discovery window evidence');
 const anchors=c.mode==='fixture-only'?[]:validateDiscoveryAnchors(source.scope,w.candidateAnchors,w.proposedWatermark);
 const rows=w.observations.map(r=>{
  check((c.mode==='fixture-only'?ident(r.signature)&&ident(r.wallet):base58(r.signature,64,88)&&base58(r.wallet,32,44)&&r.kind==='self-funded-buy'&&r.route===source.scope.route&&r.pool===source.scope.pool)&&uint(r.slot)&&r.slot>w.priorWatermark&&r.slot<=w.proposedWatermark&&uint(r.time)&&r.time<=w.asOf&&r.time>=w.asOf-90*DAY&&uint(r.order),'Invalid trade observation');
  check(c.requireSignedMessages?hex(r.signedMessageDigest):!Object.hasOwn(r,'signedMessageDigest'),'Missing or unexpected discovery message digest');
  return {signature:r.signature,wallet:r.wallet,slot:r.slot,time:r.time,order:r.order,...(c.requireSignedMessages?{signedMessageDigest:r.signedMessageDigest}:{})};
 }).sort((a,b)=>a.signature<b.signature?-1:a.signature>b.signature?1:0);
 check(new Set(rows.map(r=>r.signature)).size===rows.length,'Duplicate within discovery window');
 return {priorWatermark:w.priorWatermark,proposedWatermark:w.proposedWatermark,asOf:w.asOf,anchors,rows,...(c.requireSignedMessages?{signedMessagesVerified:w.signedMessagesVerified,signedEvidenceDigest:w.signedEvidenceDigest}:{})};
}
function commitWindow(db,c,sourceId,window,expected){
  const w=normalize(c,sourceId,window),fp=hash(w),current=readSource(db,sourceId);
  const old=db.prepare('SELECT fingerprint FROM windows WHERE source_id=? AND prior=? AND watermark=?').get(sourceId,w.priorWatermark,w.proposedWatermark);
  if(old){check(old.fingerprint===fp,'Conflicting window replay');return {status:'already-indexed',inserted:0,watermark:current.watermark,eligibleRecipients:0,transactionsSent:0}}
  check(current.watermark===w.priorWatermark&&(!expected||str(current)===str(expected))&&(current.observedAt===null||w.asOf>=current.observedAt),'Stale discovery checkpoint');
  if(w.proposedWatermark===w.priorWatermark)return {status:'no-new-finalized-slot',inserted:0,watermark:current.watermark,eligibleRecipients:0,transactionsSent:0};
  if(c.mode==='read-only')for(const [i,a] of w.anchors.entries())check(a.slot>=current.anchors[i].slot&&(a.slot!==current.anchors[i].slot||a.signature===current.anchors[i].signature),'Anchor regressed or changed within slot');
  const get=db.prepare('SELECT * FROM trades WHERE signature=?'),add=db.prepare(c.requireSignedMessages?'INSERT INTO trades VALUES(?,?,?,?,?,?)':'INSERT INTO trades VALUES(?,?,?,?,?)'),link=db.prepare('INSERT INTO trade_sources VALUES(?,?)');
  let inserted=0;
  for(const r of w.rows){
   const old=get.get(r.signature);
   if(old)check(old.wallet===r.wallet&&old.slot===r.slot&&old.time===r.time&&old.position===r.order&&(!c.requireSignedMessages||old.signed_message_digest===r.signedMessageDigest),'Conflicting transaction attribution');
   else{add.run(r.signature,r.wallet,r.slot,r.time,r.order,...(c.requireSignedMessages?[r.signedMessageDigest]:[]));inserted++}
   link.run(r.signature,sourceId);
  }
  db.prepare('INSERT INTO windows VALUES(?,?,?,?)').run(sourceId,w.priorWatermark,w.proposedWatermark,fp);
  db.prepare('UPDATE sources SET watermark=?,anchors=?,observed_at=? WHERE id=?').run(w.proposedWatermark,str(w.anchors),w.asOf,sourceId);
  return {status:'indexed-observations-only',inserted,watermark:w.proposedWatermark,eligibleRecipients:0,transactionsSent:0};
}
function commit(path,input,sourceId,window,expected,pins){
 return use(path,input,(db,c)=>tx(db,true,()=>{
  if(pins)matchCheckpoint(checkpoint(db,c),pins.prior);
  const result=commitWindow(db,c,sourceId,window,expected);
  if(!pins)return result;
  const next=checkpoint(db,c);matchCheckpoint(next,pins.next);
  return {...result,indexCheckpoint:next,checkpointTransitionVerified:true};
 }));
}
// Low-level review-only transition; call via applyDiscoveryValidationTranscript.
// Every source advances together or none does. Pins must come from outside this DB.
export function applyPinnedDiscoveryWindows(path,input,opening,windows,pins){
 check(input?.mode==='read-only'&&opening?.mode==='read-only','Read-only source required');
 return applyWindows(path,input,opening,windows,transitionPins(pins));
}
function applyWindows(path,input,opening,windows,guard){
 const start=config(opening);
 check(Array.isArray(windows)&&windows.length===start.sources.length&&windows.length<=4,'Complete bounded discovery source batch required');
 const byId=new Map(windows.map(w=>[w.sourceId,w.window]));
 check(byId.size===start.sources.length,'Duplicate discovery window source');
 return use(path,input,(db,c)=>tx(db,true,()=>{
  const prior=checkpoint(db,c);if(guard)matchCheckpoint(prior,guard.prior);
  check(c.sources.length===start.sources.length&&c.requireSignedMessages===start.requireSignedMessages,'Discovery source scope or signed-message mode changed');
  const results=[];
  for(const source of start.sources){
   const original=c.sources.find(s=>s.id===source.id),current=readSource(db,source.id),w=byId.get(source.id);
   check(original&&str(original.scope)===str(source.scope)&&current.watermark===source.watermark&&str(current.anchors)===str(source.anchors),'Transcript opening scope or cursor mismatch');
   check(w?.status==='observed-not-committed'&&w.priorWatermark===source.watermark&&w.proposedWatermark>source.watermark,'Incomplete advancing discovery window');
   results.push(commitWindow(db,c,source.id,w,current));
  }
  const next=checkpoint(db,c);if(guard)matchCheckpoint(next,guard.next);
  return {status:'indexed-transcript-observations-only',sources:results.length,priorCheckpoint:prior,indexCheckpoint:next,checkpointTransitionVerified:!!guard,completeHistoryVerified:false,rawReceiptSourceAuthenticated:false,eligibleRecipients:0,transactionsSent:0};
 }));
}
// Reconstruct a bounded sequence in a fresh private disposable database only.
// The caller cannot point this unpinned witness writer at a durable index.
export function deriveDiscoveryWindowSequenceWitness(input,batches){
 check(input?.mode==='read-only'&&Array.isArray(batches)&&batches.length>=1&&batches.length<=8,'Bounded discovery witness sequence required');
 const dir=mkdtempSync(join(tmpdir(),'herd-disc-witness-')),path=join(dir,'index.sqlite');
 try{
  initializeDiscoveryIndex(path,input);
  return batches.map(b=>{
   const r=applyWindows(path,input,b.opening,b.windows,null);
   return {prior:r.priorCheckpoint,next:r.indexCheckpoint};
  });
 }finally{rmSync(dir,{recursive:true,force:true})}
}
export function ingestDiscoveryFixture(path,input,sourceId,window){
 check(input?.mode==='fixture-only','Synthetic fixture mode required');return commit(path,input,sourceId,window);
}
export async function refreshDevnetDiscovery(path,input,sourceId,options){
 check(input?.mode==='read-only','Read-only source required');
 const start=use(path,input,(db,c)=>({source:c.sources.find(s=>s.id===sourceId),checkpoint:readSource(db,sourceId),strict:c.requireSignedMessages===true}));
 const r=await scanDevnetTraderWindow({...options,scope:start.source.scope,anchors:start.checkpoint.anchors,priorWatermark:start.checkpoint.watermark,requireSignedMessages:start.strict});
 if(r.status!=='observed-not-committed')return r;
 return {...r,index:commit(path,input,sourceId,r,start.checkpoint)};
}
// A separately retained commitment over all persisted discovery evidence,
// not just ranking counts, selected wallets or a mutable source watermark.
// Stream deterministically inside the same SQLite read transaction used by
// a pinned ranking; do not export raw rows, addresses or source anchors.
const MAX_INDEX_TRADES=2000000,MAX_INDEX_LINKS=2000000,MAX_INDEX_WINDOWS=200000;
const hex=x=>typeof x==='string'&&/^[a-f0-9]{64}$/.test(x);
const matchCheckpoint=(actual,expected)=>check(expected&&JSON.stringify(actual)===JSON.stringify(expected),'Independent discovery index checkpoint mismatch');
function transitionPins(pins){
 check(pins&&Object.keys(pins).length===2&&pins.prior&&pins.next,'Explicit independent discovery transition required');return structuredClone(pins);
}
function checkpoint(db,c){
 const meta=db.prepare('SELECT version,config_hash,mode FROM metadata LIMIT 2').all();
 check(meta.length===1&&meta[0].version===(c.requireSignedMessages?2:1)&&meta[0].config_hash===hash(c)&&meta[0].mode===c.mode,'Discovery metadata mismatch');
 const digest=createHash('sha256');
 const add=(kind,row)=>digest.update(JSON.stringify([kind,row])+'\n');
 add('config',c);
 const states=new Map(),initials=new Map(c.sources.map(s=>[s.id,s]));
 const sources=db.prepare('SELECT id,watermark,anchors,observed_at FROM sources ORDER BY id LIMIT 129').all();
 check(sources.length===c.sources.length,'Discovery source count mismatch');
 for(const r of sources){
  const original=initials.get(r.id);check(original&&uint(r.watermark)&&r.watermark>=original.watermark&&(r.observed_at===null||uint(r.observed_at)&&r.observed_at>=90*DAY),'Invalid discovery source checkpoint');
  const parsed=JSON.parse(r.anchors),anchors=c.mode==='read-only'?validateDiscoveryAnchors(original.scope,parsed,r.watermark):[];
  check(str(parsed)===str(anchors)&&((r.watermark===original.watermark)===(r.observed_at===null)),'Invalid discovery source anchors or extent');
  if(r.watermark===original.watermark)check(str(anchors)===str(original.anchors),'Opening discovery anchor mismatch');
  if(c.mode==='read-only')for(const [i,a] of anchors.entries())check(a.slot>=original.anchors[i].slot&&(a.slot!==original.anchors[i].slot||a.signature===original.anchors[i].signature),'Discovery anchor regression');
  states.set(r.id,{...r,next:original.watermark,initial:original.watermark});add('source',[r.id,r.watermark,anchors,r.observed_at]);
 }
 let windowCount=0,tradeCount=0,linkCount=0;
 for(const w of db.prepare('SELECT source_id,prior,watermark,fingerprint FROM windows ORDER BY source_id,prior,watermark').iterate()){
  const state=states.get(w.source_id);
  check(++windowCount<=MAX_INDEX_WINDOWS&&state&&uint(w.prior)&&uint(w.watermark)&&w.prior===state.next&&w.watermark>w.prior&&w.watermark<=state.watermark&&hex(w.fingerprint),'Discovery window lineage mismatch or work limit');
  state.next=w.watermark;add('window',[w.source_id,w.prior,w.watermark,w.fingerprint]);
 }
 check([...states.values()].every(s=>s.next===s.watermark),'Discovery window lineage incomplete');
 // Check every row and membership edge. Every transaction has at least
 // one known source, and source-specific position lies inside its window
 // lineage; original window fingerprints are also committed (v1 does not
 // store historical raw RPC windows, so no independent authenticity claim).
 for(const r of db.prepare('SELECT signature,wallet,slot,time,position'+(c.requireSignedMessages?',signed_message_digest':'')+' FROM trades ORDER BY signature').iterate()){
  check(++tradeCount<=MAX_INDEX_TRADES&&(c.mode==='fixture-only'?ident(r.signature)&&ident(r.wallet):base58(r.signature,64,88)&&base58(r.wallet,32,44))&&uint(r.slot)&&uint(r.time)&&uint(r.position),'Invalid discovery trade or work limit');
  if(c.requireSignedMessages)check(hex(r.signed_message_digest),'Invalid stored signed discovery digest');
  add('trade',[r.signature,r.wallet,r.slot,r.time,r.position,...(c.requireSignedMessages?[r.signed_message_digest]:[])]);
 }
 let linkedTrades=0,previous=null;
 for(const r of db.prepare('SELECT l.signature,l.source_id,t.slot,t.time FROM trade_sources l LEFT JOIN trades t ON t.signature=l.signature ORDER BY l.signature,l.source_id').iterate()){
  const state=states.get(r.source_id);
  check(++linkCount<=MAX_INDEX_LINKS&&state&&uint(r.slot)&&r.slot>state.initial&&r.slot<=state.watermark&&uint(r.time)&&state.observed_at!==null&&r.time<=state.observed_at,'Invalid discovery source membership or work limit');
  if(r.signature!==previous){linkedTrades++;previous=r.signature}
  add('link',[r.signature,r.source_id]);
 }
 check(linkedTrades===tradeCount,'Unlinked discovery trade');
 return {schema:c.requireSignedMessages?2:1,network:'devnet',mode:c.mode,...(c.requireSignedMessages?{signedMessageReviewMode:true}:{}),scopeDigest:hash(c),sourceCount:sources.length,windowCount,tradeCount,linkCount,contentDigest:digest.digest('hex'),completeHistoryVerified:false,rawReceiptSourceAuthenticated:false,eligibleRecipients:0,transactionsSent:0};
}
export function deriveDiscoveryIndexCheckpoint(path,input){
 return use(path,input,(db,c)=>tx(db,false,()=>checkpoint(db,c)),true);
}
// Development/review-only checkpoint-bound writer. A next commitment must
// be retained independently (e.g. replay in a disposable witness index);
// deriving it from the destination after writing is not a witness.
export function ingestCheckpointBoundDiscoveryFixture(path,input,sourceId,window,pins){
 check(input?.mode==='fixture-only','Synthetic fixture mode required');
 return commit(path,input,sourceId,window,null,transitionPins(pins));
}
export async function refreshCheckpointBoundDevnetDiscovery(path,input,sourceId,options,pins){
 check(input?.mode==='read-only','Read-only source required');
 const guard=transitionPins(pins);
 const start=use(path,input,(db,c)=>tx(db,false,()=>{
  matchCheckpoint(checkpoint(db,c),guard.prior);
  const source=c.sources.find(s=>s.id===sourceId);check(source,'Unknown discovery source');
  return {source,checkpoint:readSource(db,sourceId),strict:c.requireSignedMessages===true};
 }));
 const r=await scanDevnetTraderWindow({...options,scope:start.source.scope,anchors:start.checkpoint.anchors,priorWatermark:start.checkpoint.watermark,requireSignedMessages:start.strict});
 if(r.status!=='observed-not-committed')return r;
 return {...r,index:commit(path,input,sourceId,r,start.checkpoint,guard)};
}
export function readDiscoveryRanking(path,input,{asOf,excludedWallets=[],expectedCheckpoint}){
 check(uint(asOf)&&asOf>=90*DAY&&Array.isArray(excludedWallets)&&excludedWallets.every(ident),'Invalid ranking inputs');
 return use(path,input,(db,c)=>tx(db,false,()=>{
  const indexCheckpoint=expectedCheckpoint===undefined&&!c.requireSignedMessages?null:checkpoint(db,c);
  if(expectedCheckpoint!==undefined)matchCheckpoint(indexCheckpoint,expectedCheckpoint);
  const checkpoints=db.prepare('SELECT id,watermark,observed_at FROM sources ORDER BY id').all();
  check(checkpoints.every(s=>s.observed_at===null||s.observed_at<=asOf),'Ranking precedes indexed observations');
  const rows=db.prepare('SELECT wallet,COUNT(*) AS swaps90d,MAX(time) AS lastSwapAt FROM trades WHERE time BETWEEN ? AND ? GROUP BY wallet ORDER BY lastSwapAt DESC, swaps90d DESC,wallet ASC LIMIT 200001').all(asOf-90*DAY,asOf);
  check(rows.length<=200000,'Ranking observation capacity exceeded');
  const excluded=new Set(excludedWallets),queue=rows.filter(r=>!excluded.has(r.wallet)).map(r=>({...r}));
  return {network:'devnet',mode:c.mode,status:'ranked-observations-not-recipients',checkpoints,...(indexCheckpoint?{indexCheckpoint}:{}),uniqueWallets:rows.length,queue,completeHistoryVerified:false,eligibleRecipients:0,transactionsSent:0};
 }));
}
export async function previewDiscoveryFixtureBatch(path,input,{asOf,excludedWallets=[],screening,minBalanceLamports,availableRaw,walletLamports,estimateReserve,quoteExactOut}){
 check(input?.mode==='fixture-only'&&typeof minBalanceLamports==='bigint'&&minBalanceLamports>=0n&&screening instanceof Map,'Fixture screening only');
 const ranking=readDiscoveryRanking(path,input,{asOf,excludedWallets});
 const pending=ranking.queue.filter(({wallet})=>{
  const s=screening.get(wallet);
  return s?.screening==='clear'&&s.alreadyHolds===false&&uint(s.observedAt)&&s.observedAt<=asOf&&asOf-s.observedAt<=3600000&&typeof s.balanceLamports==='bigint'&&s.balanceLamports>=minBalanceLamports;
 }).map(r=>r.wallet);
 const plan=await planAirdrop({pending,decimals:6,availableRaw,walletLamports,estimateReserve,quoteExactOut});
 return {...plan,network:'devnet',mode:'fixture-only',screenedFixtureCount:pending.length,eligibleRecipients:0,transactionsSent:0};
}
