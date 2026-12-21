// Network access, signing and sending. The only file that talks to Solana or Turnkey.
import {Connection,Keypair,PublicKey,Transaction,ComputeBudgetProgram} from '@solana/web3.js';
import bs58 from 'bs58';
import {assertMainnetLiveClosed} from './release-guard.mjs';
import {readFileSync} from 'node:fs';
import {homedir} from 'node:os';
import {resolve} from 'node:path';

export const GENESIS=Object.freeze({mainnet:'5eykt4UsFv8P8NJdTREpY1vzqKqZKvdpKuc147dw2N9d',devnet:'EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG'});
const COMPUTE_BUDGET='ComputeBudget111111111111111111111111111111';
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
const check=(ok,message)=>{if(!ok)throw Error(message)};

export function makeRpc(url){
 let id=0;
 return async function rpc(method,params=[]){
  for(let attempt=0;;attempt++){
   let r;
   try{r=await fetch(url,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({jsonrpc:'2.0',id:++id,method,params}),signal:AbortSignal.timeout(60000)})}
   catch(e){if(attempt<4){await sleep(1000*2**attempt);continue}throw Error(`RPC ${method} unreachable: ${e.message}`)}
   if((r.status===429||r.status>=500)&&attempt<5){await sleep(1000*2**attempt);continue}
   check(r.ok,`RPC ${method} answered HTTP ${r.status}`);
   const body=await r.json();
   if(body.error)throw Error(`RPC ${method}: ${body.error.message}`);
   return body.result;
  }
 };
}

export function readKeypair(path){
 const raw=readFileSync(resolve(path.replace(/^~(?=\/)/,homedir())),'utf8').trim();
 const bytes=raw.startsWith('[')?Uint8Array.from(JSON.parse(raw)):bs58.decode(raw);
 check(bytes.length===64,'A key file must hold a 64-byte Solana secret key');
 return Keypair.fromSecretKey(bytes);
}

// The execution wallet signs every engine transaction. Either a local key file,
// or Turnkey (the key stays inside Turnkey; the engine only asks it to sign).
export async function makeSigner(s){
 assertMainnetLiveClosed(s,true);
 if(s.signer==='file'){
  const kp=readKeypair(s.executionKeypair);
  check(kp.publicKey.toBase58()===s.execution,`Execution key file is for ${kp.publicKey.toBase58()}, expected ${s.execution}`);
  return {publicKey:kp.publicKey,kind:'file',async sign(tx){tx.sign(kp);return tx}};
 }
 const {Turnkey}=await import('@turnkey/sdk-server');
 const client=new Turnkey({apiBaseUrl:s.turnkey.baseUrl,defaultOrganizationId:s.turnkey.organizationId,apiPublicKey:s.turnkey.publicKey,apiPrivateKey:s.turnkey.privateKey}).apiClient();
 const publicKey=new PublicKey(s.execution);
 return {publicKey,kind:'turnkey',async sign(tx){
  const message=tx.serializeMessage();
  const res=await client.signTransaction({signWith:s.execution,type:'TRANSACTION_TYPE_SOLANA',unsignedTransaction:tx.serialize({requireAllSignatures:false,verifySignatures:false}).toString('hex')});
  check(res?.signedTransaction,'Turnkey did not return a signed transaction (check the API key policy allows this signer)');
  const signed=Transaction.from(Buffer.from(res.signedTransaction,'hex'));
  check(signed.serializeMessage().equals(message),'Turnkey returned a different transaction than the one sent for signing');
  check(signed.verifySignatures(),'Turnkey signature does not verify');
  return signed;
 }};
}

export class Chain{
 constructor(s){
  this.s=s;
  this.rpc=makeRpc(s.rpcUrl);
  this.connection=new Connection(s.rpcUrl,{commitment:'confirmed',disableRetryOnRateLimit:false});
 }
 async checkCluster(){
  const genesis=await this.rpc('getGenesisHash');
  if(this.s.cluster!=='localnet')check(genesis===GENESIS[this.s.cluster],`RPC is not ${this.s.cluster} (genesis ${genesis})`);
  return genesis;
 }
 async balance(address){return BigInt((await this.rpc('getBalance',[String(address),{commitment:'confirmed'}])).value)}
 async slot(){return this.rpc('getSlot',[{commitment:'confirmed'}])}
 async blockTime(){const slot=await this.slot();return {slot,time:(await this.rpc('getBlockTime',[slot]))??Math.floor(Date.now()/1000)}}

 // Every token account of the mint: owner and amount only.
 async tokenHolders(mint){
  const rows=await this.rpc('getProgramAccounts',['TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA',{encoding:'base64',commitment:'confirmed',dataSlice:{offset:32,length:40},filters:[{dataSize:165},{memcmp:{offset:0,bytes:String(mint)}}]}]);
  return rows.map(r=>{const b=Buffer.from(r.account.data[0],'base64');return {owner:bs58.encode(b.subarray(0,32)),amount:b.readBigUInt64LE(32)}});
 }
 async accounts(addresses){
  const out=[];
  for(let i=0;i<addresses.length;i+=100){
   const res=await this.rpc('getMultipleAccounts',[addresses.slice(i,i+100).map(String),{encoding:'base64',commitment:'confirmed',dataSlice:{offset:0,length:0}}]);
   out.push(...res.value);
  }
  return out;
 }
 async rentExempt(size){return BigInt(await this.rpc('getMinimumBalanceForRentExemption',[size]))}

 async simulate(tx,label){
  const wire=tx.serialize({requireAllSignatures:false,verifySignatures:false}).toString('base64');
  const sim=await this.rpc('simulateTransaction',[wire,{encoding:'base64',sigVerify:false,replaceRecentBlockhash:true,commitment:'confirmed'}]);
  if(sim.value.err){const e=Error(`${label} simulation failed: ${JSON.stringify(sim.value.err)}`);e.logs=(sim.value.logs||[]).slice(-15);throw e}
  return sim.value.unitsConsumed??200000;
 }

 // Adds a priority fee and a compute limit measured by simulation.
 async budget(tx,feePayer,label){
  tx.instructions=tx.instructions.filter(i=>String(i.programId)!==COMPUTE_BUDGET);
  tx.feePayer=feePayer;
  tx.recentBlockhash=(await this.rpc('getLatestBlockhash',[{commitment:'confirmed'}])).value.blockhash;
  tx.instructions.unshift(ComputeBudgetProgram.setComputeUnitLimit({units:1_400_000}));
  const used=await this.simulate(tx,label);
  tx.instructions.shift();
  const pre=[ComputeBudgetProgram.setComputeUnitLimit({units:Math.min(1_400_000,Math.ceil(used*1.2)+20000)})];
  if(this.s.priorityMicroLamports>0)pre.push(ComputeBudgetProgram.setComputeUnitPrice({microLamports:this.s.priorityMicroLamports}));
  tx.instructions.unshift(...pre);
  return tx;
 }

 // Signs, writes the journal entry (through onSigned) BEFORE sending, then sends
 // and waits. Returns 'confirmed', 'failed' or 'expired'. Never re-signs.
 async execute(tx,signer,label,onSigned){
  assertMainnetLiveClosed(this.s,true);
  const {blockhash,lastValidBlockHeight}=(await this.rpc('getLatestBlockhash',[{commitment:'confirmed'}])).value;
  tx.recentBlockhash=blockhash;tx.signatures=[];tx.feePayer=signer.publicKey;
  const signed=await signer.sign(tx);
  const wireBytes=signed.serialize();check(wireBytes.length<=1232,`${label}: transaction too large`);
  const signature=bs58.encode(signed.signature);
  onSigned(signature,lastValidBlockHeight);
  const wire=wireBytes.toString('base64');
  try{await this.rpc('sendTransaction',[wire,{encoding:'base64',skipPreflight:false,preflightCommitment:'confirmed',maxRetries:0}])}
  catch(e){
   // A preflight rejection means it was not sent. Anything else is unknown, so we wait.
   // Even a reported preflight rejection does not prove a previous attempt never landed.
  }
  return {signature,...await this.outcome(signature,lastValidBlockHeight,wire)};
 }

 async outcome(signature,lastValidBlockHeight,wire=null){
  for(;;){
   const st=(await this.rpc('getSignatureStatuses',[[signature],{searchTransactionHistory:true}])).value[0];
   if(st?.confirmationStatus==='finalized'&&st.err)return {status:'failed',error:JSON.stringify(st.err)};
   if(st?.confirmationStatus==='finalized')return {status:'confirmed'};
   if(!st){
    const height=await this.rpc('getBlockHeight',[{commitment:'confirmed'}]);
    if(height>lastValidBlockHeight+5){
     const again=(await this.rpc('getSignatureStatuses',[[signature],{searchTransactionHistory:true}])).value[0];
     if(!again)return {status:'unknown',error:'Receipt not found after blockhash expiry; independent reconciliation required'};
     continue;
    }
    if(wire)await this.rpc('sendTransaction',[wire,{encoding:'base64',skipPreflight:true,maxRetries:0}]).catch(()=>{});
   }
   await sleep(2000);
  }
 }

 // What a confirmed transaction actually did to one wallet.
 async effects(signature,wallet,mint){
  let t=null;
  for(let i=0;i<15&&!t;i++){t=await this.rpc('getTransaction',[signature,{encoding:'jsonParsed',commitment:'finalized',maxSupportedTransactionVersion:0}]);if(!t)await sleep(2000)}
  check(t&&!t.meta.err,`Transaction ${signature} not found or failed`);
  const keys=t.transaction.message.accountKeys.map(k=>typeof k==='string'?k:k.pubkey);
  const i=keys.indexOf(String(wallet));
  const sol=i<0?0n:BigInt(t.meta.postBalances[i])-BigInt(t.meta.preBalances[i]);
  const sum=list=>(list??[]).filter(b=>b.mint===String(mint)&&b.owner===String(wallet)).reduce((a,b)=>a+BigInt(b.uiTokenAmount.amount),0n);
  const fee=keys[0]===String(wallet)?BigInt(t.meta.fee):0n;
  return {fee,solDelta:sol,tokenDelta:mint?sum(t.meta.postTokenBalances)-sum(t.meta.preTokenBalances):0n,slot:t.slot};
 }
}

