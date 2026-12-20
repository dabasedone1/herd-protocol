// Binding known finalized settlement observations to caller-reviewed exact expectations.
// Not payment authorization, allocation, transaction construction or an execution journal.
import {inspectSelfPaidReward} from './historical-reward-funding.mjs';
import {reviewDeliveryObservation} from './delivery-exclusion-index.mjs';
const TOKEN='TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA';
const check=(ok,m)=>{if(!ok)throw Error(m)};
const nat=x=>Number.isSafeInteger(x)&&x>=0;
const addr=x=>typeof x==='string'&&/^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(x);
const sig=x=>typeof x==='string'&&/^[1-9A-HJ-NP-Za-km-z]{64,88}$/.test(x);
function amount(x){
 check(nat(x)||typeof x==='string'&&/^(0|[1-9][0-9]{0,19})$/.test(x),'Invalid exact chain amount');
 const n=BigInt(x);check(n<2n**64n,'Amount overflow');return n;
}
const sort=(a,b)=>a.wallet<b.wallet?-1:a.wallet>b.wallet?1:0;
const canon=a=>JSON.stringify([...a].sort(sort));
export function validateSettlementExpectation(e,scope){
 check(e&&sig(e.signature)&&['delivery','reward'].includes(e.kind)&&nat(e.notBefore)&&nat(e.expiresAt)&&e.notBefore<e.expiresAt&&amount(e.maxFeeLamports)>0n,'Invalid expected settlement');
 const context=scope;
 check(context?.network==='devnet'&&context.mode==='read-only'&&[context.mint,context.treasury,context.source].every(addr)&&new Set([context.mint,context.treasury,context.source]).size===3,'Invalid settlement scope');
 const common={signature:e.signature,kind:e.kind,notBefore:e.notBefore,expiresAt:e.expiresAt,maxFeeLamports:String(amount(e.maxFeeLamports))};
 if(e.kind==='delivery'){
  check(Array.isArray(e.recipients)&&e.recipients.length>0&&e.recipients.length<=5000,'Missing expected recipient list');
  const rs=e.recipients.map(p=>{check(addr(p.wallet)&&addr(p.destination),'Invalid expected delivery');return {wallet:p.wallet,destination:p.destination}});
  const distinct=[context.treasury,context.source,context.mint,...rs.flatMap(p=>[p.wallet,p.destination])];
  check(new Set(distinct).size===distinct.length,'Aliased or duplicate expected delivery');
  return {...common,maxRentLamports:String(amount(e.maxRentLamports)),recipients:rs};
 }
 check(Array.isArray(e.payments)&&e.payments.length>0&&e.payments.length<=5000,'Missing expected reward list');
 const ps=e.payments.map(p=>{check(addr(p.wallet)&&![context.treasury,context.mint,context.source].includes(p.wallet)&&amount(p.lamports)>0n,'Invalid expected reward');return {wallet:p.wallet,lamports:String(amount(p.lamports))}});
 check(new Set(ps.map(p=>p.wallet)).size===ps.length&&ps.reduce((n,p)=>n+amount(p.lamports),0n)<2n**64n,'Duplicate reward or overflow');
 return {...common,payments:ps};
}
export function inspectExpectedSettlement(receipt,context,expectation){
 const e=validateSettlementExpectation(expectation,context),t=receipt?.tx;
 check(receipt?.status==='unclassified'&&receipt.signature===e.signature&&nat(receipt.slot)&&t?.slot===receipt.slot&&nat(receipt.order)&&nat(t.blockTime)&&nat(t.blockTime*1000)&&receipt.time===t.blockTime*1000&&receipt.time>=e.notBefore&&receipt.time<e.expiresAt,'Unexpected signature or settlement execution window');
 if(e.kind==='delivery'){
  const row=reviewDeliveryObservation({network:'devnet',mode:'read-only',campaign:'mixed-review',payer:context.treasury,treasury:context.treasury,mint:context.mint,source:context.source},{signature:receipt.signature,slot:receipt.slot,time:receipt.time,finalized:true,tx:t},'observed-rpc');
  check(canon(row.recipients)===canon(e.recipients)&&amount(row.feeLamports)<=amount(e.maxFeeLamports)&&amount(row.rentLamports)<=amount(e.maxRentLamports),'Delivery recipient or cost expectation mismatch');
  return {kind:'expected-delivery',signature:row.signature,slot:row.slot,time:row.time,recipients:row.recipients,deliveredTokenAtomic:String(BigInt(row.recipients.length)*10000000n),transactionFeeLamports:row.feeLamports,rentLamports:row.rentLamports,spendableLamports:'0',spendableTokenAmount:'0',rawReceiptSourceAuthenticated:false,transactionsSent:0};
 }
 const row=inspectSelfPaidReward(receipt,{network:'devnet',mode:'read-only',treasury:context.treasury,holders:e.payments.map(p=>p.wallet)});
 check(canon(row.payments)===canon(e.payments)&&amount(row.transactionFeeLamports)<=amount(e.maxFeeLamports),'Reward amount, recipient or fee expectation mismatch');
 return {...row,kind:'expected-reward',spendableTokenAmount:'0',rawReceiptSourceAuthenticated:false};
}
// A reviewed pair of accounting checkpoints is caller-supplied, not authenticated
// RPC state. Require actual per-receipt opening/closing balances to be continuous.
export function prepareBalanceReview(config,scope,priorWatermark,throughSlot){
 check(config&&config.source===scope.source&&Array.isArray(config.expectedSettlements)&&config.expectedSettlements.length<=5000,'Missing pinned settlement review');
 const cp=p=>{check(nat(p?.slot),'Invalid settlement checkpoint slot');return {slot:p.slot,treasuryLamports:String(amount(p.treasuryLamports)),inventoryRaw:String(amount(p.inventoryRaw))}};
 const opening=cp(config.opening),closing=cp(config.closing);
 check(opening.slot===priorWatermark&&closing.slot>=opening.slot&&(throughSlot===undefined||closing.slot===throughSlot),'Settlement checkpoint/window mismatch');
 const expected=config.expectedSettlements.map(e=>validateSettlementExpectation(e,scope));
 check(new Set(expected.map(e=>e.signature)).size===expected.length,'Duplicate expected settlement signature');
 return {scope,opening,closing,expected:new Map(expected.map(e=>[e.signature,e])),seen:new Set(),current:{treasury:amount(opening.treasuryLamports),inventory:amount(opening.inventoryRaw)}};
}
export function reconcileBalanceStep(review,receipt){
 const {scope,current}=review,t=receipt.tx,m=t.meta,keys=t.transaction.message.accountKeys.map(k=>k.pubkey);
 const ti=keys.indexOf(scope.treasury),si=keys.indexOf(scope.source);
 let treasury=current.treasury,inventory=current.inventory;
 if(ti!==-1){
  check(amount(m.preBalances[ti])===treasury,'Treasury opening balance discontinuity');treasury=amount(m.postBalances[ti]);
 }
 if(si!==-1){
  const token=list=>{
   const rows=list.filter(b=>b.accountIndex===si);check(rows.length===1,'Missing or duplicate inventory balance');
   const b=rows[0];check(b.mint===scope.mint&&b.owner===scope.treasury&&b.programId===TOKEN&&b.uiTokenAmount?.decimals===6,'Inventory account identity mismatch');return amount(b.uiTokenAmount.amount);
  };
  check(token(m.preTokenBalances)===inventory,'Inventory opening balance discontinuity');inventory=token(m.postTokenBalances);
 }
 review.current={treasury,inventory};
 return {before:{treasuryLamports:String(current.treasury),inventoryRaw:String(current.inventory)},after:{treasuryLamports:String(treasury),inventoryRaw:String(inventory)}};
}
export function finishBalanceReview(review){
 check(review.current.treasury===amount(review.closing.treasuryLamports)&&review.current.inventory===amount(review.closing.inventoryRaw),'Closing balance checkpoint mismatch');
 return {openingSlot:review.opening.slot,closingSlot:review.closing.slot,observedTreasuryDeltaLamports:String(review.current.treasury-amount(review.opening.treasuryLamports)),observedInventoryDeltaAtomic:String(review.current.inventory-amount(review.opening.inventoryRaw)),checkpointsSourceAuthenticated:false,completeHistoryVerified:false};
}
