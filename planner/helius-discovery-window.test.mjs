import {test} from 'node:test';
import assert from 'node:assert/strict';
import {scanHeliusWindow} from './helius-discovery-window.mjs';
import {PROGRAMS,makeReadRpc} from './pump-discovery.mjs';
const now=Date.now(),time=Math.floor(now/1000);
const tx=(slot,index,s)=>({slot,transactionIndex:index,blockTime:time,meta:{err:null},transaction:{signatures:[s.repeat(64)],message:{instructions:[]}}});
function fake(pages){let i=0;return async(m,p)=>{if(m==='getGenesisHash')return '5eykt4UsFv8P8NJdTREpY1vzqKqZKvdpKuc147dw2N9d';if(m==='getSlot')return 110;if(m==='getBlockTime')return time;if(m==='getTransactionsForAddress'){assert.equal(p[1].encoding,'jsonParsed');assert.equal(p[1].maxSupportedTransactionVersion,1);assert.equal(p[1].commitment,'finalized');assert.deepEqual(p[1].filters.slot,{gte:100,lte:105});return pages[i++]}throw Error('unexpected')} }
const base={program:PROGRAMS[0],fromSlot:100,throughSlot:105,pageLimit:2,maxPages:2,clock:()=>now};
test('bounded cursor scan reports provider exhaustion, never complete coverage or eligibility',async()=>{const r=await scanHeliusWindow({...base,call:fake([{data:[tx(100,1,'A')],paginationToken:'100:1'},{data:[tx(101,1,'B')]}])});assert.equal(r.examined,2);assert.equal(r.providerWindowExhausted,true);assert.equal(r.completeHistoryVerified,false);assert.equal(r.eligibleRecipients,0)});
test('page-cap continuation preserves cursor without claiming completeness',async()=>{const r=await scanHeliusWindow({...base,maxPages:1,call:fake([{data:[tx(100,1,'A')],paginationToken:'100:1'}])});assert.equal(r.providerWindowExhausted,false);assert.equal(r.nextPaginationToken,'100:1');assert.equal(r.transactionsSent,0)});
test('invalid range, nonfinalized slot, out-of-order receipt and repeated token blocked',async()=>{await assert.rejects(scanHeliusWindow({...base,throughSlot:111,call:fake([])}),/finalized/);await assert.rejects(scanHeliusWindow({...base,call:fake([{data:[tx(106,1,'A')]}])}),/finalized window/);await assert.rejects(scanHeliusWindow({...base,call:fake([{data:[tx(101,1,'A'),tx(100,1,'B')]}])}),/regressed/);await assert.rejects(scanHeliusWindow({...base,call:fake([{data:[tx(100,1,'A')],paginationToken:'100:1'},{data:[tx(101,1,'B')],paginationToken:'100:1'}])}),/token regressed/)});
test('public RPC cannot invoke Helius-only method',async()=>{const rpc=makeReadRpc('https://api.mainnet-beta.solana.com',{fetchImpl:()=>{throw Error('must not call')}});await assert.rejects(rpc('getTransactionsForAddress'),/Read-only call budget/)});
test('fresh finalized block timestamp fallback survives skipped and temporarily unavailable slots',async()=>{
 const {verifyFinalizedHead}=await import('./helius-discovery-window.mjs');let calls=[];
 const r=await verifyFinalizedHead({clock:()=>now,call:async(m,p)=>{if(m==='getGenesisHash')return '5eykt4UsFv8P8NJdTREpY1vzqKqZKvdpKuc147dw2N9d';if(m==='getSlot')return 110;calls.push(p[0]);if(p[0]===110)throw Error('Read-only mainnet RPC failed: getBlockTime');if(p[0]===109)return null;return time}});
 assert.deepEqual(calls,[110,109,108]);assert.equal(r.slot,108);assert.equal(r.finalized,110);
});
test('all stale/absent time proofs fail closed',async()=>{const {verifyFinalizedHead}=await import('./helius-discovery-window.mjs');await assert.rejects(verifyFinalizedHead({clock:()=>now,call:async(m)=>m==='getGenesisHash'?'5eykt4UsFv8P8NJdTREpY1vzqKqZKvdpKuc147dw2N9d':m==='getSlot'?110:null}),/No fresh finalized block time/)});
