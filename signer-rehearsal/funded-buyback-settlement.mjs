// ONE fixed funded devnet Meteora buyback using the two-user test policy.
// No mainnet endpoint, arbitrary transaction inputs or public signing endpoint.
// Signing and broadcast are separate stages; ambiguous outcomes never resend.
import {PublicKey,Transaction,SystemProgram} from '@solana/web3.js';
import bs58 from 'bs58';
import {createHash} from 'node:crypto';
import {DatabaseSync} from 'node:sqlite';
import {openSync,closeSync,lstatSync} from 'node:fs';
import {join} from 'node:path';
import {clientFor,verifyActivity} from './dual-proof.mjs';
import {buybackDraft,exactBuybackPolicyInventory,liveBuybackReview,verifyBuybackReceipt,SCOPE,USERS,ORG} from './buyback-route-scope.mjs';
const GENESIS='EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG',MAX_FEE=10000,WINDOW=300000;
const check=x=>{if(!x)throw Error('funded dual assertion')};
const nat=x=>Number.isSafeInteger(x)&&x>=0;
const uuid=x=>typeof x==='string'&&/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(x);
const now=()=>Date.now(),wait=ms=>new Promise(r=>setTimeout(r,ms));
export function fundedDevnetRpc(fetchImpl=fetch,reviewer=false){
 let id=0,send=0;
 return async(method,params=[])=>{
  check(['getGenesisHash','getLatestBlockhash','getBalance','getMinimumBalanceForRentExemption','getFeeForMessage','simulateTransaction','isBlockhashValid','sendTransaction','getSignatureStatuses','getTransaction'].includes(method)&&id<64);
  if(method==='sendTransaction')check(!reviewer&&++send===1);
  const requestId=++id,r=await fetchImpl('https://api.devnet.solana.com',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({jsonrpc:'2.0',id:requestId,method,params}),redirect:'error',signal:AbortSignal.timeout(10000)});
  if(r.status===429)throw Error('rpc-rate-limit');
  check(r.ok&&!r.redirected);const b=await r.json();check(b.jsonrpc==='2.0'&&b.id===requestId&&!b.error&&Object.hasOwn(b,'result'));return b.result;
 };
}
function config(env,role,clock){
 check(env.HERD_NETWORK==='devnet'&&env.HERD_ENABLE_TRANSACTIONS==='false'&&env.HERD_FUNDED_BUYBACK_MODE===role&&env.HERD_FUNDED_UNWRAP_MODE==='disabled'&&env.HERD_FUNDED_CLAIM_MODE==='disabled'&&env.HERD_FUNDED_DUAL_MODE==='disabled'&&env.HERD_DUAL_PROOF_MODE==='disabled');
 if(role==='signer')check(env.HERD_TURNKEY_POLICY_PROOF==='false'&&env.HERD_DEVNET_SETTLEMENT==='false');
 else check(env.HERD_REVIEWER_ENABLE_APPROVALS==='false');
 const a=env.HERD_AUTOMATION_USER_ID||env.HERD_TURNKEY_USER_ID,r=env.HERD_REVIEWER_USER_ID,s=env.HERD_EXECUTION_WALLET,t=env.HERD_TREASURY_WALLET,org=env.TURNKEY_ORGANIZATION_ID,start=Number(env.HERD_FUNDED_BUYBACK_START_MS);
 check(a===USERS[0]&&r===USERS[1]&&org===ORG&&s===SCOPE.execution&&t===SCOPE.treasury&&nat(start)&&clock()>=start&&clock()-start<WINDOW);
 return {a,r,s,t,org,start};
}
function params(p,hash){
 check(new PublicKey(hash).toBase58()===hash);
 return {...p,...buybackDraft(hash),start:p.start};
}
function opened(path){
 try{closeSync(openSync(path,'wx',0o600))}catch(e){if(e.code!=='EEXIST')throw e}
 const f=lstatSync(path);check(f.isFile()&&!f.isSymbolicLink()&&(f.mode&0o077)===0);
 const db=new DatabaseSync(path);db.exec("PRAGMA synchronous=FULL; PRAGMA busy_timeout=5000; CREATE TABLE IF NOT EXISTS attempt(id INTEGER PRIMARY KEY CHECK(id=1),scope TEXT NOT NULL,hash TEXT NOT NULL,fee INTEGER NOT NULL,activity TEXT,signature TEXT,state TEXT NOT NULL)");return db;
}
// Only recover this specific completed but never-broadcast rehearsal. The first
// journal is preserved. No recovery from a recorded/unknown broadcast.
export const PRIOR_BUYBACK_ATTEMPTS=Object.freeze([{file:'funded-buyback-v1.sqlite',activity:'01a29580-e5a8-794a-9cf4-1282b45290b4',signature:'5byPuwfxwQ6bMEbNqrr5B8WAiyMebsJikHjzpq8oxWqRvCuuzveiokdrVpp3WPdMTQhFVm8wTDs6fTrVijE3WyFo'},{file:'funded-buyback-v2.sqlite',activity:'01a29583-b6b6-7002-be24-a00c27711b94',signature:'r1StRxjcgyvhDm4PtmmRzBrmNp9ca8uQFXJnvEQTEtczT6ecC9GajUPQb7syj6qaCK9TLyYRhvVst4LY3QEgamX'}]);
export async function proveExpiredBuybackAttempt({old,p,client,call,expected=PRIOR_BUYBACK_ATTEMPTS[0]}){
 check(PRIOR_BUYBACK_ATTEMPTS.includes(expected)&&old?.state==='reserved'&&old.activity===expected.activity&&old.signature===null&&old.fee===5000&&old.scope===JSON.stringify([p.a,p.r,p.s,p.t,p.org]));
 const prior=params(p,old.hash),{activity}=await client.getActivity({organizationId:p.org,activityId:old.activity});
 verifyActivity(activity,prior,{completed:true,activityId:old.activity});
 const signed=Transaction.from(Buffer.from(activity.result.signTransactionResult.signedTransaction,'hex')),sig=bs58.encode(signed.signature);
 check(sig===expected.signature);
 check((await call('isBlockhashValid',[old.hash,{commitment:'finalized'}]))?.value===false);
 const statuses=await call('getSignatureStatuses',[[sig],{searchTransactionHistory:true}]);
 check(statuses?.value?.length===1&&statuses.value[0]===null&&await call('getTransaction',[sig,{encoding:'base64',commitment:'finalized',maxSupportedTransactionVersion:0}])===null);
 return {priorActivityId:old.activity,priorSignature:sig,priorExpired:true,priorNotFound:true};
}
async function readReview(review,pause){
 // Only retry a read-only verification, never signature requests or sends.
 try{return await review()}catch(e){if(!/429|rate.limit|timeout|timed out|fetch failed/i.test(e?.message))throw e;await pause(5000);return await review()}
}
async function balanceAndFee(call,p,out){
 const [sender,fee]=await Promise.all([call('getBalance',[p.s,{commitment:'finalized'}]),call('getFeeForMessage',[p.tx.serializeMessage().toString('base64'),{commitment:'confirmed'}])]);
 check(nat(sender?.value)&&sender.value>=10000000&&fee?.value===5000);
 if(out)out.devnetFunding={executionLamports:sender.value,networkFeeLamports:fee.value};
 return fee.value;
}
async function freshAndSimulate(call,p,wire,signed){
 const valid=await call('isBlockhashValid',[p.tx.recentBlockhash,{commitment:'confirmed'}]);
 check(valid?.value===true);
 const sim=await call('simulateTransaction',[wire,{encoding:'base64',sigVerify:signed,replaceRecentBlockhash:false,commitment:'confirmed'}]);check(sim?.value?.err===null);
}
async function verifyBuybackPolicy(client,p,reviewer){
 const who=await client.getWhoami({organizationId:p.org});
 check(who.organizationId===p.org&&who.userId===(reviewer?p.r:p.a)&&who.username===(reviewer?'HERD Reviewer':'HERD Automation'));
 const {configs}=await client.getOrganizationConfigs({organizationId:p.org}),q=configs?.quorum;
 check(Array.isArray(q?.userIds)&&q.userIds.length>0&&q.userIds.every(uuid)&&Number.isInteger(q.threshold)&&q.threshold>0&&q.threshold<=q.userIds.length&&!q.userIds.includes(p.a)&&!q.userIds.includes(p.r));
 const {policies}=await client.getPolicies({organizationId:p.org});check(exactBuybackPolicyInventory(policies));
}
function createdMs(activity){
 const s=Number(activity?.createdAt?.seconds),n=Number(activity?.createdAt?.nanos);
 check(nat(s)&&nat(n)&&n<1e9);return s*1000+Math.floor(n/1e6);
}
async function reconcile(call,db,p,sig,fee,pause,out){
 out.signature=sig;out.stage='finality';
 for(let i=0;i<12;i++){
  const status=(await call('getSignatureStatuses',[[sig],{searchTransactionHistory:true}]))?.value?.[0];
  if(status?.err){out.status='funded-buyback-chain-error-no-retry';return out}
  if(status?.confirmationStatus==='finalized'&&status.err===null){
   out.stage='receipt';
   const r=await call('getTransaction',[sig,{encoding:'base64',commitment:'finalized',maxSupportedTransactionVersion:0}]),m=r?.meta;
   check(r?.slot===status.slot&&r.transaction?.[1]==='base64'&&m?.err===null&&m.fee===fee);
   const tx=Transaction.from(Buffer.from(r.transaction[0],'base64'));
   check(tx.signature&&bs58.encode(tx.signature)===sig&&tx.verifySignatures()&&tx.serializeMessage().equals(p.tx.serializeMessage()));
   const evidence=verifyBuybackReceipt(m,tx,fee);
   db.prepare("UPDATE attempt SET state='finalized' WHERE id=1 AND signature=?").run(sig);
   return {...out,status:'funded-buyback-finalized',stage:'complete',finalized:true,...evidence,dualApprovalVerified:true};
  }
  await pause(2500);
 }
 return {...out,status:'funded-buyback-finality-pending-no-retry'};
}
export async function runFundedBuybackSigner({env=process.env,preflight,clientFactory=e=>clientFor(e,false),call=fundedDevnetRpc(),pause=wait,clock=now,volumePath='/signer-data',review=liveBuybackReview}={}){
 const out={component:'herd-funded-buyback-signer',status:'funded-buyback-blocked',stage:'configuration',mainnetSigningEnabled:false,transactionsSent:0};
 let db;
 try{
  let p=config(env,'signer',clock);
  check(preflight?.status==='turnkey-read-only-authenticated'&&preflight.authenticated&&preflight.nonRootVerified&&preflight.walletVerified&&preflight.policyInventoryRead&&env.RAILWAY_VOLUME_MOUNT_PATH===volumePath&&env.RAILWAY_VOLUME_ID&&lstatSync(volumePath).isDirectory());
  out.stage='genesis';check(await call('getGenesisHash')===GENESIS);
  out.stage='journal';
  db=opened(join(volumePath,'funded-buyback-v3.sqlite'));
  const scope=JSON.stringify([p.a,p.r,p.s,p.t,p.org]),old=db.prepare('SELECT * FROM attempt WHERE id=1').get();
  if(old){
   check(old.scope===scope);out.duplicatePrevented=true;
   if(!old.signature)return {...out,status:'funded-buyback-reserved-no-retry'};
   return await reconcile(call,db,params(p,old.hash),old.signature,old.fee,pause,out);
  }
  const client=clientFactory(env);
  out.stage='expired-prior-proof';out.priorAttempts=[];
  for(const expected of PRIOR_BUYBACK_ATTEMPTS){
   const path=join(volumePath,expected.file),f=lstatSync(path);check(f.isFile()&&!f.isSymbolicLink()&&(f.mode&0o077)===0);
   const priorDb=new DatabaseSync(path,{readOnly:true});
   try{out.priorAttempts.push(await proveExpiredBuybackAttempt({old:priorDb.prepare('SELECT * FROM attempt WHERE id=1').get(),p,client,call,expected}));}finally{priorDb.close()}
   await pause(2500);
  }
  out.stage='policy';await verifyBuybackPolicy(client,p,false);await readReview(review,pause);
  out.stage='funding-and-quote';const fresh=await call('getLatestBlockhash',[{commitment:'confirmed'}]);p=params(p,fresh.value.blockhash);
  const fee=await balanceAndFee(call,p,out);
  await freshAndSimulate(call,p,Buffer.from(p.unsignedTransaction,'hex').toString('base64'),false);
  out.stage='reserve';db.prepare("INSERT INTO attempt(id,scope,hash,fee,state) VALUES(1,?,?,?,'reserved')").run(scope,p.tx.recentBlockhash,fee);
  out.stage='initiate';const res=await client.signTransaction({organizationId:p.org,signWith:p.s,type:'TRANSACTION_TYPE_SOLANA',unsignedTransaction:p.unsignedTransaction});
  verifyActivity(res.activity,p,{initiator:p.a,completed:false});const activityId=res.activity.id;
  check(createdMs(res.activity)>=p.start);db.prepare('UPDATE attempt SET activity=? WHERE id=1').run(activityId);
  out.activityId=activityId;out.messageSha256=p.messageSha256;
  out.stage='wait-reviewer';
  let final;
  for(let i=0;i<24;i++){const response=await client.getActivity({organizationId:p.org,activityId});if(response.activity.status==='ACTIVITY_STATUS_COMPLETED'){final=response.activity;break}verifyActivity(response.activity,p,{initiator:p.a,completed:false,activityId});await pause(1500)}
  if(!final)return {...out,status:'funded-buyback-approval-timeout-no-retry'};
  out.stage='verify-two-votes';verifyActivity(final,p,{completed:true,activityId});
  const signed=Transaction.from(Buffer.from(final.result.signTransactionResult.signedTransaction,'hex')),sig=bs58.encode(signed.signature),wire=signed.serialize().toString('base64');
  out.stage='signed-simulation';await freshAndSimulate(call,p,wire,true);
  await pause(2500);
  out.stage='pre-broadcast-scope';await readReview(review,pause);
  out.stage='pre-broadcast-blockhash-and-simulation';await freshAndSimulate(call,p,wire,true);
  out.stage='pre-broadcast-window';check(clock()-p.start<WINDOW);
  out.stage='pre-broadcast-genesis';check(await call('getGenesisHash')===GENESIS);
  out.stage='pre-broadcast-durable-reservation';
  const saved=db.prepare("UPDATE attempt SET signature=?,state='broadcast-unknown' WHERE id=1 AND activity=? AND state='reserved'").run(sig,activityId);check(saved.changes===1||saved.changes===1n);
  out.stage='broadcast';out.broadcastAttempted=true;
  check(await call('sendTransaction',[wire,{encoding:'base64',skipPreflight:false,preflightCommitment:'confirmed',maxRetries:0}])===sig);out.transactionsSent=1;
  return await reconcile(call,db,p,sig,fee,pause,out);
 }catch(e){return {...out,failureClass:/429|rate-limit/i.test(e?.message)?'rpc-rate-limit':/timeout|timed out/i.test(e?.message)?'rpc-timeout':'validation-or-rpc-failure'}}finally{db?.close()}
}
export async function runFundedBuybackReviewer({env=process.env,preflight,clientFactory=e=>clientFor(e,true),call=fundedDevnetRpc(fetch,true),pause=wait,clock=now,review=liveBuybackReview}={}){
 const out={component:'herd-funded-buyback-reviewer',status:'funded-buyback-review-blocked',stage:'configuration',mainnetSigningEnabled:false,transactionsSent:0};
 try{
  const p0=config(env,'reviewer',clock);check(preflight?.authenticated&&preflight.independentIdentityVerified&&preflight.nonRootVerified&&preflight.walletVerified);
  out.stage='genesis';check(await call('getGenesisHash')===GENESIS);
  const client=clientFactory(env);out.stage='policy';await verifyBuybackPolicy(client,p0,true);
  out.stage='await-exact-activity';
  for(let i=0;i<75&&clock()-p0.start<WINDOW;i++){
   const {activities}=await client.getActivities({organizationId:p0.org,filterByStatus:['ACTIVITY_STATUS_CONSENSUS_NEEDED'],filterByType:['ACTIVITY_TYPE_SIGN_TRANSACTION_V2'],paginationOptions:{limit:'50'}});
   check(Array.isArray(activities)&&activities.length<50);
   const candidates=activities.filter(x=>x.intent?.signTransactionIntentV2?.signWith===p0.s&&createdMs(x)>=p0.start);
   if(candidates.length===0){await pause(2500);continue}
   check(candidates.length===1);
   // Fetch exact activity independently rather than approving a list entry.
   const {activity}=await client.getActivity({organizationId:p0.org,activityId:candidates[0].id});
   const unsigned=Transaction.from(Buffer.from(activity.intent.signTransactionIntentV2.unsignedTransaction,'hex')),p=params(p0,unsigned.recentBlockhash);
   out.stage='verify-exact-activity';verifyActivity(activity,p,{initiator:p.a,completed:false,activityId:candidates[0].id});check(activity.canApprove===true&&createdMs(activity)>=p.start);
   out.stage='verify-funding';await readReview(review,pause);await balanceAndFee(call,p);
   out.stage='verify-fresh-simulation';await freshAndSimulate(call,p,Buffer.from(p.unsignedTransaction,'hex').toString('base64'),false);
   out.stage='approve';await verifyBuybackPolicy(client,p0,true);check(clock()-p.start<WINDOW);await client.approveActivity({organizationId:p.org,fingerprint:activity.fingerprint});
   const final=(await client.getActivity({organizationId:p.org,activityId:activity.id})).activity;
   verifyActivity(final,p,{completed:true,activityId:activity.id});
   return {...out,status:'funded-buyback-approval-verified',stage:'complete',activityId:activity.id,messageSha256:p.messageSha256,signatureVerified:true};
  }
  return {...out,status:'funded-buyback-review-window-ended'};
 }catch{return out}
}
