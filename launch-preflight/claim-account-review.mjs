import {PublicKey} from '@solana/web3.js';
import {deriveDbcPoolAuthority,deriveDbcTokenVaultAddress} from '@meteora-ag/dynamic-bonding-curve-sdk';
import {previewPartnerClaim} from './claim-preview.mjs';
const legacy=new PublicKey('TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA');
const wrapped=new PublicKey('So11111111111111111111111111111111111111112');
const associated=new PublicKey('ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL');
const pk=v=>new PublicKey(v);
const check=(x,msg)=>{if(!x)throw Error(msg)};
const ata=(owner,mint)=>PublicKey.findProgramAddressSync([owner.toBuffer(),legacy.toBuffer(),mint.toBuffer()],associated)[0];
function verifyTokenInfo(info,mint,owner,{receiver=false,native=false}={}){
 check(info&&pk(info.owner).equals(legacy)&&!info.executable&&Buffer.isBuffer(info.data)&&info.data.length===165,'Missing or nonstandard token account');
 const b=info.data;
 check(pk(b.subarray(0,32)).equals(mint)&&pk(b.subarray(32,64)).equals(owner),'Unexpected token mint or authority');
 check(b[108]===1,'Token account is not initialized and unfrozen');
 const amount=b.readBigUInt64LE(64),isNative=b.readUInt32LE(109);
 check(isNative===(native?1:0),'Unexpected wrapped SOL status');
 check(b.readUInt32LE(72)===0&&b.readBigUInt64LE(121)===0n,'Unexpected delegate');
 check(b.readUInt32LE(129)===0,'Unexpected close authority');
 if(receiver&&native){
  check(Number.isSafeInteger(info.lamports)&&info.lamports>=0,'Invalid lamports');
  check(BigInt(info.lamports)===amount+b.readBigUInt64LE(113),'Wrapped SOL is unsynchronized');
 }
 return amount;
}
// Offline validation of account snapshots. Caller must acquire these at a common
// independently verified finalized slot and validate the mint configuration.
export async function reviewClaimAccounts({config,pool,expected,maxQuoteLamports,accounts}){
 const preview=await previewPartnerClaim({config,pool,expected,maxQuoteLamports});
 const owner=pk(expected.execution),mint=pk(expected.mint),p=pk(expected.pool),authority=deriveDbcPoolAuthority();
 const baseReceiver=ata(owner,mint),quoteReceiver=ata(owner,wrapped);
 const baseVault=deriveDbcTokenVaultAddress(p,mint),quoteVault=deriveDbcTokenVaultAddress(p,wrapped);
 const get=address=>accounts[address.toBase58()];
 verifyTokenInfo(get(baseReceiver),mint,owner,{receiver:true});
 const startingWrapped=verifyTokenInfo(get(quoteReceiver),wrapped,owner,{receiver:true,native:true});
 verifyTokenInfo(get(baseVault),mint,authority);
 const available=verifyTokenInfo(get(quoteVault),wrapped,authority,{native:true});
 check(available>=BigInt(preview.maxQuoteLamports),'Quote vault cannot cover preview');
 return {status:'offline-claim-accounts-match',mainnetReady:false,transactionsSent:0,startingWrappedLamports:startingWrapped.toString(),spendableNativeLamports:'0',preview};
}
