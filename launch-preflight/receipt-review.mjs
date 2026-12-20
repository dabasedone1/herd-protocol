import {PublicKey} from '@solana/web3.js';
import {previewPartnerClaim,splitNetNativeFee} from './claim-preview.mjs';

const TOKEN='TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA';
const SOL='So11111111111111111111111111111111111111112';
const TOKEN22='TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb';
const ABC='123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';
const must=(x,m)=>{if(!x)throw Error(m)};
const amount=x=>{must((typeof x==='string'&&/^(0|[1-9][0-9]{0,19})$/.test(x))||(typeof x==='number'&&Number.isSafeInteger(x)&&x>=0),'Invalid atomic amount');const n=BigInt(x);must(n<2n**64n,'Amount overflow');return n};
const bytes=s=>{must(typeof s==='string'&&s.length>0&&s.length<=220,'Invalid instruction data');let n=0n;for(const c of s){const i=ABC.indexOf(c);must(i>=0,'Invalid base58');n=n*58n+BigInt(i)}const b=[];while(n){b.unshift(Number(n&255n));n>>=8n}for(const c of s){if(c!=='1')break;b.unshift(0)}return Buffer.from(b)};
const pub=x=>new PublicKey(x).toBase58();
const nat=x=>Number.isSafeInteger(x)&&x>=0;
function envelope(receipt,owner){
 const t=receipt?.transaction,m=receipt?.meta,msg=t?.message,keys=msg?.accountKeys;
 must(m?.err===null&&nat(receipt.slot)&&nat(receipt.blockTime)&&Array.isArray(keys)&&keys.length>0&&t.signatures?.length===1&&bytes(t.signatures[0]).length===64,'Missing successful receipt');
 must(keys.every(k=>pub(k.pubkey)===k.pubkey&&typeof k.signer==='boolean'&&typeof k.writable==='boolean')&&new Set(keys.map(k=>k.pubkey)).size===keys.length,'Invalid account keys');
 must(keys[0].pubkey===owner&&keys[0].signer&&keys[0].writable&&keys.slice(1).every(k=>!k.signer),'Unexpected payer/signers');
 must(m.preBalances?.length===keys.length&&m.postBalances?.length===keys.length&&Array.isArray(m.preTokenBalances)&&Array.isArray(m.postTokenBalances)&&Array.isArray(m.innerInstructions)&&msg.instructions?.length===1,'Unsupported receipt envelope');
 const index=account=>{const i=keys.findIndex(k=>k.pubkey===account);must(i>=0,'Missing receipt account');return i};
 const delta=account=>{const i=index(account);return amount(m.postBalances[i])-amount(m.preBalances[i])};
 const tokenBalance=(rows,account,mint,tokenOwner,tokenProgram=TOKEN,decimals=mint===SOL?9:6)=>{const i=index(account),r=rows.filter(x=>x.accountIndex===i);must(r.length===1&&r[0].mint===mint&&r[0].owner===tokenOwner&&r[0].programId===tokenProgram&&r[0].uiTokenAmount?.decimals===decimals,'Unexpected token balance');return amount(r[0].uiTokenAmount.amount)};
 return {t,m,msg,keys,index,delta,tokenBalance,fee:amount(m.fee),signature:t.signatures[0]};
}
// Strict offline receipt reconciliation. RPC provenance, finalized status and
// continuity between claim and unwrap are independent requirements.
export async function reviewClaimAndUnwrap({claim,unwrap,scope,maxFeeLamports}){
 const preview=await previewPartnerClaim(scope);
 return reconcileScopedReceipts({claim,unwrap,preview,execution:scope.expected.execution,maxFeeLamports});
}
// Common offline evidence parser. Callers must first validate route-specific
// scope, authority & instruction layout; this function never promotes funds.
export function reconcileScopedReceipts({claim,unwrap,preview,execution,maxFeeLamports,nft}){
 const a=preview.instruction.accounts.map(x=>x.address),owner=pub(execution),program=preview.instruction.programId;
 const damm=Boolean(nft);
 const receiver=a[4],vault=a[6],baseReceiver=a[3],baseVault=a[5],mint=a[7],authority=a[0];
 const c=envelope(claim,owner),u=envelope(unwrap,owner);
 const limit=amount(maxFeeLamports);
 must(c.signature!==u.signature&&unwrap.slot>claim.slot&&unwrap.blockTime>=claim.blockTime&&limit>0n&&c.fee+u.fee<=limit,'Invalid receipt order or fee limit');
 const ix=c.msg.instructions[0];
 must(ix.programId===program&&ix.accounts?.length===a.length&&ix.accounts.every((k,i)=>k===a[i])&&bytes(ix.data).toString('hex')===preview.instruction.dataHex,'Wrong claim instruction');
 for(let i=0;i<a.length;i++){const observed=c.keys[c.index(a[i])],expected=preview.instruction.accounts[i];must(observed.signer===expected.signer&&observed.writable===(expected.writable||a[i]===owner),'Claim account privileges differ')}
 must(c.keys.every(k=>a.includes(k.pubkey)),'Unexpected claim account');
 const before=c.tokenBalance(c.m.preTokenBalances,receiver,SOL,owner),after=c.tokenBalance(c.m.postTokenBalances,receiver,SOL,owner);
 const vBefore=c.tokenBalance(c.m.preTokenBalances,vault,SOL,authority),vAfter=c.tokenBalance(c.m.postTokenBalances,vault,SOL,authority);
 const fee=after-before;
 must(before===0n&&fee>0n&&fee===vBefore-vAfter&&fee<=amount(preview.maxQuoteLamports),'Wrapped fee balance mismatch');
 for(const [account,holder] of [[baseReceiver,owner],[baseVault,authority]])must(c.tokenBalance(c.m.preTokenBalances,account,mint,holder)===c.tokenBalance(c.m.postTokenBalances,account,mint,holder),'Unexpected base movement');
 if(damm){
  must(nft.account===a[9]&&c.tokenBalance(c.m.preTokenBalances,nft.account,nft.mint,owner,TOKEN22,0)===1n&&c.tokenBalance(c.m.postTokenBalances,nft.account,nft.mint,owner,TOKEN22,0)===1n,'Position NFT custody mismatch');
 }
 const tokenCount=damm?5:4;
 must(c.m.preTokenBalances.length===tokenCount&&c.m.postTokenBalances.length===tokenCount,'Unexpected token accounts');
 must(c.m.innerInstructions.length===1&&c.m.innerInstructions[0].index===0,'Unexpected CPI groups');
 const cp=c.m.innerInstructions[0].instructions;
 must(cp?.length===2,'Unexpected claim CPI count');
 const tr=cp[0].parsed?.info,event=cp[1];
 must(cp[0].programId===TOKEN&&cp[0].parsed?.type==='transferChecked'&&tr.source===vault&&tr.destination===receiver&&tr.authority===authority&&tr.mint===SOL&&tr.tokenAmount?.decimals===9&&amount(tr.tokenAmount.amount)===fee,'Unexpected transfer');
 const ev=bytes(event.data);
 must(event.programId===program&&event.accounts?.length===1&&event.accounts[0]===a[damm?13:12]&&ev.length===(damm?128:64)&&ev.subarray(0,16).toString('hex')===(damm?'e445a52e51cb9a1dc6b6b734610c3138':'e445a52e51cb9a1d1a5375f05cca70fe'),'Unexpected claim event');
 for(const k of c.keys){const expected=k.pubkey===owner?-c.fee:k.pubkey===vault?-fee:k.pubkey===receiver?fee:0n;must(c.delta(k.pubkey)===expected,'Unexpected native claim movement')}
 const ri=c.index(receiver),rent=amount(c.m.preBalances[ri]);
 must(rent>0n&&amount(c.m.postBalances[ri])===rent+fee,'Wrapped rent mismatch');
 const close=u.msg.instructions[0],info=close.parsed?.info;
 must(u.keys.length===3&&u.keys.every(k=>[owner,receiver,TOKEN].includes(k.pubkey))&&u.keys[u.index(receiver)].writable&&u.keys[u.index(TOKEN)].writable===false,'Unexpected close accounts');
 must(close.programId===TOKEN&&close.parsed?.type==='closeAccount'&&info?.account===receiver&&info.destination===owner&&info.owner===owner&&u.m.innerInstructions.length===0,'Wrong unwrap instruction');
 must(u.m.preTokenBalances.length===1&&u.m.postTokenBalances.length===0&&u.tokenBalance(u.m.preTokenBalances,receiver,SOL,owner)===fee,'Unexpected unwrap token inventory');
 must(amount(u.m.preBalances[u.index(receiver)])===rent+fee&&amount(u.m.postBalances[u.index(receiver)])===0n&&u.delta(owner)===rent+fee-u.fee&&u.delta(TOKEN)===0n,'Native unwrap mismatch');
 return {...(damm?{route:'damm',claimInstructionHasOnChainAmountCap:false}:{}),status:'offline-receipts-reconciled',mainnetReady:false,transactionsSent:0,claimSignature:c.signature,unwrapSignature:u.signature,claimSlot:claim.slot,unwrapSlot:unwrap.slot,quoteFeeLamports:fee.toString(),excludedRentLamports:rent.toString(),networkFeesLamports:(c.fee+u.fee).toString(),proposedAllocation:splitNetNativeFee(fee.toString()),spendableNativeLamports:'0',rpcFinalityVerified:false,intervalContinuityVerified:false};
}
