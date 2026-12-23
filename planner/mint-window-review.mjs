// Bounded, read-only finalized snapshot/history alignment for a reviewed mint cohort.
// No cursor commits, eligibility, signing, payment instructions or custody balance.
import {createHash} from 'node:crypto';
import {reviewHolderLotHistory} from './holder-lot-review.mjs';
import {collectFinalized} from './receipt-scan.mjs';
import {replayMintObservations} from './mint-observation-ledger.mjs';
import {TESTNET} from '../analytics.mjs';
const TOKEN='TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA';
const check=(ok,m)=>{if(!ok)throw Error(m)};
const nat=x=>Number.isSafeInteger(x)&&x>=0;
const addr=x=>typeof x==='string'&&/^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(x);
const sig=x=>typeof x==='string'&&/^[1-9A-HJ-NP-Za-km-z]{64,88}$/.test(x);
// Explicit reviewed creation evidence (not an automatic discovery or an
// assertion of complete history). Pin the new account indexes before snapshot.
export function validateHolderExpansion(checkpoint,mint,expandedAccounts=[]){
 check(Array.isArray(checkpoint?.accounts)&&Array.isArray(expandedAccounts)&&checkpoint.accounts.length+expandedAccounts.length<=31,'Bounded expanded holder cohort required');
 const prior=new Set([mint,...checkpoint.accounts.map(a=>a.account)]),added=new Set();
 const result=expandedAccounts.map(a=>{
  check(a&&Object.keys(a).length===4&&['account','owner','creationSignature','creationSlot'].every(k=>Object.hasOwn(a,k))&&addr(a.account)&&addr(a.owner)&&!prior.has(a.account)&&!added.has(a.account)&&sig(a.creationSignature)&&nat(a.creationSlot)&&a.creationSlot>checkpoint.slot,'Invalid reviewed new account creation anchor');
  added.add(a.account);return {...a};
 });
 return result.sort((a,b)=>a.account<b.account?-1:a.account>b.account?1:0);
}
export async function reviewTrackedMintWindow({network,mode,mint,supplyAtomic,checkpoint,anchors,call,pageSize=100,maxPages=10,maxReceipts=500,holderReview,expandedAccounts=[],requireSignedMessages=false}){
 check(network==='devnet'&&mode==='read-only'&&typeof call==='function'&&nat(checkpoint?.slot)&&Array.isArray(checkpoint?.accounts)&&checkpoint.accounts.length<=31,'Reviewed bounded devnet checkpoint required');
 const args={network,mode,mint,supplyAtomic,opening:checkpoint.accounts,openingSlot:checkpoint.slot};
 // Validate opening supply, account identity and amount before any RPC.
 const opening=replayMintObservations({...args,receipts:[]});
 const tracked=new Set([mint,...opening.accounts.map(a=>a.account)]);
 check(tracked.size===opening.accounts.length+1&&Array.isArray(anchors)&&anchors.length===tracked.size&&new Set(anchors.map(a=>a.address)).size===tracked.size&&anchors.every(a=>tracked.has(a.address)&&sig(a.signature)&&nat(a.slot)&&a.slot<=checkpoint.slot),'All known mint/account checkpoints must be anchored');
 const expansion=validateHolderExpansion(checkpoint,mint,expandedAccounts),newAccounts=new Map(expansion.map(a=>[a.account,a]));
 for(const a of expansion)tracked.add(a.account);
 const scanAnchors=[...anchors,...expansion.map(a=>({address:a.account,signature:a.creationSignature,slot:a.creationSlot}))];
 check(await call('getGenesisHash',[])===TESTNET.genesis,'Devnet genesis mismatch');
 // One atomic context for mint supply and all tracked balances. Do not treat
 // minContextSlot as an exact historical state query.
 const keys=[...tracked];
 const snapshot=await call('getMultipleAccounts',[keys,{commitment:'finalized',encoding:'jsonParsed',minContextSlot:checkpoint.slot}]);
 check(nat(snapshot?.context?.slot)&&snapshot.context.slot>=checkpoint.slot&&Array.isArray(snapshot.value)&&snapshot.value.length===keys.length,'Incomplete finalized account snapshot');
 check(expansion.every(a=>a.creationSlot<=snapshot.context.slot),'New account creation beyond snapshot');
 const old=new Map(opening.accounts.map(a=>[a.account,a]));
 const closing=new Map();
 for(const [i,key] of keys.entries()){
  const value=snapshot.value[i],parsed=value?.data?.parsed,info=parsed?.info;
  check(value?.owner===TOKEN&&value.executable===false&&info,'Missing or non-legacy token account snapshot');
  if(key===mint){
   check(parsed.type==='mint'&&info.isInitialized===true&&info.decimals===6&&info.supply===supplyAtomic&&info.mintAuthority===null&&info.freezeAuthority===null,'Mint supply or authority snapshot mismatch');
  }else{
   check(parsed.type==='account'&&info.mint===mint&&info.owner===(old.get(key)??newAccounts.get(key)).owner&&info.state==='initialized'&&info.tokenAmount?.decimals===6&&typeof info.tokenAmount.amount==='string'&&/^(0|[1-9][0-9]{0,19})$/.test(info.tokenAmount.amount)&&BigInt(info.tokenAmount.amount)<2n**64n&&info.delegate==null&&info.closeAuthority==null,'Tracked token account snapshot mismatch');
   closing.set(key,{owner:info.owner,atomicAmount:info.tokenAmount.amount});
  }
 }
 const scan=await collectFinalized({network,call,anchors:scanAnchors,pageSize,maxPages,maxReceipts,throughSlot:snapshot.context.slot,requireSignedMessages});
 const base={network,mode,priorWatermark:checkpoint.slot,snapshotSlot:snapshot.context.slot,observedReceipts:scan.receipts.length,completeHistoryVerified:false,rawReceiptSourceAuthenticated:false,eligibleTradersVerified:0,spendableTokenAmount:'0',transactionsSent:0,cursorCommitted:false};
 const blocked=reason=>({...base,status:'blocked-review-required',reason,observations:[],candidateAnchors:[],candidateCheckpoint:null});
 // The scanner excluded each new index's anchor receipt but did find that
 // exact signature and slot in the new account history. Require the same
 // receipt in the prior cohort's scanned history before adding membership.
 for(const a of expansion){
  const creation=scan.receipts.find(r=>r.signature===a.creationSignature);
  if(!creation||creation.slot!==a.creationSlot||!creation.tx.transaction.message.accountKeys.some(k=>k.pubkey===a.account)||creation.addresses.includes(a.account))return blocked('new-account-creation-anchor-not-reconciled');
  creation.addresses.push(a.account);
 }
 // Any late/failed receipt, or missing cross-index evidence, blocks the window.
 for(const r of scan.receipts){
  if(r.slot<=checkpoint.slot)return blocked('late-history-or-replay');
  if(r.status==='failed')return blocked('failed-receipt');
  const names=r.tx.transaction.message.accountKeys.map(k=>k.pubkey);
  if(!names.filter(k=>tracked.has(k)).every(k=>r.addresses.includes(k)))return blocked('missing-cross-anchor-evidence');
 }
 let result;
 try{result=replayMintObservations({...args,receipts:scan.receipts})}
 catch{return blocked('unsupported-or-discontinuous-token-receipt')}
 // The replay must create exactly the separately reviewed new cohort, at
 // the pinned receipts. The closing snapshot includes every one of them.
 if(result.accounts.length!==old.size+newAccounts.size||result.accounts.some(a=>!old.has(a.account)&&!newAccounts.has(a.account)))return blocked('new-account-history-scope-required');
 const created=result.observations.flatMap(o=>o.createdAccounts.map(account=>({account,signature:o.signature,slot:o.slot})));
 if(created.length!==expansion.length||expansion.some(a=>!created.some(o=>o.account===a.account&&o.signature===a.creationSignature&&o.slot===a.creationSlot)))return blocked('new-account-creation-anchor-not-reconciled');
 if(result.accounts.some(a=>closing.get(a.account)?.owner!==a.owner||closing.get(a.account)?.atomicAmount!==a.atomicAmount))return blocked('closing-snapshot-mismatch');
 let holderEvidence;
 if(holderReview!==undefined){
  // Chain-reported finalized block time, not server wall time, determines
  // observed lot age. Reconcile every raw receipt against the same snapshot.
  const block=await call('getBlock',[snapshot.context.slot,{commitment:'finalized',transactionDetails:'signatures',rewards:false,maxSupportedTransactionVersion:0}]);
  if(!nat(block?.blockTime)||!nat(block.blockTime*1000)||!Array.isArray(block.signatures)||new Set(block.signatures).size!==block.signatures.length)return blocked('missing-finalized-holder-time');
  const asOf=block.blockTime*1000;
  if(scan.receipts.some(r=>r.time>asOf||(r.slot===snapshot.context.slot&&(r.time!==asOf||block.signatures[r.order]!==r.signature))))return blocked('holder-time-or-block-order-mismatch');
  try{
   const h=reviewHolderLotHistory({...args,receipts:scan.receipts,trackedOwners:holderReview.trackedOwners,treasury:holderReview.treasury,buyScopes:holderReview.buyScopes,asOf,includeObservations:true});
   holderEvidence={asOf,observations:h.classifiedObservations.map((o,i)=>({...o,receiptAddresses:[...scan.receipts[i].addresses].sort(),...(requireSignedMessages?{signedMessageDigest:scan.receipts[i].signedMessageDigest}:{}),receiptDigest:createHash('sha256').update(JSON.stringify(scan.receipts[i].tx)).digest('hex')}))};
  }catch{return blocked('unsupported-holder-affecting-receipt')}
 }
 return {...base,status:'tracked-window-consistent-not-committed',observations:result.observations,candidateAnchors:scan.candidateAnchors,candidateCheckpoint:{slot:snapshot.context.slot,accounts:result.accounts},...(holderReview!==undefined?{holderEvidence}: {})};
}
