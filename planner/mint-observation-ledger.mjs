// Exact mint-account continuity over supplied parsed receipts, not authenticated full history.
// No wallet eligibility, custody balance, cursor commit, or transaction authorization.
import {inspectFixedBundle,SIGNER_SCOPE} from './fixed-receipt-reconcile.mjs';
import {MANIFEST} from './export-known-devnet-receipts.mjs';
import {TESTNET} from '../analytics.mjs';
const TOKEN='TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA';
const TOKEN22='TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb';
const SOURCE_DIGEST='dcf6bc94b32a11a83b8612d06711feed1813f08446f181db20c6f76d129fed41';
const check=(ok,m)=>{if(!ok)throw Error(m)};
const nat=x=>Number.isSafeInteger(x)&&x>=0;
const addr=x=>typeof x==='string'&&/^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(x);
const sig=x=>typeof x==='string'&&/^[1-9A-HJ-NP-Za-km-z]{64,88}$/.test(x);
function amount(x){
 check(typeof x==='string'&&/^(0|[1-9][0-9]{0,19})$/.test(x),'Invalid atomic amount');
 const n=BigInt(x);check(n<2n**64n,'Atomic amount overflow');return n;
}
const sum=xs=>xs.reduce((a,b)=>a+b,0n);
const row=(account,owner,units)=>({account,owner,atomicAmount:String(units)});
function tokenRows(rows,names,mint){
 check(Array.isArray(rows),'Missing token balance rows');
 const seen=new Set(),map=new Map();
 for(const r of rows){
  check(nat(r.accountIndex)&&r.accountIndex<names.length&&!seen.has(r.accountIndex)&&addr(r.mint),'Invalid token balance index or mint');
  seen.add(r.accountIndex);
  if(r.mint!==mint)continue;
  check(r.programId===TOKEN&&addr(r.owner)&&r.uiTokenAmount?.decimals===6,'Unexpected mint account owner/program/decimals');
  map.set(names[r.accountIndex],{owner:r.owner,amount:amount(r.uiTokenAmount.amount)});
 }
 return map;
}
function orderedInstructions(tx){
 const ixs=tx.transaction.message.instructions,groups=new Map();
 check(Array.isArray(ixs)&&Array.isArray(tx.meta.innerInstructions),'Missing instruction evidence');
 for(const g of tx.meta.innerInstructions){
  check(nat(g.index)&&g.index<ixs.length&&!groups.has(g.index)&&Array.isArray(g.instructions),'Ambiguous instruction order');
  groups.set(g.index,g.instructions);
 }
 return ixs.flatMap((outer,index)=>[outer,...(groups.get(index)??[])]);
}
// Opening rows are caller-reviewed observations, not self-authenticating facts.
// Genesis mode must prove initial mint issuance and mint authority revocation.
export function replayMintObservations({network,mode,mint,supplyAtomic,opening,openingSlot,receipts,genesis=false}){
 check(network==='devnet'&&mode==='read-only'&&addr(mint)&&typeof genesis==='boolean'&&nat(openingSlot)&&Array.isArray(opening)&&Array.isArray(receipts)&&receipts.length<=5000,'Invalid devnet observation scope');
 const supply=amount(supplyAtomic);check(supply>0n,'Missing fixed supply');
 const ledger=new Map();
 for(const r of opening){
  check(addr(r.account)&&addr(r.owner)&&r.account!==mint&&!ledger.has(r.account),'Invalid opening account');
  ledger.set(r.account,{owner:r.owner,amount:amount(r.atomicAmount)});
 }
 check(genesis?ledger.size===0:sum([...ledger.values()].map(r=>r.amount))===supply,'Opening supply mismatch');
 let initialized=!genesis,revoked=!genesis,authority=null,minted=0n,lastSlot=openingSlot,lastOrder=-1,transfers=0,created=0;
 const seenSignatures=new Set(),observations=[];
 for(const r of receipts){
  const {tx,signature,slot,order}=r??{},m=tx?.meta;
  check(sig(signature)&&!seenSignatures.has(signature)&&nat(slot)&&slot>openingSlot&&nat(order)&&(slot>lastSlot||(slot===lastSlot&&order>lastOrder))&&tx?.slot===slot&&tx.transaction?.signatures?.[0]===signature&&nat(tx.blockTime)&&r.time===tx.blockTime*1000&&m?.err===null,'Unordered, failed or conflicting receipt');
  seenSignatures.add(signature);lastSlot=slot;lastOrder=order;
  const k=tx.transaction.message?.accountKeys;
  check(Array.isArray(k)&&k.every(x=>addr(x.pubkey)&&typeof x.writable==='boolean'&&typeof x.signer==='boolean'),'Expected parsed account keys');
  const names=k.map(x=>x.pubkey),index=new Map(names.map((x,i)=>[x,i]));
  check(index.size===names.length&&Array.isArray(m.preBalances)&&Array.isArray(m.postBalances)&&m.preBalances.length===names.length&&m.postBalances.length===names.length,'Malformed native balance vector');
  const pre=tokenRows(m.preTokenBalances,names,mint),post=tokenRows(m.postTokenBalances,names,mint);
  const preAny=new Set(m.preTokenBalances.map(r=>r.accountIndex));
  const local=new Map(),fresh=new Set(),createdHere=new Set(),beforeSupply=sum([...ledger.values()].map(x=>x.amount));
  for(const a of names){
   const prev=ledger.get(a),p=pre.get(a),q=post.get(a);
   if(prev)check(p&&q&&p.owner===prev.owner&&q.owner===prev.owner&&p.amount===prev.amount,'Scoped token account continuity gap or owner mismatch');
   if(p)check(prev,'Unseen non-genesis opening token account');
   if(q&&!p){
    check(!prev&&!preAny.has(index.get(a))&&(m.preBalances[index.get(a)]===0||m.preBalances[index.get(a)]==='0')&&nat(m.postBalances[index.get(a)])&&m.postBalances[index.get(a)]>0,'New token account missing zero opening/native creation evidence');
    fresh.add(a);
   }
   if(q)local.set(a,{owner:q.owner,amount:p?.amount??0n});
  }
  const touches=q=>[q?.mint,q?.account,q?.source,q?.destination].some(v=>v===mint||local.has(v));
  const moves=[];
  let issuedHere=0n;
  const mutate=(a,delta)=>{
   const x=local.get(a);check(x&&k[index.get(a)]?.writable===true&&(!fresh.has(a)||createdHere.has(a)),'Unexpected or uninitialized token movement account');
   x.amount+=delta;check(x.amount>=0n&&x.amount<2n**64n,'Token movement intermediate amount invalid');
  };
  for(const ix of orderedInstructions(tx)){
   if(ix.programId!==TOKEN&&ix.programId!==TOKEN22)continue;
   const p=ix.parsed,q=p?.info;
   check(p&&typeof p.type==='string'&&q&&typeof q==='object','Unparsed token-program instruction');
   if(!touches(q))continue;
   check(ix.programId===TOKEN,'Unexpected Token-2022 instruction affecting fixed legacy mint');
   switch(p.type){
    case 'initializeMint2':
     check(genesis&&!initialized&&q.mint===mint&&q.decimals===6&&addr(q.mintAuthority)&&(!Object.hasOwn(q,'freezeAuthority')||q.freezeAuthority===null),'Unexpected mint initialization');
     initialized=true;authority=q.mintAuthority;break;
    case 'getAccountDataSize':
     check(q.mint===mint,'Unexpected mint size probe');break;
    case 'initializeImmutableOwner':
     check(fresh.has(q.account)&&!createdHere.has(q.account),'Unexpected immutable owner initialization');break;
    case 'initializeAccount3':
     check(q.mint===mint&&fresh.has(q.account)&&!createdHere.has(q.account)&&local.get(q.account)?.owner===q.owner&&k[index.get(q.account)]?.writable===true,'Unknown or duplicate account initialization');
     createdHere.add(q.account);break;
    case 'mintTo': {
     check(genesis&&initialized&&!revoked&&q.mint===mint&&q.mintAuthority===authority&&minted===0n,'Unexpected mint issuance');
     const n=amount(q.amount);check(n===supply,'Unexpected initial supply');mutate(q.account,n);minted+=n;issuedHere+=n;break;
    }
    case 'setAuthority':
     check(genesis&&initialized&&!revoked&&minted===supply&&q.mint===mint&&q.authorityType==='mintTokens'&&q.authority===authority&&q.newAuthority===null,'Unexpected authority change');
     revoked=true;break;
    case 'transferChecked': {
     check(initialized&&revoked&&q.mint===mint&&q.source!==q.destination&&local.get(q.source)?.owner===q.authority&&local.has(q.destination)&&q.tokenAmount?.decimals===6,'Unexpected checked mint movement');
     const n=amount(q.tokenAmount.amount);check(n>0n,'Zero transfer');
     mutate(q.source,-n);mutate(q.destination,n);
     moves.push({source:q.source,destination:q.destination,sourceOwner:local.get(q.source).owner,destinationOwner:local.get(q.destination).owner,atomicAmount:String(n)});transfers++;break;
    }
    default:throw Error('Unsupported scoped token instruction: '+p.type);
   }
  }
  check(fresh.size===createdHere.size&&[...local].every(([a,x])=>x.amount===post.get(a)?.amount&&x.owner===post.get(a)?.owner),'Token instructions do not reconcile exact balance rows');
  for(const [a,x] of local)ledger.set(a,x);
  const afterSupply=sum([...ledger.values()].map(x=>x.amount));
  check(afterSupply-beforeSupply===issuedHere&&afterSupply===(initialized?supply:0n),'Observed supply conservation mismatch');
  created+=createdHere.size;
  observations.push({signature,slot,order,time:r.time,createdAccounts:[...createdHere],moves,observedTotalAtomic:String(afterSupply)});
 }
 check(initialized&&revoked&&(!genesis||minted===supply),'Incomplete observed genesis');
 const accounts=[...ledger].map(([a,x])=>row(a,x.owner,x.amount)).sort((a,b)=>a.account.localeCompare(b.account));
 return {network,mode,status:'observed-mint-ledger-consistent',mint,supplyAtomic:String(supply),observedAtomic:String(sum([...ledger.values()].map(x=>x.amount))),receiptCount:seenSignatures.size,createdAccounts:created,checkedTransfers:transfers,lastSlot,accounts,observations,completeHistoryVerified:false,rawReceiptSourceAuthenticated:false,eligibleTradersVerified:0,spendableTokenAmount:'0',cursorCommitted:false,transactionsSent:0};
}
// Fixed, operator-supplied bundle only. Each campaign has unique receipt slots;
// actual block order is not provided, so no same-slot ordering is invented.
export function auditFixedMintObservations(bundle){
 const {txs,digest}=inspectFixedBundle(bundle);check(digest===SOURCE_DIGEST,'Unexpected fixed export digest');
 const campaigns=[['analytics',TESTNET.mint,TESTNET.treasury],['signer',SIGNER_SCOPE.mint,SIGNER_SCOPE.treasury]].map(([campaign,mint,treasury])=>{
  const entries=MANIFEST.filter(m=>m.campaign===campaign).map(m=>{
   const tx=txs.get(m.signature);return {signature:m.signature,slot:tx.slot,order:0,time:tx.blockTime*1000,tx};
  }).sort((a,b)=>a.slot-b.slot);
  check(new Set(entries.map(x=>x.slot)).size===entries.length,'Fixed export lacks intra-slot ordering');
  const r=replayMintObservations({network:'devnet',mode:'read-only',mint,supplyAtomic:'1000000000000000',opening:[],openingSlot:entries[0].slot-1,receipts:entries,genesis:true});
  return {campaign,...r,observedTreasuryAtomic:String(sum(r.accounts.filter(x=>x.owner===treasury).map(x=>amount(x.atomicAmount))))};
 });
 return {digest,campaigns,transactionsSent:0};
}
