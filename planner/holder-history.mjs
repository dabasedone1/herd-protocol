// Fixture-only consistency check: no RPC, signer, cursor commit or proof of live history.
const require=(ok,message)=>{if(!ok)throw Error(message)};
const identifier=x=>typeof x==='string'&&/^[A-Za-z0-9_-]{1,128}$/.test(x);
const nat=x=>Number.isSafeInteger(x)&&x>=0;
function coins(x){
 require(typeof x==='string'&&/^(0|[1-9][0-9]{0,19})$/.test(x),'Invalid token amount');
 const n=BigInt(x);require(n<=18446744073709551615n,'Token amount exceeds u64');return n;
}
function snapshot(rows,mint){
 require(Array.isArray(rows)&&rows.length>0,'Missing token-account snapshot');
 const map=new Map();
 for(const r of rows){
  require(identifier(r.account)&&identifier(r.owner)&&r.mint===mint&&!map.has(r.account),'Invalid or duplicate scoped token account');
  map.set(r.account,{owner:r.owner,balance:coins(r.amount)});
 }
 return map;
}
const direction={buy:1n,airdrop:1n,transferIn:1n,sell:-1n,transferOut:-1n};

export function reconcileHolderFixture(input){
 require(input?.network==='devnet'&&input.mode==='fixture-only'&&identifier(input.mint),'Devnet holder fixture only');
 require(nat(input.startSlot)&&nat(input.endSlot)&&input.endSlot>input.startSlot,'Invalid snapshot interval');
 require(input.complete===true&&Array.isArray(input.unclassified)&&input.unclassified.length===0,'Incomplete or unclassified fixture');
 const opening=snapshot(input.opening,input.mint),closing=snapshot(input.closing,input.mint);
 require(opening.size===closing.size&&[...opening].every(([account,r])=>closing.get(account)?.owner===r.owner),'Token account scope or owner changed');
 require(Array.isArray(input.expectedReceipts)&&Array.isArray(input.receipts)&&input.expectedReceipts.length===input.receipts.length,'Receipt count mismatch');
 const expected=new Set(input.expectedReceipts);
 require(expected.size===input.expectedReceipts.length&&[...expected].every(identifier),'Invalid expected receipt IDs');
 const ledger=new Map([...opening].map(([account,r])=>[account,{...r}]));
 let lastSlot=input.startSlot,lastOrder=-1;
 const events=[];
 for(const receipt of input.receipts){
  require(expected.delete(receipt.id),'Unknown or repeated receipt');
  require(receipt.finalized===true&&receipt.classified===true&&nat(receipt.slot)&&nat(receipt.order)&&receipt.slot>input.startSlot&&receipt.slot<=input.endSlot,'Unfinalized, unclassified or out-of-range receipt');
  require(receipt.slot>lastSlot||(receipt.slot===lastSlot&&receipt.order>lastOrder),'Ambiguous receipt ordering');
  lastSlot=receipt.slot;lastOrder=receipt.order;
  require(Array.isArray(receipt.changes)&&Array.isArray(receipt.events),'Missing account changes or classification');
  require(receipt.execution==='succeeded'||receipt.execution==='failed','Missing execution status');
  if(receipt.execution==='failed')require(receipt.events.length===0&&receipt.changes.every(c=>c.before===c.after),'Failed receipt claims token movement');
  const accounts=new Set(),owners=new Map();
  for(const change of receipt.changes){
   const row=ledger.get(change.account);
   require(row&&row.owner===change.owner&&change.mint===input.mint&&!accounts.has(change.account),'Unscoped or duplicate account change');
   accounts.add(change.account);
   const before=coins(change.before),after=coins(change.after);
   require(before===row.balance,'Account balance discontinuity');
   const delta=after-before;
   if(delta!==0n){
    const old=owners.get(row.owner);
    // A same-owner offset could hide simultaneous sales/buys. Unsupported, even when net zero.
    require(!old||(old>0n)===(delta>0n),'Ambiguous opposing owner changes');
    owners.set(row.owner,(old??0n)+delta);
   }
   row.balance=after;
  }
  const classified=new Set();
  for(const event of receipt.events){
   require(typeof event.type==='string'&&Object.hasOwn(direction,event.type)&&identifier(event.wallet)&&!classified.has(event.wallet),'Unknown or ambiguous holder event');
   const qty=coins(event.amount);require(qty>0n&&owners.get(event.wallet)===direction[event.type]*qty,'Holder classification does not match account changes');
   classified.add(event.wallet);
   events.push({receipt:receipt.id,slot:receipt.slot,order:receipt.order,wallet:event.wallet,type:event.type,amount:event.amount});
  }
  require(classified.size===owners.size,'Unexplained token balance change');
 }
 require(expected.size===0,'Missing expected receipt');
 require([...ledger].every(([account,r])=>closing.get(account).balance===r.balance),'Closing account balance mismatch');
 return {status:'reconciled-fixture-only',network:'devnet',receiptCount:input.receipts.length,events,liveHistoryVerified:false,cursorCommitted:false,transactionsSent:0};
}
