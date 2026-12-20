// Synthetic, devnet-only discovery/eligibility fixture. No live wallet fetch or transfer.
const require=(ok,message)=>{if(!ok)throw Error(message)};
const day=86400000;
const id=x=>typeof x==='string'&&/^[A-Za-z0-9_-]{1,128}$/.test(x);
const uint=x=>Number.isSafeInteger(x)&&x>=0;
const venues=new Set(['pumpfun','pumpswap','meteora','raydium','orca','jupiter']);
function balance(x){
 require(typeof x==='string'&&/^(0|[1-9][0-9]{0,19})$/.test(x),'Invalid SOL balance');
 const n=BigInt(x);require(n<=18446744073709551615n,'SOL balance exceeds u64');return n;
}
const compareId=(a,b)=>a<b?-1:a>b?1:0;

export function rankRecipientFixtures(input){
 require(input?.network==='devnet'&&input.mode==='fixture-only','Devnet recipient fixtures only');
 require(uint(input.asOf)&&input.asOf>=7*day&&input.complete===true,'Invalid or incomplete activity snapshot');
 const minSol=balance(input.minBalanceLamports);
 require(Array.isArray(input.wallets)&&input.wallets.length<=200000,'Wallet fixture capacity exceeded');
 require(Array.isArray(input.excludedWallets)&&input.excludedWallets.every(id),'Invalid excluded wallet list');
 const blocked=new Set(input.excludedWallets), byWallet=new Map();
 let observations=0;
 for(const wallet of input.wallets){
  require(id(wallet.id)&&uint(wallet.observedAt)&&wallet.observedAt<=input.asOf&&['clear','blocked','unknown'].includes(wallet.screening)&&typeof wallet.alreadyHolds==='boolean','Invalid wallet fixture');
  const sol=balance(wallet.balanceLamports);
  require(Array.isArray(wallet.swaps)&&wallet.swaps.length<=1000,'Invalid swap observations');
  observations+=wallet.swaps.length;require(observations<=2000000,'Observation capacity exceeded');
  // Duplicate wallet rows can merge only consistent snapshots.
  const facts=JSON.stringify([wallet.observedAt,wallet.balanceLamports,wallet.screening,wallet.alreadyHolds]);
  let row=byWallet.get(wallet.id);
  if(!row){row={id:wallet.id,facts,sol,observedAt:wallet.observedAt,screening:wallet.screening,alreadyHolds:wallet.alreadyHolds,swaps:new Map()};byWallet.set(wallet.id,row)}
  else require(row.facts===facts,'Conflicting wallet snapshots');
  for(const swap of wallet.swaps){
   require(id(swap.id)&&id(swap.venue)&&uint(swap.time)&&swap.time<=input.asOf&&typeof swap.finalized==='boolean'&&typeof swap.success==='boolean','Invalid swap fixture');
   const fact=JSON.stringify([swap.time,swap.venue,swap.finalized,swap.success]);
   const old=row.swaps.get(swap.id);
   if(old)require(old.fact===fact,'Conflicting swap observations');
   else row.swaps.set(swap.id,{fact,time:swap.time,venue:swap.venue,finalized:swap.finalized,success:swap.success});
  }
 }
 const queue=[], rejected={previousOrExcluded:0,screening:0,alreadyHolds:0,staleSnapshot:0,insufficientBalance:0,inactive:0};
 for(const row of byWallet.values()){
  if(blocked.has(row.id)){rejected.previousOrExcluded++;continue}
  if(row.screening!=='clear'){rejected.screening++;continue}
  if(row.alreadyHolds){rejected.alreadyHolds++;continue}
  if(input.asOf-row.observedAt>3600000){rejected.staleSnapshot++;continue}
  if(row.sol<minSol){rejected.insufficientBalance++;continue}
  let count=0,last=-1;
  for(const swap of row.swaps.values()){
   if(swap.finalized&&swap.success&&venues.has(swap.venue)&&swap.time>=input.asOf-7*day){count++;last=Math.max(last,swap.time)}
  }
  if(count<5||last<input.asOf-2*day){rejected.inactive++;continue}
  queue.push({wallet:row.id,swaps7d:count,lastSwapAt:last});
 }
 queue.sort((a,b)=>b.lastSwapAt-a.lastSwapAt||b.swaps7d-a.swaps7d||compareId(a.wallet,b.wallet));
 return {network:'devnet',status:'ranked-fixtures-not-recipients',uniqueWallets:byWallet.size,eligibleCount:queue.length,queue,rejected,liveWalletsVerified:false,transactionsSent:0};
}
