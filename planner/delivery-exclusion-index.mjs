// Devnet delivery evidence may BLOCK a wallet; it can never authorize a recipient.
// Private, append-only observation index; no payment state, token construction or signer.
import {DatabaseSync} from 'node:sqlite';
import {openSync,closeSync,lstatSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {verifyParsedSignedMessage} from './signed-message-audit.mjs';
import {assertCanonicalTokenAta} from './canonical-ata.mjs';
import {auditDropPacket} from './drop-receipt-evidence.mjs';
import {readFixedDeliveryObservation} from './buyback-delivery-evidence.mjs';
const check=(ok,m)=>{if(!ok)throw Error(m)};
const uint=x=>Number.isSafeInteger(x)&&x>=0;
const id=x=>typeof x==='string'&&/^[A-Za-z0-9_-]{1,64}$/.test(x);
const base58=(x,min,max)=>typeof x==='string'&&x.length>=min&&x.length<=max&&/^[1-9A-HJ-NP-Za-km-z]+$/.test(x);
const TOKEN='TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA';
const sort=(a,b)=>a<b?-1:a>b?1:0;
const canonical=x=>Array.isArray(x)?x.map(canonical):x&&typeof x==='object'?Object.fromEntries(Object.keys(x).sort().map(k=>[k,canonical(x[k])])):x;
const hash=x=>createHash('sha256').update(JSON.stringify(canonical(x))).digest('hex');
function scope(c){
 check(c?.network==='devnet'&&['read-only','fixture-only'].includes(c.mode)&&id(c.campaign),'Devnet delivery history scope required');
 const strict=Object.hasOwn(c,'requireSignedMessages');check(!strict||c.requireSignedMessages===true&&c.mode==='read-only','Invalid delivery signed-message mode');
 const valid=c.mode==='fixture-only'?id:x=>base58(x,32,44);
 check([c.mint,c.treasury,c.payer,c.source].every(valid)&&new Set([c.mint,c.treasury,c.source]).size===3&&![c.mint,c.source].includes(c.payer),'Invalid delivery history scope');
 return {network:'devnet',mode:c.mode,campaign:c.campaign,mint:c.mint,treasury:c.treasury,payer:c.payer,source:c.source,...(strict?{requireSignedMessages:true}:{})};
}
function open(path){
 const f=lstatSync(path);check(f.isFile()&&!f.isSymbolicLink()&&f.nlink===1&&(f.mode&0o077)===0,'Private regular delivery index required');
 const db=new DatabaseSync(path);db.exec('PRAGMA foreign_keys=ON; PRAGMA busy_timeout=5000; PRAGMA synchronous=FULL;');return db;
}
function tx(db,write,fn){db.exec(write?'BEGIN IMMEDIATE':'BEGIN');try{const r=fn();db.exec('COMMIT');return r}catch(e){db.exec('ROLLBACK');throw e}}
function use(path,input,fn){
 const s=scope(input),db=open(path);
 try{const m=db.prepare('SELECT version,fingerprint FROM metadata').get();check(m?.version===(s.requireSignedMessages?2:1)&&m.fingerprint===hash(s),'Delivery index scope mismatch');return fn(db,s)}finally{db.close()}
}
export function initializeDeliveryExclusions(path,input){
 const s=scope(input);closeSync(openSync(path,'wx',0o600));const db=open(path);
 try{db.exec('PRAGMA journal_mode=WAL');tx(db,true,()=>{
  db.exec(`
   CREATE TABLE metadata(version INTEGER NOT NULL, fingerprint TEXT NOT NULL);
   CREATE TABLE receipts(signature TEXT PRIMARY KEY, fingerprint TEXT NOT NULL, slot INTEGER NOT NULL, time INTEGER NOT NULL, source_kind TEXT NOT NULL, recipient_count INTEGER NOT NULL${s.requireSignedMessages?', signed_message_digest TEXT NOT NULL, raw_receipt_digest TEXT NOT NULL':''});
   CREATE TABLE deliveries(signature TEXT NOT NULL REFERENCES receipts(signature), wallet TEXT NOT NULL, destination TEXT NOT NULL, PRIMARY KEY(signature,wallet));
   CREATE INDEX deliveries_wallet ON deliveries(wallet);
  `);
  db.prepare('INSERT INTO metadata VALUES(?,?)').run(s.requireSignedMessages?2:1,hash(s));
 })}finally{db.close()}
}
// Derive recipients from exact parsed transfer destinations and post-balance owner rows,
// then independently reconcile every instruction, token delta and fee/rent with the strict parser.
export function reviewDeliveryObservation(input,r,sourceKind){
 const s=scope(input),valid=s.mode==='fixture-only'?id:x=>base58(x,32,44),validSig=s.mode==='fixture-only'?id:x=>base58(x,64,88);
 check(s.mode==='fixture-only'?sourceKind==='fixture':sourceKind==='operator-fixed-export'||sourceKind==='observed-rpc','Explicit receipt evidence source required');
 const t=r?.tx,msg=t?.transaction?.message,m=t?.meta;
 check(r?.finalized===true&&validSig(r.signature)&&uint(r.slot)&&uint(r.time)&&t?.slot===r.slot&&uint(t.blockTime)&&uint(t.blockTime*1000)&&t.blockTime*1000===r.time&&m?.err===null,'Missing finalized delivery observation');
 check(Array.isArray(msg?.accountKeys)&&Array.isArray(msg.instructions)&&Array.isArray(m.postTokenBalances)&&Array.isArray(t.transaction.signatures)&&t.transaction.signatures[0]===r.signature&&t.transaction.signatures.every(validSig)&&t.transaction.signatures.length===msg.accountKeys.filter(k=>k.signer===true).length,'Delivery signature or account mismatch');
 const signed=s.requireSignedMessages?verifyParsedSignedMessage(t):null;
 const positions=new Map(msg.accountKeys.map((k,i)=>[k.pubkey,i]));
 check(positions.size===msg.accountKeys.length,'Duplicate account key');
 const byIndex=new Map();
 for(const b of m.postTokenBalances){check(uint(b.accountIndex)&&b.accountIndex<msg.accountKeys.length&&!byIndex.has(b.accountIndex),'Duplicate/invalid post token account');byIndex.set(b.accountIndex,b)}
 const recipients=msg.instructions.filter(ix=>ix.programId===TOKEN).map(ix=>{
  const destination=ix.parsed?.info?.destination,owner=byIndex.get(positions.get(destination))?.owner;
  check(valid(destination)&&valid(owner),'Missing delivery destination/owner');return {wallet:owner,destination};
 });
 if(s.requireSignedMessages)for(const r of recipients)assertCanonicalTokenAta(r.wallet,s.mint,r.destination);
 const audit=auditDropPacket({network:'devnet',receipt:t,scope:{payer:s.payer,treasury:s.treasury,source:s.source,mint:s.mint,recipients}});
 check(audit.recipientCount===recipients.length,'Delivery count mismatch');
 return {signature:r.signature,slot:r.slot,time:r.time,sourceKind,recipients:recipients.sort((a,b)=>sort(a.wallet,b.wallet)),feeLamports:audit.feeLamports,rentLamports:audit.rentLamports,receiptFingerprint:hash(t),...(signed?{signedMessageDigest:signed.messageDigest,rawReceiptDigest:createHash('sha256').update(JSON.stringify(t)).digest('hex')}:{}),rawReceiptSourceAuthenticated:false,transactionsSent:0};
}
function append(path,input,records,sourceKind,pins){
 check(Array.isArray(records)&&(pins||records.length>0)&&records.length<=5000,'Invalid delivery receipt batch');
 // A malformed receipt blocks the entire append. No partial history writes.
 const rows=records.map(r=>reviewDeliveryObservation(input,r,sourceKind));
 check(rows.reduce((n,r)=>n+r.recipients.length,0)<=5000,'Delivery observation batch exceeds bound');
 return use(path,input,(db,s)=>tx(db,true,()=>{
  if(pins)check(summarizeDeliveryIndex(db,s).revision===pins.prior,'Independent prior delivery exclusion checkpoint mismatch');
  const get=db.prepare('SELECT fingerprint FROM receipts WHERE signature=?'),put=db.prepare(s.requireSignedMessages?'INSERT INTO receipts VALUES(?,?,?,?,?,?,?,?)':'INSERT INTO receipts VALUES(?,?,?,?,?,?)'),add=db.prepare('INSERT INTO deliveries VALUES(?,?,?)');
  let newReceipts=0,replays=0;
  for(const r of rows){
   const {sourceKind:provenance,...facts}=r,fp=hash(facts),old=get.get(r.signature);
   if(old){check(old.fingerprint===fp,'Conflicting delivery receipt replay');replays++;continue}
   put.run(r.signature,fp,r.slot,r.time,provenance,r.recipients.length,...(s.requireSignedMessages?[r.signedMessageDigest,r.rawReceiptDigest]:[]));
   for(const p of r.recipients)add.run(r.signature,p.wallet,p.destination);
   newReceipts++;
  }
  const next=pins?summarizeDeliveryIndex(db,s):null;
  if(pins)check(next.revision===pins.next,'Independent next delivery exclusion checkpoint mismatch');
  return {status:'delivery-exclusions-observed',newReceipts,replays,...(pins?{revision:next.revision,receiptCount:next.receiptCount,deliveryCount:next.deliveryCount,repeatDeliveryCount:next.repeatDeliveryCount,checkpointTransitionVerified:true}:{}),rawReceiptSourceAuthenticated:false,completeHistoryVerified:false,eligibleRecipients:0,transactionsSent:0};
 }));
}
export function appendDeliveryFixtures(path,input,records){
 check(input?.mode==='fixture-only','Fixture delivery history only');return append(path,input,records,'fixture');
}
// Observations supplied by a read-only finalized collector, not trusted authorization.
// They may only add conservative exclusions and cannot assert a complete history.
export function appendObservedDeliveryReceipts(path,input,records){
 check(input?.mode==='read-only','Devnet receipt observations only');return append(path,input,records,'observed-rpc');
}
// A reviewed no-new-delivery window is allowed, but never changes the pin.
export function appendCheckpointBoundDeliveryObservations(path,input,records,transition){
 check(input?.mode==='read-only'&&transition&&Object.keys(transition).length===2&&['prior','next'].every(k=>typeof transition[k]==='string'&&/^[a-f0-9]{64}$/.test(transition[k])),'Independent delivery exclusion transition required');
 return append(path,input,records,'observed-rpc',structuredClone(transition));
}
export function importFixedDeliveryHistory(path,input,bundle,campaign){
 check(input?.mode==='read-only','Fixed operator evidence requires read-only index');
 const fixed=readFixedDeliveryObservation(bundle,campaign);
 check(hash(scope(input))===hash(scope({...fixed.scope,...(input.requireSignedMessages===true?{requireSignedMessages:true}:{})})),'Fixed delivery campaign scope mismatch');
 return append(path,input,[fixed.receipt],'operator-fixed-export');
}
function summarizeDeliveryIndex(db,s){
  const receipts=db.prepare('SELECT signature,fingerprint,slot,time,source_kind,recipient_count'+(s.requireSignedMessages?',signed_message_digest,raw_receipt_digest':'')+' FROM receipts ORDER BY signature LIMIT 200001').all();
  const valid=s.mode==='fixture-only'?id:x=>base58(x,32,44),validSig=s.mode==='fixture-only'?id:x=>base58(x,64,88);
  check(receipts.length<=200000&&receipts.every(r=>validSig(r.signature)&&typeof r.fingerprint==='string'&&/^[a-f0-9]{64}$/.test(r.fingerprint)&&uint(r.slot)&&uint(r.time)&&uint(r.recipient_count)&&r.recipient_count>0&&r.recipient_count<=5000&&(s.mode==='fixture-only'?r.source_kind==='fixture':['operator-fixed-export','observed-rpc'].includes(r.source_kind))),'Invalid delivery receipt metadata or capacity');
  if(s.requireSignedMessages)check(receipts.every(r=>[r.signed_message_digest,r.raw_receipt_digest].every(d=>typeof d==='string'&&/^[a-f0-9]{64}$/.test(d))),'Invalid strict delivery receipt digests');
  const count=db.prepare('SELECT COUNT(*) AS n FROM deliveries').get().n;
  check(count<=1000000&&count===receipts.reduce((n,r)=>n+r.recipient_count,0),'Delivery index record count or capacity mismatch');
  const counts=db.prepare('SELECT signature,COUNT(*) AS n FROM deliveries GROUP BY signature ORDER BY signature').all();
  check(counts.length===receipts.length&&counts.every((r,i)=>r.signature===receipts[i].signature&&r.n===receipts[i].recipient_count),'Per-receipt delivery count mismatch');
  // V2 commits every persisted fact and scope, including metadata omitted by v1.
  const revision=createHash('sha256');revision.update(JSON.stringify([s.requireSignedMessages?'delivery-exclusion-v3':'delivery-exclusion-v2',s])+'\n');
  for(const r of receipts)revision.update(JSON.stringify(['receipt',r.signature,r.fingerprint,r.slot,r.time,r.source_kind,r.recipient_count,...(s.requireSignedMessages?[r.signed_message_digest,r.raw_receipt_digest]:[])])+'\n');
  for(const r of db.prepare('SELECT signature,wallet,destination FROM deliveries ORDER BY signature,wallet').iterate()){
   check(validSig(r.signature)&&valid(r.wallet)&&valid(r.destination),'Invalid delivery recipient row');
   revision.update(JSON.stringify(['delivery',r.signature,r.wallet,r.destination])+'\n');
  }
  const rows=db.prepare('SELECT wallet,COUNT(*) AS n FROM deliveries GROUP BY wallet ORDER BY wallet LIMIT 200001').all();
  check(rows.length<=200000,'Delivery exclusion capacity exceeded');
  return {network:'devnet',mode:s.mode,campaign:s.campaign,mint:s.mint,treasury:s.treasury,receiptCount:receipts.length,deliveryCount:count,repeatDeliveryCount:count-rows.length,excludedWallets:rows.map(r=>r.wallet),revision:revision.digest('hex'),revisionSchema:s.requireSignedMessages?3:2,...(s.requireSignedMessages?{signedMessageReviewMode:true}:{}),rawReceiptSourceAuthenticated:false,completeHistoryVerified:false,eligibleRecipients:0,transactionsSent:0};
}
export function readDeliveryExclusions(path,input){
 return use(path,input,(db,s)=>tx(db,false,()=>summarizeDeliveryIndex(db,s)));
}
// Independent exclusion pin and exact current paired delivery membership in
// the same read transaction. Older pinned wallets need conservative exclusion;
// newer deliveries need the exact signature, position and destination rows.
export function auditDeliveryExclusionCoverage(path,input,{expectedRevision,observations,priorDeliveredWallets}={}){
 check(input?.network==='devnet'&&input.mode==='read-only'&&typeof expectedRevision==='string'&&/^[a-f0-9]{64}$/.test(expectedRevision)&&Array.isArray(observations)&&observations.length<=10000&&Array.isArray(priorDeliveredWallets)&&priorDeliveredWallets.length<=200000&&new Set(priorDeliveredWallets).size===priorDeliveredWallets.length,'Independent delivery exclusion checkpoint required');
 return use(path,input,(db,s)=>tx(db,false,()=>{
  const summary=summarizeDeliveryIndex(db,s);
  check(summary.revision===expectedRevision,'Delivery exclusion checkpoint mismatch or rollback');
  const excluded=new Set(summary.excludedWallets);
  check(priorDeliveredWallets.every(w=>excluded.has(w)),'Prior delivered wallet missing from exclusion index');
  const get=db.prepare('SELECT slot,time,source_kind,recipient_count'+(s.requireSignedMessages?',signed_message_digest,raw_receipt_digest':'')+' FROM receipts WHERE signature=?'),recipients=db.prepare('SELECT wallet,destination FROM deliveries WHERE signature=? ORDER BY wallet');
  const seen=new Set();let total=0;
  for(const o of observations){
   check(o?.kind==='expected-delivery'&&base58(o.signature,64,88)&&!seen.has(o.signature)&&uint(o.slot)&&uint(o.time)&&Array.isArray(o.recipients)&&o.recipients.length>0&&o.recipients.length<=5000,'Invalid paired delivery exclusion observation');
   seen.add(o.signature);total+=o.recipients.length;check(total<=100000,'Delivery exclusion audit work bound');
   const saved=get.get(o.signature);
   check(saved&&saved.slot===o.slot&&saved.time===o.time&&['observed-rpc','operator-fixed-export'].includes(saved.source_kind)&&saved.recipient_count===o.recipients.length,'Paired delivery receipt missing or mismatched in exclusion index');
   if(s.requireSignedMessages)check(saved.signed_message_digest===o.signedMessageDigest&&saved.raw_receipt_digest===o.receiptDigest,'Paired strict delivery digest mismatch');
   const list=recipients.all(o.signature).map(r=>[r.wallet,r.destination]),expected=o.recipients.map(r=>[r.wallet,r.destination]).sort((a,b)=>sort(a[0],b[0]));
   check(JSON.stringify(list)===JSON.stringify(expected),'Paired delivery recipient/destination exclusion mismatch');
  }
  return summary;
 }));
}
