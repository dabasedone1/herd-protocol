// Historical funded DEVNET settlement replay. Never signs or broadcasts.
// Fixed public test campaign; these results are not spendable or mainnet authority.
import {Transaction,PublicKey} from '@solana/web3.js';
import bs58 from 'bs58';
import {createHash} from 'node:crypto';
import {DatabaseSync} from 'node:sqlite';
import {lstatSync,openSync,closeSync} from 'node:fs';
import {join} from 'node:path';
import {evidence} from './scoped-intent-evidence.mjs';
import {draftScopedIntent} from './scoped-intent.mjs';
class ReplayError extends Error {}
const check=(ok,m)=>{if(!ok)throw new ReplayError(m)};
const GENESIS='EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG';
const WSOL='So11111111111111111111111111111111111111112',TOKEN='TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA';
const ATA=new PublicKey('ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL');
const scope=evidence.common.scope;
const ata=(owner,mint)=>PublicKey.findProgramAddressSync([new PublicKey(owner).toBuffer(),new PublicKey(TOKEN).toBuffer(),new PublicKey(mint).toBuffer()],ATA)[0].toBase58();
const native=x=>{check(Number.isSafeInteger(x)&&x>=0,'Invalid native amount');return BigInt(x)};
const atomic=x=>{check(typeof x==='string'&&/^(0|[1-9][0-9]{0,19})$/.test(x)&&BigInt(x)<2n**64n,'Invalid token amount');return BigInt(x)};
const sha=x=>createHash('sha256').update(x).digest('hex');
export const fundedHistory=[
 ['dbc-claim','2EniyC99GFje6avHTYkQbUYWM4nhCSCNqav5deSaLES9iraptTGa8bUDA3WDwr7XiX1BTbnzB3ixoRhAXLXGEkRJ'],
 ['unwrap','Y94Li2siGnByfDyEPRne4jPdfqwJRWM2CXS3kdrSojX649LBXQfT9DQZc8YFpYPw7DekjRCtCUoCBUzFmBw6ndj'],
 ['dbc-buyback','4EZ8s3LekoNmoB2ZgMrJfqMw4oXUnTAMHtnsMwBiS9cgVFP5yApbdbtjLPwzgA8UhiZpYSZofmQjGPf7Vwz3KUrS'],
 ['airdrop','3o1gsqqFUko2S3xQGxjAPs3cAEKUFAcLco4zkRaLJ9FxxFrB7QX3kb1hyjgfHrDuAgszM8yyosn4db6AgSqpefKb'],
 ['damm-claim','4gEsjt51JiK3MpPsfdBcGP3dK1aRdzhRgLcKyU9MeH4W2M2EZEBCBUJ5yiJZCXNFkQwCA9U5hwZikWwa6nbMrRyE'],
 ['unwrap','3yM2bVRe5ut2ZykpiH9rBhxmBEtw3neGnU1XeoEjRd2CBCRCHvdn8ppgxwUkXj6kCtpLkdYxRhWPYgQ5qLr5E4TC'],
 ['reward','3xBnJt4MfgZHawKUjmGfgCx3Qk94DyQHzTf8QtFPQLmvsxz76WYhDLJnw5aUxCtcNrSeaF3XAK87RnGzyn78VXzL']
];
export function reconcileFundedHistory(receipts,statuses){
 check(Array.isArray(receipts)&&receipts.length===fundedHistory.length&&statuses?.length===receipts.length,'Incomplete history');
 const owner=scope.execution,wrapped=ata(owner,WSOL),base=ata(owner,scope.mint);
 let air=0n,reward=0n,inventory=0n,pending=0n,pendingWrappedBalance=0n,claimFees=0n,lastSlot=-1;
 let airSpent=0n,rewardSpent=0n,totalClaim=0n,delivered=0n;
 const entries=[];
 for(const [i,[route,sig]] of fundedHistory.entries()){
  const r=receipts[i],s=statuses[i],m=r?.meta;
  check(s?.confirmationStatus==='finalized'&&s.err===null&&s.slot===r?.slot&&Number.isSafeInteger(r.slot)&&r.slot>lastSlot&&m?.err===null,'Unfinalized or out-of-order receipt');
  lastSlot=r.slot;
  check(r.transaction?.[1]==='base64'&&typeof r.transaction[0]==='string'&&r.transaction[0].length<2000,'Invalid receipt encoding');
  const tx=Transaction.from(Buffer.from(r.transaction[0],'base64'));
  check(tx.signature&&bs58.encode(tx.signature)===sig&&tx.verifySignatures()&&tx.signatures.length===1&&tx.feePayer.toBase58()===owner,'Signature or payer mismatch');
  const f=evidence.fixtures[route],draft=draftScopedIntent({...evidence.common,route,params:f.params,blockhash:tx.recentBlockhash});
  const expected=Transaction.from(Buffer.from(draft.unsignedTransactionHex,'hex')).serializeMessage();
  check(tx.serializeMessage().equals(expected)&&(i===5||expected.toString('hex')===f.messageHex),'Wrong exact transaction message');
  const keys=tx.compileMessage().accountKeys.map(k=>k.toBase58());
  check(m.preBalances?.length===keys.length&&m.postBalances?.length===keys.length&&m.fee===5000,'Unexpected receipt balances or fee');
  const fee=native(m.fee);
  const delta=address=>{const j=keys.indexOf(address);check(j>=0,'Missing expected account');return native(m.postBalances[j])-native(m.preBalances[j])};
  const tb=(which,address,mint,holder,allowMissing=false)=>{
   const j=keys.indexOf(address);check(j>=0&&Array.isArray(m[which]),'Missing token balance data');
   const rows=m[which].filter(x=>x.accountIndex===j);
   if(allowMissing&&rows.length===0)return 0n;
   check(rows.length===1&&rows[0].mint===mint&&rows[0].owner===holder&&rows[0].programId===TOKEN&&rows[0].uiTokenAmount.decimals===(mint===WSOL?9:6),'Token account mismatch');
   return atomic(rows[0].uiTokenAmount.amount);
  };
  if(route.endsWith('-claim')){
   check(pending===0n&&delta(owner)===-fee&&tb('preTokenBalances',wrapped,WSOL,owner)===0n,'Unreconciled claim');
   pending=tb('postTokenBalances',wrapped,WSOL,owner);
   check(pending===(i===0?6600000n:527999n)&&delta(wrapped)===pending,'Wrong wrapped claim amount');
   pendingWrappedBalance=native(m.postBalances[keys.indexOf(wrapped)]);claimFees+=fee;
  }else if(route==='unwrap'){
   check(pending>0n&&tb('preTokenBalances',wrapped,WSOL,owner)===pending&&tb('postTokenBalances',wrapped,WSOL,owner,true)===0n&&native(m.preBalances[keys.indexOf(wrapped)])===pendingWrappedBalance&&delta(wrapped)===-pendingWrappedBalance&&delta(owner)===pendingWrappedBalance-fee,'Wrong native unwrap');
   // Rent is returned capital, NOT revenue. Claim/unwrap network costs were
   // paid by the separate seeded test balance and are reported independently.
   const a=pending*120n/264n;air+=a;reward+=pending-a;totalClaim+=pending;pending=0n;pendingWrappedBalance=0n;claimFees+=fee;
  }else if(route==='dbc-buyback'){
   const before=tb('preTokenBalances',base,scope.mint,owner),after=tb('postTokenBalances',base,scope.mint,owner);
   const cost=-delta(owner);
   check(before===inventory&&after-before>=atomic(f.params.minimumTokenAtomic)&&cost===atomic(f.params.inputLamports)+fee,'Buyback inventory or cost mismatch');
   check(air>=cost,'Buyback exceeds allocated fees');air-=cost;airSpent+=cost;inventory=after;
  }else if(route==='airdrop'){
   const dest=ata(f.params.recipient,scope.mint),amount=atomic(f.params.tokenAtomic),cost=-delta(owner);
   check(tb('preTokenBalances',base,scope.mint,owner)===inventory&&tb('postTokenBalances',base,scope.mint,owner)===inventory-amount&&tb('preTokenBalances',dest,scope.mint,f.params.recipient,true)===0n&&tb('postTokenBalances',dest,scope.mint,f.params.recipient)===amount&&cost===delta(dest)+fee&&delta(dest)===atomic(f.params.maxRentLamports),'Delivery cost or inventory mismatch');
   check(air>=cost,'Delivery exceeds allocated fees');air-=cost;airSpent+=cost;inventory-=amount;delivered+=amount;
  }else{
   const amount=atomic(f.params.recipients[0].lamports),cost=amount+fee;
   check(delta(owner)===-cost&&delta(f.params.recipients[0].wallet)===amount&&reward>=cost,'Reward payout exceeds allocation or receipt mismatch');reward-=cost;rewardSpent+=cost;
  }
  entries.push({signature:sig,slot:r.slot,route,messageSha256:sha(expected),airdropRemainingLamports:String(air),rewardRemainingLamports:String(reward),tokenInventoryAtomic:String(inventory),pendingWrappedLamports:String(pending)});
 }
 check(pending===0n&&air+reward+airSpent+rewardSpent===totalClaim,'Fee budget conservation failed');
 return {entries,summary:{status:'funded-devnet-settlement-reconciled',finalizedReceipts:entries.length,feeClaimedLamports:String(totalClaim),airdropSpentLamports:String(airSpent),rewardSpentLamports:String(rewardSpent),airdropRemainingLamports:String(air),rewardRemainingLamports:String(reward),claimNetworkFeesSeparateLamports:String(claimFees),deliveredTokenAtomic:String(delivered),remainingTokenInventoryAtomic:String(inventory),dailyCapLamports:null,productionSpendableLamports:'0',mainnetSigningEnabled:false,transactionsSent:0}};
}
export function persistHistoricalReplay(path,result){
 check(result?.entries?.length===fundedHistory.length&&result.entries.every((entry,i)=>entry.signature===fundedHistory[i][1]&&entry.route===fundedHistory[i][0]),'Wrong historical journal scope');
 try{closeSync(openSync(path,'wx',0o600))}catch(e){if(e.code!=='EEXIST')throw e}
 const f=lstatSync(path);check(f.isFile()&&!f.isSymbolicLink()&&(f.mode&0o077)===0,'Private replay journal required');
 const db=new DatabaseSync(path);
 try{
  db.exec('PRAGMA synchronous=FULL; PRAGMA busy_timeout=5000; CREATE TABLE IF NOT EXISTS historical_receipt(signature TEXT PRIMARY KEY, evidence TEXT NOT NULL); BEGIN IMMEDIATE');
  try{
   const count=db.prepare('SELECT COUNT(*) AS n FROM historical_receipt').get().n;
   check(count===0||count===fundedHistory.length,'Partial or foreign replay journal');
   for(const entry of result.entries){const encoded=JSON.stringify(entry),prior=db.prepare('SELECT evidence FROM historical_receipt WHERE signature=?').get(entry.signature);if(prior)check(prior.evidence===encoded,'Conflicting receipt replay');else{check(count===0,'Unexpected receipt');db.prepare('INSERT INTO historical_receipt VALUES(?,?)').run(entry.signature,encoded)}}
   db.exec('COMMIT');return {...result.summary,durableReplay:true,duplicateCreditsPrevented:count===fundedHistory.length};
  }catch(e){db.exec('ROLLBACK');throw e}
 }finally{db.close()}
}
function rpc(fetchImpl=fetch){
 let id=0;
 return async(method,params)=>{
  check(['getGenesisHash','getSignatureStatuses','getTransaction'].includes(method)&&id<9,'Read-only RPC limit');
  const req=++id,r=await fetchImpl('https://api.devnet.solana.com',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({jsonrpc:'2.0',id:req,method,params}),redirect:'error',signal:AbortSignal.timeout(10000)});
  check(r.ok&&!r.redirected,'Devnet RPC unavailable');const b=await r.json();check(b.jsonrpc==='2.0'&&b.id===req&&!b.error&&Object.hasOwn(b,'result'),'RPC failure');return b.result;
 };
}
export async function runHistoricalSettlementReplay({env=process.env,call=rpc(),volumePath='/signer-data'}={}){
 const blocked={component:'herd-historical-settlement',status:'funded-devnet-replay-blocked',mainnetSigningEnabled:false,transactionsSent:0};
 try{
  check(env.HERD_NETWORK==='devnet'&&env.HERD_ENABLE_TRANSACTIONS==='false','Devnet replay disabled');
  check(await call('getGenesisHash',[])===GENESIS,'Wrong genesis');
  const statuses=(await call('getSignatureStatuses',[fundedHistory.map(x=>x[1]),{searchTransactionHistory:true}]))?.value;
  check(statuses?.length===fundedHistory.length&&statuses.every(s=>s?.confirmationStatus==='finalized'&&s.err===null),'Historical status unavailable');
  const receipts=[];for(const [,sig] of fundedHistory)receipts.push(await call('getTransaction',[sig,{encoding:'base64',commitment:'finalized',maxSupportedTransactionVersion:0}]));
  const result=reconcileFundedHistory(receipts,statuses);
  if(env.RAILWAY_VOLUME_MOUNT_PATH===volumePath&&env.RAILWAY_VOLUME_ID&&lstatSync(volumePath).isDirectory())return {...persistHistoricalReplay(join(volumePath,'historical-settlement-v1.sqlite'),result),component:blocked.component};
  return {...result.summary,component:blocked.component,durableReplay:false};
 }catch(e){return {...blocked,reason:e instanceof ReplayError?e.message:'verification-or-journal-blocked'}}
}
