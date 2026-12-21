import {test} from 'node:test';import assert from 'node:assert/strict';import {createPublicFeed,startPublicFeed} from './public-feed-server.mjs';
const mint='1'.repeat(32),pool='2'.repeat(32),address='3'.repeat(32),token='fixture-auth-token-'.repeat(3),now=Date.now();
const record={schemaVersion:1,network:'mainnet-beta',commitment:'finalized',mint,pool,slot:123,updatedAt:now};
test('publisher rejects unauthorized, non-GET, wrong wallet, devnet and stale records',async()=>{
 const complete={...record,metrics:{walletsReached:0,convertedBuyers:0,conversionRate:null,retention24h:null,averageHoldMs:null,paidLamports:'0',roundPot:'0',walletsEarning:0,volumeLamports:'0',nextRoundAt:null,rounds:[],activity:[],leaderboard:[],groups:[]},treasury:{claimedLamports:'0',buybacks:0,spentLamports:'0',airdroppedTokens:'0',acquisitionLamports:'0',vaultLamports:'0',owedLamports:'0',pendingLamports:'0',reserveLamports:'0',carryLamports:'0'},history:{receipts:[],buybacks:[],airdrops:[],payouts:[],ledger:[]}};let snapshot=complete,wallet={...record,address,records:{balance:'0',rank:null,power:'0',earnedLamports:'0',lots:[],payouts:[]}};const s=createPublicFeed({token,mint,pool,readAnalytics:async()=>snapshot,readWallet:async()=>wallet,now:()=>now});await new Promise(resolve=>s.listen(0,'127.0.0.1',resolve));
 try{const root='http://127.0.0.1:'+s.address().port,headers={authorization:'Bearer '+token};const req=(path,options={})=>fetch(root+path,{headers,...options});
 assert.equal((await req('/public/v1/analytics',{headers:{}})).status,401);
 assert.equal((await req('/public/v1/analytics',{method:'POST'})).status,405);
 assert.equal((await req('/public/v1/analytics')).status,200);
 for(const invalid of [{network:'devnet'},{commitment:'confirmed'},{mint:pool},{updatedAt:now-1200001}]){snapshot={...complete,...invalid};assert.equal((await req('/public/v1/analytics')).status,503)}
 assert.equal((await req('/public/v1/wallet?address='+address)).status,200);wallet={...record,address:pool};assert.equal((await req('/public/v1/wallet?address='+address)).status,503);
 assert.equal((await req('/public/v1/wallet?address=../state')).status,400);
 assert.throws(()=>startPublicFeed({env:{HERD_NETWORK:'devnet'}}),/non-mainnet/);
 }finally{await new Promise(resolve=>s.close(resolve))}
});
