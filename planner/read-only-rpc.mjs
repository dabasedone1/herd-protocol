// Dedicated, bounded read adapter for receipt-scan. No signing methods, retries or writes.
const METHODS=new Set(['getGenesisHash','getSlot','getSignaturesForAddress','getTransaction','getBlock','getMinimumBalanceForRentExemption','getAccountInfo','getMultipleAccounts','getBalance','getTokenAccountsByOwner']);
const HOSTS=new Set(['devnet.helius-rpc.com','api.devnet.solana.com']);
const check=(ok,m)=>{if(!ok)throw Error(m)};
function endpoint(value){
 let url;try{url=new URL(value)}catch{throw Error('Invalid devnet RPC endpoint')}
 check(url.protocol==='https:'&&HOSTS.has(url.hostname)&&!url.port&&!url.username&&!url.password&&!url.hash&&url.pathname==='/','Only configured HTTPS devnet RPC hosts are supported');
 if(url.hostname==='devnet.helius-rpc.com')check([...url.searchParams.keys()].length===1&&Boolean(url.searchParams.get('api-key')),'Helius devnet endpoint requires an API key');
 else check(!url.search,'Unexpected public devnet query');
 return url;
}
function lossless(text){
 // RPC balances are u64. Keep integer lexemes outside JS's safe range exact;
 // non-canonical numbers that round to integers cannot masquerade as counters.
 return JSON.parse(text,(_k,value,context)=>{
  if(typeof value!=='number')return value;
  check(typeof context?.source==='string','Node 24 source-aware JSON parser required');
  const raw=context.source;
  if(/^-?(0|[1-9][0-9]*)$/.test(raw))return Number.isSafeInteger(value)?value:raw;
  return !Number.isFinite(value)||Number.isInteger(value)?raw:value;
 });
}
async function readBounded(response,maxBytes){
 const contentLength=response.headers.get('content-length');
 check(contentLength===null||(/^\d+$/.test(contentLength)&&Number(contentLength)<=maxBytes),'RPC response exceeds byte bound');
 check(response.body?.getReader,'Missing RPC response body');
 const reader=response.body.getReader(),chunks=[];let size=0;
 try{
  while(true){const {done,value}=await reader.read();if(done)break;size+=value.byteLength;check(size<=maxBytes,'RPC response exceeds byte bound');chunks.push(value)}
  return new TextDecoder('utf-8',{fatal:true}).decode(Buffer.concat(chunks,size));
 }finally{try{await reader.cancel()}catch{}reader.releaseLock()}
}
export function createDevnetReadRpc({url,timeoutMs=20000,maxBytes=8*1024*1024,maxCalls=15000,fetchImpl=globalThis.fetch}){
 const target=endpoint(url);
 check(Number.isSafeInteger(timeoutMs)&&timeoutMs>=1&&timeoutMs<=60000&&Number.isSafeInteger(maxBytes)&&maxBytes>=128&&maxBytes<=32*1024*1024&&Number.isSafeInteger(maxCalls)&&maxCalls>=1&&maxCalls<=15000&&typeof fetchImpl==='function','Invalid RPC adapter bounds');
 let id=0,busy=false;
 return async(method,params)=>{
  check(METHODS.has(method)&&Array.isArray(params),'Read-only RPC method required');
  check(!busy,'Concurrent RPC calls not allowed');check(id<maxCalls,'RPC call budget exhausted');
  busy=true;const requestId=++id;let stage='transport';
  try{
   const response=await fetchImpl(target.href,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({jsonrpc:'2.0',id:requestId,method,params}),redirect:'error',signal:AbortSignal.timeout(timeoutMs)});
   stage='HTTP';check(response.ok&&!response.redirected,'RPC HTTP failure');
   stage='response size or encoding';const raw=await readBounded(response,maxBytes);
   stage='JSON-RPC envelope';const parsed=lossless(raw);
   check(parsed&&parsed.jsonrpc==='2.0'&&parsed.id===requestId&&!Object.hasOwn(parsed,'error')&&Object.hasOwn(parsed,'result'),'RPC result mismatch');
   return parsed.result;
  }catch{throw Error('Devnet RPC '+method+' failed: '+stage+'; no retry performed')}
  finally{busy=false}
 };
}
