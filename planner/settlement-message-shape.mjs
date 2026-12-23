// Offline shape comparison only, shared between unsigned and existing signed
// settlement observations. The caller must separately validate canonical wire
// encoding and pin the reservation. Not instructions for a signer.
import {assertCanonicalTokenAta} from './canonical-ata.mjs';
const SYSTEM='11111111111111111111111111111111',TOKEN='TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA',ATA='ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL',CB='ComputeBudget111111111111111111111111111111';
const B58='123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';
const check=(ok,m)=>{if(!ok)throw Error(m)};
const exact=(a,b)=>typeof a==='object'&&a!==null&&Object.keys(a).length===Object.keys(b).length&&Object.entries(b).every(([k,v])=>a[k]===v);
function budget(ix){
 check(Array.isArray(ix.accounts)&&ix.accounts.length===0&&!Object.hasOwn(ix,'parsed')&&typeof ix.data==='string'&&ix.data.length<=16,'Invalid compute budget prelude');
 let n=0n;for(const c of ix.data){const i=B58.indexOf(c);check(i>=0,'Invalid compute budget bytes');n=n*58n+BigInt(i)}
 const a=[];while(n){a.unshift(Number(n&255n));n>>=8n}for(const c of ix.data){if(c!=='1')break;a.unshift(0)}
 const b=Buffer.from(a);
 if(b.length===5&&b[0]===2){const units=b.readUInt32LE(1);check(units>0&&units<=1400000,'Invalid compute unit limit');return [2,BigInt(units)]}
 if(b.length===9&&b[0]===3)return [3,b.readBigUInt64LE(1)];
 throw Error('Unsupported compute budget selector');
}
export function checkSettlementMessageShape(msg,scope,e){
 const {treasury,mint,source}=scope,drop=e.kind==='delivery';
 check(Array.isArray(msg?.accountKeys)&&Array.isArray(msg.instructions),'Missing settlement message');
 const expected=new Map([[treasury,true],[SYSTEM,false]]),add=(k,w)=>{check(!expected.has(k),'Aliased settlement message account');expected.set(k,w)};
 let count=0;const seen=new Set(),created=new Set(),compute=new Map();
 if(drop){add(TOKEN,false);add(ATA,false);add(mint,false);add(source,true);for(const r of e.recipients){assertCanonicalTokenAta(r.wallet,mint,r.destination);add(r.wallet,false);add(r.destination,true)}}
 else for(const r of e.payments)add(r.wallet,true);
 const destinations=new Map((drop?e.recipients:e.payments).map(r=>[drop?r.destination:r.wallet,r]));
 for(const ix of msg.instructions){
  if(ix.programId===CB){const [kind,value]=budget(ix);check(count===0&&created.size===0&&!compute.has(kind),'Repeated or late compute budget');compute.set(kind,value);continue}
  const info=ix.parsed?.info;
  check(!Object.hasOwn(ix,'accounts')&&!Object.hasOwn(ix,'data'),'Raw or ambiguous settlement instruction');
  if(drop&&ix.programId===ATA){
   const r=destinations.get(info?.account);
   check(r&&!created.has(r.destination)&&!seen.has(r.destination)&&ix.program==='spl-associated-token-account'&&ix.parsed.type==='createIdempotent'&&exact(info,{source:treasury,account:r.destination,wallet:r.wallet,mint,systemProgram:SYSTEM,tokenProgram:TOKEN}),'Unexpected or duplicate destination creation');
   created.add(r.destination);continue;
  }
  if(drop){
   const r=destinations.get(info?.destination);
   check(r&&created.has(r.destination)&&!seen.has(r.destination)&&ix.programId===TOKEN&&ix.program==='spl-token'&&ix.parsed.type==='transferChecked'&&exact(info,{source,mint,destination:r.destination,authority:treasury,tokenAmount:info.tokenAmount})&&info.tokenAmount?.amount==='10000000'&&info.tokenAmount.decimals===6,'Delivery message differs from exact reservation');
   seen.add(r.destination);
  }else{
   const r=destinations.get(info?.destination);
   check(r&&!seen.has(r.wallet)&&ix.programId===SYSTEM&&ix.program==='system'&&ix.parsed.type==='transfer'&&exact(info,{source:treasury,destination:r.wallet,lamports:info.lamports})&&(Number.isSafeInteger(info.lamports)||typeof info.lamports==='string'&&/^(0|[1-9][0-9]{0,19})$/.test(info.lamports))&&String(info.lamports)===r.lamports,'Reward message differs from exact reservation');
   seen.add(r.wallet);
  }
  count++;
 }
 check(count===destinations.size&&(!drop||created.size===count),'Incomplete settlement message');
 if(compute.size){
  add(CB,false);check(compute.size===2,'Explicit compute limit and price required together');
  const priority=(compute.get(2)*compute.get(3)+999999n)/1000000n;
  check(priority<BigInt(e.maxFeeLamports),'Compute priority fee consumes reviewed fee ceiling');
 }
 check(msg.accountKeys.length===expected.size&&msg.accountKeys[0]?.pubkey===treasury&&new Set(msg.accountKeys.map(k=>k.pubkey)).size===expected.size&&msg.accountKeys.every(k=>expected.has(k.pubkey)&&k.writable===expected.get(k.pubkey)&&k.signer===(k.pubkey===treasury)),'Unexpected message accounts or signer flags');
 return count;
}
