// Read-only publication contract. Never reads simulations or signs transactions.
// A trusted settlement API must return exclusively reconciled, finalized mainnet data.
const feedAddress=/^[1-9A-HJ-NP-Za-km-z]{32,44}$/;
const feedSig=/^[1-9A-HJ-NP-Za-km-z]{64,88}$/;
const feedRankNames=['Scout','Gatherer','Herd Member','Stampede','Vanguard','Sentinel','Alpha','Herd Leader'];
const feedInt=v=>Number.isSafeInteger(v)&&v>=0;
const feedNumber=v=>typeof v==='number'&&Number.isFinite(v)&&v>=0;
const feedDecimal=v=>typeof v==='string'&&/^\d{1,30}(\.\d{1,12})?$/.test(v);
const feedLamports=v=>typeof v==='string'&&/^\d{1,24}$/.test(v);
const feedNullable=(v,fn)=>v===null||fn(v);
const feedRatio=v=>feedNumber(v)&&v<=1;
const feedDate=v=>feedInt(v)&&v<=Date.now()+60000;
const feedFields=(obj,fields)=>{if(!obj||typeof obj!=='object'||Array.isArray(obj))throw Error('Invalid feed record');const clean={};for(const [key,check] of Object.entries(fields)){if(!check(obj[key]))throw Error('Invalid feed field');clean[key]=obj[key]}return clean};
const feedArr=(v,fn)=>{if(!Array.isArray(v)||v.length>100)throw Error('Invalid feed list');return v.map(fn)};
// Lists use stable identities; packet payouts and drops may share the same
// transaction signature across different wallets, but never duplicate a row.
function feedUnique(rows,key){if(new Set(rows.map(key)).size!==rows.length)throw Error('Duplicate feed row');return rows}
const bySignature=x=>x.signature;
const byWalletSignature=x=>x.signature+':'+x.wallet;
const feedAddressCheck=v=>typeof v==='string'&&feedAddress.test(v);
const feedSigCheck=v=>typeof v==='string'&&feedSig.test(v);
const feedRank=v=>v===null||feedRankNames.includes(v);
const feedKind=v=>['fee','buyback','airdrop','payout','delivery fee','reserve'].includes(v);
const feedCommon={time:feedDate,signature:feedSigCheck};
const feedReceipt=x=>feedFields(x,{...feedCommon,lamports:feedLamports,acquisitionLamports:feedLamports,rewardLamports:feedLamports,round:v=>feedNullable(v,feedInt)});
const feedBuyback=x=>feedFields(x,{...feedCommon,lamports:feedLamports,tokens:feedDecimal});
const feedDrop=x=>feedFields(x,{...feedCommon,wallet:feedAddressCheck,tokens:feedDecimal});
const feedPayout=x=>feedFields(x,{...feedCommon,round:feedInt,wallet:feedAddressCheck,lamports:feedLamports});
const feedRound=x=>feedFields(x,{number:feedInt,time:feedDate,paidLamports:feedLamports,wallets:feedInt});
const feedActivity=x=>feedFields(x,{...feedCommon,kind:feedKind,lamports:v=>feedNullable(v,feedLamports),tokens:v=>feedNullable(v,feedDecimal)});
const feedLeader=x=>feedFields(x,{wallet:feedAddressCheck,power:feedDecimal,share:feedRatio,rank:feedRank});
const feedGroup=x=>feedFields(x,{tier:v=>['A','B','C','D'].includes(v),airdropped:feedInt,bought:feedInt,holding:feedInt,score:v=>feedNullable(v,feedRatio)});
const feedLot=x=>feedFields(x,{...feedCommon,tokens:feedDecimal,ageMs:feedInt,rank:feedRank,power:feedDecimal});
const feedMetricsFields={walletsReached:feedInt,convertedBuyers:feedInt,conversionRate:v=>feedNullable(v,feedRatio),retention24h:v=>feedNullable(v,feedRatio),averageHoldMs:v=>feedNullable(v,feedNumber),paidLamports:feedLamports,roundPot:feedLamports,walletsEarning:feedInt,volumeLamports:feedLamports,nextRoundAt:v=>feedNullable(v,feedInt)};
const feedTreasuryFields={claimedLamports:feedLamports,buybacks:feedInt,spentLamports:feedLamports,airdroppedTokens:feedDecimal,acquisitionLamports:feedLamports,vaultLamports:feedLamports,owedLamports:feedLamports,pendingLamports:feedLamports,reserveLamports:feedLamports,carryLamports:feedLamports};
function feedReady(env){return Boolean(env.HERD_PUBLIC_FEED_URL&&env.HERD_PUBLIC_FEED_TOKEN&&feedAddressCheck(env.HERD_PUBLIC_MINT)&&feedAddressCheck(env.HERD_PUBLIC_POOL))}
function feedEnvelope(raw,env){
 const now=Date.now();
 if(raw?.schemaVersion!==1||raw.network!=='mainnet-beta'||raw.commitment!=='finalized'||raw.mint!==env.HERD_PUBLIC_MINT||raw.pool!==env.HERD_PUBLIC_POOL||!feedInt(raw.slot)||raw.slot===0||!feedInt(raw.updatedAt)||raw.updatedAt>now+60000||now-raw.updatedAt>20*60000)throw Error('Unverified or stale feed');
 return {schemaVersion:1,network:'mainnet-beta',commitment:'finalized',mint:raw.mint,pool:raw.pool,slot:raw.slot,updatedAt:raw.updatedAt,mode:'mainnet',status:'Finalized mainnet data',transactionsEnabled:false};
}
export function cleanAnalytics(raw,env){
 const envelope=feedEnvelope(raw,env);
 const m=feedFields(raw.metrics,feedMetricsFields);
 if(m.convertedBuyers>m.walletsReached)throw Error('Invalid conversion counts');
 if(m.conversionRate!==null&&(m.walletsReached===0||Math.abs(m.conversionRate-m.convertedBuyers/m.walletsReached)>.00001))throw Error('Invalid conversion rate');
 const metrics={...m,rounds:feedArr(raw.metrics.rounds,feedRound),activity:feedArr(raw.metrics.activity,feedActivity),leaderboard:feedArr(raw.metrics.leaderboard,feedLeader),groups:feedArr(raw.metrics.groups,feedGroup)};
 feedUnique(metrics.groups,x=>x.tier);feedUnique(metrics.leaderboard,x=>x.wallet);feedUnique(metrics.rounds,x=>x.number);
 const treasury=feedFields(raw.treasury,feedTreasuryFields);
 const history={receipts:feedArr(raw.history?.receipts,feedReceipt),buybacks:feedArr(raw.history?.buybacks,feedBuyback),airdrops:feedArr(raw.history?.airdrops,feedDrop),payouts:feedArr(raw.history?.payouts,feedPayout),ledger:feedArr(raw.history?.ledger,feedActivity)};
 feedUnique(history.receipts,bySignature);feedUnique(history.buybacks,bySignature);feedUnique(history.airdrops,byWalletSignature);feedUnique(history.payouts,byWalletSignature);
 return {...envelope,metrics,treasury,history};
}
export function cleanWallet(raw,env,address){
 const envelope=feedEnvelope(raw,env);
 if(raw.address!==address)throw Error('Wallet response mismatch');
 const records=feedFields(raw.records,{balance:feedDecimal,rank:feedRank,power:feedDecimal,earnedLamports:feedLamports});
 return {...envelope,address,records:{...records,lots:feedArr(raw.records.lots,feedLot),payouts:feedUnique(feedArr(raw.records.payouts,feedPayout),byWalletSignature).map(x=>{if(x.wallet!==address)throw Error('Wallet payout mismatch');return x})},message:'Finalized mainnet wallet data'};
}
async function readPublicFeed(env,kind,address){
 if(!feedReady(env))return null;
 const origin=new URL(env.HERD_PUBLIC_FEED_URL);
 if(origin.protocol!=='https:'||origin.username||origin.password||origin.search||origin.hash||origin.pathname!=='/')throw Error('Invalid feed origin');
 const url=new URL('/public/v1/'+kind,origin);
 if(address)url.searchParams.set('address',address);
 const response=await fetch(url,{headers:{accept:'application/json',authorization:'Bearer '+env.HERD_PUBLIC_FEED_TOKEN},redirect:'error',cache:'no-store',signal:AbortSignal.timeout(8000)});
 if(!response.ok)throw Error('Feed temporarily unavailable');
 const reader=response.body?.getReader();if(!reader)throw Error('Missing feed body');
 const chunks=[];let bytes=0;try{for(;;){const {value,done}=await reader.read();if(done)break;bytes+=value.length;if(bytes>512000){await reader.cancel();throw Error('Feed too large')}chunks.push(value)}}finally{reader.releaseLock()}
 const buffer=new Uint8Array(bytes);let offset=0;for(const c of chunks){buffer.set(c,offset);offset+=c.length}
 const raw=JSON.parse(new TextDecoder().decode(buffer));
 return kind==='analytics'?cleanAnalytics(raw,env):cleanWallet(raw,env,address);
}
