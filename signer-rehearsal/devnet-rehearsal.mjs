// Independent, synthetic, sign-only rehearsal. This never reads a production wallet key,
// exposes a signing endpoint, returns a signature, or broadcasts.
import {Keypair,Transaction,SystemProgram,PublicKey} from '@solana/web3.js';
import {createHash} from 'node:crypto';
import {reserveRehearsalAttempt,recordRehearsalSignature} from '../planner/signing-attempt-ledger.mjs';
import {reviewLegacyRewardMessage} from '../planner/reward-signing-review.mjs';
const GENESIS='EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG';
const check=(ok,m)=>{if(!ok)throw Error(m)};
const allowed=new Set(['getGenesisHash','getLatestBlockhash','getFeeForMessage','isBlockhashValid']);
export function devnetReadOnlyRpc(fetchImpl=fetch){
 let id=0;
 return async(method,params=[])=>{
  check(allowed.has(method)&&Array.isArray(params)&&id<4,'Read-only devnet RPC budget/method violation');
  const requestId=++id;
  const r=await fetchImpl('https://api.devnet.solana.com',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({jsonrpc:'2.0',id:requestId,method,params}),redirect:'error',signal:AbortSignal.timeout(15000)});
  check(r.ok&&!r.redirected,'Devnet RPC failed');
  const body=await r.json();check(body?.jsonrpc==='2.0'&&body.id===requestId&&!body.error&&Object.hasOwn(body,'result'),'Invalid devnet RPC response');
  return body.result;
 };
}
export function assertRehearsalConfig(env){
 check(env.HERD_SIGNER_MODE==='devnet-ephemeral-rehearsal'&&env.HERD_ENABLE_TRANSACTIONS==='false','Signer rehearsal must be explicitly disabled for transactions');
 check(!Object.keys(env).some(k=>/^HERD_.*(?:PRIVATE_KEY|SECRET_KEY|SEED|MNEMONIC)$/.test(k)),'Wallet credentials prohibited in rehearsal service');
}
export async function runDevnetRehearsal({call=devnetReadOnlyRpc(),env=process.env,statePath,signFixture=(tx,payer)=>tx.sign(payer)}={}){
 assertRehearsalConfig(env);
 check(await call('getGenesisHash')===GENESIS,'Refusing non-devnet genesis');
 // Disposable keys, not provided by user, ignored by every mainnet path.
 const payer=Keypair.generate(),recipient=Keypair.generate(),treasury=Keypair.generate();
 const fresh=await call('getLatestBlockhash',[{commitment:'finalized'}]), blockhash=fresh?.value?.blockhash;
 check(Number.isSafeInteger(fresh?.context?.slot)&&Number.isSafeInteger(fresh?.value?.lastValidBlockHeight)&&new PublicKey(blockhash).toBase58()===blockhash,'Invalid blockhash response');
 const tx=new Transaction({feePayer:payer.publicKey,recentBlockhash:blockhash}).add(SystemProgram.transfer({fromPubkey:payer.publicKey,toPubkey:recipient.publicKey,lamports:1000}));
 const message=Buffer.from(tx.serializeMessage()),quote=await call('getFeeForMessage',[message.toString('base64'),{commitment:'finalized',minContextSlot:fresh.context.slot}]);
 check(Number.isSafeInteger(quote?.context?.slot)&&quote.context.slot>=fresh.context.slot&&Number.isSafeInteger(quote.value)&&quote.value>0,'Invalid or stale fee quote');
 const reviewed=reviewLegacyRewardMessage({message,execution:payer.publicKey.toBase58(),treasury:treasury.publicKey.toBase58(),expectedRecipients:[{wallet:recipient.publicKey.toBase58(),lamports:'1000'}],expectedBlockhash:blockhash,quotedFeeLamports:String(quote.value),maxFeeLamports:'10000',maxDebitLamports:'11000'});
 const valid=await call('isBlockhashValid',[blockhash,{commitment:'finalized',minContextSlot:fresh.context.slot}]);
 check(valid?.value===true&&Number.isSafeInteger(valid?.context?.slot)&&valid.context.slot>=fresh.context.slot,'Expired or stale blockhash');
 const obligationId=createHash('sha256').update('devnet-ephemeral-rehearsal:'+reviewed.messageSha256).digest('hex');
 const attempt={network:'devnet',mode:'ephemeral-rehearsal',obligationId,messageSha256:reviewed.messageSha256,debitLamports:reviewed.maximumReviewedDebitLamports,maxAttemptLamports:'11000',maxDayLamports:'100000',now:Date.now()};
 if(statePath)reserveRehearsalAttempt(statePath,attempt);
 try{
  await signFixture(tx,payer);
  check(Buffer.from(tx.serializeMessage()).equals(message)&&tx.verifySignatures()&&tx.signatures.length===1&&tx.signatures[0].signature,'Signature mismatch');
  if(statePath)recordRehearsalSignature(statePath,attempt);
  return {component:'herd-signer',durableReservationUsed:Boolean(statePath),status:'devnet-signature-verified-not-broadcast',network:'devnet',mode:'ephemeral-rehearsal',feeLamports:quote.value,payoutLamports:reviewed.payoutLamports,recipientCount:1,signatureVerified:true,mainnetSigningEnabled:false,productionKeyLoaded:false,transactionsSent:0};
 }finally{payer.secretKey.fill(0);recipient.secretKey.fill(0);treasury.secretKey.fill(0)}
}
