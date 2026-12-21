// Independent scope/shape comparison against the *claims* in the observed
// main deployment. No allowlist admission, settlement, unlocking or RPC calls.
import {createHash} from 'node:crypto';
import {readFile,lstat} from 'node:fs/promises';
import {pathToFileURL} from 'node:url';
import {TESTNET} from '../analytics.mjs';
import {replayRuntimeIncident} from './validate-runtime-incident.mjs';
import {FIXED_CUSTODY_SIGNATURE} from './fixed-custody-proof.mjs';
import {checkPinnedSiteReceipts} from './pinned-site-receipts.mjs';
export const RECOVERY_INCIDENTS=Object.freeze({
 firstCustody:FIXED_CUSTODY_SIGNATURE,
 custody:'2KDzpfJed2dKXZAaCy55GU6tBdjqiQXpkbWaRYDNnsbXMAXmoXoMnDvahKjN3F7XDktKvfC5rCA4pzwLziPi3WRh',
 config:'5waAonfax1Q9euMzMYGJy6NpeAy8fjQBa8cQHBF96zFcn3GRx2AdWKXbyN1UxnhCJQnQjyRqTRBQkcBpvJY6uJK3'
});
const EXPECTED=Object.values(RECOVERY_INCIDENTS);
const SYSTEM='11111111111111111111111111111111',EXECUTION='FdAch9AJ35ZkJ1EWRJxiwT5rJ6BpXSV6gp1HFLMeCneQ';
const PAYER='GeEZ6MSk4dmbEVPohnUH5j6mgcaWe7iMzZGVdnf52wie',CONFIG='APLvVFtamP6MBK3fkL7v5x56L81u3YvqNPJFpZVwGk9q';
const DBC='dbcij3LWUppWqq96dh6gJWwBifmcGfLSB5D4DuSMaqN',EVENT='8Ks12pbrD6PXxfty1hVQiE9sc289zgU1zHkvXhrSdriF';
const SECOND='Qs6GfHxgDrVnddMEJovFvQquhHHwLaYzt2iUYdDNPLBzSQqSNqwBrg8kVWzqPYxmYikoFYgbpnvcRCFtCX81Mu2';
const CONFIG_DATA_DIGEST='8b84f834b8870cc4822e30cb3d597721c2451c602787af3697bc747ac2264bb8';
const check=(ok,m)=>{if(!ok)throw Error(m)};
const nat=n=>Number.isSafeInteger(n)&&n>=0;
const empty=x=>Array.isArray(x)&&x.length===0;
const eq=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
const exact=x=>{check(nat(x)||typeof x==='string'&&/^(0|[1-9][0-9]{0,19})$/.test(x),'Invalid native integer');const n=BigInt(x);check(n<2n**64n,'Native amount overflow');return n};
const b58=x=>typeof x==='string'&&/^[1-9A-HJ-NP-Za-km-z]{1,1700}$/.test(x);
const base={network:'devnet',mode:'read-only',classificationAuthorized:false,restartAuthorized:false,rawReceiptSourceAuthenticated:false,completeHistoryVerified:false,finalityIndependentlyVerified:false,programEntitlementVerified:false,spendableLamports:'0',eligibleRecipients:0,transactionsSent:0};
function keysMatch(keys,expected){return Array.isArray(keys)&&keys.length===expected.length&&expected.every(([pubkey,signer,writable],i)=>keys[i]?.pubkey===pubkey&&keys[i].signer===signer&&keys[i].writable===writable)}
function balanceDeltas(m,n){
 check(Array.isArray(m.preBalances)&&Array.isArray(m.postBalances)&&m.preBalances.length===n&&m.postBalances.length===n,'Missing native balances');
 return m.preBalances.map((a,i)=>exact(m.postBalances[i])-exact(a));
}
// Public pure helper checks only receipt shape. A fabricated fixture can pass
// this helper; only the separate replay/signed-message checks inspect evidence.
export function inspectRecoveryReceiptShape(signature,t){
 check(EXPECTED.includes(signature)&&nat(t?.slot)&&nat(t.blockTime)&&nat(t.blockTime*1000)&&t.transaction?.signatures?.[0]===signature&&t.meta?.err===null,'Unexpected or failed incident receipt');
 const m=t.meta,msg=t.transaction.message,keys=msg?.accountKeys,ix=msg?.instructions;
 check(empty(m.preTokenBalances)&&empty(m.postTokenBalances)&&Array.isArray(ix)&&ix.length===1,'Unexpected token or outer instruction evidence');
 if(m.loadedAddresses!==undefined)check(empty(m.loadedAddresses?.writable)&&empty(m.loadedAddresses?.readonly),'Unexpected address lookup accounts');
 if(signature===RECOVERY_INCIDENTS.custody||signature===RECOVERY_INCIDENTS.firstCustody){
  check(t.transaction.signatures.length===1&&keysMatch(keys,[[EXECUTION,true,true],[TESTNET.treasury,false,true],[SYSTEM,false,false]]),'Changed custody keys or signers');
  const i=ix[0],p=i.parsed,info=p?.info;
  check(i.programId===SYSTEM&&p?.type==='transfer'&&info?.source===EXECUTION&&info?.destination===TESTNET.treasury&&exact(info.lamports)===1000n&&exact(m.fee)===5000n,'Changed custody transfer or fee');
  check(m.innerInstructions===null||empty(m.innerInstructions),'Unexpected custody inner instruction');
  const d=balanceDeltas(m,3);check(d[0]===-6000n&&d[1]===1000n&&d[2]===0n,'Custody balances disagree');
  return {...base,signature,shape:'external-custody-credit-compatible',observedTreasuryDeltaLamports:'1000',observedExternalRentLamports:'0',observedExternalFeeLamports:'5000',observedTradingRevenueLamports:'0'};
 }
 check(t.slot===535274882&&t.blockTime===1797801584&&eq(t.transaction.signatures,[signature,SECOND]),'Changed isolated config identity');
 const expected=[PAYER,CONFIG,SYSTEM,EVENT,DBC,EXECUTION,TESTNET.treasury,TESTNET.quote].map((k,i)=>[k,i<2,i<2]);
 check(keysMatch(keys,expected),'Changed isolated config account flags');
 const outer=ix[0];
 check(outer.programId===DBC&&eq(outer.accounts,[CONFIG,EXECUTION,TESTNET.treasury,TESTNET.quote,PAYER,SYSTEM,EVENT,DBC])&&b58(outer.data)&&createHash('sha256').update(outer.data).digest('hex')===CONFIG_DATA_DIGEST&&outer.parsed===undefined,'Changed isolated config signed instruction');
 const d=balanceDeltas(m,8);
 check(exact(m.fee)===10000n&&exact(m.preBalances[1])===0n&&d.every((v,i)=>v===(i===0?-3038200n:i===1?3028200n:0n)),'Changed isolated config balances or rent');
 const inner=m.innerInstructions;
 check(Array.isArray(inner)&&inner.length===1&&inner[0].index===0&&Array.isArray(inner[0].instructions)&&inner[0].instructions.length===3,'Changed isolated config inner instructions');
 const [c,...events]=inner[0].instructions,info=c?.parsed?.info;
 check(c?.programId===SYSTEM&&c.parsed?.type==='createAccount'&&info?.source===PAYER&&info?.newAccount===CONFIG&&info?.owner===DBC&&exact(info.lamports)===3028200n&&info.space===1048,'Changed config account creation');
 // The event payloads are not pinned by the deployed source. Require the
 // reported event-only shape, but do not interpret or authenticate payloads.
 check(events.every(x=>x.programId===DBC&&eq(x.accounts,[EVENT])&&b58(x.data)&&x.parsed===undefined),'Changed isolated config event shape');
 return {...base,signature,shape:'isolated-config-rent-compatible',observedTreasuryDeltaLamports:'0',observedExternalRentLamports:'3028200',observedExternalFeeLamports:'10000',observedTradingRevenueLamports:'0'};
}
// A blocked Site snapshot may still describe the previously verified fixed
// receipt projection. Check that projection separately without granting a
// current tick, classifying incidents, or ignoring unknown signatures.
export function inspectBlockedSiteIncidentReport({network,mode,now,snapshot,tick}){
 check(network==='devnet'&&mode==='read-only'&&nat(now)&&snapshot?.network==='devnet'&&snapshot.scope==='Known test receipts; unclassified activity excluded'&&snapshot.transactionsEnabled===false&&snapshot.transactions===15&&nat(snapshot.updatedAt)&&snapshot.updatedAt<=now,'Invalid blocked Site scope');
 check(tick?.status==='blocked'&&tick.reason==='Stop: unresolved activity'&&tick.transactionsSent===0,'Invalid blocked Site tick');
 const incidents=snapshot.unclassified;
 check(Array.isArray(incidents)&&incidents.length>0&&incidents.length<=256&&new Set(incidents).size===incidents.length&&incidents.every(x=>typeof x==='string'&&/^[1-9A-HJ-NP-Za-km-z]{64,88}$/.test(x)),'Invalid blocked Site incident identities');
 const proof=checkPinnedSiteReceipts(snapshot);
 // Check historical aggregate display values as well as the receipt pin.
 const historicalTotals={volumeLamports:'1224126164',claimedLamports:'27828931',paidLamports:'14757766'};
 check(Object.entries(historicalTotals).every(([k,v])=>snapshot[k]===v)&&snapshot.rewardAvailableLamports==='0','Changed historical Site totals');
 const matched=incidents.filter(x=>EXPECTED.includes(x));
 return {...base,...proof,status:'blocked-site-unclassified',siteUpdatedAt:snapshot.updatedAt,knownReceiptCount:15,historicalTotals,
  unclassifiedCount:incidents.length,knownIncidentCount:matched.length,additionalIncidentCount:incidents.length-matched.length,
  knownIncidentSetMatches:matched.length===EXPECTED.length&&matched.length===incidents.length,currentSiteReport:false};
}
export async function reviewRecoveryEvidence(bundles=[]){
 check(Array.isArray(bundles)&&bundles.length<=EXPECTED.length,'Invalid bounded incident set');
 const seen=new Set(),reports=[];
 for(const bundle of bundles){
  const signature=bundle?.signature;
  check(EXPECTED.includes(signature)&&!seen.has(signature),'Unexpected or duplicated incident bundle');seen.add(signature);
  const r=await replayRuntimeIncident(bundle);
  check(r.status==='incident-receipt-observed-not-classified'&&r.successfulExecutionReported===true&&eq(r.matchedIndexes,[{address:TESTNET.treasury,found:true}]),'Incident index or execution evidence incomplete');
  const tx=bundle.reads.find(x=>x.method==='getTransaction').result,shape=inspectRecoveryReceiptShape(signature,tx);
  check(r.signedMessageVerified===true,'Incident signed message not verified');
  reports.push({...shape,signedMessageVerified:true,receiptEvidenceDigest:bundle.digest});
 }
 const missing=EXPECTED.filter(x=>!seen.has(x));
 return {...base,status:missing.length?'blocked-missing-incident-evidence':'observed-shapes-compatible-independent-review-required',missing,reportedIncidents:reports,externalCreditIsRevenue:false};
}
async function main(){
 const paths=process.argv.slice(2);check(paths.length<=EXPECTED.length,'Specify at most three private incident files');
 const bundles=[];for(const p of paths){const s=await lstat(p);check(s.isFile()&&s.size<=16*1024*1024,'Bounded private file required');bundles.push(JSON.parse(await readFile(p,'utf8')))}
 console.log(JSON.stringify(await reviewRecoveryEvidence(bundles),null,2));
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href)main().catch(()=>{console.error('Recovery evidence incompatible or incomplete; no classification or restart authorized.');process.exitCode=1});
