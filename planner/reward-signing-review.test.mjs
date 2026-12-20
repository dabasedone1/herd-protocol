import {test} from 'node:test';
import assert from 'node:assert/strict';
import {reviewLegacyRewardMessage} from './reward-signing-review.mjs';
const alphabet='123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';
const addr=b=>{let n=BigInt('0x'+b.toString('hex')),s='';while(n){s=alphabet[Number(n%58n)]+s;n/=58n}for(const x of b){if(x!==0)break;s='1'+s}return s};
test('legacy reward inspection rejects extra instructions, destination swaps, amount changes, treasury, malformed bytes, and cap breaches',()=>{
 const payer=Buffer.alloc(32,1),cold=Buffer.alloc(32,2),dest=Buffer.alloc(32,3),hash=Buffer.alloc(32,4);
 const data=Buffer.alloc(12);data.writeUInt32LE(2);data.writeBigUInt64LE(123n,4);
 const msg=Buffer.concat([Buffer.from([1,0,1,3]),payer,dest,Buffer.alloc(32),hash,Buffer.from([1,2,2,0,1,12]),data]);
 const input={message:msg,execution:addr(payer),treasury:addr(cold),expectedRecipients:[{wallet:addr(dest),lamports:'123'}],expectedBlockhash:addr(hash),quotedFeeLamports:'5000',maxFeeLamports:'10000',maxDebitLamports:'6000'};
 const r=reviewLegacyRewardMessage(input);assert.equal(r.payoutLamports,'123');assert.equal(r.signingAuthorized,false);assert.equal(r.obligationsVerified,false);
 for(const [index,value] of [[0,128],[3,4],[36,2],[132,2],[133,0],[137,13],[138,3],[142,124]]){const corrupted=Buffer.from(msg);corrupted[index]=value;assert.throws(()=>reviewLegacyRewardMessage({...input,message:corrupted}))}
 assert.throws(()=>reviewLegacyRewardMessage({...input,message:Buffer.concat([msg,Buffer.from([0])])}),/trailing/);
 assert.throws(()=>reviewLegacyRewardMessage({...input,maxDebitLamports:'5122'}),/cap/);
 assert.throws(()=>reviewLegacyRewardMessage({...input,treasury:addr(dest)}),/Excluded/);
 assert.throws(()=>reviewLegacyRewardMessage({...input,expectedBlockhash:addr(cold)}),/blockhash/);
});
