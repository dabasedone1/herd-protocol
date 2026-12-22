import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync,readFileSync,writeFileSync,chmodSync,linkSync,unlinkSync,symlinkSync,mkdirSync,existsSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {TESTNET,TEST_RECEIPTS} from '../analytics.mjs';
import {inspectFixedBundle} from './fixed-receipt-reconcile.mjs';
import {reservedSettlementManifestDigest} from './reserved-settlement-review.mjs';
import {calculateReservedReviewCheckpoint,initializeReservedReviewJournal,readReservedReviewJournal,appendReservedReviewObservations} from './reserved-settlement-checkpoint.mjs';

const scope={network:'devnet',mode:'read-only',treasury:TESTNET.treasury,mint:TESTNET.mint,source:'544aigGfkYjeFqhdYY83bwfUNuTGjwxKCwQXFDtDYcw4'};
const sig=label=>TEST_RECEIPTS.find(x=>x[0]===label)[1];
const common={notBefore:1797706270000,expiresAt:1797706320000,maxFeeLamports:'7000'};
const setupManifest=()=>({scope:structuredClone(scope),windowId:'historical-reserved-packet-review',opening:{rewardPrincipalLamports:'4200000',rewardFeeLamports:'7000',airdropDeliveryLamports:'762000',inventoryRaw:'10000000'},priorReceiptSignatures:[],priorDeliveredWallets:[],reservations:[
 {id:'delivery-1',maxPacketBytes:439,expectation:{...common,kind:'delivery',signature:sig('airdrop'),maxRentLamports:'755000',recipients:[{wallet:TESTNET.holders[0],destination:'E1jSU6bDYRBmJ9XnyG8rjjXsHKNGWJJDqfVnba8sLfUF'}]}},
 {id:'reward-1',maxPacketBytes:269,expectation:{...common,kind:'reward',signature:sig('reward'),payments:[{wallet:TESTNET.holders[0],lamports:'4200000'}]}}
]});
const file='reserved-settlement-observations.json';
function setup(t,manifest=setupManifest()){
 const dir=mkdtempSync(join(tmpdir(),'herd-reserved-review-'));t.after(()=>rmSync(dir,{recursive:true,force:true}));
 const path=join(dir,file),expectedDigest=reservedSettlementManifestDigest(manifest),base={manifest,expectedDigest},observedAt=1797706270000;
 const opening=calculateReservedReviewCheckpoint({...base,observations:[],observedAt,previousCheckpoint:null});
 const initialize=(expectedOpeningCheckpoint=opening)=>initializeReservedReviewJournal(dir,{...base,observedAt,expectedOpeningCheckpoint});
 const read=(expectedCheckpoint=opening)=>readReservedReviewJournal(dir,{...base,expectedCheckpoint});
 const make=(previousCheckpoint,observations,at)=>calculateReservedReviewCheckpoint({...base,previousCheckpoint,observations,observedAt:at});
 const append=(expectedCurrentCheckpoint,expectedNextCheckpoint,addedObservations,at)=>appendReservedReviewObservations(dir,{...base,expectedCurrentCheckpoint,expectedNextCheckpoint,addedObservations,observedAt:at});
 return {dir,path,manifest,expectedDigest,opening,initialize,read,make,append,base};
}
function actual(){
 const {txs,digest}=inspectFixedBundle(JSON.parse(readFileSync(process.env.HERD_PRIVATE_FIXED_EXPORT,'utf8')));
 assert.equal(digest,'dcf6bc94b32a11a83b8612d06711feed1813f08446f181db20c6f76d129fed41');
 return ['airdrop','reward'].map(label=>{const signature=sig(label),tx=txs.get(signature);return {signature,slot:tx.slot,order:0,status:{slot:tx.slot,confirmationStatus:'finalized',err:null},tx}});
}
test('private store must be explicitly initialized with separately pinned opening; unknown, timeout, expired and interrupted observations retain every reservation',t=>{
 const s=setup(t);
 assert.throws(()=>s.read(),/ENOENT/);
 assert.throws(()=>s.append(s.opening,s.opening,[],1797706325000),/ENOENT/);
 assert(!existsSync(s.path));
 assert.throws(()=>s.initialize({...s.opening,digest:'0'.repeat(64)}),/checkpoint/);
 assert(!existsSync(s.path));
 const initial=s.initialize(),bytes=readFileSync(s.path);
 assert.equal(initial.review.reservationCount,2);assert.equal(initial.review.unresolvedReservationCount,2);
 assert.equal(initial.review.reservationReleaseAuthorized,false);assert.equal(initial.review.retryAuthorized,false);
 assert.equal(initial.review.eligibleRecipients,0);assert.equal(initial.review.transactionsSent,0);
 assert.throws(()=>s.initialize(),/already exists/);
 assert.throws(()=>s.append(s.opening,s.opening,[],1797706325000),/No new finalized observation/);
 assert.deepEqual(s.read(),initial);assert.deepEqual(readFileSync(s.path),bytes);
 for(const suffix of ['.lock','.tmp']){
  writeFileSync(s.path+suffix,'interrupted',{mode:0o600});
  assert.throws(()=>s.read(),/Interrupted/);
  assert.throws(()=>s.append(s.opening,s.opening,[],1797706330000));
  assert.deepEqual(readFileSync(s.path),bytes);
  assert(existsSync(s.path+suffix));
  // Test teardown models explicit offline operator review only.
  unlinkSync(s.path+suffix);if(existsSync(s.path+'.lock'))unlinkSync(s.path+'.lock');
 }
 // Refuse nonprivate files, aliases, linked destinations and path substitution.
 chmodSync(s.path,0o644);assert.throws(()=>s.read(),/Private/);chmodSync(s.path,0o600);
 const alias=join(s.dir,'alias');linkSync(s.path,alias);assert.throws(()=>s.read(),/unlinked/);unlinkSync(alias);
 renameForTest(s.path,alias);symlinkSync(alias,s.path);assert.throws(()=>s.read());unlinkSync(s.path);renameForTest(alias,s.path);
 const dirAlias=join(s.dir,'dir-alias');symlinkSync(s.dir,dirAlias);
 assert.throws(()=>readReservedReviewJournal(dirAlias,{...s.base,expectedCheckpoint:s.opening}),/real/);
 const wide=join(s.dir,'wide');mkdirSync(wide,{mode:0o755});assert.throws(()=>initializeReservedReviewJournal(wide,{...s.base,observedAt:s.opening.observedAt,expectedOpeningCheckpoint:s.opening}),/Private/);
 assert.deepEqual(readFileSync(s.path),bytes);
});
function renameForTest(a,b){const bytes=readFileSync(a);writeFileSync(b,bytes,{mode:0o600,flag:'wx'});unlinkSync(a)}
test('actual historical packets resume from a partial checkpoint; wire size, recipient and fee accounting remain pinned with zero new sends',{skip:!process.env.HERD_PRIVATE_FIXED_EXPORT},t=>{
 const s=setup(t),observations=actual(),firstAt=1797706290000,lastAt=1797706325000;
 s.initialize();const openingBytes=readFileSync(s.path);
 const one=s.make(s.opening,observations.slice(0,1),firstAt),two=s.make(one,observations,lastAt);
 const result=s.append(s.opening,one,observations.slice(0,1),firstAt);
 assert.equal(result.review.maxObservedPacketBytes,439);assert.equal(result.review.observedDeliveryRecipients,1);assert.equal(result.review.unresolvedReservationCount,1);
 assert.equal(result.review.reserved.rewardPrincipalLamports,'4200000');assert.equal(result.review.observed.airdropDeliveryLamports,'760875');
 const partialBytes=readFileSync(s.path);
 assert.deepEqual(s.read(one),result);assert.throws(()=>s.read(s.opening),/rollback/);
 // Repeated, missing, out-of-order, altered and mismatched checkpoint inputs
 // cannot overwrite the existing private observation record.
 assert.throws(()=>s.append(s.opening,one,observations.slice(0,1),firstAt),/rollback/);
 assert.throws(()=>s.append(one,two,observations.slice(0,1),lastAt),/repeated|Unknown/);
 assert.throws(()=>s.append(one,two,[],lastAt),/No new/);
 assert.throws(()=>s.append(one,two,observations.slice(1),firstAt-1));
 const changed=structuredClone(observations[1]);changed.tx.meta.fee++;
 assert.throws(()=>s.append(one,two,[changed],lastAt));
 assert.throws(()=>s.append(one,{...two,digest:'0'.repeat(64)},observations.slice(1),lastAt),/checkpoint/);
 const prefix=structuredClone(observations);prefix[0].tx.meta.logMessages.push('altered unsupported metadata');
 assert.throws(()=>s.make(one,prefix,lastAt),/Prior receipt observations changed/);
 assert.deepEqual(readFileSync(s.path),partialBytes);
 const complete=s.append(one,two,observations.slice(1),lastAt);
 assert.equal(complete.review.status,'observed-reservations-matched-not-authorization');
 assert.equal(complete.review.matchedReceiptCount,2);assert.equal(complete.review.observedRewardRecipients,1);
 assert.deepEqual(complete.review.observed,{rewardPrincipalLamports:'4200000',rewardFeeLamports:'6400',airdropDeliveryLamports:'760875',inventoryRaw:'10000000'});
 assert.equal(complete.review.reservationReleaseAuthorized,false);assert.equal(complete.review.retryAuthorized,false);
 assert.equal(complete.review.rawReceiptSourceAuthenticated,false);assert.equal(complete.review.finalityIndependentlyVerified,false);
 assert.equal(complete.review.spendableLamports,'0');assert.equal(complete.review.transactionsSent,0);
 const finished=readFileSync(s.path);assert.deepEqual(s.read(two),complete);
 assert.throws(()=>s.append(one,two,observations.slice(1),lastAt),/rollback/);assert.deepEqual(readFileSync(s.path),finished);
 // Old valid snapshots fail with the separately retained current checkpoint.
 for(const old of [openingBytes,partialBytes]){writeFileSync(s.path,old);assert.throws(()=>s.read(two),/rollback/)}
 writeFileSync(s.path,finished);
 const modified=JSON.parse(finished);modified.observations[0].tx.meta.logMessages.push('different metadata');
 writeFileSync(s.path,JSON.stringify(modified));assert.throws(()=>s.read(two),/Prior receipt|checkpoint/);
 writeFileSync(s.path,finished);assert.deepEqual(s.read(two),complete);
});
test('wire limit is part of the independently pinned manifest and actual signed packet must fit even if amount and recipients match',{skip:!process.env.HERD_PRIVATE_FIXED_EXPORT},t=>{
 const obs=actual(),manifest=setupManifest();manifest.reservations[0].maxPacketBytes=438;
 const s=setup(t,manifest);s.initialize();
 assert.throws(()=>s.make(s.opening,obs.slice(0,1),1797706290000),/wire size/);
 assert.equal(s.read().review.unresolvedReservationCount,2);
 for(const size of [0,1233,1.5]){const m=setupManifest();m.reservations[0].maxPacketBytes=size;assert.throws(()=>reservedSettlementManifestDigest(m),/packet size/)}
 const m=setupManifest();delete m.reservations[0].maxPacketBytes;
 assert.throws(()=>calculateReservedReviewCheckpoint({manifest:m,expectedDigest:reservedSettlementManifestDigest(m),observations:[],observedAt:1797706270000,previousCheckpoint:null}),/packet limits/);
});

test('separate processes competing for one independently pinned checkpoint cannot both append the same real historical receipt',{skip:!process.env.HERD_PRIVATE_FIXED_EXPORT},async t=>{
 const {spawn}=await import('node:child_process');
 const s=setup(t),observations=actual().slice(0,1),at=1797706290000;
 s.initialize();const next=s.make(s.opening,observations,at);
 const input={...s.base,expectedCurrentCheckpoint:s.opening,expectedNextCheckpoint:next,observedAt:at,addedObservations:observations};
 const moduleUrl=new URL('./reserved-settlement-checkpoint.mjs',import.meta.url).href;
 const code=`import {appendReservedReviewObservations} from ${JSON.stringify(moduleUrl)};
 import {readFileSync} from 'node:fs';
 try{const {dir,input}=JSON.parse(readFileSync(0,'utf8'));appendReservedReviewObservations(dir,input);process.exitCode=0}catch{process.exitCode=3}`;
 function compete(){
  return new Promise((resolve,reject)=>{
   const p=spawn(process.execPath,['--input-type=module','-e',code],{stdio:['pipe','ignore','ignore']});
   p.on('error',reject);p.on('exit',(status,signal)=>signal?reject(Error('Writer interrupted')):resolve(status));
   p.stdin.on('error',reject);p.stdin.end(JSON.stringify({dir:s.dir,input}));
  });
 }
 assert.deepEqual((await Promise.all([compete(),compete()])).sort(),[0,3]);
 const persisted=s.read(next);
 assert.equal(persisted.review.matchedReceiptCount,1);assert.equal(persisted.review.unresolvedReservationCount,1);
 assert.equal(persisted.review.transactionsSent,0);assert.equal(persisted.review.retryAuthorized,false);
});

test('pinned unsigned-message identity survives durable partial receipt append, restart and stale-pin rejection',{skip:!process.env.HERD_PRIVATE_FIXED_EXPORT},async t=>{
 const {verifyParsedSignedMessage}=await import('./signed-message-audit.mjs');
 const {reviewReservedUnsignedMessages}=await import('./reserved-settlement-review.mjs');
 const obs=actual(),manifest=setupManifest();
 const messages=obs.map((o,i)=>{
  const r=manifest.reservations[i];r.expectedMessageDigest=verifyParsedSignedMessage(o.tx).messageDigest;
  return {reservationId:r.id,envelope:{version:o.tx.version,transaction:{message:structuredClone(o.tx.transaction.message),signatures:['1'.repeat(64)]}}};
 });
 const s=setup(t,manifest),firstAt=1797706290000,lastAt=1797706325000;
 assert.equal(reviewReservedUnsignedMessages({...s.base,messages}).reservationCount,2);
 s.initialize();const first=s.make(s.opening,obs.slice(0,1),firstAt);
 s.append(s.opening,first,obs.slice(0,1),firstAt);
 const before=readFileSync(s.path),changed=structuredClone(manifest);
 changed.reservations[1].expectedMessageDigest='b'.repeat(64);
 assert.throws(()=>readReservedReviewJournal(s.dir,{manifest:changed,expectedDigest:reservedSettlementManifestDigest(changed),expectedCheckpoint:first}));
 assert.throws(()=>s.append(first,first,[],lastAt),/No new/);
 assert.deepEqual(readFileSync(s.path),before);assert.equal(s.read(first).review.unresolvedReservationCount,1);
 const next=s.make(first,obs,lastAt),complete=s.append(first,next,obs.slice(1),lastAt);
 assert.equal(complete.review.matchedReceiptCount,2);assert.deepEqual(s.read(next),complete);
 assert.throws(()=>s.read(first),/rollback/);assert.equal(complete.review.transactionsSent,0);
});
