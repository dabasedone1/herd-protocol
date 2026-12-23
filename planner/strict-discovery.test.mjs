// Existing archive receipt bytes only; mock block/index and closing accounts,
// never a new signature. Positive storage rows in the second test are synthetic.
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync,mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createHash} from 'node:crypto';
import {DatabaseSync} from 'node:sqlite';
import {TESTNET} from '../analytics.mjs';
import {inspectFixedBundle} from './fixed-receipt-reconcile.mjs';
import {fixedSelfPaidClaimScopes} from './fixed-self-paid-claims.mjs';
import {MANIFEST} from './export-known-devnet-receipts.mjs';
import {initializeDiscoveryIndex,deriveDiscoveryIndexCheckpoint,refreshDevnetDiscovery,readDiscoveryRanking,deriveDiscoveryWindowSequenceWitness,applyPinnedDiscoveryWindows} from './discovery-index.mjs';
import {recordDiscoveryValidation,deriveDiscoveryTranscriptWitness,applyDiscoveryValidationTranscript} from './validate-live-discovery.mjs';

const configFor=(scope,anchor)=>({network:'devnet',mode:'read-only',requireSignedMessages:true,sources:[{id:'review',scope,watermark:anchor.slot,anchors:[scope.pool,scope.baseVault,scope.quoteVault].map(address=>({address,signature:anchor.transaction.signatures[0],slot:anchor.slot}))}],excludedWallets:[]});
const digest=x=>createHash('sha256').update(JSON.stringify(x)).digest('hex');
const fileFor=t=>{const dir=mkdtempSync(join(tmpdir(),'herd-strict-discovery-'));t.after(()=>rmSync(dir,{recursive:true,force:true}));return join(dir,'index.sqlite')};

test('strict discovery verifies existing sponsored DAMM message bytes without promoting archived traders; transcript replay and tampering', {skip:!process.env.HERD_PRIVATE_FIXED_EXPORT},async t=>{
 const {txs}=inspectFixedBundle(JSON.parse(readFileSync(process.env.HERD_PRIVATE_FIXED_EXPORT,'utf8')));
 const archive=MANIFEST.filter(m=>m.campaign==='analytics');
 const anchor=txs.get(archive.find(m=>m.label==='buy'&&m.slot===534877700).signature);
 const trades=archive.filter(m=>m.label==='holder-buy').map(m=>txs.get(m.signature)).sort((a,b)=>a.slot-b.slot);
 assert.equal(trades.length,2);
 const scope={...fixedSelfPaidClaimScopes().find(q=>q.route==='damm'),decimals:6},config=configFor(scope,anchor),last=trades.at(-1),asOf=last.blockTime*1000,slot=last.slot;
 const bySig=new Map(trades.map(t=>[t.transaction.signatures[0],t])),bySlot=new Map(trades.map(t=>[t.slot,t]));
 const ctx=value=>({context:{slot},value});
 const TOKEN='TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA';
 const call=async(method,params)=>{
  if(method==='getGenesisHash')return TESTNET.genesis;
  if(method==='getSlot')return slot;
  if(method==='getSignaturesForAddress')return [...trades].reverse().concat(anchor).map(tx=>({signature:tx.transaction.signatures[0],slot:tx.slot,err:null,confirmationStatus:'finalized'}));
  if(method==='getTransaction')return structuredClone(bySig.get(params[0]));
  if(method==='getBlock'){const tx=bySlot.get(params[0]);assert(tx);return {blockTime:tx.blockTime,signatures:[tx.transaction.signatures[0]]}}
  if(method==='getAccountInfo')return ctx({owner:TOKEN,executable:false,data:{parsed:{type:'mint',info:{decimals:6,freezeAuthority:null,isInitialized:true}}}});
  if(method==='getMultipleAccounts')return ctx(params[0].map(()=>({owner:'11111111111111111111111111111111',executable:false,lamports:100000,data:['','base64'],space:0})));
  if(method==='getTokenAccountsByOwner')return ctx([]);
  throw Error('Unexpected read method');
 };
 const file=fileFor(t);initializeDiscoveryIndex(file,config);
 const before=deriveDiscoveryIndexCheckpoint(file,config);assert.equal(before.schema,2);
 const bad=async(method,params)=>{const r=await call(method,params);if(method==='getTransaction')r.transaction.message.recentBlockhash='1'.repeat(32);return r};
 await assert.rejects(refreshDevnetDiscovery(file,config,'review',{asOf,call:bad,requireSignedMessages:false}),/Signed message verification failed/);
 assert.deepEqual(deriveDiscoveryIndexCheckpoint(file,config),before);
 const bundle=await recordDiscoveryValidation(config,{call,clock:()=>asOf});
 assert.equal(bundle.summary.uniqueObservedWallets,0);
 assert.equal(bundle.summary.windows[0].ignored.sponsored,2);
 assert.equal(bundle.summary.windows[0].signedMessagesVerified,2);
 assert.equal(bundle.summary.eligibleRecipients,0);
 const pin=digest(bundle),{prior,next}=await deriveDiscoveryTranscriptWitness(bundle,pin),pins={prior,next};
 assert.deepEqual(pins.prior,before);
 const altered=structuredClone(bundle);altered.reads.find(r=>r.method==='getTransaction').result.transaction.message.recentBlockhash='1'.repeat(32);
 await assert.rejects(applyDiscoveryValidationTranscript(file,config,altered,digest(altered),pins),/Signed message verification failed/);
 assert.deepEqual(deriveDiscoveryIndexCheckpoint(file,config),before);
 const committed=await applyDiscoveryValidationTranscript(file,config,bundle,pin,pins);
 assert.equal(committed.indexCheckpoint.tradeCount,0);assert.equal(committed.indexCheckpoint.windowCount,1);
 assert.equal(committed.indexCheckpoint.signedMessageReviewMode,true);
 assert.deepEqual(readDiscoveryRanking(file,config,{asOf,expectedCheckpoint:pins.next}).queue,[]);
 const legacy={...config};delete legacy.requireSignedMessages;
 assert.throws(()=>readDiscoveryRanking(file,legacy,{asOf}),/configuration mismatch/);
 await assert.rejects(applyDiscoveryValidationTranscript(file,config,bundle,pin,pins),/checkpoint mismatch/);
});

test('strict schema binds synthetic storage digests, rejects cross-source conflicts, downgrade and changed ranked evidence',t=>{
 const scopes=fixedSelfPaidClaimScopes().map(q=>({...q,decimals:6}));
 const signature='A'.repeat(64),wallet='B'.repeat(32),asOf=120*86400000;
 const sources=scopes.map((scope,i)=>({id:'s'+i,scope,watermark:5,anchors:[scope.pool,scope.baseVault,scope.quoteVault].map(address=>({address,signature:'C'.repeat(64),slot:5}))}));
 const config={network:'devnet',mode:'read-only',requireSignedMessages:true,sources},file=fileFor(t);initializeDiscoveryIndex(file,config);
 const windows=sources.map(({id,scope,anchors})=>({sourceId:id,window:{status:'observed-not-committed',priorWatermark:5,proposedWatermark:6,asOf,candidateAnchors:anchors.map(a=>({...a,signature,slot:6})),observations:[{kind:'self-funded-buy',wallet,signature,slot:6,time:asOf,order:0,route:scope.route,pool:scope.pool,signedMessageDigest:'a'.repeat(64)}],signedMessageReviewMode:true,signedMessagesVerified:1,signedEvidenceDigest:'b'.repeat(64)}}));
 const [pins]=deriveDiscoveryWindowSequenceWitness(config,[{opening:config,windows}]);
 const changed=structuredClone(windows);changed[1].window.observations[0].signedMessageDigest='c'.repeat(64);
 assert.throws(()=>applyPinnedDiscoveryWindows(file,config,config,changed,pins),/Conflicting transaction attribution/);
 assert.deepEqual(deriveDiscoveryIndexCheckpoint(file,config),pins.prior);
 const legacy={...config};delete legacy.requireSignedMessages;
 assert.throws(()=>applyPinnedDiscoveryWindows(file,config,legacy,windows,pins),/signed-message mode changed/);
 const result=applyPinnedDiscoveryWindows(file,config,config,windows,pins);
 assert.equal(result.indexCheckpoint.tradeCount,1);assert.equal(result.indexCheckpoint.linkCount,2);
 assert.equal(readDiscoveryRanking(file,config,{asOf,expectedCheckpoint:pins.next}).uniqueWallets,1);
 const db=new DatabaseSync(file);try{db.prepare('UPDATE trades SET signed_message_digest=?').run('d'.repeat(64))}finally{db.close()}
 assert.throws(()=>readDiscoveryRanking(file,config,{asOf,expectedCheckpoint:pins.next}),/checkpoint mismatch/);
});
