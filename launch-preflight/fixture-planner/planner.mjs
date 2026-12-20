// Devnet fixture-only planning. Does NOT decode, sign, broadcast, or settle transactions.
import {createHash} from 'node:crypto';
import {mkdir,open,readFile,rename,unlink} from 'node:fs/promises';
import {join} from 'node:path';
import {RANKS} from '../../analytics.mjs';
import {launchFeePolicy,baselineFeePolicy,normalizeFeePolicy,validateSchedule,feePolicyAt,scheduleFeePolicy,splitPolicyFee} from './fee-policy.mjs';
export const INTERVAL=900000;
const fail=(ok,msg)=>{if(!ok)throw Error(msg)};
const amount=x=>{fail(typeof x==='string'&&/^(0|[1-9]\d{0,19})$/.test(x),'Invalid exact integer');const n=BigInt(x);fail(n<=18446744073709551615n,'Amount exceeds u64');return n};
const id=x=>{fail(typeof x==='string'&&/^[A-Za-z0-9_-]{1,128}$/.test(x),'Invalid ID');return x};
const millis=x=>{fail(Number.isSafeInteger(x)&&x>=0,'Invalid timestamp');return x};
const sum=xs=>xs.reduce((a,b)=>a+b,0n);
const add=(a,b)=>String(BigInt(a)+BigInt(b));
const hash=x=>createHash('sha256').update(JSON.stringify(x)).digest('hex');
// New launch campaigns use the confirmed split. Keep replay fixtures unchanged.
export function initialLaunchState(campaign,startBoundary){
 const state=initialState(campaign,startBoundary);
 state.feePolicies=[launchFeePolicy(startBoundary)];
 return state;
}
const blank=()=>({fees:'0',airdrop:'0',reward:'0',reserve:'0',liquidity:'0',rewardReserved:'0',airdropReserved:'0',owed:[],lots:[],dropReservations:[],seen:[],rounds:[]});
export function initialState(campaign,startBoundary){id(campaign);millis(startBoundary);fail(startBoundary%INTERVAL===0,'Boundary alignment');return {version:2,network:'devnet',mode:'fixture-only',campaign,boundary:startBoundary,policy:null,feePolicies:[baselineFeePolicy(startBoundary)],...blank()}};
function credit(rows,wallet,n){const row=rows.find(x=>x.wallet===wallet);if(row)row.amount=add(row.amount,n);else rows.push({wallet,amount:String(n)})}
function checkConservation(s){fail(BigInt(s.fees)===sum([s.airdrop,s.reward,s.reserve,s.liquidity,s.rewardReserved,s.airdropReserved].map(BigInt))+sum(s.owed.map(x=>BigInt(x.amount))),'Fee accounting mismatch')}
function normalized(input){
 fail(input?.network==='devnet'&&input?.mode==='fixture-only','Devnet fixtures only');id(input.campaign);millis(input.boundary);fail(input.boundary%INTERVAL===0,'Boundary alignment');
 fail(input.complete===true&&Array.isArray(input.unclassified)&&input.unclassified.length===0,'Incomplete or unclassified ledger');
 fail(Array.isArray(input.events)&&Array.isArray(input.candidates),'Expected fixture arrays');
 const events=input.events.map(e=>{const type=e.type;fail(['fee','buy','sell','transferOut','transferIn','airdrop'].includes(type),'Unsupported event');const clean={id:id(e.id),type,time:millis(e.time),slot:millis(e.slot),order:millis(e.order),amount:String(amount(e.amount))};fail(e.finalized===true,'Unfinalized fixture event');if(type!=='fee')clean.wallet=id(e.wallet);return clean}).sort((a,b)=>a.slot-b.slot||a.order-b.order||a.id.localeCompare(b.id));
 fail(new Set(events.map(e=>e.id)).size===events.length,'Duplicate event ID in batch');fail(new Set(events.map(e=>`${e.slot}:${e.order}`)).size===events.length,'Ambiguous event order');
 const candidates=input.candidates.map(c=>({wallet:id(c.wallet),cost:String(amount(c.cost)),tokenAmount:String(amount(c.tokenAmount))})).sort((a,b)=>a.wallet.localeCompare(b.wallet));
 fail(new Set(candidates.map(c=>c.wallet)).size===candidates.length,'Duplicate candidate');
 const excluded=(input.excluded??[]).map(id).sort();
 const cfg={rewardMin:String(amount(input.rewardMin)),maxRewardBatch:input.maxRewardBatch,maxAirdropBatch:input.maxAirdropBatch,airdropRoundCap:String(amount(input.airdropRoundCap))};
 fail(BigInt(cfg.rewardMin)>0n&&[cfg.maxRewardBatch,cfg.maxAirdropBatch].every(n=>Number.isSafeInteger(n)&&n>=1&&n<=30),'Invalid batch policy');
 const nextFeePolicy=input.nextFeePolicy===undefined?null:normalizeFeePolicy(input.nextFeePolicy);
 return {network:'devnet',mode:'fixture-only',campaign:input.campaign,boundary:input.boundary,events,candidates,excluded,nextFeePolicy,...cfg};
}
function batches(rows,size,round,kind){const result=[];for(let i=0;i<rows.length;i+=size){const entries=rows.slice(i,i+size);result.push({id:`${round}:${kind}:${i/size}`,status:'planned-not-sent',entries})}return result}
export function planRound(previous,input){
 const x=normalized(input);fail(previous?.version===2&&previous.network==='devnet'&&previous.mode==='fixture-only'&&previous.campaign===x.campaign,'Scope mismatch');const fingerprint=hash(x);
 validateSchedule(previous.feePolicies);checkConservation(previous);
 const old=previous.rounds.find(r=>r.boundary===x.boundary);if(old){fail(old.fingerprint===fingerprint,'Conflicting round replay');return {state:previous,round:old,replayed:true}}
 fail(x.boundary===previous.boundary+INTERVAL,'Nonconsecutive boundary');const s=structuredClone(previous);const activeFeePolicy=feePolicyAt(s.feePolicies,previous.boundary);if(x.nextFeePolicy)s.feePolicies=scheduleFeePolicy(s.feePolicies,x.nextFeePolicy,x.boundary);const policy=hash({excluded:x.excluded,rewardMin:x.rewardMin,maxRewardBatch:x.maxRewardBatch,maxAirdropBatch:x.maxAirdropBatch,airdropRoundCap:x.airdropRoundCap});fail(s.policy===null||s.policy===policy,'Policy changed; review required');s.policy=policy;const excluded=new Set(x.excluded);
 let lastTime=previous.boundary;
 for(const e of x.events){fail(e.time>=previous.boundary&&e.time<x.boundary&&e.time>=lastTime,'Event outside ordered interval');lastTime=e.time;fail(!s.seen.includes(e.id),'Event replay across rounds');s.seen.push(e.id);const n=amount(e.amount);
 if(e.type==='fee'){const f=splitPolicyFee(String(n),activeFeePolicy);s.fees=add(s.fees,n);s.airdrop=add(s.airdrop,f.airdrop);s.reward=add(s.reward,f.reward);s.reserve=add(s.reserve,f.reserve);s.liquidity=add(s.liquidity,f.liquidity)}
 if(e.type==='buy'&&n>0n&&!excluded.has(e.wallet))s.lots.push({wallet:e.wallet,time:e.time,amount:String(n)});
 if(e.type==='sell'||e.type==='transferOut'){let left=n;for(const lot of s.lots.filter(l=>l.wallet===e.wallet)){const got=BigInt(lot.amount);const take=left<got?left:got;lot.amount=String(got-take);left-=take;if(!left)break}s.lots=s.lots.filter(l=>BigInt(l.amount)>0n)}
 if(e.type==='airdrop'&&!s.dropReservations.includes(e.wallet))s.dropReservations.push(e.wallet);
 }
 const weights=[];for(const l of s.lots){if(excluded.has(l.wallet))continue;const age=x.boundary-l.time;const r=RANKS.filter(r=>age>=r[0]*60000).at(-1);if(r)credit(weights,l.wallet,BigInt(l.amount)*BigInt(r[1]))}
 const total=sum(weights.map(w=>BigInt(w.amount)));const pot=BigInt(s.reward);const allocations=[];
 if(total&&pot){const a=weights.map(w=>({wallet:w.wallet,n:pot*BigInt(w.amount)/total,rem:pot*BigInt(w.amount)%total})).sort((a,b)=>a.rem>b.rem?-1:a.rem<b.rem?1:a.wallet.localeCompare(b.wallet));let dust=pot-sum(a.map(w=>w.n));for(const w of a){const n=w.n+(dust>0n?1n:0n);if(dust>0n)dust--;if(n){credit(s.owed,w.wallet,n);allocations.push({wallet:w.wallet,lamports:String(n)})}}s.reward='0'}
 const pay=s.owed.filter(w=>!excluded.has(w.wallet)&&BigInt(w.amount)>=BigInt(x.rewardMin)).sort((a,b)=>a.wallet.localeCompare(b.wallet)).map(w=>({wallet:w.wallet,lamports:w.amount}));const paidSet=new Set(pay.map(w=>w.wallet));s.owed=s.owed.filter(w=>!paidSet.has(w.wallet));s.rewardReserved=add(s.rewardReserved,sum(pay.map(w=>BigInt(w.lamports))));
 const drop=[];let remaining=BigInt(s.airdrop)<BigInt(x.airdropRoundCap)?BigInt(s.airdrop):BigInt(x.airdropRoundCap);for(const c of x.candidates){const cost=BigInt(c.cost);if(excluded.has(c.wallet)||s.dropReservations.includes(c.wallet)||cost===0n||BigInt(c.tokenAmount)===0n||cost>remaining)continue;remaining-=cost;drop.push(c);s.dropReservations.push(c.wallet);s.airdrop=String(BigInt(s.airdrop)-cost);s.airdropReserved=add(s.airdropReserved,cost)}
 const rid=`${s.campaign}:${x.boundary}`;const round={id:rid,boundary:x.boundary,fingerprint,network:'devnet',status:'planned-not-sent',feePolicy:activeFeePolicy,scheduledFeePolicy:x.nextFeePolicy,allocations,rewardBatches:batches(pay,x.maxRewardBatch,rid,'reward'),airdropBatches:batches(drop,x.maxAirdropBatch,rid,'airdrop'),transactionsSent:0};s.boundary=x.boundary;s.rounds.push(round);checkConservation(s);return {state:s,round,replayed:false};
}
// Separate storage from live read-only analytics; never writes any keys or signed bytes.
export async function persistRound(directory,initial,input){await mkdir(directory,{recursive:true,mode:0o700});const lock=join(directory,'planner.lock'),file=join(directory,'planner-state.json'),tmp=join(directory,'planner-state.tmp');const fd=await open(lock,'wx',0o600);try{let previous;try{previous=JSON.parse(await readFile(file,'utf8'))}catch(e){if(e.code!=='ENOENT')throw e;previous=initial}const result=planRound(previous,input);if(!result.replayed){const out=await open(tmp,'w',0o600);try{await out.writeFile(JSON.stringify(result.state));await out.sync()}finally{await out.close()}await rename(tmp,file);const d=await open(directory,'r');try{await d.sync()}finally{await d.close()}}return result}finally{await fd.close();await unlink(lock)}}
