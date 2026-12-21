// Read-only Railway adapter; call startPublicFeed from the production settlement
// supervisor after the finalized ledger read model is available. No signing path.
import {createServer} from 'node:http';
import {timingSafeEqual,createHash} from 'node:crypto';
import {open} from 'node:fs/promises';
import {resolve} from 'node:path';
import {cleanAnalytics,cleanWallet} from '../worker/public-feed.mjs';
const addr=/^[1-9A-HJ-NP-Za-km-z]{32,44}$/;
const eq=(a,b)=>{const aa=Buffer.from(a||''),bb=Buffer.from(b||'');return aa.length===bb.length&&timingSafeEqual(aa,bb)};
export function publicFeedReaders(directory){
 if(!directory)throw Error('Finalized read-model directory required');
 const base=resolve(directory);
 const read=async path=>{
  const file=await open(path,'r');
  try{
   const stat=await file.stat();if(!stat.isFile()||stat.size>512000)throw Error('Invalid read-model file size');
   const data=Buffer.alloc(stat.size+1);let offset=0;
   while(offset<data.length){const {bytesRead}=await file.read(data,offset,data.length-offset,offset);if(!bytesRead)break;offset+=bytesRead}
   if(offset!==stat.size)throw Error('Read model changed during read');
   return JSON.parse(data.subarray(0,offset).toString('utf8'));
  }finally{await file.close()}
 };
 return {readAnalytics:()=>read(resolve(base,'analytics.json')),readWallet:address=>{if(!addr.test(address))throw Error('Invalid address');return read(resolve(base,'wallets',address+'.json'))}};
}
export function createPublicFeed({token,mint,pool,readAnalytics,readWallet,now=Date.now}){
 if(typeof token!=='string'||token.length<32||!addr.test(mint)||!addr.test(pool)||typeof readAnalytics!=='function'||typeof readWallet!=='function')throw Error('Missing verified feed configuration');
 // Process-local high-water mark. A durable ledger/publication checkpoint is
 // still required to protect against rollback after a restart.
 let watermark=null,analyticsStamp=null;
 const output=(res,status,data)=>{res.writeHead(status,{'content-type':'application/json; charset=utf-8','cache-control':'no-store','x-content-type-options':'nosniff'});res.end(JSON.stringify(data))};
 return createServer(async(req,res)=>{
  if(req.method!=='GET')return output(res,405,{error:'Method not allowed'});
  if(!eq(req.headers.authorization,'Bearer '+token))return output(res,401,{error:'Unauthorized'});
  try{
   const url=new URL(req.url,'http://localhost');let data,address;
   if(url.pathname==='/public/v1/analytics')data=await readAnalytics();
   else if(url.pathname==='/public/v1/wallet'){
    address=url.searchParams.get('address');if(!address||!addr.test(address))return output(res,400,{error:'Invalid address'});
    data=await readWallet(address);if(data?.address!==address)throw Error('Wallet mismatch');
   }else return output(res,404,{error:'Not found'});
   if(data?.schemaVersion!==1||data.network!=='mainnet-beta'||data.commitment!=='finalized'||data.mint!==mint||data.pool!==pool||!Number.isSafeInteger(data.slot)||data.slot<=0||!Number.isSafeInteger(data.updatedAt)||data.updatedAt>now()+60000||now()-data.updatedAt>1200000)throw Error('Read model unavailable');
   // Strict allowlist at both transport boundaries; never expose internal state.
   const scope={HERD_PUBLIC_MINT:mint,HERD_PUBLIC_POOL:pool};
   data=address?cleanWallet(data,scope,address):cleanAnalytics(data,scope);
   const body=JSON.stringify(data);if(Buffer.byteLength(body)>512000)throw Error('Read model too large');
   const stamp={slot:data.slot,updatedAt:data.updatedAt};
   if(watermark&&(stamp.slot<watermark.slot||stamp.updatedAt<watermark.updatedAt))throw Error('Read model regressed');
   if(!address){
    const digest=createHash('sha256').update(body).digest('hex');
    if(analyticsStamp&&stamp.slot===analyticsStamp.slot&&stamp.updatedAt===analyticsStamp.updatedAt&&digest!==analyticsStamp.digest)throw Error('Conflicting analytics version');
    analyticsStamp={...stamp,digest};
   }
   watermark=stamp;
   output(res,200,data);
  }catch{output(res,503,{error:'Finalized read model unavailable'})}
 });
}
export function startPublicFeed({env=process.env,readAnalytics,readWallet}={}){
 if(env.HERD_NETWORK!=='mainnet-beta'&&env.HERD_NETWORK!=='mainnet')throw Error('Public feed refuses a non-mainnet worker');
 const readers=readAnalytics&&readWallet?{readAnalytics,readWallet}:publicFeedReaders(env.HERD_PUBLIC_READ_MODEL_DIR);
 const port=Number(env.HERD_PUBLIC_FEED_PORT||env.PORT||8080);if(!Number.isInteger(port)||port<1||port>65535)throw Error('Invalid port');
 const server=createPublicFeed({token:env.HERD_PUBLIC_FEED_TOKEN,mint:env.HERD_PUBLIC_MINT,pool:env.HERD_PUBLIC_POOL,...readers});server.listen(port,'0.0.0.0');return server;
}
