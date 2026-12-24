// Synthetic quiet capture: no transactions, signer, private export or RPC.
// The configured pool is the existing test scope; anchors are fictional.
import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync,readFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createHash} from 'node:crypto';
import {TESTNET} from '../analytics.mjs';
import {fixedDiscoveryValidationInput,recordDiscoveryValidation,deriveDiscoveryTranscriptSequenceWitness,applyDiscoveryValidationTranscript,auditDiscoveryValidationSequence} from './validate-live-discovery.mjs';
import {initializeDiscoveryIndex} from './discovery-index.mjs';
const digest=x=>createHash('sha256').update(JSON.stringify(x)).digest('hex');
const synthetic={...fixedDiscoveryValidationInput(),requireSignedMessages:true};
const config={...synthetic,sources:synthetic.sources.map(s=>({...s,watermark:7,anchors:s.anchors.map(a=>({...a,slot:7,signature:'A'.repeat(64)}))}))};
const capture=async(opening,slot,asOf)=>{
 const ctx=value=>({context:{slot},value});
 const call=async(method,params)=>{
  if(method==='getGenesisHash')return TESTNET.genesis;
  if(method==='getSlot')return slot;
  if(method==='getBlock')return {blockTime:asOf/1000,signatures:[]};
  if(method==='getSignaturesForAddress'){
   const anchor=opening.sources.flatMap(s=>s.anchors).find(a=>a.address===params[0]);assert(anchor);
   return [{signature:anchor.signature,slot:anchor.slot,err:null,confirmationStatus:'finalized'}];
  }
  if(method==='getAccountInfo')return ctx({owner:'TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA',executable:false,data:{parsed:{type:'mint',info:{decimals:6,isInitialized:true,freezeAuthority:null}}}});
  if(method==='getMultipleAccounts')return ctx(params[0].map(()=>null));
  throw Error('unexpected synthetic read');
 };
 const bundle=await recordDiscoveryValidation(opening,{call,clock:()=>asOf});return {bundle,expectedDigest:digest(bundle)};
};
test('audits all independently pinned quiet discovery windows and rejects stale, skipped or mutated archive without writes',async t=>{
 const root=mkdtempSync(join(tmpdir(),'portable-discovery-audit-'));t.after(()=>rmSync(root,{recursive:true,force:true}));
 const file=join(root,'index.sqlite');initializeDiscoveryIndex(file,config);
 const time=120*86400000,first=await capture(config,8,time),second=await capture({...config,sources:config.sources.map(s=>({...s,watermark:8}))},9,time+1000);
 const chain=[first,second],w=await deriveDiscoveryTranscriptSequenceWitness(config,chain),pins=w.map(({prior,next})=>({prior,next}));
 const run=(entries=chain,transitions=pins)=>auditDiscoveryValidationSequence(file,config,entries,transitions);
 const initial=readFileSync(file);
 await assert.rejects(run(),/archive checkpoint mismatch/);assert.deepEqual(readFileSync(file),initial);
 await applyDiscoveryValidationTranscript(file,config,first.bundle,first.expectedDigest,pins[0]);
 const stale=readFileSync(file);await assert.rejects(run(),/archive checkpoint mismatch/);assert.deepEqual(readFileSync(file),stale);
 await applyDiscoveryValidationTranscript(file,config,second.bundle,second.expectedDigest,pins[1]);
 const final=readFileSync(file),audit=await run();
 assert.equal(audit.indexCheckpoint.windowCount,2);assert.equal(audit.indexCheckpoint.tradeCount,0);
 assert.equal(audit.eligibleRecipients,0);assert.equal(audit.transactionsSent,0);assert.equal(audit.completeHistoryVerified,false);
 await assert.rejects(run([second],[pins[1]]),/cursor mismatch/);
 await assert.rejects(run(chain,[pins[1],pins[1]]),/transition mismatch/);
 const bad=structuredClone(chain);bad[0].bundle.summary.uniqueObservedWallets=1;
 await assert.rejects(run(bad),/digest mismatch/);
 bad[0].expectedDigest=digest(bad[0].bundle);await assert.rejects(run(bad),/contradictory/);
 assert.deepEqual(readFileSync(file),final);
});
