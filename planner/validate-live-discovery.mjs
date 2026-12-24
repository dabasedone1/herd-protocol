// Collect and replay bounded devnet-only RPC evidence. No signer or spend authority.
// The source config is reviewed externally; a successful read is NOT eligibility.
import {mkdtempSync,rmSync,readFileSync,writeFileSync,statSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {pathToFileURL} from 'node:url';
import {TESTNET} from '../analytics.mjs';
import {MANIFEST} from './export-known-devnet-receipts.mjs';
import {createDevnetReadRpc} from './read-only-rpc.mjs';
import {validateDiscoveryScope,validateDiscoveryAnchors} from './trader-discovery.mjs';
import {initializeDiscoveryIndex,refreshDevnetDiscovery,readDiscoveryRanking,deriveDiscoveryIndexCheckpoint,applyPinnedDiscoveryWindows,deriveDiscoveryWindowSequenceWitness} from './discovery-index.mjs';
import {observeRankedDevnetWallets,observeDevnetWalletBalances} from './wallet-observation.mjs';
const check=(ok,message)=>{if(!ok)throw Error(message)};
const nat=n=>Number.isSafeInteger(n)&&n>=0;
const addr=x=>typeof x==='string'&&/^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(x);
const MAX_BYTES=32*1024*1024,MAX_CALLS=1500,MAX_AGE=300000;
const EXCLUDED=['4A1X1i1jh8PKAJg3MKpDMuymXuGQJKTzrWSLPsUEgYst',TESTNET.treasury,...TESTNET.holders];
// The default scope is existing public HERDTEST campaign configuration, not
// evidence of current independent trader activity. Last known swap is anchor.
export function fixedDiscoveryValidationInput(){
 const scope={network:'devnet',mode:'read-only',route:'damm',decimals:6,pool:TESTNET.damm,mint:TESTNET.mint,treasury:TESTNET.treasury,baseVault:'2oLiX9hva18JABmQjeHg9nisHpS3yfDgN22D2224Bfvv',quoteVault:'3MZxEK4uMivhMRzPaxa4wYto91Sqh6wVQpgn3H2UF9uy',eventAuthority:'3rmHSu74h1ZcmAisVcWerTCiRDQbUrBKmcwptYGjHfet'};
 const anchor=MANIFEST.filter(x=>x.campaign==='analytics'&&x.label==='holder-buy').sort((a,b)=>b.slot-a.slot)[0];
 return {network:'devnet',mode:'read-only',sources:[{id:'herdtest-damm',scope,watermark:anchor.slot,anchors:[scope.pool,scope.baseVault,scope.quoteVault].map(address=>({address,signature:anchor.signature,slot:anchor.slot}))}],excludedWallets:[]};
}
function normalize(input){
 check(input?.network==='devnet'&&input.mode==='read-only'&&Array.isArray(input.sources)&&input.sources.length>0&&input.sources.length<=4,'One to four reviewed devnet sources required');
 const strict=Object.hasOwn(input,'requireSignedMessages');check(!strict||input.requireSignedMessages===true,'Invalid discovery signed-message mode');
 const sources=input.sources.map(s=>{
  check(typeof s.id==='string'&&/^[A-Za-z0-9_-]{1,128}$/.test(s.id),'Invalid source identifier');
  const scope=validateDiscoveryScope(s.scope);
  return {id:s.id,scope,watermark:s.watermark,anchors:validateDiscoveryAnchors(scope,s.anchors,s.watermark)};
 });
 check(new Set(sources.map(s=>s.id)).size===sources.length&&new Set(sources.map(s=>s.scope.pool)).size===sources.length,'Duplicate source or pool');
 check(Array.isArray(input.excludedWallets)&&input.excludedWallets.length<=10000&&input.excludedWallets.every(addr),'Invalid external exclusions');
 return {network:'devnet',mode:'read-only',sources,excludedWallets:[...new Set(input.excludedWallets)].sort(),...(strict?{requireSignedMessages:true}:{})};
}
export async function runDiscoveryValidation(input,options){return runValidation(input,options)}
async function runValidation(input,{call,clock},witness){
 const config=normalize(input);
 const common={network:'devnet',mode:'read-only',completeHistoryVerified:false,rawReceiptSourceAuthenticated:false,recipientHistoryVerified:false,eligibleRecipients:0,transactionsSent:0};
 const started=clock();
 check(nat(started),'Invalid validation clock');
 check(await call('getGenesisHash',[])===TESTNET.genesis,'Devnet genesis mismatch');
 const slot=await call('getSlot',[{commitment:'finalized'}]);
 check(nat(slot)&&config.sources.every(s=>s.watermark<slot),'No finalized window after reviewed anchors');
 const block=await call('getBlock',[slot,{commitment:'finalized',transactionDetails:'signatures',rewards:false,maxSupportedTransactionVersion:0}]);
 const asOf=clock();
 check(nat(asOf)&&asOf>=started&&asOf-started<=MAX_AGE&&nat(block?.blockTime)&&nat(block.blockTime*1000)&&block.blockTime*1000<=asOf&&asOf-block.blockTime*1000<=MAX_AGE,'Missing fresh finalized block time');
 const dir=mkdtempSync(join(tmpdir(),'herd-live-discovery-')),path=join(dir,'index.sqlite');
 try{
  initializeDiscoveryIndex(path,config);
  if(witness)witness.prior=deriveDiscoveryIndexCheckpoint(path,config);
  const windows=[];
  for(const source of config.sources){
   const result=await refreshDevnetDiscovery(path,config,source.id,{asOf,throughSlot:slot,call,pageSize:100,maxPages:4,maxReceipts:200});
   windows.push({source:source.id,status:result.status,receipts:result.observedReceipts,unclassified:result.unclassified.length,ignored:result.ignored,observedSelfFundedBuys:result.observations.length,...(config.requireSignedMessages?{signedMessagesVerified:result.signedMessagesVerified}:{})});
   if(result.status==='observed-not-committed'&&witness)witness.windows.push({sourceId:source.id,window:result});
   if(result.status!=='observed-not-committed')return {...common,status:'blocked-unclassified',snapshotSlot:slot,asOf,windows,uniqueObservedWallets:0,screenedWallets:0};
  }
  const excludedWallets=[...new Set([...config.excludedWallets,...EXCLUDED,...config.sources.map(s=>s.scope.treasury)])];
  const rank=readDiscoveryRanking(path,config,{asOf,excludedWallets});
  if(witness)witness.next=deriveDiscoveryIndexCheckpoint(path,config);
  // No wallet is nominated for an airdrop. Check at most 100 recent independent
  // observations; a 5,000-recipient campaign is deliberately not attempted.
  const rankingTime=clock();check(nat(rankingTime)&&rankingTime>=asOf&&rankingTime-asOf<=MAX_AGE,'Discovery validation window expired');
  const screened=await observeRankedDevnetWallets(path,config,{asOf,excludedWallets,limit:100,minimumBalanceLamports:1n,call,clock});
  const counts=rows=>{const statuses={};for(const row of rows)statuses[row.status]=(statuses[row.status]??0)+1;return statuses};
  // Negative controls exercise fresh on-chain account checks even when there
  // were no independent observations. Known test holders never enter ranking.
  const controls=await observeDevnetWalletBalances({network:'devnet',mode:'read-only',asOf,priorWatermark:slot,wallets:TESTNET.holders,minimumBalanceLamports:1n,call,clock});
  const statuses=counts(screened.observations);
  const independent=screened.observations.length>0;
  return {...common,status:independent?'positive-observation-screened-not-eligible':'no-positive-observation',snapshotSlot:slot,asOf,windows,uniqueObservedWallets:rank.uniqueWallets,excludedObservedWallets:rank.uniqueWallets-rank.queue.length,screenedWallets:screened.observations.length,deferredWallets:screened.deferredObservations,screeningStatuses:statuses,negativeControlWallets:controls.observations.length,negativeControlStatuses:counts(controls.observations)};
 }finally{rmSync(dir,{recursive:true,force:true})}
}
// Preserve exact requested methods and parameters for offline deterministic
// replay; never export an RPC URL, API key, wallet secret, or signing material.
export async function recordDiscoveryValidation(input,{call,clock=Date.now}){
 const config=normalize(input),reads=[],ticks=[];
 let size=0;
 const summary=await runDiscoveryValidation(config,{clock:()=>{const n=clock();ticks.push(n);return n},call:async(method,params)=>{
  check(reads.length<MAX_CALLS,'Discovery evidence call limit');
  const request=structuredClone(params),result=await call(method,params);
  const row={method,params:request,result:structuredClone(result)};
  size+=Buffer.byteLength(JSON.stringify(row));check(size<=MAX_BYTES-1048576,'Discovery evidence size limit');
  reads.push(row);return result;
 }});
 return {schema:1,config,reads,ticks,summary,transactionsSent:0};
}
export async function replayDiscoveryValidation(bundle){return replay(bundle)}
async function replay(bundle,witness){
 check(bundle?.schema===1&&bundle.transactionsSent===0&&Array.isArray(bundle.reads)&&bundle.reads.length<=MAX_CALLS&&Array.isArray(bundle.ticks)&&bundle.ticks.length<=MAX_CALLS,'Invalid bounded discovery evidence bundle');
 check(Buffer.byteLength(JSON.stringify(bundle))<=MAX_BYTES,'Discovery evidence size limit');
 let i=0,t=0;
 const summary=await runValidation(bundle.config,{clock:()=>{check(t<bundle.ticks.length,'Missing validation clock');return bundle.ticks[t++]},call:async(method,params)=>{
  const next=bundle.reads[i++];
  check(next?.method===method&&JSON.stringify(next.params)===JSON.stringify(params)&&Object.hasOwn(next,'result'),'Discovery evidence query mismatch');
  return structuredClone(next.result);
 }},witness);
 check(i===bundle.reads.length&&t===bundle.ticks.length&&JSON.stringify(summary)===JSON.stringify(bundle.summary),'Unconsumed or contradictory discovery evidence');
 return {...summary,replayedOperatorEvidence:true,rawReceiptSourceAuthenticated:false};
}
// The digest binds the exact JSON serialization, including scope, timestamps,
// raw operator evidence and exclusions. It authenticates neither RPC nor history.
function pinnedBundle(bundle,expectedDigest){
 const encoded=JSON.stringify(bundle);
 check(typeof expectedDigest==='string'&&/^[a-f0-9]{64}$/.test(expectedDigest)&&typeof encoded==='string'&&Buffer.byteLength(encoded)<=MAX_BYTES&&createHash('sha256').update(encoded).digest('hex')===expectedDigest,'Independent discovery transcript digest mismatch');
 return JSON.parse(encoded);
}
async function pinnedWitness(bundle,expectedDigest){
 const copy=pinnedBundle(bundle,expectedDigest),witness={windows:[]};
 const summary=await replay(copy,witness);
 check(summary.status!=='blocked-unclassified'&&witness.next&&witness.windows.length===copy.config.sources.length,'Incomplete discovery transcript');
 return {copy,witness};
}
// An opening-generation witness is derived in a disposable index, not the
// destination. Retain its digest and both commitments separately.
export async function deriveDiscoveryTranscriptWitness(bundle,expectedDigest){
 const {witness}=await pinnedWitness(bundle,expectedDigest);
 return {prior:witness.prior,next:witness.next,transcriptDigest:expectedDigest,rawReceiptSourceAuthenticated:false,completeHistoryVerified:false};
}
// Reconstruct up to eight separately pinned consecutive captures offline.
// Full-index pins include all earlier windows, even when the latest has no buys.
export async function deriveDiscoveryTranscriptSequenceWitness(input,entries){
 check(Array.isArray(entries)&&entries.length>=1&&entries.length<=8,'Bounded discovery witness sequence required');
 const batches=[],digests=[];
 for(const entry of entries){
  const {copy,witness}=await pinnedWitness(entry.bundle,entry.expectedDigest);
  batches.push({opening:copy.config,windows:witness.windows});digests.push(entry.expectedDigest);
 }
 return deriveDiscoveryWindowSequenceWitness(input,batches).map((pins,i)=>({...pins,transcriptDigest:digests[i],rawReceiptSourceAuthenticated:false,completeHistoryVerified:false}));
}
// Verify every retained transition against the original signed-message
// capture sequence, and audit the actual private index (never derive the
// expected commitment from that destination). No writes or new RPC reads.
const exactKeys=(x,keys)=>x&&typeof x==='object'&&!Array.isArray(x)&&Object.keys(x).length===keys.length&&keys.every(k=>Object.hasOwn(x,k));
const ordered=x=>Array.isArray(x)?x.map(ordered):x&&typeof x==='object'?Object.fromEntries(Object.keys(x).sort().map(k=>[k,ordered(x[k])])):x;
const equal=(a,b)=>JSON.stringify(ordered(a))===JSON.stringify(ordered(b));
export async function auditDiscoveryValidationSequence(path,input,entries,expectedTransitions){
 check(input?.network==='devnet'&&input.mode==='read-only'&&input.requireSignedMessages===true,'Strict devnet discovery index required');
 check(Array.isArray(entries)&&entries.length>=1&&entries.length<=8&&Array.isArray(expectedTransitions)&&expectedTransitions.length===entries.length,'Independent discovery transition required for every capture');
 // Bound the entire guard, not just each capture. Reject downgraded evidence
 // before opening the destination. Each transcript remains separately pinned.
 let bytes=0;
 for(const entry of entries){
  check(exactKeys(entry,['bundle','expectedDigest'])&&entry.bundle?.config?.requireSignedMessages===true,'Strict discovery capture required');
  bytes+=Buffer.byteLength(JSON.stringify(entry.bundle));check(bytes<=MAX_BYTES,'Discovery sequence aggregate size limit');
 }
 const source=structuredClone(input),chain=structuredClone(entries),pins=structuredClone(expectedTransitions);
 for(const pin of pins)check(exactKeys(pin,['prior','next'])&&pin.prior?.schema===2&&pin.next?.schema===2&&pin.prior.signedMessageReviewMode===true&&pin.next.signedMessageReviewMode===true,'Independent strict discovery transition required');
 const derived=await deriveDiscoveryTranscriptSequenceWitness(source,chain);
 check(derived.every((r,i)=>equal(r.prior,pins[i].prior)&&equal(r.next,pins[i].next)),'Independent discovery sequence transition mismatch');
 const expected=pins.at(-1).next;
 check(equal(deriveDiscoveryIndexCheckpoint(path,source),expected),'Independent discovery archive checkpoint mismatch');
 return {status:'matches-pinned-strict-discovery-sequence',windows:chain.length,indexCheckpoint:expected,rawReceiptSourceAuthenticated:false,completeHistoryVerified:false,eligibleRecipients:0,transactionsSent:0};
}
// Replays exact bounded RPC reads offline, then atomically commits all source
// windows. Continuations require independently retained full-index pins (not
// the opening-generation witness for that continuation's truncated history).
export async function applyDiscoveryValidationTranscript(path,input,bundle,expectedDigest,pins){
 const guard=structuredClone(pins);
 check(guard?.prior&&guard.next,'Explicit independent discovery transition required');
 const {copy,witness}=await pinnedWitness(bundle,expectedDigest);
 return applyPinnedDiscoveryWindows(path,input,copy.config,witness.windows,guard);
}
function load(path){
 check(statSync(path).size<=MAX_BYTES,'Discovery input size limit');
 return JSON.parse(readFileSync(path,'utf8'));
}
async function main(){
 const [mode,path,configPath,...extra]=process.argv.slice(2);
 check(path&&extra.length===0&&['--record','--replay'].includes(mode)&&(mode!=='--replay'||!configPath),'Usage: --record NEW_PRIVATE_FILE [REVIEWED_CONFIG] or --replay EVIDENCE_FILE');
 if(mode==='--replay'){console.log(JSON.stringify(await replayDiscoveryValidation(load(path)),null,2));return}
 const config=configPath?load(configPath):fixedDiscoveryValidationInput();
 const rpc=createDevnetReadRpc({url:process.env.HERD_DEVNET_RPC_URL||'https://api.devnet.solana.com',maxCalls:MAX_CALLS});
 const bundle=await recordDiscoveryValidation(config,{call:rpc});
 const encoded=JSON.stringify(bundle);
 check(Buffer.byteLength(encoded)<=MAX_BYTES,'Discovery evidence size limit');
 writeFileSync(path,encoded,{flag:'wx',mode:0o600});
 console.log(JSON.stringify(bundle.summary,null,2));
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
 main().catch(e=>{
  // RPC adapter errors contain a method/stage, never endpoint credentials.
  const safe=/^Devnet RPC [A-Za-z]+ failed: [A-Za-z -]+; no retry performed$/.test(e.message)||[
   'Devnet genesis mismatch','History anchor missing: no cursor advance',
   'No finalized window after reviewed anchors','Missing fresh finalized block time',
   'Receipt budget exceeded','Missing finalized block order/time',
   'Incomplete or conflicting finalized transaction','Discovery validation window expired',
   'Stale or invalid finalized block time','Stale ranking time',
   'Wallet RPC context is stale, regressed or too wide','Wallet observation expired',
   'Discovery evidence call limit','Discovery evidence size limit',
   'Discovery evidence query mismatch','Unconsumed or contradictory discovery evidence',
   'Only configured HTTPS devnet RPC hosts are supported',
   'Helius devnet endpoint requires an API key'
  ].includes(e.message);
  console.error(e.code==='EEXIST'?'Evidence file already exists; choose a new path.':safe?e.message:'Discovery validation failed: incomplete or invalid evidence; no transaction sent.');process.exitCode=1;
 });
}
