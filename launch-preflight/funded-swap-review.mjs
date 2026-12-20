// Narrow, read-only evidence for DBC/DAMM exact-in swaps. Buy layout observed on devnet; sell layout is synthetic-only until checked against finalized sale receipts.
// No payment authorization, live discovery, quotes, promotion or transaction construction.
const TOKEN='TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA',SOL='So11111111111111111111111111111111111111112';
const DBC='dbcij3LWUppWqq96dh6gJWwBifmcGfLSB5D4DuSMaqN',AUTH='FhVo3mqL8PW5pH5U2CN4XE33DokiyZnUwuGpH2hmHLuM';
const DAMM='cpamdpZCGKUy5JxQXB4dcpGPiikHawvSWAd6mEn1sGG',DAMM_AUTH='HLnpSz9h2S4hiLQ43rnSD9XkcUThA7B8hQMKmDaiTLcC';
const ATA='ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL',SYSTEM='11111111111111111111111111111111',CB='ComputeBudget111111111111111111111111111111';
const ALPHABET='123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';
const check=(ok,m)=>{if(!ok)throw Error(m)};
const nat=x=>Number.isSafeInteger(x)&&x>=0;
const addr=x=>typeof x==='string'&&/^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(x);
const sig=x=>typeof x==='string'&&/^[1-9A-HJ-NP-Za-km-z]{64,88}$/.test(x);
function amount(x){
 check(nat(x)||(typeof x==='string'&&/^(0|[1-9][0-9]{0,19})$/.test(x)),'Invalid chain amount');
 const n=BigInt(x);check(n<=18446744073709551615n,'Amount exceeds u64');return n;
}
function data(s,max){
 check(typeof s==='string'&&s.length>0&&s.length<=max,'Missing or oversized instruction data');
 let n=0n;for(const c of s){const i=ALPHABET.indexOf(c);check(i>=0,'Invalid base58');n=n*58n+BigInt(i)}
 const b=[];while(n){b.unshift(Number(n&255n));n>>=8n}for(const c of s){if(c!=='1')break;b.unshift(0)}return Buffer.from(b);
}
const events=[
 [170,'e445a52e51cb9a1d1b3c15d58aaabb93'],
 [195,'e445a52e51cb9a1dbd4233a826507599'],
 [172,'e445a52e51cb9a1dbb77f80dafff403f']
];
function checkedTransfer(ix,source,destination,authority,mint,decimals){
 const q=ix?.parsed?.info;
 check(ix?.programId===TOKEN&&ix.parsed.type==='transferChecked'&&q?.source===source&&q.destination===destination&&q.authority===authority&&q.mint===mint&&q.tokenAmount?.decimals===decimals,'Unexpected checked swap transfer');
 const n=amount(q.tokenAmount.amount);check(n>0n,'Zero swap transfer');return n;
}
export function inspectDbcBuyEvidence(receipt,s){return inspectSwap(receipt,s,'dbc',false)}
export function inspectDammBuyEvidence(receipt,s){return inspectSwap(receipt,s,'damm',false)}
// Candidate sell layout only; independent finalized sale evidence is not yet available.
export function inspectDbcSellFixtureLayout(receipt,s){return inspectSwap(receipt,s,'dbc',true)}
export function inspectDammSellFixtureLayout(receipt,s){return inspectSwap(receipt,s,'damm',true)}
function inspectSwap(receipt,s,route,sell){
 check(s?.network==='devnet'&&s.mode==='read-only'&&s.decimals===6,'Devnet six-decimal read-only swap scope required');
 const dbc=route==='dbc',program=dbc?DBC:DAMM,authority=dbc?AUTH:DAMM_AUTH;
 const scope=[s.pool,...(dbc?[s.config]:[]),s.baseVault,s.quoteVault,s.mint,s.eventAuthority,s.treasury];
 check(scope.every(addr)&&new Set([...scope,authority,program,TOKEN,SOL,SYSTEM,ATA,CB]).size===scope.length+7,'Invalid or aliased scope');
 const tx=receipt?.tx,m=tx?.meta,msg=tx?.transaction?.message,ixs=msg?.instructions,keys=msg?.accountKeys;
 check(receipt?.status==='unclassified'&&sig(receipt.signature)&&m?.err===null&&nat(tx.slot)&&receipt.slot===tx.slot&&tx.transaction.signatures?.[0]===receipt.signature&&nat(tx.blockTime)&&nat(tx.blockTime*1000)&&(receipt.time===undefined||receipt.time===tx.blockTime*1000)&&(receipt.order===undefined||nat(receipt.order)),'Missing successful scoped receipt');
 check(Array.isArray(keys)&&keys.every(k=>addr(k.pubkey)&&typeof k.signer==='boolean'&&typeof k.writable==='boolean')&&Array.isArray(ixs)&&Array.isArray(m.innerInstructions),'Expected parsed transaction');
 const names=keys.map(k=>k.pubkey),positions=new Map(names.map((k,i)=>[k,i]));
 check(positions.size===names.length&&m.preBalances?.length===names.length&&m.postBalances?.length===names.length,'Malformed account balances');
 const swaps=ixs.map((ix,index)=>({ix,index})).filter(x=>x.ix.programId===program);check(swaps.length===1,'Expected one scoped swap');
 const {ix,index}=swaps[0],a=ix.accounts;
 const p=dbc?1:0;
 check(a?.length===14+p&&a[0]===authority&&(!dbc||a[1]===s.config)&&a[1+p]===s.pool&&a[4+p]===s.baseVault&&a[5+p]===s.quoteVault&&a[6+p]===s.mint&&a[7+p]===SOL&&a[9+p]===TOKEN&&a[10+p]===TOKEN&&a[11+p]===program&&a[12+p]===s.eventAuthority&&a[13+p]===program&&a.every(k=>positions.has(k)),'Unsupported scoped swap account layout');
 const [wrapped,base,buyer]=[a[(sell?3:2)+p],a[(sell?2:3)+p],a[8+p]],payer=names[0];
 check(new Set([...scope.filter(k=>k!==s.treasury),authority,program,TOKEN,SOL,SYSTEM,ATA,CB,wrapped,base,buyer]).size===scope.length+9&&buyer!==wrapped&&buyer!==base&&s.treasury!==wrapped&&s.treasury!==base,'Aliased swap participants');
 check(![...scope.filter(k=>k!==s.treasury),authority,program,TOKEN,SOL,SYSTEM,ATA,CB,wrapped,base].includes(payer)&&keys[0].signer===true&&keys[positions.get(buyer)].signer===true&&keys.every(k=>!k.signer||k.pubkey===payer||k.pubkey===buyer)&&tx.transaction.signatures.length===keys.filter(k=>k.signer).length&&tx.transaction.signatures.every(sig),'Unexpected signer scope');
 check(!sell||payer===buyer,'Sponsored sell fixture layout unsupported');
 check([buyer,wrapped,base,s.pool,s.baseVault,s.quoteVault,payer].every(k=>keys[positions.get(k)]?.writable===true),'Missing writable swap account');
 const raw=data(ix.data,40),selector=raw.subarray(0,8).toString('hex');
 // Legacy DBC exact-in buy is now independently observed in finalized funded
 // devnet buyer and buyback receipts. Do not extend synthetic sell support.
 const legacyExactIn=raw.length===24&&selector==='f8c69e91e17587c8';
 const swap2ExactIn=raw.length===25&&selector==='414b3f4ceb5b5b88'&&raw[24]===0;
 check(dbc?(swap2ExactIn||(!sell&&legacyExactIn)):legacyExactIn,'Unsupported scoped swap selector');
 const exactIn=raw.readBigUInt64LE(8),minOut=raw.readBigUInt64LE(16);check(exactIn>0n&&minOut>0n,'Missing exact input/minimum output');
 const groups=new Map();
 for(const g of m.innerInstructions){check(nat(g.index)&&g.index<ixs.length&&Array.isArray(g.instructions)&&!groups.has(g.index),'Ambiguous CPI group');groups.set(g.index,g.instructions)}
 const swapInner=groups.get(index)??[];
 const envelopes=dbc?events:[[196,'e445a52e51cb9a1dbd4233a826507599']];
 check(swapInner.length===2+envelopes.length,'Unsupported swap CPI envelope');
 const input=sell?checkedTransfer(swapInner[0],base,s.baseVault,buyer,s.mint,6):checkedTransfer(swapInner[0],wrapped,s.quoteVault,buyer,SOL,9),output=sell?checkedTransfer(swapInner[1],s.quoteVault,wrapped,authority,SOL,9):checkedTransfer(swapInner[1],s.baseVault,base,authority,s.mint,6);
 check(input===exactIn&&output>=minOut,'Swap amounts disagree with instruction');
 for(const [i,[length,prefix]] of envelopes.entries()){
  const e=swapInner[i+2];check(e.programId===program&&e.accounts?.length===1&&e.accounts[0]===s.eventAuthority,'Unexpected event CPI');
  const bytes=data(e.data,300);check(bytes.length===length&&bytes.subarray(0,16).toString('hex')===prefix,'Unknown event envelope');
 }
 // Exact token and native balance reconciliation. Only the two vaults and buyer's
 // receiving account may retain token rows; the transient wrapped account must close.
 const pre=readTokenRows(m.preTokenBalances),post=readTokenRows(m.postTokenBalances);
 function readTokenRows(rows){
  check(Array.isArray(rows),'Missing token balance rows');const map=new Map();
  for(const r of rows){
   const k=names[r.accountIndex],expected=k===base?[s.mint,buyer,6]:k===s.baseVault?[s.mint,authority,6]:k===s.quoteVault?[SOL,authority,9]:null;
   check(nat(r.accountIndex)&&expected&&!map.has(k)&&r.mint===expected[0]&&r.owner===expected[1]&&r.programId===TOKEN&&r.uiTokenAmount?.decimals===expected[2],'Unclassified token account or ownership');
   map.set(k,amount(r.uiTokenAmount.amount));
  }return map;
 }
 check(pre.has(s.baseVault)&&pre.has(s.quoteVault)&&post.has(s.baseVault)&&post.has(s.quoteVault)&&post.has(base),'Missing scoped balances');
 const before=pre.get(base)??0n,after=post.get(base);
 check(sell?pre.has(base)&&before-after===input&&post.get(s.baseVault)-pre.get(s.baseVault)===input&&pre.get(s.quoteVault)-post.get(s.quoteVault)===output:after-before===output&&pre.get(s.baseVault)-post.get(s.baseVault)===output&&post.get(s.quoteVault)-pre.get(s.quoteVault)===input,'Swap vault or buyer amount mismatch');
 const nativePre=m.preBalances.map(amount),nativePost=m.postBalances.map(amount),expected=new Map(names.map(k=>[k,0n]));
 function delta(k,n){check(expected.has(k),'Unexpected native account');expected.set(k,expected.get(k)+n)}
 function movement(from,to,n){delta(from,-n);delta(to,n)}
 const fee=amount(m.fee);check(fee>0n,'Missing transaction fee');delta(payer,-fee);
 let sponsorship=0n,wrapRent=0n,baseRent=0n,stage=0,seenBase=false;const seenBudget=new Set();
 function ataRent(i,k,mint){
  const p=ixs[i]?.parsed,q=p?.info,inner=groups.get(i)??[];
  const funder=q?.source;
  check(ixs[i].programId===ATA&&p.type==='createIdempotent'&&q?.account===k&&(funder===payer||(!dbc&&funder===buyer))&&q.wallet===buyer&&q.mint===mint&&q.tokenProgram===TOKEN&&q.systemProgram===SYSTEM,'Unexpected ATA creation');
  if(k===base&&pre.has(base)){check(inner.length===0&&nativePre[positions.get(k)]>0n,'Invalid existing base ATA');return 0n}
  check(nativePre[positions.get(k)]===0n&&inner.length===4,'Missing fresh canonical ATA');
  const [size,create,immutable,init]=inner,cr=create.parsed?.info;
  check(size.programId===TOKEN&&size.parsed?.type==='getAccountDataSize'&&size.parsed.info?.mint===mint&&create.programId===SYSTEM&&create.parsed?.type==='createAccount'&&cr?.source===funder&&cr.newAccount===k&&cr.owner===TOKEN&&cr.space===165&&immutable.programId===TOKEN&&immutable.parsed?.type==='initializeImmutableOwner'&&immutable.parsed.info?.account===k&&init.programId===TOKEN&&init.parsed?.type==='initializeAccount3'&&init.parsed.info?.account===k&&init.parsed.info?.mint===mint&&init.parsed.info?.owner===buyer,'Unexpected ATA CPI');
  const rent=amount(cr.lamports);check(rent>0n,'Zero ATA funding');movement(funder,k,rent);return rent;
 }
 for(const [i,outer] of ixs.entries()){
  const p=outer.parsed,q=p?.info,inner=groups.get(i)??[];
  if(i===index){check(stage===(sell?1:4),'Swap not preceded by expected wrapped account setup');if(sell)movement(s.quoteVault,wrapped,output);else movement(wrapped,s.quoteVault,input);stage=5;continue}
  if(stage===0&&outer.programId===CB){const b=data(outer.data,20),op=b[0];check(!seenBudget.has(op)&&((op===2&&b.length===5)||(op===3&&b.length===9))&&!p&&outer.accounts?.length===0&&!inner.length,'Unexpected budget instruction');seenBudget.add(op);continue}
  if(!sell&&stage===0&&outer.programId===SYSTEM&&p?.type==='transfer'&&q?.source===payer&&q.destination===buyer&&payer!==buyer){check(!sponsorship&&!inner.length,'Repeated sponsorship');sponsorship=amount(q.lamports);check(sponsorship>0n,'Zero sponsorship');movement(payer,buyer,sponsorship);continue}
  if(stage===0&&outer.programId===ATA&&q?.account===wrapped){wrapRent=ataRent(i,wrapped,SOL);stage=1;continue}
  if(stage===1&&outer.programId===ATA&&q?.account===base){check(!seenBase,'Repeated base ATA');seenBase=true;baseRent=ataRent(i,base,s.mint);continue}
  if(!sell&&stage===1&&outer.programId===SYSTEM&&p?.type==='transfer'&&q?.source===buyer&&q.destination===wrapped){check(!inner.length&&amount(q.lamports)===input,'Wrapped funding mismatch');movement(buyer,wrapped,input);stage=3;continue}
  if(!sell&&stage===3&&outer.programId===TOKEN&&p?.type==='syncNative'&&q?.account===wrapped){check(!inner.length,'Unexpected sync CPI');stage=4;continue}
  if(stage===5&&outer.programId===TOKEN&&p?.type==='closeAccount'&&q?.account===wrapped&&q.owner===buyer&&q.destination===buyer){check(!inner.length,'Unexpected close CPI');movement(wrapped,buyer,wrapRent+(sell?output:0n));stage=6;continue}
  throw Error('Unclassified outer swap instruction');
 }
 check(stage===6&&wrapRent>0n&&(pre.has(base)||seenBase)&&nativePost[positions.get(wrapped)]===0n,'Incomplete wrap/base settlement');
 check(names.every((k,i)=>nativePost[i]-nativePre[i]===expected.get(k)),'Native balance/rent reconciliation mismatch');
 if(sell)return {network:'devnet',status:'synthetic-sell-layout-consistency-only',signature:receipt.signature,slot:tx.slot,time:tx.blockTime*1000,wallet:buyer,kind:'sell-fixture',baseAccount:base,preTokenAmount:String(before),postTokenAmount:String(after),tokenDebit:String(input),swapOutputLamports:String(output),transactionFeeLamports:String(fee),actualSellLayoutVerified:false,holdingAgeVerified:false,spendableTokenAmount:'0',transactionsSent:0};
 const kind=buyer===s.treasury?'treasury-buyback':payer!==buyer?'sponsored-buy':'self-funded-buy';
 return {network:'devnet',status:dbc?'observed-dbc-buy-evidence':'observed-damm-buy-evidence',signature:receipt.signature,slot:tx.slot,time:tx.blockTime*1000,wallet:buyer,kind,baseAccount:base,preTokenAmount:String(before),postTokenAmount:String(after),tokenCredit:String(output),swapInputLamports:String(input),sponsorFundingLamports:String(sponsorship),transactionFeeLamports:String(fee),wrappedAccountFundingLamports:String(wrapRent),baseAccountFundingLamports:String(baseRent),eligibleTraderVerified:false,holdingAgeVerified:false,spendableTokenAmount:'0',transactionsSent:0};
}
