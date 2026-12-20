// Read-only decoding of the observed self-paid DBC and DAMM SOL claims.
// Historical evidence only, never a spendable credit or an executable intent.
import {inspectClaimEvidence} from './claim-evidence.mjs';
const TOKEN='TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA',SOL='So11111111111111111111111111111111111111112';
const TOKEN22='TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb';
const ATA='ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL',SYSTEM='11111111111111111111111111111111',CB='ComputeBudget111111111111111111111111111111';
const ABC='123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';
const check=(ok,msg)=>{if(!ok)throw Error(msg)};
const nat=x=>Number.isSafeInteger(x)&&x>=0;
const addr=x=>typeof x==='string'&&/^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(x);
const sig=x=>typeof x==='string'&&/^[1-9A-HJ-NP-Za-km-z]{64,88}$/.test(x);
const ROUTES={
 dbc:{program:'dbcij3LWUppWqq96dh6gJWwBifmcGfLSB5D4DuSMaqN',authority:'FhVo3mqL8PW5pH5U2CN4XE33DokiyZnUwuGpH2hmHLuM',eventLength:64,eventPrefix:'e445a52e51cb9a1d1a5375f05cca70fe'},
 damm:{program:'cpamdpZCGKUy5JxQXB4dcpGPiikHawvSWAd6mEn1sGG',authority:'HLnpSz9h2S4hiLQ43rnSD9XkcUThA7B8hQMKmDaiTLcC',eventLength:128,eventPrefix:'e445a52e51cb9a1dc6b6b734610c3138'}
};
function amount(x){check(nat(x)||(typeof x==='string'&&/^(0|[1-9][0-9]{0,19})$/.test(x)),'Invalid exact chain amount');const n=BigInt(x);check(n<2n**64n,'Amount overflow');return n}
function data(s,max){
 check(typeof s==='string'&&s.length>0&&s.length<=max,'Invalid instruction bytes');
 let n=0n;for(const c of s){const i=ABC.indexOf(c);check(i>=0,'Invalid base58');n=n*58n+BigInt(i)}
 const out=[];while(n){out.unshift(Number(n&255n));n>>=8n}for(const c of s){if(c!=='1')break;out.unshift(0)}return Buffer.from(out);
}
function parsed(ix,program,type){check(ix?.programId===program&&ix.parsed?.type===type&&ix.parsed.info,'Unexpected parsed instruction');return ix.parsed.info}
export function validateSelfPaidClaimScope(s){
 check(s?.network==='devnet'&&s.mode==='read-only'&&Object.hasOwn(ROUTES,s.route),'Devnet read-only claim only');
 const r=ROUTES[s.route],dbc=s.route==='dbc';
 check(s.program===r.program&&s.quoteMint===SOL&&s.quoteTokenProgram===TOKEN&&s.baseTokenProgram===TOKEN&&s.payer===s.claimer&&s.claimer===s.treasury,'Unsupported self-paid claim scope');
 const distinct=[s.pool,s.baseVault,s.quoteVault,s.mint,s.baseReceiver,s.receiver,s.treasury,s.eventAuthority,...(dbc?[s.config]:[s.position,s.positionNft,s.positionNftMint]),r.authority,r.program,TOKEN,SOL,ATA,SYSTEM,CB];
 check(distinct.every(addr)&&new Set(distinct).size===distinct.length,'Invalid or aliased claim scope');
 return s;
}
export function inspectSelfPaidClaim(receipt,s){
 validateSelfPaidClaimScope(s);const r=ROUTES[s.route],dbc=s.route==='dbc';
 const t=receipt?.tx,m=t?.meta,msg=t?.transaction?.message,ixs=msg?.instructions,ak=msg?.accountKeys;
 check(receipt?.status==='unclassified'&&sig(receipt.signature)&&m?.err===null&&nat(t.slot)&&t.slot===receipt.slot&&t.transaction.signatures?.length===1&&t.transaction.signatures[0]===receipt.signature&&nat(t.blockTime)&&nat(t.blockTime*1000)&&(receipt.time===undefined||receipt.time===t.blockTime*1000)&&(receipt.order===undefined||nat(receipt.order)),'Missing successful scoped receipt');
 check(Array.isArray(ak)&&ak.every(k=>addr(k.pubkey)&&typeof k.signer==='boolean'&&typeof k.writable==='boolean')&&Array.isArray(ixs)&&Array.isArray(m.innerInstructions),'Missing parsed claim metadata');
 const names=ak.map(k=>k.pubkey),index=new Map(names.map((k,i)=>[k,i]));
 check(index.size===names.length&&names[0]===s.treasury&&ak[0].signer===true&&ak[0].writable===true&&ak.slice(1).every(k=>!k.signer)&&m.preBalances?.length===names.length&&m.postBalances?.length===names.length,'Unexpected payer or account shape');
 const evidence=inspectClaimEvidence(receipt,s),claimed=amount(evidence.vaultDebitLamports);
 const ci=ixs.findIndex(ix=>ix.programId===r.program),claim=ixs[ci];
 check(claim.accounts[3]===s.baseReceiver&&[s.receiver,s.baseReceiver,s.quoteVault,s.baseVault,...(dbc?[s.pool]:[s.position])].every(k=>ak[index.get(k)]?.writable===true),'Claim receiver or writable scope mismatch');
 const raw=data(claim.data,64);
 if(dbc)check(raw.readBigUInt64LE(16)>=claimed,'Claim exceeds maximum encoded quote amount');
 const groups=new Map();
 for(const g of m.innerInstructions){check(nat(g.index)&&g.index<ixs.length&&Array.isArray(g.instructions)&&!groups.has(g.index),'Ambiguous claim CPI group');groups.set(g.index,g.instructions)}
 const delta=k=>{const i=index.get(k);check(i!==undefined,'Missing native account');return amount(m.postBalances[i])-amount(m.preBalances[i])};
 // The only supported layout creates and closes the fresh WSOL account,
 // with at most an idempotent check of an already existing base ATA.
 const budget=new Set();let nativeCreated=false,baseChecked=false,closed=false,rent=0n;
 for(const [i,ix] of ixs.entries()){
  const children=groups.get(i)??[];
  if(i===ci){
   check(nativeCreated&&!closed&&children.length===2,'Unsupported claim CPI count');
   const tr=parsed(children[0],TOKEN,'transferChecked');
   check(tr.source===s.quoteVault&&tr.destination===s.receiver&&tr.authority===r.authority&&tr.mint===SOL&&tr.tokenAmount?.decimals===9&&amount(tr.tokenAmount.amount)===claimed,'Claim transfer mismatch');
   const ev=children[1],bytes=data(ev.data,200);
   check(ev.programId===r.program&&ev.accounts?.length===1&&ev.accounts[0]===s.eventAuthority&&bytes.length===r.eventLength&&bytes.subarray(0,16).toString('hex')===r.eventPrefix,'Unsupported claim event envelope');
  }else if(ix.programId===CB){
   const bytes=data(ix.data,16);
   check(!ix.parsed&&ix.accounts?.length===0&&children.length===0&&!nativeCreated&&!baseChecked&&i<ci&&((bytes[0]===2&&bytes.length===5)||(bytes[0]===3&&bytes.length===9))&&!budget.has(bytes[0]),'Unsupported compute budget instruction');
   budget.add(bytes[0]);
  }else if(ix.programId===ATA){
   const q=parsed(ix,ATA,'createIdempotent');
   check(i<ci&&q.wallet===s.treasury&&q.source===s.treasury&&q.systemProgram===SYSTEM&&q.tokenProgram===TOKEN,'ATA payer or program mismatch');
   if(q.account===s.baseReceiver){
    check(!baseChecked&&!nativeCreated&&q.mint===s.mint&&children.length===0,'Unexpected base ATA creation or duplicate');baseChecked=true;
   }else{
    check(q.account===s.receiver&&q.mint===SOL&&!nativeCreated&&children.length===4,'Unexpected wrapped ATA layout');nativeCreated=true;
    const size=parsed(children[0],TOKEN,'getAccountDataSize');
    const create=parsed(children[1],SYSTEM,'createAccount');
    const immutable=parsed(children[2],TOKEN,'initializeImmutableOwner');
    const init=parsed(children[3],TOKEN,'initializeAccount3');
    check(size.mint===SOL&&create.newAccount===s.receiver&&create.source===s.treasury&&create.owner===TOKEN&&create.space===165&&immutable.account===s.receiver&&init.account===s.receiver&&init.mint===SOL&&init.owner===s.treasury,'Wrapped ATA CPI mismatch');
    rent=amount(create.lamports);check(rent>0n,'Missing wrapped account funding');
   }
  }else{
   const q=parsed(ix,TOKEN,'closeAccount');
   check(i===ixs.length-1&&i>ci&&!closed&&children.length===0&&q.account===s.receiver&&q.destination===s.treasury&&q.owner===s.treasury,'Unexpected claim close');closed=true;
  }
 }
 check(nativeCreated&&closed&&amount(m.preBalances[index.get(s.receiver)])===0n&&amount(m.postBalances[index.get(s.receiver)])===0n,'Wrapped SOL account not fresh and closed');
 // Reconcile EVERY token account row, including the inert position NFT.
 const expected=new Map([[s.baseReceiver,[s.mint,s.treasury,6]],[s.baseVault,[s.mint,r.authority,6]],[s.quoteVault,[SOL,r.authority,9]],...(dbc?[]:[[s.positionNft,[s.positionNftMint,s.treasury,0]]])]);
 const rows=list=>{
  check(Array.isArray(list)&&list.length===expected.size,'Unexpected claim token balances');const out=new Map();
  for(const row of list){check(nat(row.accountIndex)&&row.accountIndex<names.length,'Invalid token balance index');const account=names[row.accountIndex],exp=expected.get(account);
   check(exp&&!out.has(account)&&row.mint===exp[0]&&row.owner===exp[1]&&row.uiTokenAmount?.decimals===exp[2]&&row.programId===(account===s.positionNft&&!dbc?TOKEN22:TOKEN),'Claim token identity mismatch');
   out.set(account,amount(row.uiTokenAmount.amount));
  }return out;
 };
 const pre=rows(m.preTokenBalances),post=rows(m.postTokenBalances);
 for(const k of expected.keys())check(pre.get(k)-post.get(k)===(k===s.quoteVault?claimed:0n),'Unexplained claim token movement');
 if(!dbc)check(pre.get(s.positionNft)===1n,'Position NFT balance mismatch');
 const fee=amount(m.fee);check(fee>0n&&claimed>=fee,'Claim fee exceeds proceeds');
 // Account funding is returned to the same payer in this envelope; it
 // must not be treated as fee income. Native balance arrays are exact.
 for(const k of names)check(delta(k)===(k===s.quoteVault?-claimed:k===s.treasury?claimed-fee:0n),'Unexplained native claim movement');
 check(amount(m.preBalances[0])>=rent+fee,'Insufficient observed temporary funding');
 return {...evidence,kind:'self-paid-claim',status:'observed-self-paid-claim-not-spendable',time:t.blockTime*1000,treasury:s.treasury,observedFeeLamports:String(claimed),transactionFeeLamports:String(fee),refundedTemporaryFundingLamports:String(rent),observedNetTreasuryIncreaseLamports:String(claimed-fee),completeHistoryVerified:false,programEntitlementVerified:false,spendableLamports:'0',transactionsSent:0};
}
