// Read-only evidence audit, not inventory available for use or complete history.
import {inspectFixedBundle,SIGNER_SCOPE} from './fixed-receipt-reconcile.mjs';
import {TESTNET} from '../analytics.mjs';
import {auditDropPacket} from './drop-receipt-evidence.mjs';
import {MANIFEST} from './export-known-devnet-receipts.mjs';
const TOKEN='TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA',DBC='dbcij3LWUppWqq96dh6gJWwBifmcGfLSB5D4DuSMaqN',AUTH='FhVo3mqL8PW5pH5U2CN4XE33DokiyZnUwuGpH2hmHLuM',SOL='So11111111111111111111111111111111111111112',ATA='ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL',CB='ComputeBudget111111111111111111111111111111';
const check=(ok,m)=>{if(!ok)throw Error(m)};
const amount=x=>{check(typeof x==='string'&&/^(0|[1-9][0-9]{0,19})$/.test(x),'Invalid atomic amount');const n=BigInt(x);check(n<=18446744073709551615n,'Atomic amount exceeds u64');return n};
const B58='123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';
function readSwapData(s){check(typeof s==='string'&&s.length<=40,'Invalid swap data');let n=0n;for(const c of s){const i=B58.indexOf(c);check(i>=0,'Invalid swap encoding');n=n*58n+BigInt(i)}const a=[];while(n){a.unshift(Number(n&255n));n>>=8n}for(const c of s){if(c!=='1')break;a.unshift(0)}const raw=Buffer.from(a);check(raw.length===25&&raw.subarray(0,8).equals(Buffer.from([65,75,63,76,235,91,91,136]))&&raw[24]===0,'Unsupported DBC swap instruction');return [raw.readBigUInt64LE(8),raw.readBigUInt64LE(16)]}
function parsed(t){
 const m=t?.meta,msg=t?.transaction?.message;
 check(m?.err===null&&Array.isArray(msg?.accountKeys)&&Array.isArray(msg.instructions)&&Array.isArray(m.innerInstructions)&&Number.isSafeInteger(t.slot)&&Number.isSafeInteger(t.blockTime),'Incomplete successful receipt');
 const names=msg.accountKeys.map(k=>k.pubkey);check(new Set(names).size===names.length,'Duplicate account key');
 function read(rows){check(Array.isArray(rows),'Missing token balances');const map=new Map();for(const r of rows){const k=names[r.accountIndex];check(k&&!map.has(k),'Invalid token balance account');map.set(k,{mint:r.mint,owner:r.owner,program:r.programId,amount:amount(r.uiTokenAmount?.amount),decimals:r.uiTokenAmount?.decimals})}return map}
 return {m,msg,names,pre:read(m.preTokenBalances),post:read(m.postTokenBalances)};
}
function bal(map,k,mint,owner,decimals,optional=false){
 const b=map.get(k);if(!b&&optional)return 0n;
 check(b&&b.mint===mint&&b.owner===owner&&b.program===TOKEN&&b.decimals===decimals,'Missing or mismatched token balance');return b.amount;
}
function transfer(ix,source,destination,authority,mint,decimals){
 const p=ix?.parsed,q=p?.info;check(ix?.programId===TOKEN&&p?.type==='transferChecked'&&q?.source===source&&q.destination===destination&&q.authority===authority&&q.mint===mint&&q.tokenAmount?.decimals===decimals,'Unexpected checked token transfer');
 const n=amount(q.tokenAmount.amount);check(n>0n,'Zero transfer');return n;
}
export function auditBuybackDropPair({network,buy,drop,scope}){
 check(network==='devnet'&&scope?.mint!==SOL&&typeof scope?.treasury==='string'&&scope.treasury!==scope.recipient,'Devnet fixed-pair evidence only');
 const b=parsed(buy),d=parsed(drop);
 check(buy.slot<drop.slot&&buy.blockTime<=drop.blockTime,'Buyback must precede the delivery in a later slot');
 const {mint,treasury,pool,payer,source,recipient,destination,baseVault,quoteVault,wrapped}=scope;
 check([mint,pool,source,recipient,destination,baseVault,quoteVault,wrapped,treasury,payer].every(x=>typeof x==='string'&&x.length>0)&&new Set([mint,pool,source,recipient,destination,baseVault,quoteVault,wrapped,treasury]).size===9,'Aliased scope accounts');
 for(const x of [b,d]){check(x.msg.accountKeys[0]?.pubkey===payer&&x.msg.accountKeys[0].signer===true&&x.msg.accountKeys.some(k=>k.pubkey===treasury&&k.signer===true),'Payer/treasury authority mismatch');}
 const swaps=b.msg.instructions.map((ix,index)=>({ix,index})).filter(x=>x.ix.programId===DBC);check(swaps.length===1,'Expected one DBC instruction');
 const {ix,index}=swaps[0],a=ix.accounts;
 check(a?.length===15&&a[0]===AUTH&&a[2]===pool&&a[3]===wrapped&&a[4]===source&&a[5]===baseVault&&a[6]===quoteVault&&a[7]===mint&&a[8]===SOL&&a[9]===treasury&&a[10]===TOKEN&&a[11]===TOKEN,'DBC account scope mismatch');
 const allTransfers=b.m.innerInstructions.flatMap(g=>g.instructions.filter(i=>['transfer','transferChecked'].includes(i.parsed?.type)&&i.programId===TOKEN).map(i=>({ix:i,index:g.index})));
 check(allTransfers.length===2&&allTransfers.every(x=>x.index===index),'Ambiguous buyback token transfer evidence');
 const input=transfer(allTransfers[0].ix,wrapped,quoteVault,treasury,SOL,9),output=transfer(allTransfers[1].ix,baseVault,source,AUTH,mint,6);
 const [exactIn,minOut]=readSwapData(ix.data);check(input===exactIn&&output>=minOut&&minOut>0n,'Swap amounts disagree with instruction');
 const before=bal(b.pre,source,mint,treasury,6,true),after=bal(b.post,source,mint,treasury,6);
 check(after-before===output&&bal(b.pre,baseVault,mint,AUTH,6)-bal(b.post,baseVault,mint,AUTH,6)===output&&bal(b.post,quoteVault,SOL,AUTH,9)-bal(b.pre,quoteVault,SOL,AUTH,9)===input,'Buyback vault or inventory delta mismatch');
 // Unknown or extra outer token instructions cannot be treated as a simple buyback.
 check(b.msg.instructions.every(i=>[CB,ATA,DBC,'11111111111111111111111111111111'].includes(i.programId)||(i.programId===TOKEN&&['syncNative','closeAccount'].includes(i.parsed?.type)&&i.parsed.info?.account===wrapped)),'Unexpected outer buyback instruction');
 const transfers=d.msg.instructions.filter(i=>i.programId===TOKEN);
 check(transfers.length===1&&d.msg.instructions.every(i=>[CB,ATA,TOKEN].includes(i.programId))&&d.m.innerInstructions.every(g=>g.instructions.every(i=>i.programId!==TOKEN||['getAccountDataSize','initializeImmutableOwner','initializeAccount3','initializeAccount2','initializeAccount'].includes(i.parsed?.type))),'Unexpected delivery instruction');
 const paid=transfer(transfers[0],source,destination,treasury,mint,6);
 check(paid===10000000n&&paid<=output,'Delivery must be 10 tokens within acquired amount');
 const preDrop=bal(d.pre,source,mint,treasury,6),postDrop=bal(d.post,source,mint,treasury,6);
 check(preDrop===after&&preDrop-postDrop===paid&&bal(d.post,destination,mint,recipient,6)-bal(d.pre,destination,mint,recipient,6,true)===paid,'Delivery inventory or recipient delta mismatch');
 return {status:'paired-token-deltas-reconciled',network:'devnet',buybackInputLamports:String(input),buybackTokenCredit:String(output),recipientTokenCredit:String(paid),observedRemainingAccountTokens:String(postDrop),historyComplete:false,rawReceiptSourceAuthenticated:false,spendableTokenAmount:'0',transactionsSent:0};
}
// Hard-coded public devnet account scopes from the two already completed test campaigns.
// No source receipts or secret keys are stored here.
const scopes={
 analytics:{mint:TESTNET.mint,pool:TESTNET.dbc,treasury:TESTNET.treasury,payer:TESTNET.treasury,recipient:TESTNET.holders[0],source:'544aigGfkYjeFqhdYY83bwfUNuTGjwxKCwQXFDtDYcw4',destination:'E1jSU6bDYRBmJ9XnyG8rjjXsHKNGWJJDqfVnba8sLfUF',wrapped:'4jmzvbtJWEricqjzeW1M7vD7zT85dN6PavFjfmtkw3LJ',baseVault:'FCgF2Jx8bXoL4LRxYqWXCAjAVPGpYvFL45HxxbC1e5vB',quoteVault:'DpwDPPqTJr5gM5C5g8wkfpiArDWdSGE2bRbtnxgHTMG'},
 signer:{mint:SIGNER_SCOPE.mint,pool:SIGNER_SCOPE.pool,treasury:SIGNER_SCOPE.treasury,payer:SIGNER_SCOPE.address,recipient:'7Gf8fopUxVjt4mkKxQKd19dC95yRyzhiEFsXghJXgz6q',source:'BkntT7uSssdpsTTaA5D5ZftFq7THyKaX9x4g2Ff28wN6',destination:'5AWrLtQYsgyNW3qke4TAN81T4VjzHxKngRhULMybc27b',wrapped:'3ZWwXLhBaz4vuiCpjFj39BRAUejHxCdsG3kPgJ96GovL',baseVault:'56BCH4eczUT5fLtjvhGzDzpvbP8fW5kSorF7m67v85YJ',quoteVault:'7NWb2R4fK7Lx5gLgV2J9ZqTosFxV2niHUW38bqyWTjsd'}
};
export function auditFixedDeliveryPairs(bundle){
 const {txs,digest}=inspectFixedBundle(bundle);const pairs=Object.entries(scopes).map(([campaign,scope])=>{
  const sig=label=>MANIFEST.find(m=>m.campaign===campaign&&m.label===label).signature;
  return {campaign,buySignature:sig('buyback'),dropSignature:sig('airdrop'),...auditBuybackDropPair({network:'devnet',buy:txs.get(sig('buyback')),drop:txs.get(sig('airdrop')),scope})};
 });return {digest,pairs,transactionsSent:0};
}

// The same fixed manifest/status checks bind both historical delivery-only receipts.
export function auditFixedPacketCosts(bundle){
 const {txs,digest}=inspectFixedBundle(bundle);
 const packets=Object.entries(scopes).map(([campaign,s])=>{
  const signature=MANIFEST.find(m=>m.campaign===campaign&&m.label==='airdrop').signature;
  return {campaign,...auditDropPacket({network:'devnet',receipt:txs.get(signature),scope:{payer:s.payer,treasury:s.treasury,source:s.source,mint:s.mint,recipients:[{wallet:s.recipient,destination:s.destination}]}})};
 });
 return {digest,packets,transactionsSent:0};
}

// Bind the previously reviewed private operator export to a single public fixed
// campaign. Raw receipt contents are used locally and never persisted in git.
export function readFixedDeliveryObservation(bundle,campaign){
 const {txs,digest}=inspectFixedBundle(bundle);
 check(digest==='dcf6bc94b32a11a83b8612d06711feed1813f08446f181db20c6f76d129fed41','Unexpected fixed export digest');
 check(Object.hasOwn(scopes,campaign),'Unknown fixed delivery campaign');
 const s=scopes[campaign],signature=MANIFEST.find(m=>m.campaign===campaign&&m.label==='airdrop').signature,tx=txs.get(signature);
 auditDropPacket({network:'devnet',receipt:tx,scope:{payer:s.payer,treasury:s.treasury,source:s.source,mint:s.mint,recipients:[{wallet:s.recipient,destination:s.destination}]}});
 return {scope:{network:'devnet',mode:'read-only',campaign,payer:s.payer,treasury:s.treasury,source:s.source,mint:s.mint},receipt:{signature,slot:tx.slot,time:tx.blockTime*1000,finalized:true,tx},rawReceiptSourceAuthenticated:false,transactionsSent:0};
}
