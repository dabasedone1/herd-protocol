// Narrow, read-only consistency audit for parsed legacy-SPL delivery-only receipts.
// Caller supplies frozen public addresses; never derives signing authority or spendable funds.
const TOKEN='TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA';
const ATA='ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL';
const SYSTEM='11111111111111111111111111111111';
const CB='ComputeBudget111111111111111111111111111111';
const check=(ok,m)=>{if(!ok)throw Error(m)};
const nat=x=>Number.isSafeInteger(x)&&x>=0;
const address=x=>typeof x==='string'&&x.length>0&&x.length<=64;
const amount=x=>{
 check(typeof x==='string'&&/^(0|[1-9][0-9]{0,19})$/.test(x),'Invalid token amount');
 const n=BigInt(x);check(n<2n**64n,'Amount overflow');return n;
};
const parsed=(ix,program,type,fields)=>{
 const p=ix?.parsed;
 check(ix?.programId===program&&p?.type===type&&Object.entries(fields).every(([k,v])=>p.info?.[k]===v),'Unexpected parsed instruction');
 return p.info;
};
export function auditDropPacket({network,receipt:t,scope}){
 const {payer,treasury,source,mint,recipients}=scope??{};
 check(network==='devnet'&&[payer,treasury,source,mint].every(address)&&Array.isArray(recipients)&&recipients.length>0&&recipients.length<=5000,'Devnet delivery evidence scope required');
 const owners=recipients.map(r=>r?.wallet),destinations=recipients.map(r=>r?.destination);
 const nonpayer=[treasury,source,mint,...owners,...destinations,TOKEN,ATA,SYSTEM,CB];
 check(nonpayer.every(address)&&new Set(nonpayer).size===nonpayer.length&&(payer===treasury||!nonpayer.includes(payer)),'Aliased or duplicate packet scope');
 const m=t?.meta,msg=t?.transaction?.message;
 check(m?.err===null&&nat(t.slot)&&nat(t.blockTime)&&Array.isArray(msg?.accountKeys)&&Array.isArray(msg.instructions)&&Array.isArray(m.innerInstructions)&&nat(m.fee),'Incomplete successful delivery receipt');
 const names=msg.accountKeys.map(k=>k.pubkey),index=new Map(names.map((k,i)=>[k,i]));
 const signers=new Set([payer,treasury]),writable=new Set([payer,source,...destinations]);
 const expected=new Set([payer,...nonpayer]);
 check(index.size===names.length&&names[0]===payer&&names.every(k=>expected.has(k))&&[payer,treasury,source,mint,TOKEN,...owners,...destinations].every(k=>index.has(k)),'Unexpected packet accounts');
 for(const k of msg.accountKeys)check(k.signer===signers.has(k.pubkey)&&k.writable===writable.has(k.pubkey),'Untrusted signer or writable account');
 for(const list of [m.preBalances,m.postBalances])check(Array.isArray(list)&&list.length===names.length&&list.every(nat),'Invalid native balance vector');
 const preNative=k=>BigInt(m.preBalances[index.get(k)]),postNative=k=>BigInt(m.postBalances[index.get(k)]);
 const nativeDeltas=new Map(names.map(k=>[k,0n]));
 const tokenOwners=new Map([[source,treasury],...recipients.map(r=>[r.destination,r.wallet])]);
 function balances(rows){
  check(Array.isArray(rows),'Missing token balance rows');const map=new Map();
  for(const r of rows){
   const key=names[r.accountIndex];
   check(nat(r.accountIndex)&&tokenOwners.has(key)&&!map.has(key)&&r.mint===mint&&r.owner===tokenOwners.get(key)&&r.programId===TOKEN&&r.uiTokenAmount?.decimals===6,'Unexpected token balance row');
   map.set(key,amount(r.uiTokenAmount.amount));
  }
  return map;
 }
 const pre=balances(m.preTokenBalances),post=balances(m.postTokenBalances);
 check(pre.has(source)&&post.has(source)&&preNative(source)>0n&&post.size===recipients.length+1&&[...pre.keys()].every(k=>preNative(k)>0n),'Missing inventory or recipient token balance');
 const inner=new Map();
 for(const g of m.innerInstructions){
  check(nat(g.index)&&g.index<msg.instructions.length&&!inner.has(g.index)&&Array.isArray(g.instructions),'Invalid inner instruction group');
  inner.set(g.index,g.instructions);
 }
 const recipientByDest=new Map(recipients.map(r=>[r.destination,r])),created=new Set(),transferred=new Set(),ataSeen=new Set();
 let rent=0n,compute=0,nonCompute=false;
 for(const [i,ix] of msg.instructions.entries()){
  const children=inner.get(i)??[];inner.delete(i);
  if(ix.programId===CB){
   check(!nonCompute&&++compute<=2&&Array.isArray(ix.accounts)&&ix.accounts.length===0&&children.length===0,'Unexpected compute budget instruction');
   continue;
  }
  nonCompute=true;
  if(ix.programId===ATA){
   const q=ix.parsed?.info,r=recipientByDest.get(q?.account);
   check(r&&!ataSeen.has(r.destination)&&!transferred.has(r.destination),'ATA outside frozen packet or repeated');
   parsed(ix,ATA,'createIdempotent',{account:r.destination,mint,source:payer,systemProgram:SYSTEM,tokenProgram:TOKEN,wallet:r.wallet});
   ataSeen.add(r.destination);
   if(pre.has(r.destination)){
    check(children.length===0&&preNative(r.destination)>0n,'Existing account has unexpected creation');
   }else{
    check(children.length===4&&preNative(r.destination)===0n,'Missing new ATA creation evidence');
    parsed(children[0],TOKEN,'getAccountDataSize',{mint});
    const creation=parsed(children[1],SYSTEM,'createAccount',{newAccount:r.destination,owner:TOKEN,source:payer,space:165});
    check(nat(creation.lamports)&&creation.lamports>0,'Invalid ATA rent');
    parsed(children[2],TOKEN,'initializeImmutableOwner',{account:r.destination});
    parsed(children[3],TOKEN,'initializeAccount3',{account:r.destination,mint,owner:r.wallet});
    const cost=BigInt(creation.lamports);nativeDeltas.set(r.destination,cost);rent+=cost;created.add(r.destination);
   }
  }else{
   const r=recipientByDest.get(ix.parsed?.info?.destination);
   check(r&&!transferred.has(r.destination)&&children.length===0&&(pre.has(r.destination)||created.has(r.destination)),'Unexpected or unfunded recipient transfer');
   const q=parsed(ix,TOKEN,'transferChecked',{source,destination:r.destination,authority:treasury,mint});
   check(q.tokenAmount?.decimals===6&&amount(q.tokenAmount.amount)===10000000n&&post.get(r.destination)-(pre.get(r.destination)??0n)===10000000n,'Incorrect recipient credit');
   transferred.add(r.destination);
  }
 }
 check(inner.size===0&&transferred.size===recipients.length,'Incomplete packet delivery');
 const debit=BigInt(recipients.length)*10000000n;
 check(pre.get(source)-post.get(source)===debit,'Source token debit mismatch');
 const fee=BigInt(m.fee);nativeDeltas.set(payer,-fee-rent);
 for(const k of names)check(postNative(k)-preNative(k)===nativeDeltas.get(k),'Unexpected native balance delta');
 return {network:'devnet',status:'delivery-cost-and-token-deltas-reconciled',recipientCount:recipients.length,newAccounts:created.size,tokenDebitRaw:String(debit),feeLamports:String(fee),rentLamports:String(rent),deliveryCostLamports:String(fee+rent),rawReceiptSourceAuthenticated:false,historyComplete:false,spendableTokenAmount:'0',transactionsSent:0};
}
