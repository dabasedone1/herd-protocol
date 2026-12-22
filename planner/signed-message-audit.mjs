// Offline verification of already-existing Solana signed messages. No signing
// API, key material, transaction serialization for submission or network I/O.
// This narrow reconstruction checks signed input bytes, NOT RPC metadata,
// block membership, finality, historical completeness or program semantics.
import {createHash,createPublicKey,verify} from 'node:crypto';
import {readFile,lstat} from 'node:fs/promises';
import {pathToFileURL} from 'node:url';
import {inspectFixedBundle} from './fixed-receipt-reconcile.mjs';
import {MANIFEST} from './export-known-devnet-receipts.mjs';
export const FIXED_SIGNED_EXPORT_DIGEST='dcf6bc94b32a11a83b8612d06711feed1813f08446f181db20c6f76d129fed41';
const B58='123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';
const SYSTEM='11111111111111111111111111111111',TOKEN='TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA',ATA='ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL';
const DER=Buffer.from('302a300506032b6570032100','hex');
const check=(ok,m)=>{if(!ok)throw Error(m)};
const nat=n=>Number.isSafeInteger(n)&&n>=0;
const exactKeys=(o,ks)=>o&&typeof o==='object'&&!Array.isArray(o)&&Object.keys(o).length===ks.length&&ks.every(k=>Object.hasOwn(o,k));
function decode58(s,max){
 check(typeof s==='string'&&s.length<=Math.ceil(max*1.38)+1,'Invalid bounded base58');
 let n=0n;for(const c of s){const i=B58.indexOf(c);check(i>=0,'Invalid base58 character');n=n*58n+BigInt(i)}
 let hex=n.toString(16);if(hex.length%2)hex='0'+hex;
 const data=n===0n?Buffer.alloc(0):Buffer.from(hex,'hex');
 const zeros=s.match(/^1*/)[0].length;check(zeros+data.length<=max,'Base58 byte limit');
 return Buffer.concat([Buffer.alloc(zeros),data]);
}
const fixed58=(s,len)=>{const b=decode58(s,len);check(b.length===len,'Unexpected public byte length');return b};
function short(n){check(nat(n)&&n<=65535,'Short-vector bound');const a=[];do{const b=n&127;n>>>=7;a.push(b|(n?128:0))}while(n);return Buffer.from(a)}
function u64(a){
 check(nat(a)||typeof a==='string'&&/^(0|[1-9][0-9]{0,19})$/.test(a),'Invalid signed integer');
 const n=BigInt(a);check(n<2n**64n,'Signed integer overflow');const b=Buffer.alloc(8);b.writeBigUInt64LE(n);return b;
}
function parsedInstruction(i){
 const p=i.parsed,info=p?.info;
 // Only reconstruct layouts actually used in the historical campaign. Reject
 // multisig variants, new token programs and unknown parser fields.
 if(i.programId===SYSTEM&&i.program==='system'&&p.type==='transfer'&&exactKeys(info,['source','destination','lamports']))
  return {accounts:[info.source,info.destination],data:Buffer.concat([Buffer.from([2,0,0,0]),u64(info.lamports)])};
 if(i.programId===ATA&&i.program==='spl-associated-token-account'&&p.type==='createIdempotent'&&exactKeys(info,['source','account','wallet','mint','systemProgram','tokenProgram'])&&info.systemProgram===SYSTEM&&info.tokenProgram===TOKEN)
  return {accounts:[info.source,info.account,info.wallet,info.mint,info.systemProgram,info.tokenProgram],data:Buffer.from([1])};
 if(i.programId===TOKEN&&i.program==='spl-token'){
  if(p.type==='syncNative'&&exactKeys(info,['account']))return {accounts:[info.account],data:Buffer.from([17])};
  if(p.type==='closeAccount'&&exactKeys(info,['account','destination','owner']))return {accounts:[info.account,info.destination,info.owner],data:Buffer.from([9])};
  if(p.type==='transferChecked'&&exactKeys(info,['source','mint','destination','authority','tokenAmount'])&&nat(info.tokenAmount?.decimals)&&info.tokenAmount.decimals<=255)
   return {accounts:[info.source,info.mint,info.destination,info.authority],data:Buffer.concat([Buffer.from([12]),u64(info.tokenAmount.amount),Buffer.from([info.tokenAmount.decimals])])};
 }
 throw Error('Unsupported parsed signed instruction');
}
function reconstruct(tx){
 const t=tx?.transaction,msg=t?.message,ks=msg?.accountKeys,version=tx?.version;
 check((version===0||version==='legacy')&&Array.isArray(ks)&&ks.length>=1&&ks.length<=256&&Array.isArray(t.signatures)&&Array.isArray(msg.instructions)&&msg.instructions.length<=256,'Unsupported signed message structure');
 check(version===0?Array.isArray(msg.addressTableLookups)&&msg.addressTableLookups.length===0:msg.addressTableLookups===undefined,'Address lookup tables are not supported');
 const names=ks.map(k=>k.pubkey);check(new Set(names).size===ks.length&&ks.every(k=>typeof k.signer==='boolean'&&typeof k.writable==='boolean'&&k.source==='transaction'),'Unsupported or duplicate signed accounts');
 const count=ks.filter(k=>k.signer).length,rs=ks.filter(k=>k.signer&&!k.writable).length,ru=ks.filter(k=>!k.signer&&!k.writable).length;
 check(count>0&&count<128&&count===t.signatures.length&&ks[0].writable&&rs<count,'Invalid signature header');
 // Solana message header determines flags from contiguous key ranges.
 check(ks.every((k,i)=>k.signer===(i<count)&&k.writable===(i<count?i<count-rs:i<ks.length-ru)),'Noncanonical signed account order');
 const indexes=new Map(names.map((k,i)=>[k,i]));
 const idx=k=>{const n=indexes.get(k);check(n!==undefined,'Signed instruction account missing');return n};
 const instructions=msg.instructions.map(i=>{
  check(i&&typeof i.programId==='string','Invalid signed program id');
  const p=Object.hasOwn(i,'parsed')?(check(!Object.hasOwn(i,'accounts')&&!Object.hasOwn(i,'data'),'Ambiguous parsed instruction'),parsedInstruction(i)):(check(Array.isArray(i.accounts)&&typeof i.data==='string','Missing raw instruction bytes'),{accounts:i.accounts,data:decode58(i.data,1232)});
  check(p.accounts.length<=256&&p.data.length<=1232,'Signed instruction bound');
  const accounts=Buffer.from(p.accounts.map(idx));
  return Buffer.concat([Buffer.from([idx(i.programId)]),short(accounts.length),accounts,short(p.data.length),p.data]);
 });
 const pubkeys=names.map(k=>fixed58(k,32)),signatureBytes=t.signatures.map(s=>fixed58(s,64));
 const bytes=Buffer.concat([version===0?Buffer.from([128]):Buffer.alloc(0),Buffer.from([count,rs,ru]),short(ks.length),...pubkeys,fixed58(msg.recentBlockhash,32),short(instructions.length),...instructions,version===0?Buffer.from([0]):Buffer.alloc(0)]);
 const packetBytes=bytes.length+short(count).length+64*count;
 check(packetBytes<=1232,'Signed packet exceeded legacy/v0 limit');
 return {bytes,signers:pubkeys.slice(0,count),signatureBytes,version,packetBytes};
}
// Verify only, even in tests. This wrapper never signs bytes.
export function verifyExistingEd25519(message,key,signature){
 check(Buffer.isBuffer(message)&&Buffer.isBuffer(key)&&key.length===32&&Buffer.isBuffer(signature)&&signature.length===64,'Invalid verification bytes');
 return verify(null,message,createPublicKey({key:Buffer.concat([DER,key]),format:'der',type:'spki'}),signature);
}
export function verifyParsedSignedMessage(tx){
 const {bytes,signers,signatureBytes,version,packetBytes}=reconstruct(tx);
 check(signers.every((k,i)=>verifyExistingEd25519(bytes,k,signatureBytes[i])),'Signed message verification failed');
 return {messageDigest:createHash('sha256').update(bytes).digest('hex'),signatureCount:signers.length,version,packetBytes,signedMessageVerified:true,rawReceiptSourceAuthenticated:false,completeHistoryVerified:false,transactionsSent:0};
}
// Review a zero-signature message in memory, returning only size and digest.
// Never return executable bytes or accept a partially signed message.
export function measureParsedUnsignedMessage(tx){
 const {bytes,signers,signatureBytes,version,packetBytes}=reconstruct(tx);
 check(signatureBytes.every(s=>s.every(b=>b===0)), 'Unsigned message requires zero signature placeholders');
 return {messageDigest:createHash('sha256').update(bytes).digest('hex'),signatureCount:signers.length,version,packetBytes,signedMessageVerified:false,transactionsSent:0};
}
export function auditFixedSignedMessages(bundle){
 const {digest,txs}=inspectFixedBundle(bundle);check(digest===FIXED_SIGNED_EXPORT_DIGEST,'Unexpected fixed export digest');
 let signaturesVerified=0,legacy=0,v0=0;
 for(const m of MANIFEST){
  let r;try{r=verifyParsedSignedMessage(txs.get(m.signature))}catch(e){throw Error('Fixed '+m.campaign+'/'+m.label+': '+e.message)}
  signaturesVerified+=r.signatureCount;if(r.version===0)v0++;else legacy++;
 }
 return {network:'devnet',status:'fixed-signed-messages-verified-not-chain-proof',digest,receiptCount:txs.size,signaturesVerified,legacyMessages:legacy,v0Messages:v0,rawReceiptSourceAuthenticated:false,completeHistoryVerified:false,finalityIndependentlyVerified:false,spendableLamports:'0',transactionsSent:0};
}
async function main(){
 const [path,...extra]=process.argv.slice(2);check(path&&!extra.length,'Specify private fixed export file');
 const s=await lstat(path);check(s.isFile()&&s.size<=32*1024*1024,'Bounded regular export file required');
 console.log(JSON.stringify(auditFixedSignedMessages(JSON.parse(await readFile(path,'utf8'))),null,2));
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href)main().catch(e=>{console.error('Offline signature audit failed: '+(/^Fixed (analytics|signer)\/[a-z0-9-]+: [A-Za-z0-9 -]+$/.test(e.message)?e.message:'incomplete or unsupported fixed evidence'));process.exitCode=1});
