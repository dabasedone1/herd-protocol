// Fixed funded rehearsal scope. No generic external transaction or mainnet path.
import {Connection,PublicKey,Transaction} from '@solana/web3.js';
import {DynamicBondingCurveClient,DYNAMIC_BONDING_CURVE_PROGRAM_ID} from '@meteora-ag/dynamic-bonding-curve-sdk';
import {draftScopedIntent} from './scoped-intent.mjs';
import {expectedDualPolicy} from './dual-proof.mjs';
export const SCOPE=Object.freeze({network:'devnet',execution:'FdAch9AJ35ZkJ1EWRJxiwT5rJ6BpXSV6gp1HFLMeCneQ',treasury:'Hr2TuCPNbzf7YUYXLoBwY2t1R6mVz1P7jtVVaLxL5JW9',mint:'5z9sLQn77dKb9rcHXNBAMLBQoXGkfsxskjrg8Jv3822j',config:'APLvVFtamP6MBK3fkL7v5x56L81u3YvqNPJFpZVwGk9q',dbcPool:'BU35kGNR7oU9pWYpaHVprVHnqerWpm6vBxsfu9eTcMjY'});
export const USERS=Object.freeze(['1a297b6f-bd15-44b1-86cb-f0ab71ce5061','97ae736c-9492-40ee-aecf-ad3a7c143206']);
export const ORG='311a24fb-8008-43f3-9180-65f632bdb6d6',AMOUNT=6600000,WRAPPED='F6zfbmAPeaYo5Wy4ASWUnY1NShn2HtHvV9ciy2YTkaS5',BASE='FtnaD2HnW9vQ1ivGZgYNayfN4AVfj7GURFh2idTZx6BW',VAULT='3UJxaZv4ngsRVD9WG14ZgbeU3DSpVU38Bc58ua1XeFup';
const TOKEN='TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA',WSOL='So11111111111111111111111111111111111111112';
export const GENESIS='EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG';
const check=(ok,msg)=>{if(!ok)throw Error(msg)};
export function claimDraft(hash){
 const d=draftScopedIntent({scope:SCOPE,route:'dbc-claim',params:{maxQuoteLamports:String(AMOUNT)},blockhash:hash,quotedFeeLamports:'5000',maxFeeLamports:'10000',maxDebitLamports:'10000',maxTokenDebitAtomic:'0',approvalUsers:USERS,transactionsEnabled:false});
 return {...d,tx:Transaction.from(Buffer.from(d.unsignedTransactionHex,'hex')),unsignedTransaction:d.unsignedTransactionHex,a:USERS[0],r:USERS[1],s:SCOPE.execution,t:SCOPE.treasury,org:ORG};
}
export function exactClaimPolicyInventory(policies){
 const rules=[expectedDualPolicy(USERS[0],USERS[1],SCOPE.execution,SCOPE.treasury),claimDraft('3SKz163Ga1KtDQ1b5xzbQREH72KSHYEsUPpmsVWjDGN6').policy];
 return Array.isArray(policies)&&policies.length===rules.length&&rules.every(rule=>policies.filter(p=>!p.time&&Object.entries(rule).every(([k,v])=>p[k]===v)).length===1);
}
export async function liveClaimReview(conn=new Connection('https://api.devnet.solana.com',{commitment:'finalized',disableRetryOnRateLimit:true})){
 check(await conn.getGenesisHash()===GENESIS,'wrong genesis');
 const sdk=new DynamicBondingCurveClient(conn,'finalized');
 const keys=[SCOPE.config,SCOPE.dbcPool,WRAPPED,BASE].map(x=>new PublicKey(x));
 const [ca,pa,wa,ba]=await conn.getMultipleAccountsInfo(keys,'finalized');
 check(ca?.owner.equals(DYNAMIC_BONDING_CURVE_PROGRAM_ID)&&pa?.owner.equals(DYNAMIC_BONDING_CURVE_PROGRAM_ID)&&!ca.executable&&!pa.executable,'pool owner');
 const c=sdk.program.coder.accounts.decode('poolConfig',ca.data),raw=sdk.program.coder.accounts.decode('virtualPool',pa.data),p=raw.poolState??raw;
 check(c.feeClaimer.toBase58()===SCOPE.execution&&c.quoteMint.toBase58()===WSOL&&p.config.toBase58()===SCOPE.config&&p.baseMint.toBase58()===SCOPE.mint&&p.quoteVault.toBase58()===VAULT&&p.isMigrated===0&&c.creatorTradingFeePercentage===0&&c.quoteTokenFlag===0&&c.partnerPermanentLockedLiquidityPercentage===100&&c.collectFeeMode===0&&c.poolFees.baseFee.cliffFeeNumerator.toString()==='33000000'&&c.poolFees.dynamicFee.initialized===0,'scope or fee configuration');
 check(p.partnerQuoteFee.toString()===String(AMOUNT)&&p.partnerBaseFee.toString()==='0','fee amount');
 for(const [a,mint] of [[wa,WSOL],[ba,SCOPE.mint]])check(a?.owner.toBase58()===TOKEN&&a.data.length===165&&new PublicKey(a.data.subarray(0,32)).toBase58()===mint&&new PublicKey(a.data.subarray(32,64)).toBase58()===SCOPE.execution&&a.data.readBigUInt64LE(64)===0n&&a.data[108]===1,'token account');
 return {status:'claim-scope-verified',claimLamports:AMOUNT,wrappedRentLamports:wa.lamports};
}
export function verifyClaimReceipt(meta,tx,fee){
 const keys=tx.compileMessage().accountKeys.map(String),index=x=>keys.indexOf(x),delta=x=>meta.postBalances[index(x)]-meta.preBalances[index(x)];
 check(meta.err===null&&meta.fee===fee&&meta.preBalances.length===keys.length&&meta.postBalances.length===keys.length&&meta.preBalances.every(Number.isSafeInteger)&&meta.postBalances.every(Number.isSafeInteger),'bad receipt');
 for(const k of keys)check(delta(k)===(k===SCOPE.execution?-fee:k===WRAPPED?AMOUNT:k===VAULT?-AMOUNT:0),'native movement');
 const bal=(rows,account,mint)=>{const matches=rows.filter(x=>x.accountIndex===index(account)&&x.mint===mint&&x.programId===TOKEN);check(matches.length===1,'token movement account');return matches[0]};
 const pre=bal(meta.preTokenBalances,WRAPPED,WSOL),post=bal(meta.postTokenBalances,WRAPPED,WSOL),v1=bal(meta.preTokenBalances,VAULT,WSOL),v2=bal(meta.postTokenBalances,VAULT,WSOL);
 check(pre.owner===SCOPE.execution&&post.owner===SCOPE.execution&&pre.uiTokenAmount.amount==='0'&&post.uiTokenAmount.amount===String(AMOUNT)&&BigInt(v1.uiTokenAmount.amount)-BigInt(v2.uiTokenAmount.amount)===BigInt(AMOUNT),'wrapped claim delta');
 check(meta.preTokenBalances.length===4&&meta.postTokenBalances.length===4,'token count');
 for(const x of meta.preTokenBalances)if(x.accountIndex!==index(WRAPPED)&&x.accountIndex!==index(VAULT)){
  const y=meta.postTokenBalances.find(a=>a.accountIndex===x.accountIndex);check(x.mint===SCOPE.mint&&y?.mint===x.mint&&y.owner===x.owner&&y.uiTokenAmount.amount===x.uiTokenAmount.amount,'base movement');
 }
 return {claimedWrappedLamports:AMOUNT,feeLamports:fee,spendableNativeLamports:0};
}
