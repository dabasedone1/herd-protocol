// One unsigned 10-destination inventory-only simulation, no purchases or payouts.
import assert from 'node:assert/strict';
import {Connection,PublicKey,TransactionMessage,VersionedTransaction} from '@solana/web3.js';
import {TOKEN_PROGRAM_ID,getAssociatedTokenAddressSync as ata, createAssociatedTokenAccountIdempotentInstruction as createAta,
 createTransferCheckedInstruction as transfer} from '@solana/spl-token';
import {TESTNET as net} from '../../analytics.mjs';
import {inspectDeliveryWindows} from './delivery-windows.mjs';
const c=new Connection('https://api.devnet.solana.com',{commitment:'finalized',fetch:globalThis.fetch});
assert.equal(await c.getGenesisHash(),net.genesis);
const payer=new PublicKey(net.treasury),mint=new PublicKey(net.mint),source=ata(mint,payer);
const targets=Array.from({length:10},(_,i)=>PublicKey.findProgramAddressSync([Buffer.from('delivery-preview-'+i)],mint)[0]);
const dest=targets.map(w=>ata(mint,w,true));
const keys=[payer,source,...dest];
const [pre,bh,rent]=await Promise.all([c.getMultipleAccountsInfo(keys),c.getLatestBlockhash(),c.getMinimumBalanceForRentExemption(165)]);
assert(pre[0]&&pre[1]&&pre.slice(2).every(x=>x===null));
const frames=inspectDeliveryWindows(targets);
assert.equal(frames.length,1);
const msg=new TransactionMessage({payerKey:payer,recentBlockhash:bh.blockhash,
 instructions:targets.flatMap((w,i)=>[createAta(payer,dest[i],w,mint),
 transfer(source,mint,dest[i],payer,10000000n,6)])}).compileToV0Message();
const tx=new VersionedTransaction(msg);
assert.equal(tx.serialize().length,frames[0].bytes);
const fee=(await c.getFeeForMessage(msg)).value;
assert(Number.isSafeInteger(fee)&&fee>0);
const {value:v}=await c.simulateTransaction(tx,{sigVerify:false,commitment:'finalized',
 accounts:{encoding:'base64',addresses:keys.map(String)}});
assert(!v.err,JSON.stringify(v.err));
const data=i=>Buffer.from(v.accounts[i].data[0],'base64');
assert.equal(pre[0].lamports-v.accounts[0].lamports,fee+10*rent);
assert.equal(pre[1].data.readBigUInt64LE(64)-data(1).readBigUInt64LE(64),100000000n);
targets.forEach((owner,i)=>{
 const a=v.accounts[i+2],buf=data(i+2);
 assert.equal(a.owner,TOKEN_PROGRAM_ID.toString());
 assert.equal(a.lamports,rent);
 assert(mint.equals(new PublicKey(buf.subarray(0,32))));
 assert(owner.equals(new PublicKey(buf.subarray(32,64))));
 assert.equal(buf.readBigUInt64LE(64),10000000n);
});
console.log({network:'devnet',fee,rent,units:v.unitsConsumed,bytes:tx.serialize().length,deliveries:10,transactionsSent:0});

