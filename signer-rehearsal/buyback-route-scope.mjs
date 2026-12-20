// Fixed devnet rehearsal. Never production authority. Verify finalized source receipts and quote.
import {Connection,PublicKey,Transaction} from '@solana/web3.js';
import {DynamicBondingCurveClient,DYNAMIC_BONDING_CURVE_PROGRAM_ID,deriveDbcTokenVaultAddress,deriveDbcPoolAuthority} from '@meteora-ag/dynamic-bonding-curve-sdk';
import BN from 'bn.js';
import bs58 from 'bs58';
import {draftScopedIntent} from './scoped-intent.mjs';
import {expectedDualPolicy} from './dual-proof.mjs';
import {claimDraft,verifyClaimReceipt,SCOPE,USERS,ORG,WRAPPED,BASE,VAULT,GENESIS} from './claim-route-scope.mjs';
import {unwrapDraft,verifyUnwrapReceipt,CLAIM_SIGNATURE,CLAIM_SLOT,RENT} from './unwrap-route-scope.mjs';
export {SCOPE,USERS,ORG};
export const UNWRAP_SIGNATURE='2PwwSgDKPyam5X5gUQp54jbzfpgykeGwtLCm1X4StLvGaDEVYhpuSCLAWzGiHT2d4QX9Ejp4Tu5AcdPPVSaK5TSJ',UNWRAP_SLOT=535283484;
export const INPUT=2215525,MINIMUM='2880788002206',AIRDROP_BUDGET=3000000,REWARD_BUDGET=3600000,DELIVERY_RESERVE=RENT+5000;
const TOKEN='TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA',WSOL='So11111111111111111111111111111111111111112';
const BASE_VAULT=deriveDbcTokenVaultAddress(new PublicKey(SCOPE.dbcPool),new PublicKey(SCOPE.mint)).toBase58(),AUTH=deriveDbcPoolAuthority().toBase58();
const HASH='3SKz163Ga1KtDQ1b5xzbQREH72KSHYEsUPpmsVWjDGN6',check=(ok,m)=>{if(!ok)throw Error(m)};
export function buybackDraft(hash){
 const d=draftScopedIntent({scope:SCOPE,route:'dbc-buyback',params:{inputLamports:String(INPUT),minimumTokenAtomic:MINIMUM,maxRentLamports:String(RENT)},blockhash:hash,quotedFeeLamports:'5000',maxFeeLamports:'10000',maxDebitLamports:'4000000',maxTokenDebitAtomic:'10000000',approvalUsers:USERS,transactionsEnabled:false});
 return {...d,tx:Transaction.from(Buffer.from(d.unsignedTransactionHex,'hex')),unsignedTransaction:d.unsignedTransactionHex,a:USERS[0],r:USERS[1],s:SCOPE.execution,t:SCOPE.treasury,org:ORG};
}
export function exactBuybackPolicyInventory(policies){
 const rules=[expectedDualPolicy(...USERS,SCOPE.execution,SCOPE.treasury),claimDraft(HASH).policy,unwrapDraft(HASH).policy,buybackDraft(HASH).policy];
 return Array.isArray(policies)&&policies.length===rules.length&&rules.every(rule=>policies.filter(p=>!p.time&&Object.entries(rule).every(([k,v])=>p[k]===v)).length===1);
}
export async function finalizedSource(conn,sig,slot,draft,verify){
 const r=await conn.getTransaction(sig,{commitment:'finalized',maxSupportedTransactionVersion:0});
 check(r?.slot===slot&&r.meta?.err===null&&r.version==='legacy'&&r.transaction.signatures[0]===sig,'source receipt provenance');
 const tx=Transaction.populate(r.transaction.message,r.transaction.signatures);
 check(tx.verifySignatures()&&bs58.encode(tx.signature)===sig&&tx.serializeMessage().equals(draft(tx.recentBlockhash).tx.serializeMessage()),'source intent');
 return verify(r.meta,tx,5000);
}
export async function liveBuybackReview(conn=new Connection('https://api.devnet.solana.com',{commitment:'finalized',disableRetryOnRateLimit:true})){
 check(await conn.getGenesisHash()===GENESIS,'wrong genesis');
 const claim=await finalizedSource(conn,CLAIM_SIGNATURE,CLAIM_SLOT,claimDraft,verifyClaimReceipt);
 const unwrap=await finalizedSource(conn,UNWRAP_SIGNATURE,UNWRAP_SLOT,unwrapDraft,verifyUnwrapReceipt);
 check(claim.claimedWrappedLamports===6600000&&unwrap.airdropAllocationLamports===AIRDROP_BUDGET&&unwrap.rewardAllocationLamports===REWARD_BUDGET,'source allocation');
 const keys=[SCOPE.config,SCOPE.dbcPool,WRAPPED,BASE].map(x=>new PublicKey(x));
 const [ca,pa,wa,ba]=await conn.getMultipleAccountsInfo(keys,'finalized');
 check(ca?.owner.equals(DYNAMIC_BONDING_CURVE_PROGRAM_ID)&&pa?.owner.equals(DYNAMIC_BONDING_CURVE_PROGRAM_ID)&&!ca.executable&&!pa.executable&&wa===null,'pool or wrap account');
 check(ba?.owner.toBase58()===TOKEN&&!ba.executable&&ba.data.length===165&&new PublicKey(ba.data.subarray(0,32)).toBase58()===SCOPE.mint&&new PublicKey(ba.data.subarray(32,64)).toBase58()===SCOPE.execution&&ba.data.readBigUInt64LE(64)===0n&&ba.data[108]===1,'base inventory');
 const sdk=new DynamicBondingCurveClient(conn,'finalized'),config=sdk.program.coder.accounts.decode('poolConfig',ca.data),raw=sdk.program.coder.accounts.decode('virtualPool',pa.data),p=raw.poolState??raw;
 check(config.feeClaimer.toBase58()===SCOPE.execution&&config.quoteMint.toBase58()===WSOL&&p.config.toBase58()===SCOPE.config&&p.baseMint.toBase58()===SCOPE.mint&&p.baseVault.toBase58()===BASE_VAULT&&p.quoteVault.toBase58()===VAULT&&p.isMigrated===0&&config.creatorTradingFeePercentage===0&&config.quoteTokenFlag===0&&config.partnerPermanentLockedLiquidityPercentage===100&&config.collectFeeMode===0&&config.poolFees.baseFee.cliffFeeNumerator.toString()==='33000000'&&config.poolFees.dynamicFee.initialized===0,'pool scope');
 const [rent,balance,slot]=await Promise.all([conn.getMinimumBalanceForRentExemption(165,'finalized'),conn.getBalance(new PublicKey(SCOPE.execution),'finalized'),conn.getSlot('finalized')]);
 check(rent===RENT&&INPUT+5000+DELIVERY_RESERVE<=AIRDROP_BUDGET&&Number.isSafeInteger(balance)&&balance>=10000000+REWARD_BUDGET+AIRDROP_BUDGET+RENT,'reserve funding');
 const quote=sdk.pool.swapQuote({virtualPool:raw,config,swapBaseForQuote:false,amountIn:new BN(INPUT),slippageBps:100,hasReferral:false,currentPoint:new BN(slot)});
 check(quote.minimumAmountOut.gte(new BN(MINIMUM)),'quote minimum');
 return {status:'buyback-scope-verified',inputLamports:INPUT,deliveryReserveLamports:DELIVERY_RESERVE,holderRewardProtectedLamports:REWARD_BUDGET,temporaryRentLamports:RENT,minimumTokenAtomic:MINIMUM};
}
export function verifyBuybackReceipt(meta,tx,fee){
 const keys=tx.compileMessage().accountKeys.map(String),index=x=>keys.indexOf(x),delta=x=>meta.postBalances[index(x)]-meta.preBalances[index(x)];
 check(tx.serializeMessage().equals(buybackDraft(tx.recentBlockhash).tx.serializeMessage()),'unexpected buyback intent');
 check(meta.err===null&&meta.fee===fee&&fee===5000&&meta.preBalances.length===keys.length&&meta.postBalances.length===keys.length&&meta.preBalances.every(Number.isSafeInteger)&&meta.postBalances.every(Number.isSafeInteger),'bad receipt');
 check(meta.preBalances[index(WRAPPED)]===0&&meta.postBalances[index(WRAPPED)]===0,'transient wrapped account not closed');
 for(const k of keys)check(delta(k)===(k===SCOPE.execution?-INPUT-fee:k===VAULT?INPUT:0),'unexpected native movement');
 function tokens(rows,k,mint,owner,decimals){const r=rows.filter(x=>x.accountIndex===index(k));check(r.length===1&&r[0].mint===mint&&r[0].owner===owner&&r[0].programId===TOKEN&&r[0].uiTokenAmount.decimals===decimals,'unexpected token account');return BigInt(r[0].uiTokenAmount.amount)}
 check(meta.preTokenBalances.length===3&&meta.postTokenBalances.length===3,'unexpected token count');
 const pre=meta.preTokenBalances,post=meta.postTokenBalances,before=tokens(pre,BASE,SCOPE.mint,SCOPE.execution,6),after=tokens(post,BASE,SCOPE.mint,SCOPE.execution,6),output=after-before;
 check(before===0n&&output>=BigInt(MINIMUM)&&tokens(pre,BASE_VAULT,SCOPE.mint,AUTH,6)-tokens(post,BASE_VAULT,SCOPE.mint,AUTH,6)===output&&tokens(post,VAULT,WSOL,AUTH,9)-tokens(pre,VAULT,WSOL,AUTH,9)===BigInt(INPUT),'unexpected swap delta');
 const remaining=AIRDROP_BUDGET-INPUT-fee;check(remaining>=DELIVERY_RESERVE,'delivery reserve deficit');
 return {unwrapSignature:UNWRAP_SIGNATURE,buybackInputLamports:INPUT,networkFeeLamports:fee,boughtTokenAtomic:String(output),airdropRemainingLamports:remaining,deliveryReserveLamports:DELIVERY_RESERVE,uncommittedAfterDeliveryReserveLamports:remaining-DELIVERY_RESERVE,rewardAllocationProtectedLamports:REWARD_BUDGET,transientWrapClosed:true,productionSpendableLamports:0};
}
