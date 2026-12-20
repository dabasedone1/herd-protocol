// Read-only bounded DBC fee receipt admission. Devnet scope only; no transaction
// construction for submission, signing, credentials, broadcast or mainnet spending.
import {Connection,PublicKey,Transaction} from '@solana/web3.js';
import {DynamicBondingCurveClient,DYNAMIC_BONDING_CURVE_PROGRAM_ID,deriveDbcPoolAuthority,deriveDbcEventAuthority,deriveDbcTokenVaultAddress} from '@meteora-ag/dynamic-bonding-curve-sdk';
import bs58 from 'bs58';
import {draftScopedIntent} from './scoped-intent.mjs';
import {SCOPE,USERS,GENESIS,WRAPPED,BASE,VAULT,AMOUNT} from './claim-route-scope.mjs';
import {CLAIM_SIGNATURE,CLAIM_SLOT} from './unwrap-route-scope.mjs';
import {UNWRAP_SIGNATURE} from './buyback-route-scope.mjs';
const TOKEN='TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA',WSOL='So11111111111111111111111111111111111111112';
const AUTH=String(deriveDbcPoolAuthority()),EVENT=String(deriveDbcEventAuthority()),BASE_VAULT=String(deriveDbcTokenVaultAddress(new PublicKey(SCOPE.dbcPool),new PublicKey(SCOPE.mint)));
const PROGRAM=String(DYNAMIC_BONDING_CURVE_PROGRAM_ID);
const check=(x,m)=>{if(!x)throw Error(m)};
const nat=x=>Number.isSafeInteger(x)&&x>=0;
const atomic=x=>{check(typeof x==='string'&&/^(0|[1-9][0-9]{0,19})$/.test(x)&&BigInt(x)<2n**64n,'invalid token amount');return BigInt(x)};
const sig=x=>typeof x==='string'&&/^[1-9A-HJ-NP-Za-km-z]{64,88}$/.test(x)&&bs58.decode(x).length===64;
const signatureOf=r=>r.transaction.signatures[0];
const cap=100000n; // Guard network transaction fee, NOT a daily spend cap.
function envelope(r,h){
 check(r?.version==='legacy'&&r.slot===h.slot&&r.meta?.err===null&&nat(r.blockTime)&&r.transaction.signatures?.length===1&&signatureOf(r)===h.signature,'receipt provenance');
 const tx=Transaction.populate(r.transaction.message,r.transaction.signatures);
 check(tx.verifySignatures()&&bs58.encode(tx.signature)===h.signature,'signature mismatch');
 const keys=tx.compileMessage().accountKeys.map(String),m=r.meta;
 check(keys[0]===SCOPE.execution&&m.preBalances?.length===keys.length&&m.postBalances?.length===keys.length&&m.preBalances.every(nat)&&m.postBalances.every(nat)&&nat(m.fee)&&m.fee>0&&BigInt(m.fee)<=cap&&Array.isArray(m.preTokenBalances)&&Array.isArray(m.postTokenBalances)&&Array.isArray(m.innerInstructions),'invalid receipt metadata');
 const index=k=>{const i=keys.indexOf(k);check(i>=0,'missing account');return i};
 const delta=k=>BigInt(m.postBalances[index(k)])-BigInt(m.preBalances[index(k)]);
 const balance=(rows,k,mint,owner,decimals)=>{
  const matches=rows.filter(x=>x.accountIndex===index(k));
  check(matches.length===1&&matches[0].mint===mint&&matches[0].owner===owner&&matches[0].programId===TOKEN&&matches[0].uiTokenAmount?.decimals===decimals,'unexpected token balance');return atomic(matches[0].uiTokenAmount.amount);
 };
 return {tx,keys,m,index,delta,balance};
}
function draftMatches(c,route,params){
 const d=draftScopedIntent({scope:SCOPE,route,params,blockhash:c.tx.recentBlockhash,quotedFeeLamports:String(c.m.fee),maxFeeLamports:String(cap),maxDebitLamports:String(cap),maxTokenDebitAtomic:'0',approvalUsers:USERS,transactionsEnabled:false});
 const expected=Transaction.from(Buffer.from(d.unsignedTransactionHex,'hex'));
 check(c.tx.serializeMessage().equals(expected.serializeMessage()),'wrong signed instruction scope');
}
function classify(r){
 if(r?.version!=='legacy'||r.meta?.err!==null)return 'other';
 const msg=r.transaction.message;
 if(msg.accountKeys[0]?.toBase58()!==SCOPE.execution||msg.instructions.length!==1)return 'other';
 const ix=msg.instructions[0],program=String(msg.accountKeys[ix.programIdIndex]),data=Buffer.from(bs58.decode(ix.data));
 if(program===PROGRAM&&data.length===24&&data.subarray(0,8).toString('hex')==='08ec5931987db151'&&ix.accounts.some(i=>String(msg.accountKeys[i])===SCOPE.dbcPool))return 'claim';
 if(program===TOKEN&&data.toString('hex')==='09'&&String(msg.accountKeys[ix.accounts[0]])===WRAPPED)return 'unwrap';
 return 'other';
}
export function verifyLiveFeePair(claim,unwrap,ch,uh){
 check(ch.err===null&&uh.err===null&&ch.confirmationStatus==='finalized'&&uh.confirmationStatus==='finalized'&&ch.signature!==uh.signature&&ch.slot<uh.slot&&claim.blockTime<=unwrap.blockTime,'receipt order/finality');
 const c=envelope(claim,ch),u=envelope(unwrap,uh),data=c.tx.instructions[0]?.data;
 check(classify(claim)==='claim'&&classify(unwrap)==='unwrap'&&data.readBigUInt64LE(8)===0n,'unexpected route');
 const limit=data.readBigUInt64LE(16);check(limit>0n,'invalid on-chain amount cap');
 draftMatches(c,'dbc-claim',{maxQuoteLamports:String(limit)});draftMatches(u,'unwrap',{});
 check(BigInt(c.m.fee)+BigInt(u.m.fee)<=cap,'claim plus unwrap fee exceeds safety bound');
 const before=c.balance(c.m.preTokenBalances,WRAPPED,WSOL,SCOPE.execution,9),actual=c.balance(c.m.postTokenBalances,WRAPPED,WSOL,SCOPE.execution,9);
 check(before===0n&&actual>0n&&actual<=limit&&c.balance(c.m.preTokenBalances,VAULT,WSOL,AUTH,9)-c.balance(c.m.postTokenBalances,VAULT,WSOL,AUTH,9)===actual,'claim amount mismatch');
 check(c.m.preTokenBalances.length===4&&c.m.postTokenBalances.length===4,'unexpected token balance count');
 for(const [k,holder] of [[BASE,SCOPE.execution],[BASE_VAULT,AUTH]])check(c.balance(c.m.preTokenBalances,k,SCOPE.mint,holder,6)===c.balance(c.m.postTokenBalances,k,SCOPE.mint,holder,6),'unexpected base movement');
 for(const k of c.keys)check(c.delta(k)===(k===SCOPE.execution?-BigInt(c.m.fee):k===VAULT?-actual:k===WRAPPED?actual:0n),'unexpected claim native delta');
 const rent=BigInt(c.m.preBalances[c.index(WRAPPED)]);
 check(rent>0n&&BigInt(c.m.postBalances[c.index(WRAPPED)])===rent+actual,'wrapped balance mismatch');
 const groups=c.m.innerInstructions;check(groups.length===1&&groups[0].index===0&&groups[0].instructions?.length===2,'unexpected claim CPI');
 const [tr,event]=groups[0].instructions,td=Buffer.from(bs58.decode(tr.data)),ed=Buffer.from(bs58.decode(event.data));
 check(c.keys[tr.programIdIndex]===TOKEN&&tr.accounts.map(i=>c.keys[i]).join() === [VAULT,WSOL,WRAPPED,AUTH].join()&&td.length===10&&td[0]===12&&td[9]===9&&td.readBigUInt64LE(1)===actual,'wrong claim transfer CPI');
 check(c.keys[event.programIdIndex]===PROGRAM&&event.accounts.map(i=>c.keys[i]).join()===EVENT&&ed.length===64&&ed.subarray(0,16).toString('hex')==='e445a52e51cb9a1d1a5375f05cca70fe','wrong event CPI');
 check(u.keys.length===3&&u.m.preTokenBalances.length===1&&u.m.postTokenBalances.length===0&&u.m.innerInstructions.length===0&&u.balance(u.m.preTokenBalances,WRAPPED,WSOL,SCOPE.execution,9)===actual,'unwrap token mismatch');
 check(BigInt(u.m.preBalances[u.index(WRAPPED)])===rent+actual&&u.m.postBalances[u.index(WRAPPED)]===0&&u.delta(SCOPE.execution)===rent+actual-BigInt(u.m.fee)&&u.delta(TOKEN)===0n,'unwrap native mismatch');
 return {claim:ch.signature,unwrap:uh.signature,claimSlot:ch.slot,unwrapSlot:uh.slot,net:String(actual),externalFees:String(BigInt(c.m.fee)+BigInt(u.m.fee)),excludedRentLamports:String(rent)};
}
async function verifyScope(conn){
 check(await conn.getGenesisHash()===GENESIS,'wrong network');
 const [ca,pa]=await conn.getMultipleAccountsInfo([new PublicKey(SCOPE.config),new PublicKey(SCOPE.dbcPool)],'finalized');
 check(ca?.owner.equals(DYNAMIC_BONDING_CURVE_PROGRAM_ID)&&pa?.owner.equals(DYNAMIC_BONDING_CURVE_PROGRAM_ID)&&!ca.executable&&!pa.executable,'wrong account owner');
 const sdk=new DynamicBondingCurveClient(conn,'finalized'),c=sdk.program.coder.accounts.decode('poolConfig',ca.data),raw=sdk.program.coder.accounts.decode('virtualPool',pa.data),p=raw.poolState??raw;
 const b=c.poolFees.baseFee;
 check(String(c.feeClaimer)===SCOPE.execution&&String(c.quoteMint)===WSOL&&String(p.config)===SCOPE.config&&String(p.baseMint)===SCOPE.mint&&String(p.quoteVault)===VAULT&&String(p.baseVault)===BASE_VAULT&&p.isMigrated===0&&c.creatorTradingFeePercentage===0&&c.quoteTokenFlag===0&&c.partnerPermanentLockedLiquidityPercentage===100&&c.collectFeeMode===0&&String(b.cliffFeeNumerator)==='33000000'&&b.baseFeeMode===0&&String(b.firstFactor)==='0'&&String(b.secondFactor)==='0'&&String(b.thirdFactor)==='0'&&c.poolFees.dynamicFee.initialized===0,'fee authority or configuration mismatch');
}
// Fully bounded window since the known devnet campaign anchor. If history
// exceeds the cap, don't silently skip receipts; pagination must be added.
export async function scanLiveFeeReceipts(conn=new Connection('https://api.devnet.solana.com',{commitment:'finalized',disableRetryOnRateLimit:true})){
 await verifyScope(conn);
 const h=await conn.getSignaturesForAddress(new PublicKey(WRAPPED),{limit:40},'finalized');
 check(Array.isArray(h)&&h.length<=40&&h.every((r,i)=>sig(r.signature)&&nat(r.slot)&&r.confirmationStatus==='finalized'&&(i===0||r.slot<=h[i-1].slot))&&new Set(h.map(r=>r.signature)).size===h.length,'invalid history window');
 const anchor=h.findIndex(r=>r.signature===CLAIM_SIGNATURE&&r.slot===CLAIM_SLOT);
 check(anchor>=0&&anchor<20,'anchor not covered; pagination required');
 const window=h.slice(0,anchor+1).reverse();
 check(window.every((r,i)=>i===0||r.slot>window[i-1].slot),'ambiguous same-slot ordering');
 const pairs=[];let pending=null,unpaired=0;
 for(const row of window){
  const r=await conn.getTransaction(row.signature,{commitment:'finalized',maxSupportedTransactionVersion:0});
  check(r?.slot===row.slot&&r.transaction.signatures[0]===row.signature&&JSON.stringify(r.meta?.err)===JSON.stringify(row.err),'missing or changed history receipt');
  const kind=classify(r);
  if(kind==='claim'){if(pending)unpaired++;pending={r,row};continue}
  if(kind==='unwrap'&&pending){pairs.push(verifyLiveFeePair(pending.r,r,pending.row,row));pending=null;continue}
  if(pending){pending=null;unpaired++;}
 }
 if(pending)unpaired++;
 check(pairs.length>0&&pairs[0].claim===CLAIM_SIGNATURE&&pairs[0].unwrap===UNWRAP_SIGNATURE&&pairs[0].net===String(AMOUNT)&&pairs[0].externalFees==='10000','historical baseline mismatch');
 const statuses=await conn.getSignatureStatuses(pairs.flatMap(p=>[p.claim,p.unwrap]),{searchTransactionHistory:true});
 const expected=pairs.flatMap(p=>[p.claimSlot,p.unwrapSlot]);
 check(statuses?.value?.length===expected.length&&statuses.value.every((s,i)=>s?.confirmationStatus==='finalized'&&s.err===null&&s.slot===expected[i]),'finalized status check failed');
 return {pairs,scannedReceipts:window.length,unpairedClaims:unpaired,scopeEntitlementCurrentVerified:true,independentProviderVerified:false};
}
export function liveFeeEvents(report){
 // The historical pair has ALREADY been credited; same ID and exact body
 // make its re-observation idempotent rather than creating a second credit.
 return report.pairs.map(p=>({id:p.claim===CLAIM_SIGNATURE?'historical-fees':'live-fee:'+p.claim,kind:'credit',data:{net:p.net,externalFees:p.externalFees,claim:p.claim,unwrap:p.unwrap}}));
}
