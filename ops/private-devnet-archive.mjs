// Explicit loopback-only rehearsal adapter for an independently pinned PRIVATE
// devnet observation index. No public/mainnet route, signer, RPC or deployment
// entrypoint. The generation is archival even when its observation is recent.
import {createServer} from 'node:http';
import {createHash,timingSafeEqual} from 'node:crypto';
import {checkpointBoundDevnetReaders} from '../planner/indexed-devnet-read-model.mjs';
const check=(ok,m)=>{if(!ok)throw Error(m)};
const sha=x=>createHash('sha256').update(x).digest();
const digest=x=>typeof x==='string'&&/^[a-f0-9]{64}$/.test(x);
const nat=x=>Number.isSafeInteger(x)&&x>=0;
const alphabet='123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';
function canonicalBase58(x,size){
 if(typeof x!=='string'||x.length<size||x.length>Math.ceil(size*1.38)||!/^[1-9A-HJ-NP-Za-km-z]+$/.test(x))return false;
 let n=0n;for(const c of x)n=n*58n+BigInt(alphabet.indexOf(c));
 const leading=x.match(/^1*/)[0].length,bytes=n===0n?0:Math.ceil(n.toString(16).length/2);
 return bytes+leading===size;
}
const address=x=>canonicalBase58(x,32),signature=x=>canonicalBase58(x,64);
const HISTORY=new Set(['receipts','buybacks','airdrops','payouts','ledger','custodyCredits','observedBuys','observedPaymentBatches']);
const WALLET_HISTORY=new Set(['payouts','airdrops','observedBuys','observedLots']);
const MAX_RESPONSE=512000;
const number=(value,fallback)=>{
 if(value===null)return fallback;
 if(!/^(0|[1-9][0-9]{0,8})$/.test(value))return null;
 return Number(value);
};
export async function startPrivateDevnetArchive({file,scope,expected,token,port=0}){
 check(scope?.network==='devnet'&&scope.mode==='read-only'&&address(scope.mint)&&Array.isArray(scope.pools)&&scope.pools.length===2&&scope.pools.every(address)&&expected?.network==='devnet'&&expected.mode==='read-only'&&digest(expected.viewDigest)&&digest(expected.contentDigest)&&nat(expected.observedThrough),'Private devnet archive scope and independent checkpoint required');
 check(typeof token==='string'&&/^[!-~]{32,256}$/.test(token)&&Number.isInteger(port)&&port>=0&&port<=65535,'Private archive token or port invalid');
 const pin=structuredClone(expected),s=structuredClone(scope),auth=sha('Bearer '+token),reader=checkpointBoundDevnetReaders(file,s,pin);
 const safeStamp=data=>data?.network==='devnet'&&data.mode==='private-paired-observation'&&data.campaign===s.campaign&&data.mint===s.mint&&Array.isArray(data.pools)&&[...data.pools].sort().join(',')===[...s.pools].sort().join(',')&&data.slot===pin.slot&&data.observedThrough===pin.observedThrough&&data.viewDigest===pin.viewDigest&&data.updatedAt===null&&data.rawReceiptSourceAuthenticated===false&&data.completeHistoryVerified===false&&data.transactionsEnabled===false&&data.transactionsSent===0&&data.publicFeedEligible===false;
 const envelope={...(s.requireSettlementProgress===true?{settlementProgress:structuredClone(pin.settlementProgress)}:{}),...(s.requireLaunchBudgetProgress===true?{launchBudgetProgress:structuredClone(pin.launchBudgetProgress)}:{}),network:'devnet',mode:'private-archived-observation',campaign:s.campaign,mint:s.mint,pools:[...s.pools].sort(),slot:pin.slot,observedThrough:pin.observedThrough,viewDigest:pin.viewDigest,contentDigest:pin.contentDigest,updatedAt:null,live:false,rawReceiptSourceAuthenticated:false,completeHistoryVerified:false,publicFeedEligible:false,transactionsEnabled:false,transactionsSent:0};
 // Validate every returned explorer link as devnet-only, including compact
 // histories embedded in tracker records. Unknown holding lots have no link.
 function checkedRows(rows,kind){
  check(Array.isArray(rows)&&rows.length<=100,'Invalid archive history');
  for(const row of rows){
   if(kind==='observedLots'){check(row&&typeof row==='object'&&!Object.hasOwn(row,'signature')&&!Object.hasOwn(row,'transactionUrl'),'Unverified lot link');continue}
   check(signature(row?.signature)&&row.transactionUrl==='https://explorer.solana.com/tx/'+row.signature+'?cluster=devnet'&&nat(row.slot)&&row.slot<=pin.slot&&nat(row.time)&&row.time<=pin.observedThrough,'Invalid archived devnet receipt link');
  }
 }
 function checkEmbedded(data,wallet){
  if(wallet){
   for(const kind of WALLET_HISTORY){const rows=data.records[kind];if(rows!==null)checkedRows(rows,kind)}
  }else{
   // Every real indexed projection includes these lists. The transport fails
   // closed if an independently retained but malformed contract omits them.
   for(const kind of HISTORY)checkedRows(data.history?.[kind],kind);
   checkedRows(data.metrics?.activity,'ledger');checkedRows(data.metrics?.observedPaymentBatches,'observedPaymentBatches');
  }
 }
 let boundHost=null;
 const output=(res,status,data)=>{
  const body=JSON.stringify(data);
  if(Buffer.byteLength(body)>MAX_RESPONSE){status=503;data={error:'Private archive response unavailable'}}
  res.writeHead(status,{'content-type':'application/json; charset=utf-8','cache-control':'no-store','x-content-type-options':'nosniff','cross-origin-resource-policy':'same-origin','content-security-policy':"default-src 'none'",'referrer-policy':'no-referrer'});
  res.end(status===503?JSON.stringify(data):body);
 };
 const server=createServer((req,res)=>{
  // No proxy/cross-origin browser route, DNS rebinding, request bodies,
  // alternative hosts or unauthenticated metadata.
  if(req.socket.remoteAddress!=='127.0.0.1'||req.headers.host!==boundHost||req.headers.origin!==undefined||['x-forwarded-for','x-forwarded-host','x-forwarded-proto','forwarded','via'].some(k=>req.headers[k]!==undefined))return output(res,403,{error:'Local archive only'});
  if(req.method!=='GET')return output(res,405,{error:'Method not allowed'});
  const supplied=req.headers.authorization;
  if(typeof supplied!=='string'||supplied.length>263||!timingSafeEqual(sha(supplied),auth))return output(res,401,{error:'Unauthorized'});
  if(req.headers['transfer-encoding']!==undefined||(req.headers['content-length']!==undefined&&req.headers['content-length']!=='0'))return output(res,400,{error:'Request body not accepted'});
  try{
   if(typeof req.url!=='string'||req.url.length>2048||!req.url.startsWith('/private/devnet/v1/archive/'))return output(res,404,{error:'Not found'});
   const url=new URL(req.url,'http://'+boundHost),p=url.searchParams,path=url.pathname;
   const analytics=path==='/private/devnet/v1/archive/analytics',globalHistory=path==='/private/devnet/v1/archive/history',wallet=path==='/private/devnet/v1/archive/wallet',walletHistory=path==='/private/devnet/v1/archive/wallet-history';
   if(!analytics&&!wallet&&!globalHistory&&!walletHistory)return output(res,404,{error:'Not found'});
   const allowed=new Set(['viewDigest',...(wallet||walletHistory?['address']:[]),...(globalHistory||walletHistory?['kind','offset','limit']:[])]);
   if([...p.keys()].some(k=>!allowed.has(k)||p.getAll(k).length!==1))return output(res,400,{error:'Invalid archive query'});
   if(p.get('viewDigest')!==pin.viewDigest)return output(res,409,{error:'Reviewed generation required'});
   const w=p.get('address');if((wallet||walletHistory)&&!address(w))return output(res,400,{error:'Invalid address'});
   let data;
   if(analytics||wallet){
    data=analytics?reader.readAnalytics(pin.viewDigest):reader.readWallet(w,pin.viewDigest);
    if(data===null)return output(res,404,{error:'Not observed'});
    check(safeStamp(data)&&(!wallet||data.address===w),'Invalid archive stamp');checkEmbedded(data,wallet);
   }else{
    const kind=p.get('kind'),offset=number(p.get('offset'),0),limit=number(p.get('limit'),100);
    if(!(globalHistory?HISTORY:WALLET_HISTORY).has(kind)||offset===null||limit===null||limit<1||limit>100)return output(res,400,{error:'Invalid archive page'});
    const options={offset,limit,viewDigest:pin.viewDigest};
    data=globalHistory?reader.readHistory(kind,options):reader.readWalletHistory(w,kind,options);
    if(data===null)return output(res,404,{error:'Not observed'});
    check(data.viewDigest===pin.viewDigest&&Array.isArray(data.rows)&&data.rows.length<=limit,'Invalid archive page stamp');checkedRows(data.rows,kind);
   }
   return output(res,200,{archive:envelope,data});
  }catch{return output(res,503,{error:'Private archive generation unavailable'})}
 });
 server.requestTimeout=5000;server.headersTimeout=5000;server.keepAliveTimeout=1000;server.maxHeadersCount=32;server.maxConnections=128;
 try{
  await new Promise((resolve,reject)=>{server.once('error',reject);server.listen(port,'127.0.0.1',()=>{server.off('error',reject);boundHost='127.0.0.1:'+server.address().port;resolve()})});
 }catch(e){reader.close();throw e}
 let closing;
 return Object.freeze({url:'http://'+boundHost,close:()=>{
  if(!closing)closing=new Promise((resolve,reject)=>{server.close(error=>{reader.close();if(error)reject(error);else resolve()});server.closeAllConnections()});
  return closing;
 }});
}
