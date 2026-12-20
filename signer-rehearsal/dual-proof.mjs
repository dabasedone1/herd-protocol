// Fixed, expired devnet transaction proof. Never broadcasts or returns signature bytes.
import {Turnkey} from '@turnkey/sdk-server';
import {PublicKey,Transaction,SystemProgram} from '@solana/web3.js';
import {createHash} from 'node:crypto';
import {openSync,closeSync,lstatSync} from 'node:fs';
import {join} from 'node:path';
import {devnetReadOnlyRpc} from './devnet-rehearsal.mjs';
import {expectedTestPolicy} from './turnkey-policy-proof.mjs';
const hash='3SKz163Ga1KtDQ1b5xzbQREH72KSHYEsUPpmsVWjDGN6'; // historical finalized devnet fixture
const genesis='EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG';
const uuid=v=>typeof v==='string'&&/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(v);
const check=x=>{if(!x)throw Error('dual proof assertion')};
export function expectedDualPolicy(automation,reviewer,sender,recipient){
 check(uuid(automation)&&uuid(reviewer)&&automation!==reviewer);
 const p=expectedTestPolicy(automation,sender,recipient);
 return {...p,consensus:p.consensus+" && approvers.any(user, user.id == '"+reviewer+"')"};
}
export function policyMode(policies,env){
 const a=env.HERD_AUTOMATION_USER_ID||env.HERD_TURNKEY_USER_ID,r=env.HERD_REVIEWER_USER_ID,s=env.HERD_EXECUTION_WALLET,t=env.HERD_TREASURY_WALLET;
 if(!Array.isArray(policies)||policies.length!==1||policies[0].time)return 'blocked';
 const matches=x=>Object.entries(x).every(([k,v])=>policies[0][k]===v);
 if(r&&matches(expectedDualPolicy(a,r,s,t)))return 'dual-test';
 if(matches(expectedTestPolicy(a,s,t)))return 'legacy-test';
 return 'blocked';
}
function params(env){
 const a=env.HERD_AUTOMATION_USER_ID||env.HERD_TURNKEY_USER_ID,r=env.HERD_REVIEWER_USER_ID,s=env.HERD_EXECUTION_WALLET,t=env.HERD_TREASURY_WALLET,org=env.TURNKEY_ORGANIZATION_ID;
 check(uuid(org)&&uuid(a)&&uuid(r)&&a!==r);
 check(env.HERD_NETWORK==='devnet'&&env.HERD_ENABLE_TRANSACTIONS==='false');
 const tx=new Transaction({feePayer:new PublicKey(s),recentBlockhash:hash}).add(SystemProgram.transfer({fromPubkey:new PublicKey(s),toPubkey:new PublicKey(t),lamports:1000}));
 check(s!==t&&new PublicKey(s).toBase58()===s&&new PublicKey(t).toBase58()===t);
 const unsignedTransaction=tx.serialize({requireAllSignatures:false,verifySignatures:false}).toString('hex');
 return {a,r,s,t,org,tx,unsignedTransaction,messageSha256:createHash('sha256').update(tx.serializeMessage()).digest('hex')};
}
async function expired(call){
 check(await call('getGenesisHash')===genesis);
 const valid=await call('isBlockhashValid',[hash,{commitment:'finalized'}]);
 check(valid?.value===false&&Number.isSafeInteger(valid?.context?.slot));
}
function resultSig(activity){return activity?.result?.signTransactionResult?.signedTransaction}
export function verifyActivity(activity,p,{initiator,completed,activityId}){
 check(uuid(activity?.id)&&(!activityId||activity.id===activityId)&&activity.organizationId===p.org&&activity.type==='ACTIVITY_TYPE_SIGN_TRANSACTION_V2');
 check(typeof activity.fingerprint==='string'&&activity.fingerprint.length>0);
 const intent=activity.intent?.signTransactionIntentV2;
 check(intent?.signWith===p.s&&intent.type==='TRANSACTION_TYPE_SOLANA'&&intent.unsignedTransaction===p.unsignedTransaction&&!intent.externalSignerPubkey);
 const votes=activity.votes;
 check(Array.isArray(votes)&&votes.every(v=>v.activityId===activity.id&&v.selection==='VOTE_SELECTION_APPROVED'));
 const ids=votes.map(v=>v.userId);
 if(!completed){
  check(activity.status==='ACTIVITY_STATUS_CONSENSUS_NEEDED'&&!resultSig(activity)&&ids.length===1&&ids[0]===initiator);
 }else{
  check(activity.status==='ACTIVITY_STATUS_COMPLETED'&&ids.length===2&&new Set(ids).size===2&&ids.includes(p.a)&&ids.includes(p.r));
  const raw=resultSig(activity);check(typeof raw==='string'&&/^(?:[0-9a-f]{2})+$/i.test(raw));
  const signed=Transaction.from(Buffer.from(raw,'hex'));
  check(signed.serializeMessage().equals(p.tx.serializeMessage())&&signed.signatures.length===1&&signed.signatures[0].publicKey.equals(p.tx.feePayer)&&signed.verifySignatures());
 }
}
export const clientFor=(env,reviewer)=>new Turnkey({apiBaseUrl:'https://api.turnkey.com',defaultOrganizationId:env.TURNKEY_ORGANIZATION_ID,apiPublicKey:reviewer?env.HERD_REVIEWER_API_PUBLIC_KEY:env.TURNKEY_API_PUBLIC_KEY,apiPrivateKey:reviewer?env.HERD_REVIEWER_API_PRIVATE_KEY:env.TURNKEY_API_PRIVATE_KEY,activityPoller:{numRetries:0,intervalMs:100}}).apiClient();
const signerReservation=()=>{const volume='/signer-data';check(process.env.RAILWAY_VOLUME_MOUNT_PATH===volume&&Boolean(process.env.RAILWAY_VOLUME_ID)&&lstatSync(volume).isDirectory());closeSync(openSync(join(volume,'dual-proof-v1.reserved'),'wx',0o600))};
export async function verifyPolicy(client,env,p,reviewer){
 const who=await client.getWhoami({organizationId:p.org});
 check(who.organizationId===p.org&&who.userId===(reviewer?p.r:p.a)&&who.username===(reviewer?'HERD Reviewer':'HERD Automation'));
 const {configs}=await client.getOrganizationConfigs({organizationId:p.org});
 const q=configs?.quorum;check(Array.isArray(q?.userIds)&&q.userIds.length>0&&q.userIds.every(uuid)&&Number.isInteger(q.threshold)&&q.threshold>0&&q.threshold<=q.userIds.length&&!q.userIds.includes(p.a)&&!q.userIds.includes(p.r));
 const {policies}=await client.getPolicies({organizationId:p.org});check(policyMode(policies,env)==='dual-test');
}
// Initiator submits once only, after durable reservation. A pending activity ID is
// the only handoff. The reviewer will fetch the original intent from Turnkey.
export async function initiateDualProof({env=process.env,preflight,clientFactory=e=>clientFor(e,false),call=devnetReadOnlyRpc(),reserve=signerReservation}={}){
 const out={component:'herd-signer',status:'dual-proof-blocked',stage:'configuration',mainnetSigningEnabled:false,transactionsSent:0};
 try{
  check(env.HERD_DUAL_PROOF_MODE==='initiate'&&env.HERD_TURNKEY_POLICY_PROOF==='false'&&env.HERD_DEVNET_SETTLEMENT==='false'&&preflight?.status==='turnkey-read-only-authenticated');
  const p=params(env),client=clientFactory(env);
  out.stage='policy';await verifyPolicy(client,env,p,false);
  out.stage='expired-blockhash';await expired(call);
  out.stage='reservation';reserve();
  out.stage='initiate';const {activity}=await client.signTransaction({organizationId:p.org,signWith:p.s,type:'TRANSACTION_TYPE_SOLANA',unsignedTransaction:p.unsignedTransaction});
  verifyActivity(activity,p,{initiator:p.a,completed:false});
  return {...out,status:'dual-proof-awaiting-reviewer',stage:'complete',activityId:activity.id,messageSha256:p.messageSha256,expiredBlockhashVerified:true,singleUserSignatureDenied:true};
 }catch{return out}
}
// Reviewer only approves the explicitly pinned activity, after independently
// reconstructing the same expired transaction and confirming the sole policy.
export async function reviewDualProof({env=process.env,preflight,clientFactory=e=>clientFor(e,true),call=devnetReadOnlyRpc()}={}){
 const out={component:'herd-reviewer',status:'dual-proof-blocked',stage:'configuration',mainnetSigningEnabled:false,transactionsSent:0};
 try{
  check(env.HERD_DUAL_PROOF_MODE==='review'&&env.HERD_REVIEWER_ENABLE_APPROVALS==='false'&&preflight?.status==='reviewer-read-only-verified'&&preflight.policyMode==='dual-test'&&uuid(env.HERD_DUAL_PROOF_ACTIVITY_ID));
  const p=params(env),client=clientFactory(env),activityId=env.HERD_DUAL_PROOF_ACTIVITY_ID;
  out.stage='policy';await verifyPolicy(client,env,p,true);
  out.stage='expired-blockhash';await expired(call);
  out.stage='activity-review';const {activity}=await client.getActivity({organizationId:p.org,activityId});
  if(activity.status==='ACTIVITY_STATUS_COMPLETED'){
   verifyActivity(activity,p,{completed:true,activityId});
   return {...out,status:'dual-proof-verified-not-broadcast',stage:'complete',signatureVerified:true,reconciled:true,activityId,messageSha256:p.messageSha256};
  }
  verifyActivity(activity,p,{initiator:p.a,completed:false,activityId});check(activity.canApprove===true);
  out.stage='approve';await client.approveActivity({organizationId:p.org,fingerprint:activity.fingerprint});
  out.stage='verify-completed';const final=(await client.getActivity({organizationId:p.org,activityId})).activity;
  verifyActivity(final,p,{completed:true,activityId});
  return {...out,status:'dual-proof-verified-not-broadcast',stage:'complete',signatureVerified:true,activityId,messageSha256:p.messageSha256};
 }catch{return out}
}
