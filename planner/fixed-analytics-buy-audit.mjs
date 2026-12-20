// Fixed 6 regular analytics swap receipts from the private supplied devnet export.
// Graduate/migration and any unsupported route are outside this narrow buy audit.
import {inspectFixedBundle} from './fixed-receipt-reconcile.mjs';
import {MANIFEST} from './export-known-devnet-receipts.mjs';
import {TESTNET} from '../analytics.mjs';
import {auditFixedMintObservations} from './mint-observation-ledger.mjs';
import {inspectDbcBuyEvidence,inspectDammBuyEvidence} from './dbc-buy-evidence.mjs';
const base={network:'devnet',mode:'read-only',decimals:6,mint:TESTNET.mint,treasury:TESTNET.treasury};
const dbc={...base,pool:TESTNET.dbc,config:'4AaEZSrNYzWtWXpBtTXTyzmHfxTBWq7zNqSkES8PidwW',baseVault:'FCgF2Jx8bXoL4LRxYqWXCAjAVPGpYvFL45HxxbC1e5vB',quoteVault:'DpwDPPqTJr5gM5C5g8wkfpiArDWdSGE2bRbtnxgHTMG',eventAuthority:'8Ks12pbrD6PXxfty1hVQiE9sc289zgU1zHkvXhrSdriF'};
const damm={...base,pool:TESTNET.damm,baseVault:'2oLiX9hva18JABmQjeHg9nisHpS3yfDgN22D2224Bfvv',quoteVault:'3MZxEK4uMivhMRzPaxa4wYto91Sqh6wVQpgn3H2UF9uy',eventAuthority:'3rmHSu74h1ZcmAisVcWerTCiRDQbUrBKmcwptYGjHfet'};
const check=(v,m)=>{if(!v)throw Error(m)};
export function auditFixedAnalyticsBuys(bundle){
 const {txs,digest}=inspectFixedBundle(bundle);
 check(digest==='dcf6bc94b32a11a83b8612d06711feed1813f08446f181db20c6f76d129fed41','Unexpected fixed export digest');
 const receipts=MANIFEST.filter(m=>m.campaign==='analytics'&&['buy','conversion','buyback','holder-buy'].includes(m.label));
 check(receipts.length===6,'Unexpected fixed buy manifest');
 const buys=receipts.map(m=>{
  const tx=txs.get(m.signature),r={signature:m.signature,slot:tx.slot,time:tx.blockTime*1000,status:'unclassified',tx};
  const route=tx.slot<534877667?'dbc':'damm';
  return {historicalLabel:m.label,route,...(route==='dbc'?inspectDbcBuyEvidence(r,dbc):inspectDammBuyEvidence(r,damm))};
 }).sort((a,b)=>a.slot-b.slot);
 const ledger=auditFixedMintObservations(bundle).campaigns.find(c=>c.campaign==='analytics');
 const dropSignature=MANIFEST.find(m=>m.campaign==='analytics'&&m.label==='airdrop').signature;
 const holders=reconcileObservedHolderPurchases({ledger,buys,wallets:TESTNET.holders,treasury:TESTNET.treasury,dropSignature});
 return {digest,buys,holders,rawReceiptSourceAuthenticated:false,completeHistoryVerified:false,eligibleTradersVerified:0,spendableTokenAmount:'0',transactionsSent:0};
}

// Bind the narrow verified swap evidence to the already reconciled mint ledger.
// Reject unexplained holder credits/outgoing movements; no inferred FIFO or age.
export function reconcileObservedHolderPurchases({ledger,buys,wallets,treasury,dropSignature}){
 const natAmount=x=>{check(typeof x==='string'&&/^(0|[1-9][0-9]{0,19})$/.test(x),'Invalid holder amount');const n=BigInt(x);check(n<2n**64n,'Amount overflow');return n};
 check(Array.isArray(wallets)&&new Set(wallets).size===wallets.length&&!wallets.includes(treasury)&&Array.isArray(ledger?.accounts)&&Array.isArray(ledger.observations)&&Array.isArray(buys),'Invalid holder observation scope');
 const byWallet=new Map(wallets.map(w=>[w,{purchased:0n,airdrop:0n,buys:0}]));
 const seen=new Set(),buyBySig=new Map();
 for(const b of buys.filter(b=>byWallet.has(b.wallet))){
  check(b.kind==='sponsored-buy'&&b.eligibleTraderVerified===false&&!buyBySig.has(b.signature)&&b.signature!==dropSignature,'Unexpected holder purchase evidence');
  buyBySig.set(b.signature,b);
 }
 let drops=0;
 for(const r of ledger.observations){
  const incoming=r.moves.filter(m=>byWallet.has(m.destinationOwner));
  check(!r.moves.some(m=>byWallet.has(m.sourceOwner)),'Holder outgoing history requires separate classification');
  if(!incoming.length)continue;
  check(incoming.length===1&&!seen.has(r.signature),'Ambiguous holder movement');
  const m=incoming[0],x=byWallet.get(m.destinationOwner),n=natAmount(m.atomicAmount);
  if(r.signature===dropSignature){
   check(m.sourceOwner===treasury&&n===10000000n&&++drops===1,'Unexpected observed airdrop');
   x.airdrop+=n;
  }else{
   const b=buyBySig.get(r.signature);
   check(b&&b.wallet===m.destinationOwner&&b.baseAccount===m.destination&&natAmount(b.tokenCredit)===n,'Unexplained holder credit');
   x.purchased+=n;x.buys++;buyBySig.delete(r.signature);
  }
  seen.add(r.signature);
 }
 check(drops===1&&buyBySig.size===0,'Missing observed purchase or airdrop');
 return [...byWallet].map(([wallet,x])=>{
  const closing=ledger.accounts.filter(r=>r.owner===wallet).reduce((n,r)=>n+natAmount(r.atomicAmount),0n);
  check(closing===x.purchased+x.airdrop&&x.buys>0,'Holder closing balance differs from purchase/airdrop observations');
  return {wallet,observedSponsoredPurchases:x.buys,purchasedAtomic:String(x.purchased),airdropAtomic:String(x.airdrop),observedClosingAtomic:String(closing),holdingAgeVerified:false,eligibleTraderVerified:false,spendableTokenAmount:'0'};
 });
}
