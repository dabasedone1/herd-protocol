// Fixed funded test only. The claim receipt and wrapped balance are checked independently.
import {Connection,PublicKey,Transaction} from '@solana/web3.js';
import bs58 from 'bs58';
import {draftScopedIntent} from './scoped-intent.mjs';
import {expectedDualPolicy} from './dual-proof.mjs';
import {claimDraft,verifyClaimReceipt,SCOPE,USERS,ORG,AMOUNT,WRAPPED,GENESIS} from './claim-route-scope.mjs';
export {SCOPE,USERS,ORG};
const TOKEN='TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA',WSOL='So11111111111111111111111111111111111111112';
export const CLAIM_SIGNATURE='5wvie3zsPyNUktKhQeSPH8wKNnNr1iNWMzruYhjbnPGPmE2f9HWYGTDETCdtzJMiWRdQWfPFTwkYmSGfLrTc1KBF',CLAIM_SLOT=535280196,RENT=754475;
const HASH='3SKz163Ga1KtDQ1b5xzbQREH72KSHYEsUPpmsVWjDGN6',check=(ok,msg)=>{if(!ok)throw Error(msg)};
export function unwrapDraft(hash){
 const d=draftScopedIntent({scope:SCOPE,route:'unwrap',params:{},blockhash:hash,quotedFeeLamports:'5000',maxFeeLamports:'10000',maxDebitLamports:'10000',maxTokenDebitAtomic:'0',approvalUsers:USERS,transactionsEnabled:false});
 return {...d,tx:Transaction.from(Buffer.from(d.unsignedTransactionHex,'hex')),unsignedTransaction:d.unsignedTransactionHex,a:USERS[0],r:USERS[1],s:SCOPE.execution,t:SCOPE.treasury,org:ORG};
}
export function exactUnwrapPolicyInventory(policies){
 const rules=[expectedDualPolicy(...USERS,SCOPE.execution,SCOPE.treasury),claimDraft(HASH).policy,unwrapDraft(HASH).policy];
 return Array.isArray(policies)&&policies.length===rules.length&&rules.every(rule=>policies.filter(p=>!p.time&&Object.entries(rule).every(([k,v])=>p[k]===v)).length===1);
}
export async function liveUnwrapReview(conn=new Connection('https://api.devnet.solana.com',{commitment:'finalized',disableRetryOnRateLimit:true})){
 check(await conn.getGenesisHash()===GENESIS,'wrong genesis');
 const [claim,w,balance]=await Promise.all([conn.getTransaction(CLAIM_SIGNATURE,{commitment:'finalized',maxSupportedTransactionVersion:0}),conn.getAccountInfo(new PublicKey(WRAPPED),'finalized'),conn.getBalance(new PublicKey(SCOPE.execution),'finalized')]);
 check(claim?.slot===CLAIM_SLOT&&claim.meta?.err===null&&claim.version==='legacy'&&claim.transaction.signatures[0]===CLAIM_SIGNATURE,'claim provenance');
 const tx=Transaction.populate(claim.transaction.message,claim.transaction.signatures);
 check(tx.verifySignatures()&&bs58.encode(tx.signature)===CLAIM_SIGNATURE&&tx.serializeMessage().equals(claimDraft(tx.recentBlockhash).tx.serializeMessage()),'claim intent');
 verifyClaimReceipt(claim.meta,tx,5000);
 check(w?.owner.toBase58()===TOKEN&&!w.executable&&w.data.length===165&&new PublicKey(w.data.subarray(0,32)).toBase58()===WSOL&&new PublicKey(w.data.subarray(32,64)).toBase58()===SCOPE.execution&&w.data.readBigUInt64LE(64)===BigInt(AMOUNT)&&w.data[108]===1&&w.data.readUInt32LE(109)===1&&w.data.readBigUInt64LE(113)===BigInt(RENT)&&w.lamports===AMOUNT+RENT,'wrapped balance or native reserve differs');
 check(Number.isSafeInteger(balance)&&balance>=10000000,'funding');
 return {status:'unwrap-scope-verified',claimSignature:CLAIM_SIGNATURE,claimLamports:AMOUNT,rentLamports:RENT};
}
export function verifyUnwrapReceipt(meta,tx,fee){
 const keys=tx.compileMessage().accountKeys.map(String);
 check(keys.length===3&&keys[0]===SCOPE.execution&&keys[1]===WRAPPED&&keys[2]===TOKEN&&tx.serializeMessage().equals(unwrapDraft(tx.recentBlockhash).tx.serializeMessage()),'unexpected unwrap');
 check(meta.err===null&&meta.fee===fee&&fee===5000&&meta.preBalances.length===3&&meta.postBalances.length===3&&meta.preBalances.every(Number.isSafeInteger)&&meta.postBalances.every(Number.isSafeInteger),'bad receipt');
 check(meta.preBalances[1]===AMOUNT+RENT&&meta.postBalances[1]===0&&meta.postBalances[0]-meta.preBalances[0]===AMOUNT+RENT-fee&&meta.postBalances[2]===meta.preBalances[2],'native delta');
 check(meta.preTokenBalances?.length===1&&meta.postTokenBalances?.length===0&&meta.innerInstructions?.length===0,'unexpected token movement/CPI');
 const x=meta.preTokenBalances[0];check(x.accountIndex===1&&x.owner===SCOPE.execution&&x.mint===WSOL&&x.programId===TOKEN&&x.uiTokenAmount.decimals===9&&x.uiTokenAmount.amount===String(AMOUNT),'unexpected wrapped balance');
 return {claimSignature:CLAIM_SIGNATURE,unwrappedNativeLamports:AMOUNT,excludedRentLamports:RENT,feeLamports:fee,claimAndUnwrapFeesLamports:10000,feeAllocationLamports:AMOUNT,airdropAllocationLamports:3000000,rewardAllocationLamports:3600000,productionSpendableLamports:0};
}
