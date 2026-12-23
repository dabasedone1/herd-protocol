// Read-only wallet balance and HERDTEST-account observations. Never a recipient authorization.
import {TESTNET} from '../analytics.mjs';
import {readDiscoveryRanking} from './discovery-index.mjs';
const SYSTEM='11111111111111111111111111111111',TOKEN='TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA';
const ISOLATED_SIGNER='4A1X1i1jh8PKAJg3MKpDMuymXuGQJKTzrWSLPsUEgYst';
const check=(ok,m)=>{if(!ok)throw Error(m)};
const uint=x=>Number.isSafeInteger(x)&&x>=0;
const addr=x=>typeof x==='string'&&/^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(x);
const MAX_AGE_MS=300000,MAX_SLOT_SPAN=300;
const amount=x=>{
 check(uint(x)||typeof x==='string'&&/^(0|[1-9][0-9]{0,19})$/.test(x),'Invalid chain amount');
 const n=BigInt(x);check(n<2n**64n,'Chain amount exceeds u64');return n;
};
const lamports=x=>{check(typeof x==='bigint'&&x>=0n&&x<2n**64n,'Invalid minimum balance');return x};
function validateOptions({network,mode,asOf,priorWatermark,wallets,minimumBalanceLamports,call,clock}){
 check(network==='devnet'&&mode==='read-only'&&typeof call==='function'&&typeof clock==='function','Devnet read-only wallet observations required');
 check(uint(asOf)&&uint(priorWatermark)&&Array.isArray(wallets)&&wallets.length<=5000&&wallets.every(addr)&&new Set(wallets).size===wallets.length,'Invalid bounded wallet observation scope');
 check(!wallets.includes(TESTNET.treasury)&&!wallets.includes(ISOLATED_SIGNER),'Treasury or isolated signer excluded');
 lamports(minimumBalanceLamports);
}
const finalized={commitment:'finalized'};
function blockTime(row,now){
 check(uint(now)&&uint(row?.blockTime)&&uint(row.blockTime*1000)&&row.blockTime*1000<=now&&now-row.blockTime*1000<=MAX_AGE_MS,'Stale or invalid finalized block time');
 return row.blockTime*1000;
}
export async function observeDevnetWalletBalances(input){
 const {asOf,priorWatermark,wallets,minimumBalanceLamports,call,clock=Date.now}=input;
 validateOptions({...input,clock});
 const begin=clock();check(uint(begin)&&asOf<=begin&&begin-asOf<=MAX_AGE_MS,'Stale ranking time');
 const common={network:'devnet',mode:'read-only',eligibleRecipients:0,transactionsSent:0,completeHistoryVerified:false,identityScreeningVerified:false,recipientHistoryVerified:false,rawReceiptSourceAuthenticated:false};
 if(!wallets.length)return {...common,status:'no-observations',observations:[]};
 check(await call('getGenesisHash',[])===TESTNET.genesis,'Devnet genesis mismatch');
 const startSlot=await call('getSlot',[finalized]);check(uint(startSlot)&&startSlot>=priorWatermark,'Finalized wallet watermark regressed');
 const startTime=blockTime(await call('getBlock',[startSlot,{...finalized,transactionDetails:'signatures',rewards:false,maxSupportedTransactionVersion:0}]),clock());
 let latestSlot=startSlot;
 function context(r){
  check(uint(r?.context?.slot)&&r.context.slot>=latestSlot&&r.context.slot-startSlot<=MAX_SLOT_SPAN,'Wallet RPC context is stale, regressed or too wide');
  latestSlot=r.context.slot;
 }
 const opts=()=>({...finalized,minContextSlot:latestSlot});
 const mint=await call('getAccountInfo',[TESTNET.mint,{...opts(),encoding:'jsonParsed'}]);context(mint);
 const m=mint.value?.data?.parsed;
 check(mint.value?.owner===TOKEN&&mint.value.executable===false&&m?.type==='mint'&&m.info?.decimals===6&&m.info.isInitialized===true&&m.info.freezeAuthority===null,'Unexpected HERDTEST mint');
 const rows=[];
 // Native accounts are fetched in bounded batches. Token owner queries are
 // only made for sufficiently funded system accounts, and every returned token
 // account must be well-formed. No null result is interpreted as a clean wallet.
 for(let at=0;at<wallets.length;at+=100){
  const keys=wallets.slice(at,at+100),native=await call('getMultipleAccounts',[keys,{...opts(),encoding:'base64'}]);context(native);
  check(Array.isArray(native.value)&&native.value.length===keys.length,'Native account batch mismatch');
  const balanceSlot=latestSlot;
  for(const [i,wallet] of keys.entries()){
   const a=native.value[i];
   if(a===null){rows.push({wallet,balanceLamports:'0',balanceSlot,status:'missing-native-account'});continue}
   check(a&&addr(a.owner)&&typeof a.executable==='boolean','Malformed native account');
   const balance=amount(a.lamports),base={wallet,balanceLamports:String(balance),balanceSlot};
   if(a.owner!==SYSTEM||a.executable||!Array.isArray(a.data)||a.data[0]!==''||a.data[1]!=='base64'||(a.space!==undefined&&a.space!==0)){
    rows.push({...base,status:'not-plain-system-account'});continue
   }
   if(balance===0n||balance<minimumBalanceLamports){rows.push({...base,status:'insufficient-balance'});continue}
   const tokens=await call('getTokenAccountsByOwner',[wallet,{mint:TESTNET.mint},{...opts(),encoding:'jsonParsed'}]);context(tokens);
   check(Array.isArray(tokens.value)&&tokens.value.length<=1000,'Malformed or oversized token-account response');
   const seen=new Set();let total=0n;
   for(const item of tokens.value){
    const account=item?.account,p=account?.data?.parsed,t=p?.info;
    check(addr(item?.pubkey)&&!seen.has(item.pubkey)&&account?.owner===TOKEN&&account.executable===false&&p?.type==='account'&&t?.owner===wallet&&t.mint===TESTNET.mint&&['initialized','frozen'].includes(t.state)&&t.tokenAmount?.decimals===6&&typeof t.tokenAmount.amount==='string','Conflicting token account ownership or structure');
    seen.add(item.pubkey);total+=amount(t.tokenAmount.amount);check(total<2n**64n,'Token total exceeds u64');
   }
   rows.push({...base,tokenSlot:latestSlot,tokenAtomic:String(total),tokenAccountCount:seen.size,status:seen.size?'existing-herdtest-account':'no-herdtest-account-observed'});
  }
 }
 const endingSlot=await call('getSlot',[finalized]);check(uint(endingSlot)&&endingSlot>=latestSlot&&endingSlot-startSlot<=MAX_SLOT_SPAN,'Finalized wallet observation window too wide');
 const endRead=await call('getBlock',[endingSlot,{...finalized,transactionDetails:'signatures',rewards:false,maxSupportedTransactionVersion:0}]),end=clock();
 check(uint(end)&&end>=begin&&end-begin<=MAX_AGE_MS&&end-asOf<=MAX_AGE_MS,'Wallet observation expired');
 const endTime=blockTime(endRead,end);
 check(endTime>=startTime&&end-startTime<=MAX_AGE_MS,'Regressed or expired wallet block time');
 return {...common,status:'observed-not-eligible',startSlot,endingSlot,startedAt:begin,observedAt:end,observations:rows};
}
// Bind a recent, consistently reopened SQLite ranking to the read-only scan.
// Exclusions are caller-supplied review evidence, not a complete recipient record.
export async function observeRankedDevnetWallets(path,config,{asOf,excludedWallets,limit=100,minimumBalanceLamports,call,clock=Date.now}){
 check(config?.network==='devnet'&&config.mode==='read-only'&&uint(asOf)&&uint(limit)&&limit>0&&limit<=5000&&Array.isArray(excludedWallets)&&excludedWallets.length<=200000&&excludedWallets.every(addr),'Invalid ranked devnet observation request');
 const exclusions=[...new Set([...excludedWallets,TESTNET.treasury,ISOLATED_SIGNER])],rank=()=>readDiscoveryRanking(path,config,{asOf,excludedWallets:exclusions});
 const start=rank();
 check(start.checkpoints.length>0&&start.checkpoints.every(r=>uint(r.observed_at)&&r.observed_at<=asOf&&asOf-r.observed_at<=MAX_AGE_MS),'Missing or stale source observation');
 const wallets=start.queue.slice(0,limit).map(r=>r.wallet),priorWatermark=Math.max(...start.checkpoints.map(r=>r.watermark));
 const out=await observeDevnetWalletBalances({network:'devnet',mode:'read-only',asOf,priorWatermark,wallets,minimumBalanceLamports,call,clock});
 const end=rank();
 check(JSON.stringify(start.indexCheckpoint)===JSON.stringify(end.indexCheckpoint)&&JSON.stringify(start.checkpoints)===JSON.stringify(end.checkpoints)&&JSON.stringify(start.queue.slice(0,limit))===JSON.stringify(end.queue.slice(0,limit)),'Discovery changed during observation; discard results');
 return {...out,rankedObservations:start.queue.length,deferredObservations:start.queue.length-wallets.length,sourceCheckpoints:start.checkpoints};
}

// Integration path for a read-only ranked observation with durable positive
// delivery exclusions. External opt-outs/reservations are additional evidence;
// neither source is asserted complete. Recheck the exclusion revision after reads.
export async function observeRankedWithDeliveryHistory(path,config,{deliveryPath,deliveryScope,excludedWallets,...options}){
 const {readDeliveryExclusions}=await import('./delivery-exclusion-index.mjs');
 check(deliveryScope?.mode==='read-only'&&deliveryScope.mint===TESTNET.mint&&deliveryScope.treasury===TESTNET.treasury&&Array.isArray(excludedWallets),'Expected HERDTEST delivery index and external exclusions');
 const start=readDeliveryExclusions(deliveryPath,deliveryScope);
 const out=await observeRankedDevnetWallets(path,config,{...options,excludedWallets:[...new Set([...excludedWallets,...start.excludedWallets])]});
 const end=readDeliveryExclusions(deliveryPath,deliveryScope);
 check(start.revision===end.revision,'Delivery exclusion history changed during observation; discard results');
 return {...out,observedPriorDeliveries:start.deliveryCount,observedPriorRecipients:start.excludedWallets.length,recipientHistoryVerified:false};
}
