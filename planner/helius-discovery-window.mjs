// Dedicated-provider read-only bounded historical page scanner. No transfers.
// Helius gTFA full transaction details, finalized, ascending, explicit slot bounds.
import {PROGRAMS,inspectPumpTrade,makeReadRpc} from './pump-discovery.mjs';
import {resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
const check=(ok,m)=>{if(!ok)throw Error(m)};
const nat=v=>Number.isSafeInteger(v)&&v>=0;
const GENESIS='5eykt4UsFv8P8NJdTREpY1vzqKqZKvdpKuc147dw2N9d';
const cursor=v=>typeof v==='string'&&/^\d{1,16}:\d{1,12}$/.test(v);
const after=(a,b)=>{const [as,ap]=a.split(':').map(BigInt),[bs,bp]=b.split(':').map(BigInt);return as>bs||(as===bs&&ap>bp)};
export async function scanHeliusWindow({call,program,fromSlot,throughSlot,pageLimit=25,maxPages=3,clock=Date.now,paginationToken=null}){
 check(PROGRAMS.includes(program)&&nat(fromSlot)&&nat(throughSlot)&&fromSlot<=throughSlot&&Number.isInteger(pageLimit)&&pageLimit>=1&&pageLimit<=100&&Number.isInteger(maxPages)&&maxPages>=1&&maxPages<=10&&(paginationToken===null||cursor(paginationToken)),'Invalid bounded history request');
 check(await call('getGenesisHash')===GENESIS,'Incorrect mainnet genesis');
 const finalized=await call('getSlot',[{commitment:'finalized'}]);check(nat(finalized)&&finalized>=throughSlot,'Window exceeds finalized head');
 const blockTime=await call('getBlockTime',[finalized]),asOf=clock();
 check(nat(blockTime)&&nat(asOf)&&blockTime*1000<=asOf&&asOf-blockTime*1000<=300000,'Stale finalized head');
 const receipts=new Set(),tokens=new Set(paginationToken?[paginationToken]:[]),observations=[];
 let pages=0,examined=0,rejected=0,last=null,next=paginationToken;
 do{
  const r=await call('getTransactionsForAddress',[program,{transactionDetails:'full',encoding:'jsonParsed',commitment:'finalized',maxSupportedTransactionVersion:1,sortOrder:'asc',limit:pageLimit,filters:{slot:{gte:fromSlot,lte:throughSlot},status:'succeeded',tokenAccounts:'none'},...(next?{paginationToken:next}:{})}]);
  check(Array.isArray(r?.data)&&r.data.length<=pageLimit,'Invalid Helius page');
  for(const tx of r.data){
   check(nat(tx.slot)&&tx.slot>=fromSlot&&tx.slot<=throughSlot&&nat(tx.transactionIndex)&&nat(tx.blockTime)&&tx.blockTime*1000<=asOf&&tx.meta?.err===null,'Invalid transaction in finalized window');
   check(!last||tx.slot>last.slot||(tx.slot===last.slot&&tx.transactionIndex>last.index),'History order regressed/duplicate');
   last={slot:tx.slot,index:tx.transactionIndex};
   const signature=tx.transaction?.signatures?.[0];check(typeof signature==='string'&&/^[1-9A-HJ-NP-Za-km-z]{64,88}$/.test(signature)&&!receipts.has(signature),'Duplicate or invalid receipt');
   receipts.add(signature);examined++;
   const o=inspectPumpTrade(tx,{signature,slot:tx.slot,blockTime:tx.blockTime,err:null},program,asOf);if(o)observations.push(o);else rejected++;
  }
  const prior=next;next=r.paginationToken??null;pages++;
  if(next!==null){
   check(cursor(next)&&!tokens.has(next)&&(!prior||after(next,prior))&&r.data.length>0,'Pagination token regressed or empty page');tokens.add(next);
  }
 }while(next!==null&&pages<maxPages);
 return {network:'mainnet-beta',mode:'read-only',program,fromSlot,throughSlot,asOf,pages,examined,rejected,observations,nextPaginationToken:next,providerWindowExhausted:next===null,startedAtBeginning:paginationToken===null,completeHistoryVerified:false,eligibleRecipients:0,transactionsSent:0};
}
async function main(){
 check(process.env.HERD_ENABLE_TRANSACTIONS==='false'&&process.env.HERD_MAINNET_RPC_URL,'Dedicated RPC and disabled transactions required');
 const url=process.env.HERD_MAINNET_RPC_URL;check(new URL(url).hostname==='mainnet.helius-rpc.com','Dedicated Helius host required');
 const call=makeReadRpc(url,{maxCalls:6});
 const slot=await call('getSlot',[{commitment:'finalized'}]);check(nat(slot)&&slot>=5,'Invalid finalized slot');
 const s=await scanHeliusWindow({call,program:PROGRAMS[0],fromSlot:slot-4,throughSlot:slot,pageLimit:25,maxPages:2});
 console.log(JSON.stringify({...s,observations:undefined,observedTransactions:s.observations.length},null,2));
}
if(process.argv[1]&&import.meta.url===pathToFileURL(resolve(process.argv[1])).href)main().catch(()=>{console.error('Dedicated-provider history scan blocked. Review credentials, plan, RPC access or page evidence. No transaction sent.');process.exitCode=2});
