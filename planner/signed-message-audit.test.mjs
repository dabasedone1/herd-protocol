import test from 'node:test';
import assert from 'node:assert/strict';
import {verifyExistingEd25519,verifyParsedSignedMessage,auditFixedSignedMessages} from './signed-message-audit.mjs';
const B58='123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';
function encode(bytes){let n=BigInt('0x'+bytes.toString('hex')),s='';while(n){s=B58[Number(n%58n)]+s;n/=58n}for(const b of bytes){if(b)break;s='1'+s}return s}
const key=Buffer.from('d75a980182b10ab7d54bfed3c964073a0ee172f3daa62325af021a68f707511a','hex');
const signature=Buffer.from('e5564300c360ac729086e2cc806e828a84877f1eb8e5d974d873e065224901555fb8821590a33bacc61e39701cf9b46bd25bf5f0595bbe24655141438e7a100b','hex');
const SYSTEM='11111111111111111111111111111111',TOKEN='TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA';
const payer=encode(key),recipient=encode(Buffer.alloc(32,4)),blockhash=encode(Buffer.alloc(32,3));
const fixture=()=>({version:0,transaction:{signatures:[encode(signature)],message:{accountKeys:[{pubkey:payer,signer:true,writable:true,source:'transaction'},{pubkey:recipient,signer:false,writable:true,source:'transaction'},{pubkey:SYSTEM,signer:false,writable:false,source:'transaction'}],recentBlockhash:blockhash,addressTableLookups:[],instructions:[{program:'system',programId:SYSTEM,parsed:{type:'transfer',info:{source:payer,destination:recipient,lamports:1000}}}]}}});
test('Ed25519 verification uses existing RFC 8032 test vector, never signing, and rejects altered message/key/signature',()=>{
 assert.equal(verifyExistingEd25519(Buffer.alloc(0),key,signature),true);
 assert.equal(verifyExistingEd25519(Buffer.from([0]),key,signature),false);
 const bad=Buffer.from(signature);bad[0]^=1;assert.equal(verifyExistingEd25519(Buffer.alloc(0),key,bad),false);
 const k=Buffer.from(key);k[0]^=1;assert.equal(verifyExistingEd25519(Buffer.alloc(0),k,signature),false);
 assert.throws(()=>verifyExistingEd25519(Buffer.alloc(0),key,Buffer.alloc(63)));
});
test('valid-shaped legacy/v0 messages advance to verification but mismatched existing signature never verifies',()=>{
 for(const version of [0,'legacy']){const f=fixture();f.version=version;if(version==='legacy')delete f.transaction.message.addressTableLookups;assert.throws(()=>verifyParsedSignedMessage(f),/Signed message verification failed/)}
 const raw=fixture();raw.transaction.message.instructions=[{programId:SYSTEM,accounts:[payer,recipient],data:'1'}];assert.throws(()=>verifyParsedSignedMessage(raw),/Signed message verification failed/);
});
test('bounded wire reconstruction rejects lookup tables, malformed header, unknown parser layouts, huge or inexact amounts',()=>{
 for(const [mutation,pattern] of [
  [x=>x.version=1,/Unsupported signed message structure/],
  [x=>x.transaction.message.addressTableLookups.push({}),/Address lookup tables/],
  [x=>x.transaction.message.accountKeys[1].source='lookupTable',/Unsupported or duplicate/],
  [x=>x.transaction.message.accountKeys[1].pubkey=payer,/Unsupported or duplicate/],
  [x=>x.transaction.message.accountKeys[1].writable=false,/Noncanonical signed account order|Signed message verification failed/],
  [x=>{x.transaction.message.accountKeys[1].writable=false;x.transaction.message.accountKeys[2].writable=true},/Noncanonical signed account order/],
  [x=>x.transaction.message.accountKeys[0].signer=false,/Invalid signature header/],
  [x=>x.transaction.message.recentBlockhash='!',/Invalid base58 character/],
  [x=>x.transaction.message.instructions[0].parsed.info.lamports=Number.MAX_SAFE_INTEGER+1,/Invalid signed integer/],
  [x=>x.transaction.message.instructions[0].parsed.info.lamports='18446744073709551616',/Signed integer overflow/],
  [x=>x.transaction.message.instructions[0].parsed.info.unexpected=true,/Unsupported parsed signed instruction/],
  [x=>x.transaction.message.instructions[0].programId=TOKEN,/Unsupported parsed signed instruction/],
  [x=>x.transaction.message.instructions[0].parsed.info.destination=TOKEN,/Signed instruction account missing/],
  [x=>x.transaction.message.instructions[0].data='1',/Ambiguous parsed instruction/],
  [x=>x.transaction.message.instructions=[{programId:SYSTEM,accounts:[payer],data:'1'.repeat(1200)}],/Signed packet exceeded/],
 ]){const f=fixture();mutation(f);assert.throws(()=>verifyParsedSignedMessage(f),pattern)}
 assert.throws(()=>auditFixedSignedMessages({schema:1,network:'mainnet-beta'}),/Unexpected bundle scope/);
});

test('offline unsigned measurement agrees with legacy/v0 overhead and rejects nonzero placeholders',async()=>{
 const {measureParsedUnsignedMessage}=await import('./signed-message-audit.mjs');
 const f=fixture();assert.throws(()=>measureParsedUnsignedMessage(f),/zero signature placeholders/);
 f.transaction.signatures=['1'.repeat(64)];
 const v0=measureParsedUnsignedMessage(f);assert.equal(v0.packetBytes,217);assert.equal(v0.signatureCount,1);assert.equal(v0.transactionsSent,0);
 assert.equal(v0.signedMessageVerified,false);assert.equal(v0.messageDigest.length,64);
 f.version='legacy';delete f.transaction.message.addressTableLookups;
 const legacy=measureParsedUnsignedMessage(f);assert.equal(legacy.packetBytes,v0.packetBytes-2);assert.notEqual(legacy.messageDigest,v0.messageDigest);
 assert.throws(()=>verifyParsedSignedMessage(f),/Signed message verification failed/);
});
