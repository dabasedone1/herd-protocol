// Transaction execution validation primitives. No network, signing, approvals,
// broadcasting or production authority. Inputs must come from independent
// authenticated readers and the fee-funded obligation ledger before release.
import {Transaction,PublicKey} from '@solana/web3.js';
import bs58 from 'bs58';
import {createHash} from 'node:crypto';
import {draftScopedIntent,compareScopedUnsignedTransaction} from './scoped-intent.mjs';
const must=(ok,m)=>{if(!ok)throw Error(m)};
const uuid=x=>typeof x==='string'&&/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(x);
const hash=x=>createHash('sha256').update(x).digest('hex');
const u=x=>{must(typeof x==='string'&&/^(0|[1-9][0-9]{0,19})$/.test(x)&&BigInt(x)<2n**64n,'Invalid atomic quantity');return BigInt(x)};
const n=x=>{must(Number.isSafeInteger(x)&&x>=0,'Invalid native balance');return BigInt(x)};
const TOKEN='TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA',ATA=new PublicKey('ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL');
const ata=(owner,mint)=>PublicKey.findProgramAddressSync([new PublicKey(owner).toBuffer(),new PublicKey(TOKEN).toBuffer(),new PublicKey(mint).toBuffer()],ATA)[0].toBase58();
function exactActivity({intent,activity,activityId,organizationId,transactionsEnabled,completed}){
 must(transactionsEnabled===false&&intent.transactionsEnabled===false,'Disabled review required');
 must(uuid(organizationId)&&uuid(activityId)&&activity?.id===activityId&&activity.organizationId===organizationId&&activity.type==='ACTIVITY_TYPE_SIGN_TRANSACTION_V2','Incorrect signing activity scope');
 must(typeof activity.fingerprint==='string'&&activity.fingerprint.length>0&&activity.fingerprint.length<=512,'Missing activity fingerprint');
 const draft=draftScopedIntent(intent),original=activity.intent?.signTransactionIntentV2;
 must(original?.signWith===intent.scope.execution&&original.type==='TRANSACTION_TYPE_SOLANA'&&!original.externalSignerPubkey,'Incorrect signing authority');
 compareScopedUnsignedTransaction(draft,original.unsignedTransaction);
 const voters=activity.votes;
 must(Array.isArray(voters)&&voters.every(v=>v.activityId===activityId&&v.selection==='VOTE_SELECTION_APPROVED'),'Invalid approval votes');
 const ids=voters.map(v=>v.userId),[initiator,reviewer]=intent.approvalUsers;
 const signed=activity.result?.signTransactionResult?.signedTransaction;
 if(!completed){
  must(activity.status==='ACTIVITY_STATUS_CONSENSUS_NEEDED'&&activity.canApprove===true&&ids.length===1&&ids[0]===initiator&&!signed,'Expected one initiator vote and no signature');
  return {draft,approvalState:'requires-independent-approval'};
 }
 must(activity.status==='ACTIVITY_STATUS_COMPLETED'&&ids.length===2&&new Set(ids).size===2&&ids.includes(initiator)&&ids.includes(reviewer),'Two independent approvals required');
 must(typeof signed==='string'&&/^(?:[0-9a-f]{2})+$/.test(signed)&&signed.length<=2464,'Invalid signed transaction');
 const tx=Transaction.from(Buffer.from(signed,'hex')),expected=Transaction.from(Buffer.from(draft.unsignedTransactionHex,'hex'));
 must(tx.signatures.length===1&&tx.feePayer.toBase58()===intent.scope.execution&&tx.signature&&tx.verifySignatures()&&tx.serializeMessage().equals(expected.serializeMessage())&&tx.serialize().toString('hex')===signed,'Signed bytes differ from reserved message');
 return {draft,tx,signature:bs58.encode(tx.signature),approvalState:'two-approvals-signature-verified'};
}
export function reviewExecutionActivity(args){
 const result=exactActivity(args);
 return {status:result.approvalState,messageSha256:result.draft.messageSha256,policySha256:result.draft.policySha256,signature:result.signature??null,signingAuthorized:false,broadcastAuthorized:false,transactionsSent:0};
}
// Reconcile the exact finalized transaction against an already reviewed
// activity and the reserved draft. Claims/unwrap require the separate paired
// revenue parser; no claim credits are returned here.
export function reviewExecutionReceipt({intent,activity,activityId,organizationId,transactionsEnabled,signatureStatus,receipt}){
 const a=exactActivity({intent,activity,activityId,organizationId,transactionsEnabled,completed:true}),m=receipt?.meta;
 must(signatureStatus?.confirmationStatus==='finalized'&&Number.isSafeInteger(signatureStatus.slot)&&signatureStatus.slot===receipt?.slot&&signatureStatus.err===null&&m?.err===null,'Successful finalized receipt required');
 must(receipt.transaction?.[1]==='base64'&&typeof receipt.transaction[0]==='string'&&receipt.transaction[0].length<=2000,'Expected canonical transaction bytes');
 const wire=Buffer.from(receipt.transaction[0],'base64');
 must(wire.equals(a.tx.serialize()),'Finalized transaction differs from approved bytes');
 const keys=a.tx.compileMessage().accountKeys.map(x=>x.toBase58()),owner=intent.scope.execution,mint=intent.scope.mint;
 must(keys[0]===owner&&m.preBalances?.length===keys.length&&m.postBalances?.length===keys.length,'Incomplete native balances');
 const delta=address=>{const i=keys.indexOf(address);must(i>=0,'Expected account missing');return n(m.postBalances[i])-n(m.preBalances[i])};
 const token=(which,address,holder,allowMissing=false)=>{
  const i=keys.indexOf(address);must(i>=0&&Array.isArray(m[which]),'Expected token accounts missing');
  const rows=m[which].filter(r=>r.accountIndex===i);
  if(!rows.length&&allowMissing)return 0n;
  must(rows.length===1&&rows[0].owner===holder&&rows[0].mint===mint&&rows[0].programId===TOKEN&&rows[0].uiTokenAmount?.decimals===6,'Wrong token-account scope');
  return u(rows[0].uiTokenAmount.amount);
 };
 const fee=n(m.fee),deduction=-delta(owner),cap=u(a.draft.maximumNativeDebitLamports);
 must(fee===u(intent.quotedFeeLamports)&&fee>0n&&deduction<=cap,'Fee/debit exceeds reserved transaction');
 let tokenDelta=0n,creditPending=false;
 const p=intent.params,route=intent.route;
 if(route==='reward'){
  let payout=0n;
  for(const r of p.recipients){const value=u(r.lamports);must(delta(r.wallet)===value,'Reward amount mismatch');payout+=value}
  must(deduction===payout+fee&&keys.every(k=>k===owner||p.recipients.some(r=>r.wallet===k)||delta(k)===0n),'Unexplained reward debit');
 }else if(route==='airdrop'){
  const base=ata(owner,mint),dest=ata(p.recipient,mint),amount=u(p.tokenAtomic);
  must(amount===10000000n,'Expected exactly ten HERD tokens');
  must(token('preTokenBalances',base,owner)-token('postTokenBalances',base,owner)===amount&&token('postTokenBalances',dest,p.recipient)-token('preTokenBalances',dest,p.recipient,true)===amount,'Delivery token delta mismatch');
  const rent=delta(dest);
  must(rent>=0n&&rent<=u(p.maxRentLamports)&&deduction===rent+fee&&keys.every(k=>k===owner||k===dest||delta(k)===0n),'Delivery cost mismatch');
  tokenDelta=-amount;
 }else if(route.endsWith('-buyback')){
  const base=ata(owner,mint);
  tokenDelta=token('postTokenBalances',base,owner)-token('preTokenBalances',base,owner,true);
  must(tokenDelta>=u(p.minimumTokenAtomic)&&deduction>=u(p.inputLamports)+fee&&deduction<=u(p.inputLamports)+fee+u(p.maxRentLamports),'Buyback output or spend mismatch');
 }else{
  must(['dbc-claim','damm-claim','unwrap'].includes(route),'Unsupported route');
  creditPending=true;
 }
 return {status:'finalized-execution-reviewed',route,signature:a.signature,messageSha256:a.draft.messageSha256,slot:receipt.slot,actualNativeDebitLamports:String(deduction),networkFeeLamports:String(fee),tokenDeltaAtomic:String(tokenDelta),requiresPairedClaimReview:creditPending,feeRevenueCreditLamports:'0',settlementAuthorized:false,mainnetReady:false,transactionsSent:0};
}
