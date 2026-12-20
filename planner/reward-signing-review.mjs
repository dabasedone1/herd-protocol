// Offline fail-closed inspection of an unsigned LEGACY System Program SOL reward message.
// Not a signer, settlement authority, RPC client, or evidence that a payout is owed.
import {createHash} from 'node:crypto';
import {isSolanaAddress} from './custody-config.mjs';
const alphabet='123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';
const check=(ok,m)=>{if(!ok)throw Error(m)};
function raw(s){
 check(isSolanaAddress(s),'Invalid public key');
 let n=0n;for(const c of s)n=n*58n+BigInt(alphabet.indexOf(c));
 const h=n===0n?'':n.toString(16);
 return Buffer.concat([Buffer.alloc(s.match(/^1*/)[0].length),Buffer.from(h.length%2?'0'+h:h,'hex')]);
}
const amount=x=>{check(typeof x==='string'&&/^[1-9][0-9]{0,19}$/.test(x),'Positive exact lamport string required');const n=BigInt(x);check(n<=18446744073709551615n,'Lamports exceed u64');return n};
const equal=(a,b)=>a.equals(b);
export function reviewLegacyRewardMessage({message,execution,treasury,expectedRecipients,expectedBlockhash,quotedFeeLamports,maxFeeLamports,maxDebitLamports}){
 check(Buffer.isBuffer(message)&&message.length<=1167,'Invalid or oversized legacy message');
 const payer=raw(execution),cold=raw(treasury),blockhash=raw(expectedBlockhash);
 check(!equal(payer,cold),'Execution and treasury must differ');
 check(Array.isArray(expectedRecipients)&&expectedRecipients.length>0&&expectedRecipients.length<=20,'Invalid reward batch size');
 const expected=new Map();
 let payout=0n;
 for(const row of expectedRecipients){
  const key=raw(row.wallet),id=key.toString('hex'),n=amount(row.lamports);
  check(!equal(key,payer)&&!equal(key,cold)&&!expected.has(id),'Excluded or duplicate recipient');
  expected.set(id,n);payout+=n;
 }
 const fee=amount(quotedFeeLamports);
 check(fee<=amount(maxFeeLamports)&&payout+fee<=amount(maxDebitLamports),'Fee or debit cap exceeded');
 let pos=0;
 const take=n=>{check(pos+n<=message.length,'Truncated message');const a=message.subarray(pos,pos+n);pos+=n;return a};
 const byte=()=>take(1)[0];
 // All permitted vector lengths are <128 and therefore exactly one canonical shortvec byte.
 check(byte()===1&&byte()===0&&byte()===1,'Expected legacy message with single writable signer and one readonly program');
 const count=byte();check(count===expected.size+2,'Unexpected accounts');
 const accounts=Array.from({length:count},()=>take(32));
 check(equal(accounts[0],payer)&&equal(accounts.at(-1),Buffer.alloc(32)),'Wrong payer or non-System program');
 const distinct=new Set(accounts.map(x=>x.toString('hex')));
 check(distinct.size===count,'Duplicate message account');
 for(const k of accounts.slice(1,-1))check(expected.has(k.toString('hex')),'Unexpected destination account');
 check(equal(take(32),blockhash),'Wrong blockhash');
 check(byte()===expected.size,'Unexpected instruction count');
 const seen=new Set();
 for(let i=0;i<expected.size;i++){
  check(byte()===count-1&&byte()===2&&byte()===0,'Non-transfer instruction or payer mismatch');
  const dest=byte();check(dest>0&&dest<count-1&&!seen.has(dest),'Invalid or repeated destination');
  seen.add(dest);check(byte()===12,'Invalid transfer data length');
  const data=take(12);check(data.readUInt32LE(0)===2&&data.readBigUInt64LE(4)===expected.get(accounts[dest].toString('hex')),'Unexpected operation or amount');
 }
 check(pos===message.length,'Unexpected trailing bytes');
 return {status:'reviewed-message-not-authorized',messageSha256:createHash('sha256').update(message).digest('hex'),recipientCount:seen.size,payoutLamports:String(payout),quotedFeeLamports:String(fee),maximumReviewedDebitLamports:String(payout+fee),freshnessVerified:false,obligationsVerified:false,signingAuthorized:false,transactionsSent:0};
}
