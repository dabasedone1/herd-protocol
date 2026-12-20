// Read-only scoped devnet holder and repeat-airdrop checks; not a payout oracle.
// Unknown activity, truncated history, and ambiguous account state fail closed.
import {Connection,PublicKey,Transaction} from '@solana/web3.js';
import {deriveDbcPoolAuthority,deriveDbcTokenVaultAddress,DYNAMIC_BONDING_CURVE_PROGRAM_ID} from '@meteora-ag/dynamic-bonding-curve-sdk';
import bs58 from 'bs58';
import {readFinalizedHistory,verifyHistoryHead,MAX_HISTORY_ROWS} from './finalized-history.mjs';
import {SCOPE,GENESIS} from './claim-route-scope.mjs';
import {RECIPIENT,RECIPIENT_ATA} from './airdrop-route-scope.mjs';
import {BUYER,BUYER_ATA,AIRDROP_SIG,AIRDROP_SLOT} from './reward-route-scope.mjs';
const TOKEN='TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA',ATA='ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL',WSOL='So11111111111111111111111111111111111111112';
const DBC=String(DYNAMIC_BONDING_CURVE_PROGRAM_ID),AUTH=String(deriveDbcPoolAuthority());
const pk=x=>new PublicKey(x);
const tokenAta=(wallet,mint)=>String(PublicKey.findProgramAddressSync([pk(wallet).toBuffer(),pk(TOKEN).toBuffer(),pk(mint).toBuffer()],pk(ATA))[0]);
const baseVault=String(deriveDbcTokenVaultAddress(pk(SCOPE.dbcPool),pk(SCOPE.mint))),quoteVault=String(deriveDbcTokenVaultAddress(pk(SCOPE.dbcPool),pk(WSOL)));
const check=(x,m)=>{if(!x)throw Error(m)},nat=x=>Number.isSafeInteger(x)&&x>=0;
const amount=x=>{check(typeof x==='string'&&/^(0|[1-9][0-9]{0,19})$/.test(x)&&BigInt(x)<2n**64n,'invalid atomic amount');return BigInt(x)};
const RANKS=[[900,100],[1800,125],[3600,150],[7200,175],[14400,200],[28800,250],[57600,300],[86400,400]];
export function reconcileHolderLots({events,currentAtomic,chainTime,completeHistoryVerified,excluded=false}){
 check(completeHistoryVerified===true&&nat(chainTime)&&Array.isArray(events)&&events.length<=MAX_HISTORY_ROWS,'incomplete holder history');
 let balance=0n,lastSlot=-1,lastTime=-1,everReceived=false,everDelivered=false;
 const lots=[],seen=new Set();
 for(const e of events){
  check(typeof e.signature==='string'&&e.signature.length>0&&!seen.has(e.signature)&&nat(e.slot)&&e.slot>lastSlot&&nat(e.time)&&e.time>=lastTime&&e.time<=chainTime&&['buy','nonpurchase-credit','outflow','nochange','airdrop'].includes(e.kind),'invalid or ambiguous holder event');
  seen.add(e.signature);lastSlot=e.slot;lastTime=e.time;
  const pre=amount(e.before),post=amount(e.after);
  check(pre===balance,'missing balance history');balance=post;
  if(post>pre){
   check(['buy','nonpurchase-credit','airdrop'].includes(e.kind),'credit kind mismatch');
   everReceived=true;if(e.kind==='airdrop')everDelivered=true;
   if(e.kind==='buy')lots.push({time:e.time,amount:post-pre});
  }else if(post<pre){
   check(e.kind==='outflow','debit kind mismatch');
   // Conservatively consume bought lots first, even where unweighted tokens
   // exist; gifting or selling can never preserve extra reward weight.
   let left=pre-post;for(const lot of lots){const take=left<lot.amount?left:lot.amount;lot.amount-=take;left-=take;if(left===0n)break;}
  }else check(e.kind==='nochange','zero change kind mismatch');
 }
 check(balance===amount(currentAtomic),'current holdings differ from finalized history');
 let bought=0n,mature=0n,weight=0n;
 for(const l of lots){bought+=l.amount;const rank=RANKS.filter(r=>chainTime-l.time>=r[0]).at(-1);if(rank){mature+=l.amount;weight+=l.amount*BigInt(rank[1])}}
 check(bought<=balance&&mature<=bought,'lot inventory mismatch');
 return {currentAtomic:String(balance),retainedPurchasedAtomic:String(bought),maturePurchasedAtomic:String(mature),weightHundredths:String(excluded?0n:weight),everReceived,everDelivered,holderRewardCandidate:!excluded&&weight>0n,repeatAirdropExcluded:excluded||everReceived||everDelivered||balance>0n,mainnetEligible:false,signingAuthorized:false,transactionsSent:0};
}
function tokenBalance(rows,index,mint,owner,decimals,allowMissing=false){
 const found=rows.filter(x=>x.accountIndex===index);
 if(!found.length&&allowMissing)return null;
 check(found.length===1&&found[0].mint===mint&&found[0].owner===owner&&found[0].programId===TOKEN&&found[0].uiTokenAmount?.decimals===decimals,'invalid token account metadata');
 return amount(found[0].uiTokenAmount.amount);
}
export function classifyHolderReceipt(r,h,wallet,account){
 check(r?.version==='legacy'&&r.slot===h.slot&&r.blockTime===h.blockTime&&nat(r.blockTime)&&h.err===null&&h.confirmationStatus==='finalized'&&r.meta?.err===null&&r.transaction.signatures?.length>=1&&r.transaction.signatures[0]===h.signature,'unverified holder transaction');
 const tx=Transaction.populate(r.transaction.message,r.transaction.signatures);
 check(tx.verifySignatures()&&bs58.encode(tx.signature)===h.signature,'invalid holder signature');
 const keys=tx.compileMessage().accountKeys.map(String),m=r.meta,index=k=>keys.indexOf(k),i=index(account);
 check(i>=0&&m.preBalances?.length===keys.length&&m.postBalances?.length===keys.length&&m.preBalances.every(nat)&&m.postBalances.every(nat)&&Array.isArray(m.preTokenBalances)&&Array.isArray(m.postTokenBalances),'invalid holder metadata');
 const pre=tokenBalance(m.preTokenBalances,i,SCOPE.mint,wallet,6,true),post=tokenBalance(m.postTokenBalances,i,SCOPE.mint,wallet,6,true);
 check((pre!==null||m.preBalances[i]===0)&&(post!==null||m.postBalances[i]===0),'missing token evidence');
 const before=pre??0n,after=post??0n,delta=after-before;
 let kind=delta===0n?'nochange':delta<0n?'outflow':'nonpurchase-credit';
 if(delta>0n){
  const swaps=tx.instructions.filter(x=>String(x.programId)===DBC&&x.data.subarray(0,8).toString('hex')==='f8c69e91e17587c8');
  if(swaps.length){
   // Unknown swaps must not be silently labelled as credits. Only a verified
   // single DBC quote-to-base purchase with matching vault movement is accepted.
   check(swaps.length===1&&String(tx.feePayer)===wallet,'unverified swap buyer');
   const swap=swaps[0],a=swap.keys.map(k=>String(k.pubkey)),input=swap.data.readBigUInt64LE(8),minimum=swap.data.readBigUInt64LE(16),quoteAccount=tokenAta(wallet,WSOL);
   check(swap.data.length===24&&input>0n&&minimum>0n&&delta>=minimum&&a.slice(0,12).join() === [AUTH,SCOPE.config,SCOPE.dbcPool,quoteAccount,account,baseVault,quoteVault,SCOPE.mint,WSOL,wallet,TOKEN,TOKEN].join(),'unexpected purchase accounts');
   const diff=(k,mint,owner,decimals)=>tokenBalance(m.postTokenBalances,index(k),mint,owner,decimals)-tokenBalance(m.preTokenBalances,index(k),mint,owner,decimals);
   check(index(baseVault)>=0&&index(quoteVault)>=0&&diff(baseVault,SCOPE.mint,AUTH,6)===-delta&&diff(quoteVault,WSOL,AUTH,9)===input,'purchase vault movement mismatch');
   check(nat(m.fee)&&BigInt(m.preBalances[0])-BigInt(m.postBalances[0])>=input+BigInt(m.fee),'buyer native funding mismatch');
   kind='buy';
  }else if(String(tx.feePayer)===SCOPE.execution){
   const transfers=tx.instructions.filter(x=>String(x.programId)===TOKEN&&x.data.length===10&&x.data[0]===12&&x.data[9]===6&&x.keys.map(k=>String(k.pubkey)).join()===[tokenAta(SCOPE.execution,SCOPE.mint),SCOPE.mint,account,SCOPE.execution].join());
   if(transfers.length===1&&transfers[0].data.readBigUInt64LE(1)===delta)kind='airdrop';
  }
 }
 return {signature:h.signature,slot:h.slot,time:h.blockTime,before:String(before),after:String(after),kind};
}
function accountState(result,wallet,account){
 check(nat(result?.context?.slot)&&Array.isArray(result.value)&&result.value.length<=1,'multiple or unverified token accounts');
 if(!result.value.length)return {slot:result.context.slot,amount:'0'};
 const {pubkey,account:a}=result.value[0];
 check(String(pubkey)===account&&String(a.owner)===TOKEN&&!a.executable&&a.data.length===165&&String(new PublicKey(a.data.subarray(0,32)))===SCOPE.mint&&String(new PublicKey(a.data.subarray(32,64)))===wallet&&a.data[108]===1,'unexpected token account');
 return {slot:result.context.slot,amount:String(a.data.readBigUInt64LE(64))};
}
const historiesMatch=(a,b)=>JSON.stringify(a.map(x=>[x.signature,x.slot,x.blockTime,x.err,x.confirmationStatus]))===JSON.stringify(b.map(x=>[x.signature,x.slot,x.blockTime,x.err,x.confirmationStatus]));
export async function scanHolder(conn,wallet){
 check(pk(wallet).toBase58()===wallet&&![SCOPE.execution,SCOPE.treasury,SCOPE.mint,SCOPE.config,SCOPE.dbcPool].includes(wallet),'excluded holder');
 const account=tokenAta(wallet,SCOPE.mint);
 const state=accountState(await conn.getTokenAccountsByOwner(pk(wallet),{mint:pk(SCOPE.mint)},'finalized'),wallet,account);
 const history=await readFinalizedHistory(conn,pk(account),{maxSlot:state.slot});
 const rows=history.rows;check(rows.every(r=>r.err===null),'failed or ambiguous holder history');
 const events=[];
 for(const h of rows.slice().reverse())events.push(classifyHolderReceipt(await conn.getTransaction(h.signature,{commitment:'finalized',maxSupportedTransactionVersion:0}),h,wallet,account));
 const second=accountState(await conn.getTokenAccountsByOwner(pk(wallet),{mint:pk(SCOPE.mint)},'finalized'),wallet,account);
 await verifyHistoryHead(conn,pk(account),history.head);
 check(second.slot>=state.slot&&second.amount===state.amount,'holder history changed during review');
 const chainTime=await conn.getBlockTime(state.slot);
 const report=reconcileHolderLots({events,currentAtomic:state.amount,chainTime,completeHistoryVerified:true});
 return {...report,historyCount:events.length,historyPages:history.pages,observedSlot:state.slot,airdropReceiptSeen:events.some(e=>e.kind==='airdrop'&&e.signature===AIRDROP_SIG&&e.slot===AIRDROP_SLOT)};
}
export async function reviewDevnetRecipients(conn=new Connection('https://api.devnet.solana.com',{commitment:'finalized',disableRetryOnRateLimit:true})){
 const base={component:'herd-live-recipient-review',network:'devnet',mainnetReady:false,eligibleRecipients:0,transactionsSent:0};
 try{
  check(await conn.getGenesisHash()===GENESIS,'wrong genesis');
  check(tokenAta(BUYER,SCOPE.mint)===BUYER_ATA&&tokenAta(RECIPIENT,SCOPE.mint)===RECIPIENT_ATA,'wrong known ATA');
  const buyer=await scanHolder(conn,BUYER),recipient=await scanHolder(conn,RECIPIENT);
  check(buyer.holderRewardCandidate&&recipient.airdropReceiptSeen&&!recipient.holderRewardCandidate&&recipient.repeatAirdropExcluded,'funded eligibility comparison failed');
  return {...base,status:'funded-devnet-holder-review-verified',verifiedHolderCandidates:1,verifiedPriorAirdropExclusions:1,airdropOnlyRewardCandidates:0,holderHistoryReceipts:buyer.historyCount+recipient.historyCount,historyPages:buyer.historyPages+recipient.historyPages,buyerMaturePurchasedAtomic:buyer.maturePurchasedAtomic,buyerWeightHundredths:buyer.weightHundredths,airdropOnlyPurchasedAtomic:recipient.retainedPurchasedAtomic,independentProviderVerified:false};
 }catch(e){const safe=new Set(['wrong genesis','wrong known ATA','excluded holder','multiple or unverified token accounts','unexpected token account','truncated or ambiguous holder history','unverified holder transaction','invalid holder signature','invalid holder metadata','invalid token account metadata','missing token evidence','unverified swap buyer','unexpected purchase accounts','purchase vault movement mismatch','buyer native funding mismatch','holder history changed during review','missing balance history','current holdings differ from finalized history','funded eligibility comparison failed','incomplete holder history','invalid or ambiguous holder event']);return {...base,status:'recipient-review-blocked',reason:safe.has(e?.message)?e.message:'rpc or unsupported receipt'}}
}
