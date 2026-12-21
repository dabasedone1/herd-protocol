// Exact USD-target conversion for prelaunch review. Inputs are operator-supplied
// quote observations, not authenticated feeds. No RPC, signing, or broadcast.
// Graduation is fixed in SOL by the curve, not pegged to USD after creation.
import {previewLaunchProfile} from './prelaunch-profile.mjs';
export const GRADUATION_TARGET_USD=33000;
const check=(ok,m)=>{if(!ok)throw Error(m)};
const nat=n=>Number.isSafeInteger(n)&&n>=0;
function quote(q,now){
 check(typeof q?.source==='string'&&/^[a-z0-9][a-z0-9.-]{1,79}$/.test(q.source),'invalid source');
 check(q.pair==='SOL/USD'&&nat(q.usdCentsPerSol)&&q.usdCentsPerSol>0&&q.usdCentsPerSol<=100000000,'invalid price');
 check(nat(q.observedAt)&&q.observedAt<=now&&now-q.observedAt<=300000,'stale quote');
 return BigInt(q.usdCentsPerSol);
}
export function previewUsdGraduation({quotes,now=Date.now(),transactionsEnabled,sdk}={}){
 const base={mode:'offline-preview',targetUsd:GRADUATION_TARGET_USD,mainnetReady:false,signingAuthorized:false,transactionsSent:0,priceSourceAuthenticated:false,independentSourcesVerified:false};
 if(transactionsEnabled!==false)return {...base,status:'unsafe-mode'};
 try{
  check(nat(now)&&Array.isArray(quotes)&&quotes.length===2&&quotes[0]?.source!==quotes[1]?.source,'two distinct source labels required');
  const [a,b]=quotes.map(q=>quote(q,now)),lo=a<b?a:b,hi=a>b?a:b;
  check((hi-lo)*100n<=lo,'quote disagreement exceeds one percent');
  // Average two USD-cent observations without losing half-cent precision.
  // Round graduation to nearest 0.01 SOL using positive integers.
  const twiceAverage=a+b,numerator=BigInt(GRADUATION_TARGET_USD)*100n*100n*2n;
  const centiSol=(numerator+twiceAverage/2n)/twiceAverage;
  check(centiSol>0n&&centiSol<=100000000n,'invalid target');
  const migrationMarketCapSol=Number(centiSol)/100;
  const curve=previewLaunchProfile({migrationMarketCapSol,transactionsEnabled:false,sdk});
  if(curve.status!=='offline-curve-preview-verified')return {...base,status:'usd-curve-preview-blocked',migrationMarketCapSol};
  return {...base,status:'usd-curve-preview-verified-untrusted-quotes',migrationMarketCapSol,referencePriceUsd:Number(twiceAverage)/200,expiresAt:Math.min(...quotes.map(q=>q.observedAt+300000)),curve};
 }catch{return {...base,status:'usd-quote-review-blocked'}}
}
