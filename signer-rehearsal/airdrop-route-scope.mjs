// Fixed funded devnet delivery only; no untrusted recipient or mainnet path.
import {Connection,PublicKey,Transaction} from '@solana/web3.js';
import {draftScopedIntent} from './scoped-intent.mjs';
import {expectedDualPolicy} from './dual-proof.mjs';
import {claimDraft,verifyClaimReceipt,SCOPE,USERS,ORG,BASE,WRAPPED,GENESIS} from './claim-route-scope.mjs';
import {unwrapDraft,verifyUnwrapReceipt,CLAIM_SIGNATURE,CLAIM_SLOT,RENT} from './unwrap-route-scope.mjs';
import {buybackDraft,verifyBuybackReceipt,finalizedSource,UNWRAP_SIGNATURE,UNWRAP_SLOT,DELIVERY_RESERVE,REWARD_BUDGET} from './buyback-route-scope.mjs';
export {SCOPE,USERS,ORG};
export const BUYBACK_SIG='4qQqwpRvTFPTNt8oQvCeZXpc2ykSXmoTaHkgcXhjkXy23RW7XaBZ2JSM1TbpVUzfVPLfJ5n6JgzvaHacSoV93TmN',BUYBACK_SLOT=535293552,BOUGHT=2909886870916n,RECIPIENT='7MT6EV9Aco3Y286FTymoPM5iYF2vBiJ2Y3MAbs7eHhXE',RECIPIENT_ATA='A43B5PGpzzdTAE8XeLSvmGr4cCpCB4Pw61sF8C3YCQAB',AMOUNT=10000000n;
const TOKEN='TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA',HASH='3SKz163Ga1KtDQ1b5xzbQREH72KSHYEsUPpmsVWjDGN6',check=(x,m)=>{if(!x)throw Error(m)};
export function airdropDraft(hash){
 const d=draftScopedIntent({scope:SCOPE,route:'airdrop',params:{recipient:RECIPIENT,tokenAtomic:String(AMOUNT),createRecipientAta:true,maxRentLamports:String(RENT)},blockhash:hash,quotedFeeLamports:'5000',maxFeeLamports:'5000',maxDebitLamports:String(DELIVERY_RESERVE),maxTokenDebitAtomic:String(AMOUNT),approvalUsers:USERS,transactionsEnabled:false});
 return {...d,tx:Transaction.from(Buffer.from(d.unsignedTransactionHex,'hex')),unsignedTransaction:d.unsignedTransactionHex,a:USERS[0],r:USERS[1],s:SCOPE.execution,t:SCOPE.treasury,org:ORG};
}
export function exactAirdropPolicyInventory(policies){
 const rules=[expectedDualPolicy(...USERS,SCOPE.execution,SCOPE.treasury),claimDraft(HASH).policy,unwrapDraft(HASH).policy,buybackDraft(HASH).policy,airdropDraft(HASH).policy];
 return Array.isArray(policies)&&policies.length===rules.length&&rules.every(rule=>policies.filter(p=>!p.time&&Object.entries(rule).every(([k,v])=>p[k]===v)).length===1);
}
export async function liveAirdropReview(conn=new Connection('https://api.devnet.solana.com',{commitment:'finalized',disableRetryOnRateLimit:true})){
 check(await conn.getGenesisHash()===GENESIS,'wrong genesis');
 const claim=await finalizedSource(conn,CLAIM_SIGNATURE,CLAIM_SLOT,claimDraft,verifyClaimReceipt);
 const unwrap=await finalizedSource(conn,UNWRAP_SIGNATURE,UNWRAP_SLOT,unwrapDraft,verifyUnwrapReceipt);
 const swap=await finalizedSource(conn,BUYBACK_SIG,BUYBACK_SLOT,buybackDraft,verifyBuybackReceipt);
 check(claim.claimedWrappedLamports===6600000&&unwrap.rewardAllocationLamports===REWARD_BUDGET&&swap.boughtTokenAtomic===String(BOUGHT)&&swap.deliveryReserveLamports===DELIVERY_RESERVE&&swap.airdropRemainingLamports===779475,'source budget');
 const [base,recipient,wrapped]=await conn.getMultipleAccountsInfo([BASE,RECIPIENT_ATA,WRAPPED].map(x=>new PublicKey(x)),'finalized');
 check(base?.owner.toBase58()===TOKEN&&!base.executable&&base.data.length===165&&new PublicKey(base.data.subarray(0,32)).toBase58()===SCOPE.mint&&new PublicKey(base.data.subarray(32,64)).toBase58()===SCOPE.execution&&base.data.readBigUInt64LE(64)===BOUGHT&&base.data[108]===1&&recipient===null&&wrapped===null,'delivery account scope');
 const [rent,balance]=await Promise.all([conn.getMinimumBalanceForRentExemption(165,'finalized'),conn.getBalance(new PublicKey(SCOPE.execution),'finalized')]);
 check(rent===RENT&&Number.isSafeInteger(balance)&&balance>=10000000+REWARD_BUDGET+DELIVERY_RESERVE,'delivery reserve');
 return {status:'airdrop-scope-verified',recipient:RECIPIENT,amountAtomic:String(AMOUNT),reservedDeliveryLamports:DELIVERY_RESERVE};
}
export function verifyAirdropReceipt(meta,tx,fee){
 const keys=tx.compileMessage().accountKeys.map(String),idx=x=>keys.indexOf(x),delta=x=>meta.postBalances[idx(x)]-meta.preBalances[idx(x)];
 check(tx.serializeMessage().equals(airdropDraft(tx.recentBlockhash).tx.serializeMessage()),'unexpected delivery intent');
 check(meta.err===null&&meta.fee===fee&&fee===5000&&meta.preBalances.length===keys.length&&meta.postBalances.length===keys.length&&meta.preBalances.every(Number.isSafeInteger)&&meta.postBalances.every(Number.isSafeInteger),'bad receipt');
 check(meta.preBalances[idx(RECIPIENT_ATA)]===0&&meta.postBalances[idx(RECIPIENT_ATA)]===RENT,'recipient ATA rent');
 for(const k of keys)check(delta(k)===(k===SCOPE.execution?-DELIVERY_RESERVE:k===RECIPIENT_ATA?RENT:0),'unexpected native movement');
 function token(rows,k,owner){const r=rows.filter(x=>x.accountIndex===idx(k));check(r.length===1&&r[0].mint===SCOPE.mint&&r[0].owner===owner&&r[0].programId===TOKEN&&r[0].uiTokenAmount.decimals===6,'token scope');return BigInt(r[0].uiTokenAmount.amount)}
 check(meta.preTokenBalances.length===1&&meta.postTokenBalances.length===2,'token entries');
 check(token(meta.preTokenBalances,BASE,SCOPE.execution)===BOUGHT&&token(meta.postTokenBalances,BASE,SCOPE.execution)===BOUGHT-AMOUNT&&token(meta.postTokenBalances,RECIPIENT_ATA,RECIPIENT)===AMOUNT,'token delivery mismatch');
 return {buybackSignature:BUYBACK_SIG,recipient:RECIPIENT,recipientAta:RECIPIENT_ATA,deliveredTokenAtomic:String(AMOUNT),ataRentLamports:RENT,networkFeeLamports:fee,airdropRemainingLamports:20000,rewardAllocationProtectedLamports:REWARD_BUDGET,inventoryRemainingAtomic:String(BOUGHT-AMOUNT),productionSpendableLamports:0};
}
