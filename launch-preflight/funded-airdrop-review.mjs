// Narrow read-only observed devnet airdrop pair. No signing or production authorization.
import {PublicKey} from '@solana/web3.js';
import {getAssociatedTokenAddressSync} from '@solana/spl-token';
import {inspectDbcBuyEvidence} from './funded-swap-review.mjs';
const TOKEN='TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA',ATA='ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL',SYSTEM='11111111111111111111111111111111';
const check=(v,m)=>{if(!v)throw Error(m)};
const n=v=>{check((typeof v==='number'&&Number.isSafeInteger(v)&&v>=0)||(typeof v==='string'&&/^(0|[1-9][0-9]{0,19})$/.test(v)),'Invalid integer');const x=BigInt(v);check(x<2n**64n,'Amount overflow');return x};
const pk=x=>new PublicKey(x).toBase58(),ata=(m,o)=>getAssociatedTokenAddressSync(new PublicKey(m),new PublicKey(o)).toBase58();
const sig=x=>typeof x==='string'&&/^[1-9A-HJ-NP-Za-km-z]{64,88}$/.test(x);
export function reviewFundedAirdropPair({buy,drop,scope,recipient,expectedTokenAtomic,budgetLamports,maxRentLamports,maxFeeLamports}){
 const b=inspectDbcBuyEvidence(buy,scope),owner=pk(scope.treasury),mint=pk(scope.mint),dest=pk(recipient),source=ata(mint,owner),target=ata(mint,dest);
 check(b.kind==='treasury-buyback'&&b.wallet===owner&&b.baseAccount===source&&owner!==dest&&dest!==mint,'Wrong buyback and delivery scope');
 check(drop.slot>b.slot&&drop.blockTime*1000>=b.time&&drop.meta?.err===null&&sig(drop.transaction?.signatures?.[0])&&drop.transaction.signatures.length===1&&drop.transaction.signatures[0]!==b.signature,'Invalid drop envelope');
 const m=drop.meta,msg=drop.transaction.message,keys=msg.accountKeys,expected=[owner,source,target,ATA,TOKEN,SYSTEM,mint,dest];
 check(keys.length===8&&new Set(keys.map(k=>k.pubkey)).size===8&&keys.every(k=>expected.includes(k.pubkey)&&k.signer===(k.pubkey===owner)&&k.writable===[owner,source,target].includes(k.pubkey))&&keys[0].pubkey===owner&&msg.instructions.length===2&&m.preBalances.length===8&&m.postBalances.length===8,'Unexpected transaction keys');
 const [cr,tr]=msg.instructions,a=cr.parsed?.info,t=tr.parsed?.info;
 check(cr.programId===ATA&&cr.parsed.type==='createIdempotent'&&a.source===owner&&a.account===target&&a.wallet===dest&&a.mint===mint&&a.systemProgram===SYSTEM&&a.tokenProgram===TOKEN,'Wrong recipient account creation');
 const amount=n(expectedTokenAtomic);check(amount>0n&&amount<=n(b.tokenCredit)&&tr.programId===TOKEN&&tr.parsed.type==='transferChecked'&&t.source===source&&t.destination===target&&t.authority===owner&&t.mint===mint&&t.tokenAmount.decimals===6&&n(t.tokenAmount.amount)===amount,'Wrong token delivery');
 check(m.innerInstructions.length===1&&m.innerInstructions[0].index===0&&m.innerInstructions[0].instructions.length===4,'Unexpected account creation CPI');
 const [size,create,imm,init]=m.innerInstructions[0].instructions,c=create.parsed?.info;
 check(size.programId===TOKEN&&size.parsed.type==='getAccountDataSize'&&size.parsed.info.mint===mint&&create.programId===SYSTEM&&create.parsed.type==='createAccount'&&c.source===owner&&c.newAccount===target&&c.owner===TOKEN&&c.space===165&&imm.programId===TOKEN&&imm.parsed.type==='initializeImmutableOwner'&&imm.parsed.info.account===target&&init.programId===TOKEN&&init.parsed.type==='initializeAccount3'&&init.parsed.info.account===target&&init.parsed.info.mint===mint&&init.parsed.info.owner===dest,'Unexpected creation CPI accounts');
 const fee=n(m.fee),rent=n(c.lamports),cost=n(b.swapInputLamports)+n(b.transactionFeeLamports)+fee+rent;
 check(fee>0n&&fee+n(b.transactionFeeLamports)<=n(maxFeeLamports)&&rent>0n&&rent<=n(maxRentLamports)&&cost<=n(budgetLamports),'Delivery fee, rent or budget exceeded');
 const idx=k=>keys.findIndex(x=>x.pubkey===k),row=(r,k,o)=>{const v=r.find(x=>x.accountIndex===idx(k));check(v&&v.owner===o&&v.mint===mint&&v.programId===TOKEN&&v.uiTokenAmount.decimals===6,'Wrong token balance row');return n(v.uiTokenAmount.amount)};
 check(m.preTokenBalances.length===1&&m.postTokenBalances.length===2&&row(m.preTokenBalances,source,owner)===n(b.postTokenAmount)&&row(m.postTokenBalances,source,owner)===n(b.postTokenAmount)-amount&&row(m.postTokenBalances,target,dest)===amount,'Token inventory continuity mismatch');
 check(n(m.preBalances[idx(target)])===0n&&n(m.postBalances[idx(target)])===rent&&keys.every((k,i)=>n(m.postBalances[i])-n(m.preBalances[i])===(k.pubkey===owner?-fee-rent:k.pubkey===target?rent:0n)),'Unexpected native cost');
 return {status:'observed-devnet-buyback-airdrop-pair',buySignature:b.signature,dropSignature:drop.transaction.signatures[0],deliveredTokenAtomic:String(amount),buybackTokenAtomic:b.tokenCredit,totalCostLamports:String(cost),unspentBudgetLamports:String(n(budgetLamports)-cost),historyComplete:false,spendableTokenAmount:'0',mainnetReady:false,transactionsSent:0};
}
