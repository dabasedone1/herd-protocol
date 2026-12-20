// Deterministic unsigned transaction and exact Turnkey policy DRAFT.
// No RPC, credentials, signing, policy mutation or broadcast. No live authority.
import {createHash} from 'node:crypto';
import {PublicKey,Transaction,TransactionInstruction,SystemProgram} from '@solana/web3.js';
import {DYNAMIC_BONDING_CURVE_PROGRAM_ID,deriveDbcPoolAddress,deriveDbcPoolAuthority,deriveDbcTokenVaultAddress,deriveDbcEventAuthority,deriveDammV2PoolAddress,DAMM_V2_MIGRATION_FEE_ADDRESS} from '@meteora-ag/dynamic-bonding-curve-sdk';
const TOKEN=new PublicKey('TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA'),ATA=new PublicKey('ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL'),WSOL=new PublicKey('So11111111111111111111111111111111111111112');
const DAMM=new PublicKey('cpamdpZCGKUy5JxQXB4dcpGPiikHawvSWAd6mEn1sGG'), SYS=SystemProgram.programId;
const check=(x,m)=>{if(!x)throw Error(m)};
const pub=x=>{check(typeof x==='string','Public key required');const p=new PublicKey(x);check(p.toBase58()===x&&!p.equals(PublicKey.default),'Canonical non-default public key required');return p};
const nat=x=>{check(typeof x==='string'&&/^(0|[1-9][0-9]{0,19})$/.test(x),'Exact unsigned integer required');const b=BigInt(x);check(b<2n**64n,'u64 exceeded');return b};
const pos=x=>{const b=nat(x);check(b>0n,'Nonzero amount required');return b};
const sha=x=>createHash('sha256').update(x).digest('hex');
const uuid=x=>typeof x==='string'&&/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(x);
const ata=(owner,mint)=>PublicKey.findProgramAddressSync([owner.toBuffer(),TOKEN.toBuffer(),mint.toBuffer()],ATA)[0];
const pda=(program,seeds)=>PublicKey.findProgramAddressSync(seeds,program)[0];
const key=(pubkey,isSigner=false,isWritable=false)=>({pubkey,isSigner,isWritable});
const ix=(programId,keys,data)=>new TransactionInstruction({programId,keys,data});
const writeU64=(prefix,a,b)=>{const buf=Buffer.alloc(prefix.length+(b===undefined?8:16));prefix.copy(buf);buf.writeBigUInt64LE(a,prefix.length);if(b!==undefined)buf.writeBigUInt64LE(b,prefix.length+8);return buf};
const close=(payer,wrapped)=>ix(TOKEN,[key(wrapped,false,true),key(payer,false,true),key(payer,true)],Buffer.from([9]));
const tokenTransfer=(payer,source,mint,dest,amount)=>ix(TOKEN,[key(source,false,true),key(mint),key(dest,false,true),key(payer,true)],Buffer.concat([writeU64(Buffer.from([12]),amount),Buffer.from([6])]));
const createAta=(payer,owner,mint)=>ix(ATA,[key(payer,true,true),key(ata(owner,mint),false,true),key(owner),key(mint),key(SYS),key(TOKEN)],Buffer.from([1]));
function scopeKeys(s){
 check(s?.network==='devnet'||s?.network==='mainnet-beta','Explicit network required');
 const payer=pub(s.execution),treasury=pub(s.treasury),mint=pub(s.mint),config=pub(s.config),pool=pub(s.dbcPool);
 check(new Set([payer,treasury,mint,config,pool,WSOL,TOKEN,ATA,DAMM,DYNAMIC_BONDING_CURVE_PROGRAM_ID].map(String)).size===10&&pool.equals(deriveDbcPoolAddress(WSOL,mint,config)),'Aliased or incorrect DBC scope');
 const result={payer,treasury,mint,config,pool,base:ata(payer,mint),wrapped:ata(payer,WSOL),vaultA:deriveDbcTokenVaultAddress(pool,mint),vaultB:deriveDbcTokenVaultAddress(pool,WSOL),authority:deriveDbcPoolAuthority(),event:deriveDbcEventAuthority()};
 if(s.dammPool!==undefined){
  const d=pub(s.dammPool);check(d.equals(deriveDammV2PoolAddress(DAMM_V2_MIGRATION_FEE_ADDRESS[6],mint,WSOL)),'Wrong migrated pool PDA');
  result.dammPool=d;result.dammAuthority=pda(DAMM,[Buffer.from('pool_authority')]);
  result.dammVaultA=pda(DAMM,[Buffer.from('token_vault'),mint.toBuffer(),d.toBuffer()]);result.dammVaultB=pda(DAMM,[Buffer.from('token_vault'),WSOL.toBuffer(),d.toBuffer()]);
  result.dammEvent=pda(DAMM,[Buffer.from('__event_authority')]);
  if(s.positionNft!==undefined){result.nft=pub(s.positionNft);result.position=pda(DAMM,[Buffer.from('position'),result.nft.toBuffer()]);result.positionNftAccount=pda(DAMM,[Buffer.from('position_nft_account'),result.nft.toBuffer()]);}
 }
 return result;
}
const accountMeta=(list,signers,writables)=>list.map((k,i)=>key(k,signers.includes(i),writables.includes(i)));
export function draftScopedIntent({scope,route,params,blockhash,quotedFeeLamports,maxFeeLamports,maxDebitLamports,maxTokenDebitAtomic,approvalUsers,transactionsEnabled}){
 check(transactionsEnabled===false,'Draft mode requires disabled transactions');
 check(Array.isArray(approvalUsers)&&approvalUsers.length===2&&approvalUsers.every(uuid)&&approvalUsers[0]!==approvalUsers[1],'Two independent policy approvers required for draft');
 const s=scopeKeys(scope),{payer,treasury,mint,config,pool,base,wrapped,vaultA,vaultB,authority,event}=s;
 const fee=pos(quotedFeeLamports),feeCap=pos(maxFeeLamports),debitCap=pos(maxDebitLamports),tokenCap=nat(maxTokenDebitAtomic);
 check(fee<=feeCap,'Fee exceeds cap');const hash=pub(blockhash).toBase58();
 const tx=new Transaction({feePayer:payer,recentBlockhash:hash});let debit=fee,tokenDebit=0n;
 const recipient=x=>{const p=pub(x);check(![payer,treasury,mint,config,pool,base,wrapped,vaultA,vaultB,WSOL,TOKEN,ATA,DAMM,DYNAMIC_BONDING_CURVE_PROGRAM_ID].some(k=>k.equals(p)),'Excluded recipient');return p};
 const inputs=Object.keys(params||{}).sort().join(',');
 const fields=(...names)=>check(inputs===names.sort().join(','),'Unexpected route parameters');
 if(route==='dbc-claim'){
  fields('maxQuoteLamports');const limit=pos(params.maxQuoteLamports);
  tx.add(ix(DYNAMIC_BONDING_CURVE_PROGRAM_ID,accountMeta([authority,config,pool,base,wrapped,vaultA,vaultB,mint,WSOL,payer,TOKEN,TOKEN,event,DYNAMIC_BONDING_CURVE_PROGRAM_ID],[9],[2,3,4,5,6]),writeU64(Buffer.from('08ec5931987db151','hex'),0n,limit)));
 }else if(route==='damm-claim'){
  fields();check(s.position&&s.positionNftAccount,'Position scope required');
  tx.add(ix(DAMM,accountMeta([s.dammAuthority,s.dammPool,s.position,base,wrapped,s.dammVaultA,s.dammVaultB,mint,WSOL,s.positionNftAccount,payer,TOKEN,TOKEN,s.dammEvent,DAMM],[10],[2,3,4,5,6]),Buffer.from('b4269a118521a2d3','hex')));
 }else if(route==='unwrap'){
  fields();tx.add(close(payer,wrapped));
 }else if(route==='reward'){
  fields('recipients');check(Array.isArray(params.recipients)&&params.recipients.length>=1&&params.recipients.length<=5,'Draft batch limit 5');
  const seen=new Set();
  for(const r of params.recipients){check(Object.keys(r).sort().join(',')==='lamports,wallet','Unexpected recipient fields');const dest=recipient(r.wallet),amount=pos(r.lamports);check(!seen.has(String(dest)),'Duplicate recipient');seen.add(String(dest));debit+=amount;tx.add(SystemProgram.transfer({fromPubkey:payer,toPubkey:dest,lamports:amount}));}
 }else if(route==='airdrop'){
  fields('recipient','tokenAtomic','createRecipientAta','maxRentLamports');
  const dest=recipient(params.recipient);tokenDebit=pos(params.tokenAtomic);check(typeof params.createRecipientAta==='boolean','Explicit ATA mode required');
  const rent=nat(params.maxRentLamports);check(params.createRecipientAta?rent>0n:rent===0n,'Rent budget mismatch');debit+=rent;
  if(params.createRecipientAta)tx.add(createAta(payer,dest,mint));tx.add(tokenTransfer(payer,base,mint,ata(dest,mint),tokenDebit));
 }else if(route==='dbc-buyback'||route==='damm-buyback'){
  fields('inputLamports','minimumTokenAtomic','maxRentLamports');
  const amount=pos(params.inputLamports),minimum=pos(params.minimumTokenAtomic),rent=pos(params.maxRentLamports);debit+=amount+rent;
  const isDbc=route==='dbc-buyback';
  tx.add(createAta(payer,payer,WSOL));if(!isDbc)tx.add(createAta(payer,payer,mint));
  tx.add(SystemProgram.transfer({fromPubkey:payer,toPubkey:wrapped,lamports:amount}),ix(TOKEN,[key(wrapped,false,true)],Buffer.from([17])));if(!isDbc)check(s.dammPool,'Migrated pool scope required');
  const program=isDbc?DYNAMIC_BONDING_CURVE_PROGRAM_ID:DAMM;
  const accounts=isDbc?[authority,config,pool,wrapped,base,vaultA,vaultB,mint,WSOL,payer,TOKEN,TOKEN,program,event,program]:[s.dammAuthority,s.dammPool,wrapped,base,s.dammVaultA,s.dammVaultB,mint,WSOL,payer,TOKEN,TOKEN,program,s.dammEvent,program];
  tx.add(ix(program,accountMeta(accounts,[isDbc?9:8],isDbc?[2,3,4,5,6]:[1,2,3,4,5]),writeU64(Buffer.from('f8c69e91e17587c8','hex'),amount,minimum)),close(payer,wrapped));
 }else throw Error('Unsupported route');
 check(debit<=debitCap&&tokenDebit<=tokenCap,'Debit exceeds reviewed cap');
 const message=tx.compileMessage(),bytes=message.serialize();
 check(message.header.numRequiredSignatures===1&&message.accountKeys[0].equals(payer)&&bytes.length<=1167,'Unexpected message signer or size');
 const parts=["activity.kind == 'SIGN_TRANSACTION'","solana.tx.version == 'LEGACY'",`wallet_account.address == '${payer}'`,`solana.tx.account_keys.count() == ${message.accountKeys.length}`,`solana.tx.instructions.count() == ${tx.instructions.length}`];
 for(const [i,k] of message.accountKeys.entries())parts.push(`solana.tx.account_keys[${i}] == '${k}'`);
 for(const [i,x] of tx.instructions.entries()){
  const path=`solana.tx.instructions[${i}]`;
  parts.push(`${path}.program_key == '${x.programId}'`,`${path}.accounts.count() == ${x.keys.length}`,`${path}.instruction_data_hex == '${x.data.toString('hex')}'`);
  for(const [j,k] of x.keys.entries()){
   const index=message.accountKeys.findIndex(a=>a.equals(k.pubkey)),a=`${path}.accounts[${j}]`;
   parts.push(`${a}.account_key == '${k.pubkey}'`,`${a}.signer == ${message.isAccountSigner(index)}`,`${a}.writable == ${message.isAccountWritable(index)}`);
  }
 }
 const policy={effect:'EFFECT_ALLOW',consensus:approvalUsers.map(u=>`approvers.any(user, user.id == '${u}')`).join(' && '),condition:parts.join(' && ')};
 const unsigned=tx.serialize({requireAllSignatures:false,verifySignatures:false});
 return {status:'unsigned-scoped-intent-draft',route,network:scope.network,messageSha256:sha(bytes),policySha256:sha(JSON.stringify(policy)),unsignedTransactionHex:unsigned.toString('hex'),policy,maximumNativeDebitLamports:String(debit),tokenDebitAtomic:String(tokenDebit),claimOnChainAmountCap:route==='dbc-claim'?params.maxQuoteLamports:null,liveScopeVerified:false,payoutObligationsVerified:false,policyInstalled:false,policyParserVerified:false,requiresIndependentApproval:true,mainnetReady:false,signingAuthorized:false,transactionsSent:0};
}
export function compareScopedUnsignedTransaction(draft,raw){
 check(draft?.status==='unsigned-scoped-intent-draft'&&draft.signingAuthorized===false&&typeof raw==='string'&&/^(?:[0-9a-f]{2})+$/.test(raw)&&raw.length<=2464,'Invalid unsigned candidate');
 const t=Transaction.from(Buffer.from(raw,'hex'));check(t.signatures.length===1&&t.signatures[0].signature===null,'Candidate already signed');
 const canonical=t.serialize({requireAllSignatures:false,verifySignatures:false}).toString('hex');
 check(canonical===raw&&raw===draft.unsignedTransactionHex&&sha(t.serializeMessage())===draft.messageSha256,'Candidate differs from draft');
 return {status:'exact-unsigned-match',signingAuthorized:false,transactionsSent:0};
}
