// Consolidated read-only funded devnet audit; not a production accounting ledger.
import {Connection,PublicKey} from '@solana/web3.js';
import {pathToFileURL} from 'node:url';
import {claimDraft,verifyClaimReceipt,GENESIS,BASE,WRAPPED,SCOPE} from './claim-route-scope.mjs';
import {unwrapDraft,verifyUnwrapReceipt,CLAIM_SIGNATURE,CLAIM_SLOT} from './unwrap-route-scope.mjs';
import {buybackDraft,verifyBuybackReceipt,finalizedSource,UNWRAP_SIGNATURE,UNWRAP_SLOT} from './buyback-route-scope.mjs';
import {airdropDraft,verifyAirdropReceipt,BUYBACK_SIG,BUYBACK_SLOT,RECIPIENT_ATA} from './airdrop-route-scope.mjs';
import {rewardDraft,verifyRewardReceipt,AIRDROP_SIG,AIRDROP_SLOT} from './reward-route-scope.mjs';
export const REWARD_SIG='uz6v1enYFSED8zGdwRkuRiW8XmBnZPrVGjdmmeBjpGo93y3SA3pj9w6DLkVtGYGoaGhi1UfbLVnQcsqjWKa3VYk',REWARD_SLOT=535297712;
const check=(x,m)=>{if(!x)throw Error(m)};
const nat=x=>Number.isSafeInteger(x)&&x>=0;
export function reconcileFundedCampaign({claim,unwrap,buyback,airdrop,reward}){
 const a=unwrap.airdropAllocationLamports,r=unwrap.rewardAllocationLamports,principal=unwrap.feeAllocationLamports;
 check([a,r,principal,claim.claimedWrappedLamports,unwrap.claimAndUnwrapFeesLamports,buyback.buybackInputLamports,buyback.networkFeeLamports,airdrop.ataRentLamports,airdrop.networkFeeLamports,reward.paidLamports,reward.networkFeeLamports].every(nat),'noninteger receipt amount');
 check(principal===claim.claimedWrappedLamports&&principal===unwrap.unwrappedNativeLamports&&a===Number(BigInt(principal)*120n/264n)&&r===principal-a,'allocation mismatch');
 const airSpent=buyback.buybackInputLamports+buyback.networkFeeLamports+airdrop.ataRentLamports+airdrop.networkFeeLamports,rewardSpent=reward.paidLamports+reward.networkFeeLamports;
 check(airSpent<=a&&rewardSpent<=r&&buyback.airdropRemainingLamports===a-buyback.buybackInputLamports-buyback.networkFeeLamports&&buyback.deliveryReserveLamports===airdrop.ataRentLamports+airdrop.networkFeeLamports&&buyback.rewardAllocationProtectedLamports===r&&airdrop.rewardAllocationProtectedLamports===r&&airdrop.airdropRemainingLamports===a-airSpent&&reward.airdropRemainingLamports===a-airSpent&&reward.rewardRemainingLamports===r-rewardSpent,'budget mismatch');
 check(airdrop.deliveredTokenAtomic==='10000000'&&BigInt(buyback.boughtTokenAtomic)===BigInt(airdrop.deliveredTokenAtomic)+BigInt(airdrop.inventoryRemainingAtomic),'inventory mismatch');
 return {status:'funded-devnet-campaign-reconciled',netFeeLamports:principal,airdropAllocationLamports:a,rewardAllocationLamports:r,buybackInputLamports:buyback.buybackInputLamports,deliveryRentLamports:airdrop.ataRentLamports,buybackNetworkFeeLamports:buyback.networkFeeLamports,deliveryNetworkFeeLamports:airdrop.networkFeeLamports,buybackAndDeliveryNetworkFeesLamports:buyback.networkFeeLamports+airdrop.networkFeeLamports,rewardPaidLamports:reward.paidLamports,rewardNetworkFeeLamports:reward.networkFeeLamports,airdropUncommittedLamports:a-airSpent,rewardUncommittedLamports:r-rewardSpent,separatelyFundedClaimAndUnwrapFeesLamports:unwrap.claimAndUnwrapFeesLamports,tokensBoughtAtomic:buyback.boughtTokenAtomic,deliveredTokenAtomic:airdrop.deliveredTokenAtomic,inventoryRemainingAtomic:airdrop.inventoryRemainingAtomic,mainnetReady:false,productionSpendableLamports:0,transactionsSent:0};
}
export async function auditFundedCampaign(conn=new Connection('https://api.devnet.solana.com',{commitment:'finalized',disableRetryOnRateLimit:true})){
 check(await conn.getGenesisHash()===GENESIS,'wrong genesis');
 const claim=await finalizedSource(conn,CLAIM_SIGNATURE,CLAIM_SLOT,claimDraft,verifyClaimReceipt);
 const unwrap=await finalizedSource(conn,UNWRAP_SIGNATURE,UNWRAP_SLOT,unwrapDraft,verifyUnwrapReceipt);
 const buyback=await finalizedSource(conn,BUYBACK_SIG,BUYBACK_SLOT,buybackDraft,verifyBuybackReceipt);
 const airdrop=await finalizedSource(conn,AIRDROP_SIG,AIRDROP_SLOT,airdropDraft,verifyAirdropReceipt);
 const reward=await finalizedSource(conn,REWARD_SIG,REWARD_SLOT,rewardDraft,verifyRewardReceipt);
 const result=reconcileFundedCampaign({claim,unwrap,buyback,airdrop,reward});
 const [b,d,w,native]=await Promise.all([conn.getTokenAccountBalance(new PublicKey(BASE),'finalized'),conn.getTokenAccountBalance(new PublicKey(RECIPIENT_ATA),'finalized'),conn.getAccountInfo(new PublicKey(WRAPPED),'finalized'),conn.getBalance(new PublicKey(SCOPE.execution),'finalized')]);
 check(b.value.amount===result.inventoryRemainingAtomic&&d.value.amount===result.deliveredTokenAtomic&&w===null&&nat(native),'live balance mismatch');
 return {...result,finalizedReceipts:5,executionNativeLamports:native,recipientBalanceAtomic:d.value.amount,wrappedClosed:true,network:'devnet'};
}
if(process.argv[1]&&pathToFileURL(process.argv[1]).href===import.meta.url)try{console.log(JSON.stringify(await auditFundedCampaign()))}catch{console.error('Funded campaign audit blocked; no transaction sent');process.exitCode=1}
