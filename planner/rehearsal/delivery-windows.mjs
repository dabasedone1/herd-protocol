// Delivery-only sizing for synthetic devnet destinations. No RPC, signing or submission.
// Source inventory is assumed funded. Never repeat buys or reward payments per packet.
import {PublicKey,TransactionMessage,VersionedTransaction} from '@solana/web3.js';
import {getAssociatedTokenAddressSync as ata, createAssociatedTokenAccountIdempotentInstruction as createAta,
 createTransferCheckedInstruction as transfer} from '@solana/spl-token';
import {TESTNET} from '../../analytics.mjs';
import {MAX_RECIPIENTS} from '../../airdrop-plan.mjs';
const payer=new PublicKey(TESTNET.treasury),mint=new PublicKey(TESTNET.mint);
const source=ata(mint,payer);
const packetSize=ix=>{
 const message=new TransactionMessage({payerKey:payer,recentBlockhash:PublicKey.default.toString(),
   instructions:ix}).compileToV0Message();
 return new VersionedTransaction(message).serialize().length;
};
export function inspectDeliveryWindows(destinations){
 if(!Array.isArray(destinations)||destinations.length>MAX_RECIPIENTS||
   destinations.some(w=>!(w instanceof PublicKey)||w.equals(payer))||
   new Set(destinations.map(String)).size!==destinations.length)throw Error('Invalid destination list');
 const packets=[];
 let start=0,window=0;
 while(start<destinations.length){
  const ix=[];
  let size=0,n=0;
  for(const owner of destinations.slice(start,start+(window||16))){
   const dest=ata(mint,owner,true);
   const pair=[createAta(payer,dest,owner,mint),transfer(source,mint,dest,payer,10000000n,6)];
   const bytes=packetSize([...ix,...pair]);
   if(bytes>1232){window=n;break}
   size=bytes;ix.push(...pair);n++;
  }
  if(!n)throw Error('No delivery fits');
  packets.push({start,end:start+n,bytes:size});
  start+=n;
 }
 return packets;
}

