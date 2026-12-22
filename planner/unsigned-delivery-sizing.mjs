// Offline fixture-only delivery sizing. Deliberately no RPC, SDK transaction,
// real candidate addresses, signatures, submission bytes or signer access.
import {measureParsedUnsignedMessage} from './signed-message-audit.mjs';
const B58='123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';
const SYSTEM='11111111111111111111111111111111',TOKEN='TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA',ATA='ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL';
function fixtureKey(n){
 // Fixed 32-byte synthetic labels, not generated keypairs.
 const bytes=Buffer.alloc(32, n);let v=BigInt('0x'+bytes.toString('hex')),s='';
 while(v){s=B58[Number(v%58n)]+s;v/=58n}return s;
}
export function measureDeliveryFixture(count){
 if(!Number.isInteger(count)||count<1||count>10)throw Error('One to ten fixture destinations required');
 const payer=fixtureKey(1),source=fixtureKey(2),mint=fixtureKey(3);
 const recipients=Array.from({length:count},(_,i)=>({wallet:fixtureKey(10+2*i),destination:fixtureKey(11+2*i)}));
 const key=(pubkey,signer,writable)=>({pubkey,signer,writable,source:'transaction'});
 const accountKeys=[key(payer,true,true),key(source,false,true),...recipients.map(r=>key(r.destination,false,true)),key(mint,false,false),key(SYSTEM,false,false),key(TOKEN,false,false),key(ATA,false,false),...recipients.map(r=>key(r.wallet,false,false))];
 const instructions=recipients.flatMap(r=>[
  {programId:ATA,program:'spl-associated-token-account',parsed:{type:'createIdempotent',info:{source:payer,account:r.destination,wallet:r.wallet,mint,systemProgram:SYSTEM,tokenProgram:TOKEN}}},
  {programId:TOKEN,program:'spl-token',parsed:{type:'transferChecked',info:{source,mint,destination:r.destination,authority:payer,tokenAmount:{amount:'10000000',decimals:6}}}}
 ]);
 const result=measureParsedUnsignedMessage({version:0,transaction:{signatures:['1'.repeat(64)],message:{accountKeys,instructions,recentBlockhash:fixtureKey(4),addressTableLookups:[]}}});
 return {network:'devnet',mode:'fixture-only',recipientCount:count,packetBytes:result.packetBytes,signatureCount:result.signatureCount,transactionsSent:0};
}
