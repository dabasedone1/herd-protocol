// Derive an observation-only opening proposal from the exact historical
// HERDTEST export. Endpoints are NOT a simultaneous authenticated snapshot.
import {createHash} from 'node:crypto';
import {inspectFixedBundle} from './fixed-receipt-reconcile.mjs';
import {replayMintObservations} from './mint-observation-ledger.mjs';
import {fixedSelfPaidClaimScopes} from './fixed-self-paid-claims.mjs';
import {validateSelfPaidClaimScope} from './self-paid-claim.mjs';
import {validateDiscoveryScope} from './trader-discovery.mjs';
import {auditFixedSignedMessages,verifyParsedSignedMessage} from './signed-message-audit.mjs';
import {TESTNET,classifyTestFunding} from '../analytics.mjs';
import {MANIFEST} from './export-known-devnet-receipts.mjs';
const DIGEST='dcf6bc94b32a11a83b8612d06711feed1813f08446f181db20c6f76d129fed41';
const check=(ok,m)=>{if(!ok)throw Error(m)};
const nat=x=>Number.isSafeInteger(x)&&x>=0;
const addr=x=>typeof x==='string'&&/^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(x);
const sig=x=>typeof x==='string'&&/^[1-9A-HJ-NP-Za-km-z]{64,88}$/.test(x);
const canonical=x=>Array.isArray(x)?x.map(canonical):x&&typeof x==='object'?Object.fromEntries(Object.keys(x).sort().map(k=>[k,canonical(x[k])])):x;
const hash=x=>createHash('sha256').update(JSON.stringify(canonical(x))).digest('hex');
const amount=x=>{check(nat(x)||(typeof x==='string'&&/^(0|[1-9][0-9]{0,19})$/.test(x)),'Invalid opening amount');const n=BigInt(x);check(n<2n**64n,'Opening amount overflow');return String(n)};
const keyList=tx=>{const ks=tx?.transaction?.message?.accountKeys;check(Array.isArray(ks)&&ks.length>0&&ks.every(k=>addr(k.pubkey)&&typeof k.signer==='boolean'&&typeof k.writable==='boolean')&&new Set(ks.map(k=>k.pubkey)).size===ks.length,'Invalid anchor account keys');return ks.map(k=>k.pubkey)};
// Compare the chain-relevant parsed representation, ignoring lossy UI amount
// display fields and JSON property order. No signature cryptographic verification.
export function anchorFactsDigest(tx){
 const names=keyList(tx),m=tx.meta,msg=tx.transaction.message;
 check(nat(tx.slot)&&nat(tx.blockTime)&&nat(tx.blockTime*1000)&&Array.isArray(tx.transaction.signatures)&&tx.transaction.signatures.length>0&&tx.transaction.signatures.every(sig)&&m?.err===null&&Array.isArray(msg.instructions)&&Array.isArray(m.innerInstructions)&&Array.isArray(m.preBalances)&&Array.isArray(m.postBalances)&&m.preBalances.length===names.length&&m.postBalances.length===names.length,'Invalid successful anchor evidence');
 const tokens=xs=>{
  check(Array.isArray(xs)&&new Set(xs.map(x=>x.accountIndex)).size===xs.length&&xs.every(x=>nat(x.accountIndex)&&x.accountIndex<names.length&&addr(x.mint)&&nat(x.uiTokenAmount?.decimals)),'Malformed anchor token balances');
  return xs.map(x=>({accountIndex:x.accountIndex,mint:x.mint,owner:x.owner??null,programId:x.programId??null,decimals:x.uiTokenAmount.decimals,amount:amount(x.uiTokenAmount.amount)})).sort((a,b)=>a.accountIndex-b.accountIndex);
 };
 return hash({slot:tx.slot,blockTime:tx.blockTime,signatures:tx.transaction.signatures,accountKeys:msg.accountKeys,instructions:msg.instructions,innerInstructions:m.innerInstructions,fee:amount(m.fee),preBalances:m.preBalances.map(amount),postBalances:m.postBalances.map(amount),preTokens:tokens(m.preTokenBalances),postTokens:tokens(m.postTokenBalances)});
}
// Input is explicitly already-reviewed endpoint evidence. This function does
// not establish correctness or completeness of an arbitrary opening ledger.
export function proposePairedOpening({network,mode,campaign,claimScopes,accounts,supplyAtomic,trackedOwners,knownTransactions,openingSlot,openingAsOf,treasuryLamports,requireSignedMessages=false}){
 check(network==='devnet'&&mode==='read-only'&&typeof campaign==='string'&&/^[A-Za-z0-9_-]{1,100}$/.test(campaign)&&nat(openingSlot)&&nat(openingAsOf),'Devnet read-only opening proposal only');
 check(typeof requireSignedMessages==='boolean','Invalid opening signed-message mode');
 check(Array.isArray(claimScopes)&&claimScopes.length===2&&new Set(claimScopes.map(s=>s.route)).size===2,'Two pinned claim routes required');
 const scopes=claimScopes.map(validateSelfPaidClaimScope),dbc=scopes.find(s=>s.route==='dbc'),damm=scopes.find(s=>s.route==='damm');
 check(dbc&&damm&&dbc.mint===damm.mint&&dbc.treasury===damm.treasury&&dbc.baseReceiver===damm.baseReceiver,'Mismatched opening scope');
 const {mint,treasury,baseReceiver:source}=dbc;
 const ledger=replayMintObservations({network,mode,mint,supplyAtomic,opening:accounts,openingSlot,receipts:[]});
 check(ledger.accounts.length<=31&&Array.isArray(trackedOwners)&&trackedOwners.length>0&&trackedOwners.length<=31&&new Set(trackedOwners).size===trackedOwners.length&&trackedOwners.every(w=>w!==treasury&&ledger.accounts.some(a=>a.owner===w)),'Invalid reviewed holder cohort');
 const map=new Map(ledger.accounts.map(a=>[a.account,a]));
 check(map.get(source)?.owner===treasury&&map.has(dbc.baseVault)&&map.has(damm.baseVault),'Missing inventory or vault endpoint');
 const mixedAddresses=[dbc.pool,dbc.baseVault,dbc.quoteVault,damm.pool,damm.baseVault,damm.quoteVault,treasury,damm.position,damm.positionNft,source];
 const holderAddresses=[mint,...ledger.accounts.map(a=>a.account)];
 check(new Set(mixedAddresses).size===mixedAddresses.length&&Array.isArray(knownTransactions)&&knownTransactions.length>0&&knownTransactions.length<=100,'Invalid historical anchor inputs');
 const latest=new Map(),bySignature=new Map(),seen=new Set(),slots=new Set();
 for(const tx of [...knownTransactions].sort((a,b)=>a.slot-b.slot)){
  const digest=anchorFactsDigest(tx),signature=tx.transaction.signatures[0],names=keyList(tx);
  check(tx.slot<=openingSlot&&tx.blockTime*1000<=openingAsOf&&!seen.has(signature)&&!slots.has(tx.slot),'Ambiguous or out-of-scope historical anchor');seen.add(signature);slots.add(tx.slot);bySignature.set(signature,tx);
  const signed=requireSignedMessages?{signedMessageDigest:verifyParsedSignedMessage(tx).messageDigest}:{};
  for(const address of names)latest.set(address,{address,signature,slot:tx.slot,time:tx.blockTime*1000,digest,...signed});
 }
 for(const a of ledger.accounts){
  const tx=bySignature.get(latest.get(a.account)?.signature);check(tx,'Missing token endpoint receipt');
  const i=keyList(tx).indexOf(a.account),row=tx.meta.postTokenBalances.find(r=>r.accountIndex===i);
  check(row?.mint===mint&&row.owner===a.owner&&row.uiTokenAmount?.decimals===6&&amount(row.uiTokenAmount.amount)===a.atomicAmount,'Token endpoint disagrees with last known receipt');
 }
 const anchors=addresses=>addresses.map(k=>{const a=latest.get(k);check(a,'Missing historical anchor');return {address:k,signature:a.signature,slot:a.slot}});
 const union=[...new Set([...mixedAddresses,...holderAddresses])],proofs=new Map();
 for(const k of union){
  const a=latest.get(k);check(a,'Missing historical anchor');const old=proofs.get(a.signature);
  if(old)old.addresses.push(k);else proofs.set(a.signature,{signature:a.signature,slot:a.slot,time:a.time,digest:a.digest,...(requireSignedMessages?{signedMessageDigest:a.signedMessageDigest}:{}),addresses:[k]});
 }
 const anchorProofs=[...proofs.values()].sort((a,b)=>a.slot-b.slot).map(p=>({...p,addresses:p.addresses.sort()}));
 const last=knownTransactions.find(t=>t.slot===openingSlot);
 check(last&&last.blockTime*1000===openingAsOf,'Missing endpoint receipt clock');
 const lastKeys=keyList(last),ti=lastKeys.indexOf(treasury);
 check(ti>=0&&amount(last.meta.postBalances[ti])===amount(treasuryLamports),'Opening treasury endpoint mismatch');
 const common={network,mode,campaign,supplyAtomic:ledger.supplyAtomic,limits:{pageSize:100,maxPages:4,maxReceipts:200},...(requireSignedMessages?{requireSignedMessages:true}:{})};
 const mixed={...common,claimScopes:structuredClone(scopes),opening:{slot:openingSlot,treasuryLamports:amount(treasuryLamports),inventoryRaw:map.get(source).atomicAmount},anchors:anchors(mixedAddresses)};
 const holder={...common,mint,treasury,trackedOwners:[...trackedOwners],buyScopes:scopes.map(s=>validateDiscoveryScope({...s,decimals:6})),opening:{slot:openingSlot,asOf:openingAsOf,accounts:ledger.accounts},anchors:anchors(holderAddresses)};
 return {mixed,holder,anchorProofs,completeHistoryVerified:false,rawReceiptSourceAuthenticated:false,holdingAgeVerified:false,spendableLamports:'0',eligibleRecipients:0,transactionsSent:0};
}
export function deriveFixedPairedOpening(bundle,{requireSignedMessages=false}={}){
 // Independently verify original signatures over the reconstructed signed input
 // bytes; metadata, history and finality remain operator-supplied.
 auditFixedSignedMessages(bundle);
 const {txs,digest}=inspectFixedBundle(bundle);check(digest===DIGEST,'Unexpected fixed operator export digest');
 const analytics=MANIFEST.filter(r=>r.campaign==='analytics').map(r=>txs.get(r.signature)).sort((a,b)=>a.slot-b.slot);
 const scope={network:'devnet',mode:'read-only',mint:TESTNET.mint,supplyAtomic:'1000000000000000'};
 const receipts=analytics.map(tx=>({signature:tx.transaction.signatures[0],slot:tx.slot,order:0,time:tx.blockTime*1000,tx}));
 check(new Set(receipts.map(r=>r.slot)).size===receipts.length,'Missing historical same-slot order');
 const ledger=replayMintObservations({...scope,opening:[],openingSlot:receipts[0].slot-1,receipts,genesis:true});
 const funding=MANIFEST.find(r=>r.campaign==='signer'&&r.label==='funding'),f=txs.get(funding.signature),last=analytics.at(-1);
 check(f.slot>last.slot&&f.blockTime>=last.blockTime&&classifyTestFunding(funding.signature,f),'Missing isolated funding boundary evidence');
 const pre=amount(f.meta.preBalances[keyList(f).indexOf(TESTNET.treasury)]),post=amount(last.meta.postBalances[keyList(last).indexOf(TESTNET.treasury)]);
 check(pre===post,'Historical treasury endpoint gap before isolated funding');
 const proposal=proposePairedOpening({network:scope.network,mode:scope.mode,campaign:'herdtest-fixed-observation',claimScopes:fixedSelfPaidClaimScopes(),accounts:ledger.accounts,supplyAtomic:scope.supplyAtomic,trackedOwners:TESTNET.holders,knownTransactions:[...analytics,f],openingSlot:f.slot,openingAsOf:f.blockTime*1000,treasuryLamports:amount(f.meta.postBalances[keyList(f).indexOf(TESTNET.treasury)]),requireSignedMessages});
 return {...proposal,sourceDigest:digest,status:'operator-export-opening-proposal-not-authenticated'};
}
