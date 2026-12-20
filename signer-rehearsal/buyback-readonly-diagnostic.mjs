// A strictly read-only diagnosis of the two blocked funded buyback attempts.
// No signing API calls, no broadcasting, no new journal entries.
import {DatabaseSync} from 'node:sqlite';
import {Connection,Transaction,PublicKey} from '@solana/web3.js';
import bs58 from 'bs58';
import {clientFor,verifyActivity} from './dual-proof.mjs';
import {buybackDraft,liveBuybackReview,SCOPE,USERS,ORG} from './buyback-route-scope.mjs';
import {BASE,WRAPPED,GENESIS} from './claim-route-scope.mjs';
const check=(v,m)=>{if(!v)throw Error(m)};
const attempts=[['funded-buyback-v1.sqlite','01a29580-e5a8-794a-9cf4-1282b45290b4'],['funded-buyback-v2.sqlite','01a29583-b6b6-7002-be24-a00c27711b94']];
const safeReason=e=>/429|Too Many Requests/i.test(e?.message)?'rpc-rate-limit':/timed? ?out|timeout/i.test(e?.message)?'rpc-timeout':'validation-or-rpc-failure';
export async function diagnoseBuyback({env=process.env,clientFactory=e=>clientFor(e,false),conn=new Connection('https://api.devnet.solana.com',{commitment:'finalized',disableRetryOnRateLimit:true}),pause=ms=>new Promise(r=>setTimeout(r,ms))}={}){
 const out={component:'herd-buyback-readonly-diagnostic',status:'blocked',stage:'configuration',mainnetSigningEnabled:false,transactionsSent:0,attempts:[]};
 try{
  check(env.HERD_NETWORK==='devnet'&&env.HERD_ENABLE_TRANSACTIONS==='false'&&env.HERD_FUNDED_BUYBACK_MODE==='disabled'&&env.HERD_FUNDED_CLAIM_MODE==='disabled'&&env.HERD_FUNDED_UNWRAP_MODE==='disabled'&&env.HERD_FUNDED_DUAL_MODE==='disabled'&&env.HERD_DUAL_PROOF_MODE==='disabled'&&env.HERD_DEVNET_SETTLEMENT==='false'&&env.HERD_TURNKEY_POLICY_PROOF==='false','configuration');
  check(env.RAILWAY_VOLUME_MOUNT_PATH==='/signer-data','volume');
  out.stage='genesis';check(await conn.getGenesisHash()===GENESIS,'genesis');
  const client=clientFactory(env);
  for(const [file,id] of attempts){
   out.stage='journal';const db=new DatabaseSync('/signer-data/'+file,{readOnly:true});let old;try{old=db.prepare('SELECT * FROM attempt WHERE id=1').get()}finally{db.close()}
   check(old?.state==='reserved'&&old.activity===id&&old.signature===null&&old.fee===5000&&old.scope===JSON.stringify([...USERS,SCOPE.execution,SCOPE.treasury,ORG]),'journal');
   out.stage='activity';const p=buybackDraft(old.hash),{activity}=await client.getActivity({organizationId:ORG,activityId:id});
   verifyActivity(activity,p,{completed:true,activityId:id});
   const signed=Transaction.from(Buffer.from(activity.result.signTransactionResult.signedTransaction,'hex')),sig=bs58.encode(signed.signature);
   out.stage='chain-absence';check((await conn.isBlockhashValid(old.hash,{commitment:'finalized'})).value===false,'not expired');
   check((await conn.getSignatureStatuses([sig],{searchTransactionHistory:true})).value[0]===null&&await conn.getTransaction(sig,{commitment:'finalized',maxSupportedTransactionVersion:0})===null,'found transaction');
   out.attempts.push({id,signature:sig,expired:true,notFound:true,journalNotBroadcast:true});
   await pause(3000);
  }
  out.stage='scope';out.scope=await liveBuybackReview(conn);
  await pause(5000);
  out.stage='unsigned-simulation';const {blockhash}=await conn.getLatestBlockhash('confirmed'),draft=buybackDraft(blockhash);
  const fee=await conn.getFeeForMessage(draft.tx.compileMessage(),'confirmed');check(fee.value===5000,'fee');
  const wire=draft.tx.serialize({requireAllSignatures:false,verifySignatures:false}).toString('base64');
  // Explicit read-only RPC method, no sendTransaction capability.
  const r=await fetch('https://api.devnet.solana.com',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({jsonrpc:'2.0',id:1,method:'simulateTransaction',params:[wire,{encoding:'base64',sigVerify:false,replaceRecentBlockhash:false,commitment:'confirmed'}]}),redirect:'error',signal:AbortSignal.timeout(10000)});
  if(r.status===429)throw Error('429');check(r.ok&&!r.redirected,'simulation RPC');const b=await r.json();check(!b.error&&b.result?.value?.err===null,'simulation');
  out.stage='inventory';const [native,base,wrapped]=await Promise.all([conn.getBalance(new PublicKey(SCOPE.execution),'finalized'),conn.getTokenAccountBalance(new PublicKey(BASE),'finalized'),conn.getAccountInfo(new PublicKey(WRAPPED),'finalized')]);check(base.value.amount==='0'&&wrapped===null,'inventory');
  return {...out,status:'read-only-verified',stage:'complete',nativeLamports:native,baseAtomic:base.value.amount,wrappedClosed:true,simulationPassed:true};
 }catch(e){return {...out,reason:safeReason(e)}}
}
