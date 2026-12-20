// Synthetic parsed receipt and checkpoint fixtures only.
import {TESTNET} from '../analytics.mjs';
export const TOKEN='TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA',mint=TESTNET.mint,source='A'.repeat(32),dest='B'.repeat(32),owner='C'.repeat(32),recipient='D'.repeat(32),payer='E'.repeat(32),authority='F'.repeat(32);
export const supplyAtomic='100000000',scope={network:'devnet',mode:'read-only',mint,supplyAtomic};
export const ix=(type,info)=>({programId:TOKEN,parsed:{type,info}});
export const opening=[{account:source,owner,atomicAmount:'80000000'},{account:dest,owner:recipient,atomicAmount:'20000000'}];
export function makeReceipt({slot=10,order=0,signature='G'.repeat(64),accounts=[source,dest],pre=[opening[0],opening[1]],post=[{...opening[0],atomicAmount:'70000000'},{...opening[1],atomicAmount:'30000000'}],instructions=[ix('transferChecked',{mint,source,destination:dest,authority:owner,tokenAmount:{amount:'10000000',decimals:6}})],newAccounts=[],innerInstructions=[]}={}){
 const names=[payer,mint,...accounts],rows=rs=>rs.map(r=>({accountIndex:names.indexOf(r.account),mint,programId:TOKEN,owner:r.owner,uiTokenAmount:{amount:r.atomicAmount,decimals:6}}));
 const tx={slot,blockTime:slot+100,transaction:{signatures:[signature],message:{accountKeys:names.map((pubkey,i)=>({pubkey,signer:i===0,writable:i!==1})),instructions}},meta:{err:null,preBalances:names.map(k=>newAccounts.includes(k)?0:754475),postBalances:names.map(()=>754475),preTokenBalances:rows(pre),postTokenBalances:rows(post),innerInstructions}};
 return {tx,signature,slot,order,time:tx.blockTime*1000};
}
