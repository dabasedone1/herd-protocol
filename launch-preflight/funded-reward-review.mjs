// Read-only reconciliation of an isolated devnet reward receipt plus buyer ATA history.
// Never authorizes production settlement; history and chain provenance independently required.
import {PublicKey} from '@solana/web3.js';
import {getAssociatedTokenAddressSync} from '@solana/spl-token';
import {inspectDbcBuyEvidence} from './funded-swap-review.mjs';
const SYS='11111111111111111111111111111111';
const check=(v,m)=>{if(!v)throw Error(m)};
const n=v=>{check((typeof v==='number'&&Number.isSafeInteger(v)&&v>=0)||(typeof v==='string'&&/^(0|[1-9][0-9]{0,19})$/.test(v)),'Invalid integer');const x=BigInt(v);check(x<2n**64n,'Amount overflow');return x};
export function reviewFundedReward({buy,scope,holderAccount,holderHistory,holderAtomic,reward,expectedLamports,maxFeeLamports}){
 const b=inspectDbcBuyEvidence(buy,scope),sender=new PublicKey(scope.treasury).toBase58(),wallet=b.wallet,account=getAssociatedTokenAddressSync(new PublicKey(scope.mint),new PublicKey(wallet)).toBase58();
 check(b.kind==='self-funded-buy'&&wallet!==sender&&b.baseAccount===account&&holderAccount===account&&n(holderAtomic)===n(b.postTokenAmount)&&n(holderAtomic)>0n,'Invalid holder receipt or inventory');
 check(Array.isArray(holderHistory)&&holderHistory.length===1&&holderHistory[0].signature===b.signature&&holderHistory[0].slot===b.slot&&holderHistory[0].err===null&&holderHistory[0].confirmationStatus==='finalized','Unverified or changed holder history');
 const t=reward.transaction,m=reward.meta,msg=t?.message,keys=msg?.accountKeys;
 check(Number.isSafeInteger(reward.blockTime)&&Number.isSafeInteger(reward.slot)&&reward.slot>b.slot&&reward.blockTime*1000-b.time>=900000&&m?.err===null,'Reward before minimum age or invalid receipt');
 check(t.signatures.length===1&&t.signatures[0]!==b.signature&&keys.length===3&&keys[0].pubkey===sender&&keys[1].pubkey===wallet&&keys[2].pubkey===SYS&&keys.every((k,i)=>k.signer===(i===0)&&k.writable===(i<2))&&msg.instructions.length===1&&m.innerInstructions.length===0&&m.preTokenBalances.length===0&&m.postTokenBalances.length===0,'Unexpected reward accounts or instructions');
 const ix=msg.instructions[0],a=ix.parsed?.info,amount=n(expectedLamports),fee=n(m.fee);
 check(amount>0n&&fee>0n&&fee<=n(maxFeeLamports)&&ix.programId===SYS&&ix.parsed.type==='transfer'&&a.source===sender&&a.destination===wallet&&n(a.lamports)===amount,'Wrong transfer or fee');
 check(m.preBalances.length===3&&m.postBalances.length===3&&n(m.preBalances[0])-n(m.postBalances[0])===amount+fee&&n(m.postBalances[1])-n(m.preBalances[1])===amount&&m.preBalances[2]===m.postBalances[2],'Reward SOL delta mismatch');
 return {status:'observed-devnet-holder-reward-reconciled',signature:t.signatures[0],heldSeconds:reward.blockTime-b.time/1000,payoutLamports:String(amount),networkFeeLamports:String(fee),mainnetReady:false,spendableNativeLamports:'0',transactionsSent:0};
}
