import {Turnkey} from '@turnkey/sdk-server';
import {PublicKey,Transaction,SystemProgram} from '@solana/web3.js';
import {DatabaseSync} from 'node:sqlite';
import {openSync,closeSync,lstatSync} from 'node:fs';
import {join} from 'node:path';
import {assertRehearsalConfig} from './devnet-rehearsal.mjs';
import {expectedTestPolicy} from './turnkey-policy-proof.mjs';
const GENESIS='EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG';
const PAYOUT=1000,FEE_CAP=10000;
const check=x=>{if(!x)throw Error('settlement assertion')};
const alphabet='123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';
function base58(buf){let n=BigInt('0x'+Buffer.from(buf).toString('hex')),s='';while(n){s=alphabet[Number(n%58n)]+s;n/=58n}for(const b of buf){if(b)break;s='1'+s}return s}
const methods=new Set(['getGenesisHash','getLatestBlockhash','getBalance','getMinimumBalanceForRentExemption','getFeeForMessage','simulateTransaction','isBlockhashValid','sendTransaction','getSignatureStatuses','getTransaction']);
function devnetRpc(fetchImpl=fetch){let id=0,send=0;return async(method,params=[])=>{
 check(methods.has(method)&&id<24);if(method==='sendTransaction')check(++send===1);
 const requestId=++id;
 const r=await fetchImpl('https://api.devnet.solana.com',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({jsonrpc:'2.0',id:requestId,method,params}),redirect:'error',signal:AbortSignal.timeout(12000)});
 check(r.ok&&!r.redirected);const body=await r.json();check(body.jsonrpc==='2.0'&&body.id===requestId&&!body.error&&Object.hasOwn(body,'result'));return body.result;
}}
const makeClient=env=>new Turnkey({apiBaseUrl:'https://api.turnkey.com',defaultOrganizationId:env.TURNKEY_ORGANIZATION_ID,apiPublicKey:env.TURNKEY_API_PUBLIC_KEY,apiPrivateKey:env.TURNKEY_API_PRIVATE_KEY,activityPoller:{numRetries:1,intervalMs:500}}).apiClient();
function openJournal(path){
 try{closeSync(openSync(path,'wx',0o600))}catch(e){if(e.code!=='EEXIST')throw e}
 const f=lstatSync(path);check(f.isFile()&&!f.isSymbolicLink()&&(f.mode&0o077)===0);
 const db=new DatabaseSync(path);db.exec("PRAGMA synchronous=FULL; PRAGMA busy_timeout=5000; CREATE TABLE IF NOT EXISTS settlement (id INTEGER PRIMARY KEY CHECK(id=1), sender TEXT NOT NULL, recipient TEXT NOT NULL, state TEXT NOT NULL, sig TEXT, fee INTEGER)");
 return db;
}
const wait=ms=>new Promise(r=>setTimeout(r,ms));
// Only one fixed devnet payout per durable journal. No retries on ambiguous sends;
// a restart may reconcile an existing signature, but cannot create a second payout.
export async function settleDevnet({env=process.env,preflight,clientFactory=makeClient,call=devnetRpc(),pause=wait,volumePath='/signer-data'}={}){
 const out={component:'herd-signer',status:'devnet-settlement-blocked',stage:'configuration',network:'devnet',mainnetSigningEnabled:false,broadcastAttempted:false,transactionsSent:0,finalized:false};
 let db;
 try{
  assertRehearsalConfig(env);check(env.HERD_NETWORK==='devnet'&&env.HERD_DEVNET_SETTLEMENT==='true'&&env.HERD_TURNKEY_POLICY_PROOF==='false');
  check(env.RAILWAY_VOLUME_MOUNT_PATH===volumePath&&typeof env.RAILWAY_VOLUME_ID==='string'&&env.RAILWAY_VOLUME_ID.length>0&&lstatSync(volumePath).isDirectory());
  check(preflight?.status==='turnkey-read-only-authenticated'&&preflight.authenticated&&preflight.nonRootVerified&&preflight.walletVerified&&preflight.policyInventoryRead);
  const sender=env.HERD_EXECUTION_WALLET,recipient=env.HERD_TREASURY_WALLET,organizationId=env.TURNKEY_ORGANIZATION_ID,user=env.HERD_TURNKEY_USER_ID;
  const policy=expectedTestPolicy(user,sender,recipient);
  out.stage='devnet-genesis';check(await call('getGenesisHash')===GENESIS);
  out.stage='journal';db=openJournal(join(volumePath,'devnet-settlement-v1.sqlite'));
  const old=db.prepare('SELECT * FROM settlement WHERE id=1').get();
  let sig,quotedFee;
  if(old){
   check(old.sender===sender&&old.recipient===recipient);
   out.stage='reconcile-existing';out.duplicatePrevented=true;
   if(!old.sig){out.status='devnet-settlement-reserved-no-retry';return out}
   sig=old.sig;quotedFee=old.fee;
  }else{
   out.stage='policy-match';
   const client=clientFactory(env),who=await client.getWhoami({organizationId}),{policies}=await client.getPolicies({organizationId});
   check(who.userId===user&&who.organizationId===organizationId&&Array.isArray(policies)&&policies.length===1&&Object.entries(policy).every(([k,v])=>policies[0][k]===v)&&!policies[0].time);
   out.stage='funding';const balance=await call('getBalance',[sender,{commitment:'finalized'}]);
   check(Number.isSafeInteger(balance?.value)&&balance.value>=PAYOUT+FEE_CAP);out.balanceSufficient=true;
   out.stage='recipient-rent';const destBalance=await call('getBalance',[recipient,{commitment:'finalized'}]),rent=await call('getMinimumBalanceForRentExemption',[0,{commitment:'finalized'}]);check(Number.isSafeInteger(destBalance?.value)&&Number.isSafeInteger(rent)&&destBalance.value+PAYOUT>=rent);out.recipientRentSufficient=true;
   out.stage='transaction-review';
   const fresh=await call('getLatestBlockhash',[{commitment:'finalized'}]),hash=fresh?.value?.blockhash,slot=fresh?.context?.slot;
   check(new PublicKey(hash).toBase58()===hash&&Number.isSafeInteger(slot));
   const payer=new PublicKey(sender),tx=new Transaction({feePayer:payer,recentBlockhash:hash}).add(SystemProgram.transfer({fromPubkey:payer,toPubkey:new PublicKey(recipient),lamports:PAYOUT}));
   const message=tx.serializeMessage();check(tx.instructions.length===1&&tx.instructions[0].data.toString('hex')==='02000000e803000000000000');
   const quote=await call('getFeeForMessage',[message.toString('base64'),{commitment:'finalized',minContextSlot:slot}]);
   quotedFee=quote?.value;check(Number.isSafeInteger(quotedFee)&&quotedFee>0&&quotedFee<=FEE_CAP&&quote.context.slot>=slot&&balance.value>=PAYOUT+quotedFee);
   out.stage='durable-reservation';db.prepare("INSERT INTO settlement(id,sender,recipient,state,fee) VALUES(1,?,?, 'reserved-unknown',?)").run(sender,recipient,quotedFee);out.durableReservation=true;
   out.stage='sign';const response=await client.signTransaction({organizationId,signWith:sender,type:'TRANSACTION_TYPE_SOLANA',unsignedTransaction:tx.serialize({requireAllSignatures:false,verifySignatures:false}).toString('hex')});
   check(response?.activity?.status==='ACTIVITY_STATUS_COMPLETED'&&typeof response.signedTransaction==='string'&&/^(?:[0-9a-f]{2})+$/i.test(response.signedTransaction));
   const signed=Transaction.from(Buffer.from(response.signedTransaction,'hex'));
   check(signed.serializeMessage().equals(message)&&signed.signatures.length===1&&signed.signatures[0].publicKey.equals(payer)&&signed.verifySignatures()&&signed.signature);
   const wire=signed.serialize().toString('base64');sig=base58(signed.signature);
   out.stage='simulation';
   const sim=await call('simulateTransaction',[wire,{encoding:'base64',sigVerify:true,replaceRecentBlockhash:false,commitment:'confirmed',minContextSlot:slot}]);check(sim?.value?.err===null);
   const valid=await call('isBlockhashValid',[hash,{commitment:'confirmed',minContextSlot:slot}]);check(valid?.value===true);
   // Persist exact signature before any broadcast. Never send again, even after timeout.
   db.prepare("UPDATE settlement SET sig=?,state='broadcast-unknown' WHERE id=1 AND state='reserved-unknown'").run(sig);
   out.stage='broadcast';out.broadcastAttempted=true;
   const returned=await call('sendTransaction',[wire,{encoding:'base64',skipPreflight:false,preflightCommitment:'confirmed',minContextSlot:slot,maxRetries:0}]);check(returned===sig);out.transactionsSent=1;
  }
  out.stage='finality';out.signature=sig;
  for(let i=0;i<10;i++){
   const status=(await call('getSignatureStatuses',[[sig],{searchTransactionHistory:true}]))?.value?.[0];
   if(status?.err){out.status='devnet-settlement-chain-error';return out}
   if(status?.confirmationStatus==='finalized'&&status.err===null){
    out.stage='receipt';const receipt=await call('getTransaction',[sig,{encoding:'json',commitment:'finalized',maxSupportedTransactionVersion:0}]);
    const keys=receipt?.transaction?.message?.accountKeys,meta=receipt?.meta;
    check(receipt?.transaction?.signatures?.[0]===sig&&Array.isArray(keys)&&keys[0]===sender&&keys[1]===recipient&&meta?.err===null&&meta.fee===quotedFee&&meta.postBalances[1]-meta.preBalances[1]===PAYOUT&&meta.preBalances[0]-meta.postBalances[0]===PAYOUT+quotedFee);
    db.prepare("UPDATE settlement SET state='finalized' WHERE id=1 AND sig=?").run(sig);
    return {...out,status:'devnet-settlement-finalized',stage:'complete',finalized:true,payoutLamports:PAYOUT,feeLamports:quotedFee,confirmedOnChain:true};
   }
   await pause(3500);
  }
  out.status='devnet-settlement-finality-pending-no-retry';return out;
 }catch{return out}finally{db?.close()}
}
