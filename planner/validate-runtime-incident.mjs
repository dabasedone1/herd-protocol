// Disposable, bounded devnet read-only capture of a single unknown log receipt.
// This command cannot classify it, clear a worker incident, sign or send.
import {readFile,writeFile,lstat} from 'node:fs/promises';
import {pathToFileURL} from 'node:url';
import {createHash} from 'node:crypto';
import {TESTNET} from '../analytics.mjs';
import {createDevnetReadRpc} from './read-only-rpc.mjs';
import {verifyParsedSignedMessage} from './signed-message-audit.mjs';
const METHODS=new Set(['getGenesisHash','getSlot','getTransaction','getBlock','getSignaturesForAddress']);
const MAX_CALLS=18,MAX_BYTES=16*1024*1024,PAGE=100,PAGES=4;
const fixedIndexes=[TESTNET.treasury,TESTNET.dbc,TESTNET.damm];
const nat=n=>Number.isSafeInteger(n)&&n>=0;
const addr=x=>typeof x==='string'&&/^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(x);
const sig=x=>typeof x==='string'&&/^[1-9A-HJ-NP-Za-km-z]{64,88}$/.test(x);
const check=(x,m)=>{if(!x)throw Error(m)};
const err=x=>JSON.stringify(x??null);
const base={network:'devnet',mode:'read-only',classification:'unclassified-review-required',rawReceiptSourceAuthenticated:false,completeHistoryVerified:false,finalityIndependentlyVerified:false,eligibleRecipients:0,spendableLamports:'0',transactionsSent:0};
async function review({signature,call,clock}){
 check(sig(signature)&&typeof call==='function'&&typeof clock==='function','Invalid bounded incident request');
 const start=clock();check(nat(start),'Invalid incident clock');
 check(await call('getGenesisHash',[])===TESTNET.genesis,'Devnet genesis mismatch');
 const slot=await call('getSlot',[{commitment:'finalized'}]);check(nat(slot),'Missing finalized slot');
 const tx=await call('getTransaction',[signature,{commitment:'finalized',encoding:'jsonParsed',maxSupportedTransactionVersion:0}]);
 check(tx?.transaction?.signatures?.[0]===signature&&nat(tx.slot)&&tx.slot<=slot&&nat(tx.blockTime)&&nat(tx.blockTime*1000)&&tx.blockTime*1000<=start&&tx.meta&&Object.hasOwn(tx.meta,'err'),'Missing or inconsistent incident transaction');
 const keys=tx.transaction.message?.accountKeys?.map(k=>typeof k==='string'?k:k.pubkey);
 check(Array.isArray(keys)&&keys.length>0&&keys.length<=256&&keys.every(addr)&&new Set(keys).size===keys.length,'Malformed incident account keys');
 const matched=fixedIndexes.filter(a=>keys.includes(a));check(matched.length>0,'Incident receipt outside fixed devnet indexes');
 const block=await call('getBlock',[tx.slot,{commitment:'finalized',transactionDetails:'signatures',rewards:false,maxSupportedTransactionVersion:0}]);
 check(block?.blockTime===tx.blockTime&&Array.isArray(block.signatures)&&block.signatures.length<=100000&&block.signatures.every(sig)&&new Set(block.signatures).size===block.signatures.length&&block.signatures.includes(signature),'Missing incident block membership');
 const indexes=[];
 for(const a of matched){
  let before,lastSlot=Infinity,found=false;const seen=new Set();
  for(let p=0;p<PAGES&&!found;p++){
   const rows=await call('getSignaturesForAddress',[a,{limit:PAGE,commitment:'finalized',minContextSlot:slot,...(before?{before}:{})}]);
   check(Array.isArray(rows)&&rows.length<=PAGE,'Malformed incident index page');
   for(const r of rows){
    check(sig(r.signature)&&nat(r.slot)&&r.slot<=lastSlot&&r.confirmationStatus==='finalized'&&Object.hasOwn(r,'err')&&!seen.has(r.signature),'Malformed or regressed incident index');
    seen.add(r.signature);lastSlot=r.slot;
    if(r.signature===signature){check(r.slot===tx.slot&&err(r.err)===err(tx.meta.err),'Incident index metadata disagrees');found=true;break}
   }
   if(found||!rows.length||lastSlot<tx.slot)break;
   before=rows.at(-1).signature;
  }
  indexes.push({address:a,found});
 }
 let signatureEvidence={signedMessageVerified:false};
 try{const r=verifyParsedSignedMessage(tx);signatureEvidence={signedMessageVerified:true,signatureCount:r.signatureCount,messageDigest:r.messageDigest}}catch{/* Keep the unknown evidence for review; cannot treat an unsupported message as verified. */}
 const end=clock();check(nat(end)&&end>=start&&end-start<=300000,'Incident review timed out');
 return {...base,status:indexes.every(i=>i.found)?'incident-receipt-observed-not-classified':'incident-index-evidence-incomplete',signature,slot:tx.slot,observedBlockTime:tx.blockTime*1000,blockMembershipReported:true,successfulExecutionReported:tx.meta.err===null,matchedIndexes:indexes, ...signatureEvidence};
}
export async function recordRuntimeIncident({signature,call,clock=Date.now}){
 const reads=[],ticks=[];let bytes=0;
 const summary=await review({signature,clock:()=>{const now=clock();ticks.push(now);return now},call:async(method,params)=>{
  check(METHODS.has(method)&&reads.length<MAX_CALLS,'Incident RPC budget or method refused');
  const request=structuredClone(params),result=await call(method,params),row={method,params:request,result:structuredClone(result)};
  bytes+=Buffer.byteLength(JSON.stringify(row));check(bytes<=MAX_BYTES-1048576,'Incident evidence size limit');reads.push(row);return result;
 }});
 const body={schema:1,network:'devnet',signature,reads,ticks,summary,transactionsSent:0};
 return {...body,digest:createHash('sha256').update(JSON.stringify(body)).digest('hex')};
}
export async function replayRuntimeIncident(bundle){
 check(bundle?.schema===1&&bundle.network==='devnet'&&sig(bundle.signature)&&bundle.transactionsSent===0&&Array.isArray(bundle.reads)&&bundle.reads.length<=MAX_CALLS&&Array.isArray(bundle.ticks)&&bundle.ticks.length===2&&Buffer.byteLength(JSON.stringify(bundle))<=MAX_BYTES,'Invalid incident evidence bundle');
 const {digest,...body}=bundle;check(digest===createHash('sha256').update(JSON.stringify(body)).digest('hex'),'Incident evidence digest mismatch');
 let r=0,t=0;const summary=await review({signature:bundle.signature,clock:()=>bundle.ticks[t++],call:async(method,params)=>{
  const x=bundle.reads[r++];check(x?.method===method&&JSON.stringify(x.params)===JSON.stringify(params)&&Object.hasOwn(x,'result'),'Incident evidence query mismatch');return structuredClone(x.result);
 }});
 check(r===bundle.reads.length&&t===bundle.ticks.length&&JSON.stringify(summary)===JSON.stringify(bundle.summary),'Contradictory incident evidence');
 return {...summary,replayedOperatorEvidence:true};
}
async function main(){
 const [mode,a,b,...extra]=process.argv.slice(2);check(!extra.length&&((mode==='--record'&&sig(a)&&b)||(mode==='--replay'&&a&&!b)),'Usage: --record SIGNATURE NEW_PRIVATE_FILE or --replay PRIVATE_FILE');
 if(mode==='--replay'){const s=await lstat(a);check(s.isFile()&&s.size<=MAX_BYTES,'Bounded incident evidence file required');console.log(JSON.stringify(await replayRuntimeIncident(JSON.parse(await readFile(a,'utf8'))),null,2));return}
 try{await lstat(b);throw Object.assign(Error('Evidence file exists'),{code:'EEXIST'})}catch(e){if(e.code!=='ENOENT')throw e}
 const rpc=createDevnetReadRpc({url:process.env.HERD_DEVNET_RPC_URL||'https://api.devnet.solana.com',maxCalls:MAX_CALLS,maxBytes:8*1024*1024});
 const evidence=await recordRuntimeIncident({signature:a,call:rpc});
 const encoded=JSON.stringify(evidence);check(Buffer.byteLength(encoded)<=MAX_BYTES,'Incident evidence size limit');await writeFile(b,encoded,{flag:'wx',mode:0o600});console.log(JSON.stringify(evidence.summary,null,2));
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href)main().catch(e=>{
 const msg=String(e.message??'');
 console.error(e.code==='EEXIST'?'Evidence file exists; no overwrite':/^Devnet RPC [A-Za-z]+ failed: [A-Za-z -]+; no retry performed$/.test(msg)?msg:'Incident capture failed: incomplete, unsupported or conflicting evidence. No transaction sent.');
 process.exitCode=1;
});
