// Fixed funded devnet payout. Verify actual buyer, uninterrupted holding history,
// claim-funded reward allocation and exact prior settlement receipts.
import {Connection,PublicKey,Transaction} from '@solana/web3.js';
import bs58 from 'bs58';
import {draftScopedIntent} from './scoped-intent.mjs';
import {expectedDualPolicy} from './dual-proof.mjs';
import {claimDraft,verifyClaimReceipt,SCOPE,USERS,ORG,BASE,WRAPPED,GENESIS} from './claim-route-scope.mjs';
import {unwrapDraft,verifyUnwrapReceipt,CLAIM_SIGNATURE,CLAIM_SLOT} from './unwrap-route-scope.mjs';
import {buybackDraft,verifyBuybackReceipt,finalizedSource,UNWRAP_SIGNATURE,UNWRAP_SLOT,REWARD_BUDGET} from './buyback-route-scope.mjs';
import {airdropDraft,verifyAirdropReceipt,BUYBACK_SIG,BUYBACK_SLOT,BOUGHT,AMOUNT as AIRDROP_ATOMIC,RECIPIENT,RECIPIENT_ATA} from './airdrop-route-scope.mjs';
export {SCOPE,USERS,ORG};
export const AIRDROP_SIG='13A7moDwfqWRDXbqg9zX56cXffd3oeWLWFfoUz6CQq18xNV377iiQJLph8Jz2o6DFm16rvTmKgi3q9Majvv2wyg',AIRDROP_SLOT=535295658,BUYER='GeEZ6MSk4dmbEVPohnUH5j6mgcaWe7iMzZGVdnf52wie',BUYER_ATA='9ePgg288svY6QTyzN1yF768QNvgaFSBzoeu592dEKJN8',BUYER_SIG='2jFcYxyZHt9g7qiaQbFHigjxeRRBLFMGr5FAGgZefwETbEtpiJwbUXt3TfqYuiRvUMKHkRoZZuc9kDSxUGprEDai',BUYER_SLOT=535274972,BUYER_TIME=1797801605,BUYER_ATOMIC=515211175470349n,PAYOUT=3595000;
const TOKEN='TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA',DBC='dbcij3LWUppWqq96dh6gJWwBifmcGfLSB5D4DuSMaqN',HASH='3SKz163Ga1KtDQ1b5xzbQREH72KSHYEsUPpmsVWjDGN6',check=(ok,m)=>{if(!ok)throw Error(m)};
export function rewardDraft(hash){
 const d=draftScopedIntent({scope:SCOPE,route:'reward',params:{recipients:[{wallet:BUYER,lamports:String(PAYOUT)}]},blockhash:hash,quotedFeeLamports:'5000',maxFeeLamports:'5000',maxDebitLamports:String(REWARD_BUDGET),maxTokenDebitAtomic:'0',approvalUsers:USERS,transactionsEnabled:false});
 return {...d,tx:Transaction.from(Buffer.from(d.unsignedTransactionHex,'hex')),unsignedTransaction:d.unsignedTransactionHex,a:USERS[0],r:USERS[1],s:SCOPE.execution,t:SCOPE.treasury,org:ORG};
}
export function exactRewardPolicyInventory(policies){
 const rules=[expectedDualPolicy(...USERS,SCOPE.execution,SCOPE.treasury),claimDraft(HASH).policy,unwrapDraft(HASH).policy,buybackDraft(HASH).policy,airdropDraft(HASH).policy,rewardDraft(HASH).policy];
 return Array.isArray(policies)&&policies.length===rules.length&&rules.every(rule=>policies.filter(p=>!p.time&&Object.entries(rule).every(([k,v])=>p[k]===v)).length===1);
}
export function verifyBuyerReceipt(r){
 check(r?.slot===BUYER_SLOT&&r.blockTime===BUYER_TIME&&r.version==='legacy'&&r.meta?.err===null&&r.transaction.signatures[0]===BUYER_SIG,'buyer provenance');
 const tx=Transaction.populate(r.transaction.message,r.transaction.signatures);
 check(tx.verifySignatures()&&bs58.encode(tx.signature)===BUYER_SIG&&tx.feePayer.toBase58()===BUYER,'buyer signature');
 const keys=tx.compileMessage().accountKeys.map(String),i=keys.indexOf(BUYER_ATA);
 const swap=tx.instructions.filter(x=>x.programId.toBase58()===DBC);
 check(swap.length===1&&swap[0].data.toString('hex')==='f8c69e91e17587c880b2e60e000000003da74e61e5cf0100'&&swap[0].keys.some(x=>x.pubkey.toBase58()===SCOPE.dbcPool)&&swap[0].keys.some(x=>x.pubkey.toBase58()===SCOPE.config),'buyer swap scope');
 const before=r.meta.preTokenBalances.filter(x=>x.accountIndex===i),after=r.meta.postTokenBalances.filter(x=>x.accountIndex===i);
 check(i>=0&&before.length===0&&after.length===1&&after[0].mint===SCOPE.mint&&after[0].owner===BUYER&&after[0].programId===TOKEN&&after[0].uiTokenAmount.decimals===6&&after[0].uiTokenAmount.amount===String(BUYER_ATOMIC),'buyer purchase delta');
 return true;
}
function accountMatches(a,owner,amount){return a?.owner.toBase58()===TOKEN&&!a.executable&&a.data.length===165&&new PublicKey(a.data.subarray(0,32)).toBase58()===SCOPE.mint&&new PublicKey(a.data.subarray(32,64)).toBase58()===owner&&a.data.readBigUInt64LE(64)===amount&&a.data[108]===1}
export function verifyHoldHistory(history,chainTime){check(Array.isArray(history)&&history.length===1&&history[0].signature===BUYER_SIG&&history[0].slot===BUYER_SLOT&&history[0].blockTime===BUYER_TIME&&history[0].err===null&&history[0].confirmationStatus==='finalized'&&Number.isSafeInteger(chainTime)&&chainTime-BUYER_TIME>=900,'uninterrupted 15-minute holding not established');return chainTime-BUYER_TIME}
export async function liveRewardReview(conn=new Connection('https://api.devnet.solana.com',{commitment:'finalized',disableRetryOnRateLimit:true})){
 check(await conn.getGenesisHash()===GENESIS,'wrong genesis');
 const claim=await finalizedSource(conn,CLAIM_SIGNATURE,CLAIM_SLOT,claimDraft,verifyClaimReceipt);
 const unwrap=await finalizedSource(conn,UNWRAP_SIGNATURE,UNWRAP_SLOT,unwrapDraft,verifyUnwrapReceipt);
 const swap=await finalizedSource(conn,BUYBACK_SIG,BUYBACK_SLOT,buybackDraft,verifyBuybackReceipt);
 const delivery=await finalizedSource(conn,AIRDROP_SIG,AIRDROP_SLOT,airdropDraft,verifyAirdropReceipt);
 check(claim.claimedWrappedLamports===6600000&&unwrap.rewardAllocationLamports===REWARD_BUDGET&&swap.rewardAllocationProtectedLamports===REWARD_BUDGET&&delivery.rewardAllocationProtectedLamports===REWARD_BUDGET&&delivery.airdropRemainingLamports===20000&&PAYOUT+5000===REWARD_BUDGET,'reward allocation');
 const buyer=await conn.getTransaction(BUYER_SIG,{commitment:'finalized',maxSupportedTransactionVersion:0});verifyBuyerReceipt(buyer);
 const [holder,base,recipient,wrapped]=await conn.getMultipleAccountsInfo([BUYER_ATA,BASE,RECIPIENT_ATA,WRAPPED].map(x=>new PublicKey(x)),'finalized');
 check(accountMatches(holder,BUYER,BUYER_ATOMIC)&&accountMatches(base,SCOPE.execution,BOUGHT-AIRDROP_ATOMIC)&&accountMatches(recipient,RECIPIENT,AIRDROP_ATOMIC)&&wrapped===null,'live holder or inventory scope');
 const [history,slot,balance]=await Promise.all([conn.getSignaturesForAddress(new PublicKey(BUYER_ATA),{limit:2},'finalized'),conn.getSlot('finalized'),conn.getBalance(new PublicKey(SCOPE.execution),'finalized')]);
 const age=verifyHoldHistory(history,await conn.getBlockTime(slot));
 check(Number.isSafeInteger(balance)&&balance>=10000000+REWARD_BUDGET+20000,'reward funding');
 return {status:'reward-scope-verified',eligibleBuyer:BUYER,holdSeconds:age,purchaseLamports:250000000,rewardBudgetLamports:REWARD_BUDGET,payoutLamports:PAYOUT};
}
export function verifyRewardReceipt(meta,tx,fee){
 const keys=tx.compileMessage().accountKeys.map(String);
 check(keys.length===3&&keys[0]===SCOPE.execution&&keys[1]===BUYER&&tx.serializeMessage().equals(rewardDraft(tx.recentBlockhash).tx.serializeMessage()),'reward intent');
 check(meta.err===null&&meta.fee===fee&&fee===5000&&meta.preBalances.length===3&&meta.postBalances.length===3&&meta.preBalances.every(Number.isSafeInteger)&&meta.postBalances.every(Number.isSafeInteger),'reward receipt');
 check(meta.postBalances[0]-meta.preBalances[0]===-REWARD_BUDGET&&meta.postBalances[1]-meta.preBalances[1]===PAYOUT&&meta.postBalances[2]===meta.preBalances[2]&&meta.preTokenBalances.length===0&&meta.postTokenBalances.length===0&&meta.innerInstructions.length===0,'reward movement');
 return {airdropSignature:AIRDROP_SIG,sourcePurchaseSignature:BUYER_SIG,recipient:BUYER,paidLamports:PAYOUT,networkFeeLamports:fee,rewardRemainingLamports:0,airdropRemainingLamports:20000,productionSpendableLamports:0};
}
