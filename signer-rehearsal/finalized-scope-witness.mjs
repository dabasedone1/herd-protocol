// Read-only corroboration of prelaunch public account bytes. No signing,
// custody credentials, deployment, or payment authority. Distinct hosts alone
// do not prove organizational independence. Active trading can change pool bytes;
// this prelaunch gate deliberately refuses to treat differing views as agreement.
import {createHash} from 'node:crypto';
const GENESIS='5eykt4UsFv8P8NJdTREpY1vzqKqZKvdpKuc147dw2N9d';
const DBC='dbcij3LWUppWqq96dh6gJWwBifmcGfLSB5D4DuSMaqN';
const TOKEN='TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA';
const alphabet='123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';
const nat=n=>Number.isSafeInteger(n)&&n>=0;
const check=(ok,m)=>{if(!ok)throw Error(m)};
const hash=b=>createHash('sha256').update(b).digest('hex');
function key(v){
 check(typeof v==='string'&&v.length>=32&&v.length<=44&&[...v].every(c=>alphabet.includes(c)),'Invalid public scope');
 let n=0n,z=0;while(v[z]==='1')z++;
 for(const c of v)n=n*58n+BigInt(alphabet.indexOf(c));
 let bytes=z;while(n){n>>=8n;bytes++}
 check(bytes===32&&!/^1+$/.test(v),'Invalid public scope');return v;
}
function parseScope(s){
 check(s?.network==='mainnet-beta','Mainnet read-only scope required');
 const values=[key(s.config),key(s.dbcPool),key(s.mint)];
 check(new Set([...values,DBC,TOKEN]).size===5,'Aliased public scope');
 return values;
}
function endpoint(value){
 check(typeof value==='string'&&value.length<=2048,'Missing witness RPC');
 const url=new URL(value);
 check(url.protocol==='https:'&&!url.username&&!url.password&&!url.hash&&url.port===''&&url.hostname.includes('.')&&!/^[\d.]+$/.test(url.hostname),'Invalid witness RPC endpoint');
 return url;
}
const METHODS=new Set(['getGenesisHash','getSlot','getMultipleAccounts','getBlockTime']);
async function rpc(url,method,params,fetcher){
 check(METHODS.has(method),'RPC operation not permitted');
 const response=await fetcher(url.toString(),{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({jsonrpc:'2.0',id:1,method,params}),redirect:'error',cache:'no-store',signal:AbortSignal.timeout(10000)});
 check(response.ok&&response.body,'Witness RPC unavailable');
 let size=0;const chunks=[],reader=response.body.getReader();
 try{for(;;){const {value,done}=await reader.read();if(done)break;size+=value.byteLength;if(size>524288){await reader.cancel();throw Error('Witness response too large')}chunks.push(value)}}finally{reader.releaseLock()}
 const r=JSON.parse(Buffer.concat(chunks).toString('utf-8'));
 check(r?.jsonrpc==='2.0'&&r.id===1&&!r.error&&Object.hasOwn(r,'result'),'Invalid witness RPC response');
 return r.result;
}
function account(a,owner){
 check(a?.owner===owner&&a.executable===false&&nat(a.lamports)&&Array.isArray(a.data)&&a.data.length===2&&a.data[1]==='base64','Unexpected account owner or encoding');
 const raw=a.data[0];check(typeof raw==='string'&&raw.length>0&&raw.length<=131072,'Invalid account data length');
 const bytes=Buffer.from(raw,'base64');check(bytes.length>0&&bytes.toString('base64')===raw,'Invalid canonical account data');return bytes;
}
function mintFields(b){
 check(b.length===82&&b[44]===6&&b[45]===1&&b.readBigUInt64LE(36)===1000000000000000n,'Mint supply or decimals mismatch');
 const mint=b.readUInt32LE(0),freeze=b.readUInt32LE(46);
 check([0,1].includes(mint)&&[0,1].includes(freeze),'Invalid mint authority encoding');
 return {mintAuthorityRevoked:mint===0,freezeAuthorityRevoked:freeze===0};
}
async function readWitness(url,keys,minSlot,fetcher,clock){
 const r=await rpc(url,'getMultipleAccounts',[keys,{encoding:'base64',commitment:'finalized',minContextSlot:minSlot}],fetcher);
 const slot=r?.context?.slot;
 check(nat(slot)&&slot>=minSlot&&slot-minSlot<=128&&Array.isArray(r.value)&&r.value.length===3,'Witness slot or account set mismatch');
 const [config,pool,mint]=r.value.map((a,i)=>account(a,i===2?TOKEN:DBC));
 const time=await rpc(url,'getBlockTime',[slot],fetcher),now=clock();
 check(nat(time)&&nat(now)&&nat(time*1000)&&time*1000<=now+30000&&now-time*1000<=180000,'Witness finalized slot is stale or future-dated');
 return {slot,blockTime:time,configHash:hash(config),poolHash:hash(pool),mintHash:hash(mint),...mintFields(mint)};
}
export async function corroboratePrelaunchScope({scope,primaryUrl,secondaryUrl,transactionsEnabled,fetcher=fetch,clock=Date.now}={}){
 const base={mode:'read-only',network:'mainnet-beta',transactionsSent:0,signingAuthorized:false,mainnetReady:false,independentProviderVerified:false,structuralScopeVerified:false,productionSpendableLamports:'0'};
 if(transactionsEnabled!==false)return {...base,status:'witness-disabled-unsafe-mode'};
 try{
  const keys=parseScope(scope),a=endpoint(primaryUrl),b=endpoint(secondaryUrl);
  check(a.hostname!==b.hostname,'Distinct witness hosts required');
  const providers=[a,b];
  const genesis=await Promise.all(providers.map(x=>rpc(x,'getGenesisHash',[],fetcher)));
  check(genesis.every(x=>x===GENESIS),'Witness genesis mismatch');
  const slots=await Promise.all(providers.map(x=>rpc(x,'getSlot',[{commitment:'finalized'}],fetcher)));
  check(slots.every(x=>nat(x)&&x>0)&&Math.abs(slots[0]-slots[1])<=64,'Witness finalized head disagreement');
  const minSlot=Math.max(...slots);
  const [left,right]=await Promise.all(providers.map(x=>readWitness(x,keys,minSlot,fetcher,clock)));
  check(Math.abs(left.slot-right.slot)<=64&&Math.abs(left.blockTime-right.blockTime)<=60,'Witness account observation disagreement');
  const match=['configHash','poolHash','mintHash'].every(k=>left[k]===right[k]);
  if(!match)return {...base,status:'witness-account-bytes-disagree',distinctHosts:true,finalizedSlots:[left.slot,right.slot]};
  const authorities={mintAuthorityRevoked:left.mintAuthorityRevoked,freezeAuthorityRevoked:left.freezeAuthorityRevoked};
  return {...base,status:authorities.mintAuthorityRevoked&&authorities.freezeAuthorityRevoked?'prelaunch-public-bytes-corroborated':'prelaunch-authority-review-required',distinctHosts:true,finalizedSlots:[left.slot,right.slot],...authorities,accountDigests:{config:left.configHash,pool:left.poolHash,mint:left.mintHash}};
 }catch{return {...base,status:'witness-verification-blocked'}}
}
