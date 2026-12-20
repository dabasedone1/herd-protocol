// Fixture-only acquisition/packet journal. No RPC, transaction construction or execution.
// One frozen acquisition round per directory. Unknown outcomes never release reservations.
import {createHash} from 'node:crypto';
import {mkdir,open,readFile,rename,unlink} from 'node:fs/promises';
import {join} from 'node:path';
import {planAirdrop,MAX_RECIPIENTS} from '../airdrop-plan.mjs';

const check=(ok,m)=>{if(!ok)throw Error(m)};
const nat=x=>Number.isSafeInteger(x)&&x>=0;
const id=x=>typeof x==='string'&&/^fixture-[A-Za-z0-9_-]{1,100}$/.test(x);
const keys=(x,k)=>x&&typeof x==='object'&&!Array.isArray(x)&&Object.keys(x).length===k.length&&k.every(y=>Object.hasOwn(x,y));
const canonical=x=>Array.isArray(x)?x.map(canonical):x&&typeof x==='object'?Object.fromEntries(Object.keys(x).sort().map(k=>[k,canonical(x[k])])):x;
const hash=x=>createHash('sha256').update(JSON.stringify(canonical(x))).digest('hex');
const amount=x=>{
 check(typeof x==='string'&&/^(0|[1-9][0-9]{0,19})$/.test(x),'Invalid exact amount');
 const n=BigInt(x);check(n<2n**64n,'Amount overflow');return n;
};
const sum=xs=>xs.reduce((a,b)=>a+b,0n);
function scope(s){
 check(s?.network==='devnet'&&s.mode==='fixture-only'&&id(s.campaign)&&id(s.roundId),'Devnet packet fixture scope only');
 return {network:s.network,mode:s.mode,campaign:s.campaign,roundId:s.roundId};
}
function prepare(input){
 const s=scope(input);
 check(keys(input,['network','mode','campaign','roundId','asOf','expiresAt','openingInventory','walletLamports','recipients','maxSwapInput','maxSwapFee','windows'])&&nat(input.asOf)&&nat(input.expiresAt)&&input.asOf<input.expiresAt,'Invalid frozen round');
 check(Array.isArray(input.recipients)&&input.recipients.length>0&&input.recipients.length<=MAX_RECIPIENTS&&input.recipients.every(id)&&new Set(input.recipients).size===input.recipients.length,'Invalid recipients');
 const inventory=amount(input.openingInventory),budget=amount(input.walletLamports),swap=amount(input.maxSwapInput),buyFee=amount(input.maxSwapFee);
 check(Array.isArray(input.windows)&&input.windows.length>0&&input.windows.length<=input.recipients.length,'Missing packet windows');
 let offset=0;
 const packets=input.windows.map((w,index)=>{
  check(keys(w,['start','end','bytes','maxFee','maxRent'])&&w.start===offset&&nat(w.end)&&w.end>w.start&&w.end<=input.recipients.length&&nat(w.bytes)&&w.bytes>0&&w.bytes<=1232,'Invalid or noncontiguous packet window');
  check(amount(w.maxFee)>0n,'Missing packet fee ceiling');amount(w.maxRent);
  offset=w.end;
  return {...w,index,recipients:input.recipients.slice(w.start,w.end),tokenDebit:String(BigInt(w.end-w.start)*10000000n)};
 });
 check(offset===input.recipients.length,'Incomplete packet coverage');
 const reserve=sum(packets.map(p=>amount(p.maxFee)+amount(p.maxRent)))+buyFee;
 const deficit=BigInt(offset)*10000000n>inventory?BigInt(offset)*10000000n-inventory:0n;
 check(deficit>0n?swap>0n&&buyFee>0n:swap===0n&&buyFee===0n,'Acquire only the shortfall');
 const plan=planAirdrop({pending:input.recipients,decimals:6,availableRaw:inventory,walletLamports:budget,deliveryAndFeeReserve:reserve,exactOutQuote:deficit?{outRaw:deficit,maxInLamports:swap}:undefined});
 check(['inventory-ready','preview-exact-output'].includes(plan.status)&&plan.deficit===deficit&&plan.maxSwapLamports===swap,'Round exceeds reserved SOL or inventory');
 return {...s,deficit:String(deficit),reservedLamports:String(reserve+swap),packets};
}
function replay(state,expected){
 const s=scope(expected);
 check(keys(state,['version','input','openingChecksum','events'])&&state.version===1&&Array.isArray(state.events),'Invalid packet journal');
 const input=state.input,p=prepare(input);check(Object.entries(s).every(([k,v])=>p[k]===v)&&state.openingChecksum===hash(input),'Frozen packet scope or checksum mismatch');
 let inventory=amount(input.openingInventory),spent=0n,bought=0n,delivered=0,packet=0,pending=null,halted=false,lastTime=input.asOf,lastSlot=-1,chain=state.openingChecksum;
 const signatures=new Set(),events=new Map();
 const next=()=>halted||pending?null:p.deficit!=='0'&&!bought?'buyback':packet<p.packets.length?'delivery:'+packet:null;
 for(const record of state.events){
  const {checksum,...body}=record,e=body.event;
  check(keys(record,['event','previousChecksum','checksum'])&&body.previousChecksum===chain&&hash(body)===checksum&&id(e?.eventId)&&!events.has(e.eventId)&&nat(e.at)&&e.at>=lastTime,'Invalid packet event journal');
  check(!halted,'Halted round cannot advance');
  if(e.type==='begin'){
   check(keys(e,['type','eventId','at','operation'])&&next()!==null&&e.operation===next()&&e.at<input.expiresAt,'Blocked, expired or out-of-order operation');
   pending={operation:e.operation,eventId:e.eventId,at:e.at};
  }else if(e.type==='uncertain'){
   check(keys(e,['type','eventId','at','beginId'])&&pending?.eventId===e.beginId,'Missing pending operation');
   halted=true;
  }else if(e.type==='finalized'){
   check(keys(e,['type','eventId','at','beginId','signature','slot','execution','swapInput','fee','rent','tokenCredit','tokenDebit','transfers'])&&pending?.eventId===e.beginId&&id(e.signature)&&!signatures.has(e.signature)&&nat(e.slot)&&e.slot>lastSlot&&['succeeded','failed'].includes(e.execution)&&Array.isArray(e.transfers),'Invalid or repeated finalized fixture');
   const [swap,fee,rent,credit,debit]=['swapInput','fee','rent','tokenCredit','tokenDebit'].map(k=>amount(e[k]));
   const buy=pending.operation==='buyback',frame=p.packets[packet];
   const maxFee=amount(buy?input.maxSwapFee:frame.maxFee);
   check(fee<=maxFee,'Receipt fee exceeds reservation');
   if(e.execution==='failed'){
    check(swap===0n&&rent===0n&&credit===0n&&debit===0n&&e.transfers.length===0,'Failed operation reports asset movement');
    halted=true;
   }else if(buy){
    check(swap>0n&&swap<=amount(input.maxSwapInput)&&rent===0n&&credit>=amount(p.deficit)&&debit===0n&&e.transfers.length===0,'Buyback does not cover exact shortfall');
    inventory+=credit;check(inventory<2n**64n,'Inventory overflow');bought=credit;
   }else{
    const expected=frame.recipients.map(wallet=>({wallet,tokenAmount:'10000000'}));
    check(swap===0n&&credit===0n&&rent<=amount(frame.maxRent)&&debit===amount(frame.tokenDebit)&&debit<=inventory&&hash(e.transfers)===hash(expected),'Delivery differs from frozen packet');
    inventory-=debit;delivered+=frame.recipients.length;packet++;
   }
   spent+=swap+fee+rent;check(spent<=amount(p.reservedLamports),'Round cost exceeds reservation');
   signatures.add(e.signature);lastSlot=e.slot;pending=null;
  }else throw Error('Unknown packet event');
  events.set(e.eventId,hash(e));lastTime=e.at;chain=checksum;
 }
 const status=halted?'halted-review-required':pending?'awaiting-finality-fixture':packet===p.packets.length?'settled-fixture-only':'review-next-fixture';
 return {events,chain,lastTime,result:{network:'devnet',mode:'fixture-only',status,nextOperation:next(),pending,packetCount:p.packets.length,settledPackets:packet,deliveredRecipients:delivered,boughtRaw:String(bought),remainingInventoryRaw:String(inventory),spentLamports:String(spent),reservedLamports:p.reservedLamports,unspentLamports:String(amount(input.walletLamports)-spent),reservedRecipientCount:input.recipients.length,receiptCount:signatures.size,liveSettlementVerified:false,retryAuthorized:false,transactionsSent:0}};
}
// Pure transitions shared with the campaign journal. Both inputs and outputs are
// fixture data, never serialized transactions. Keep the campaign's entire
// accounting and packet state in one atomic write rather than two files.
export function createPacketFixture(input){
 const frozen=structuredClone(input);prepare(frozen);
 return {version:1,input:frozen,openingChecksum:hash(frozen),events:[]};
}
export function inspectPacketFixture(state,expected){return replay(state,expected).result}
export function applyPacketFixture(state,expected,event){
 const e=structuredClone(event);check(id(e?.eventId),'Invalid packet event ID');
 const v=replay(state,expected),known=v.events.get(e.eventId);
 if(known){check(known===hash(e),'Conflicting packet event replay');return {state,result:v.result,replayed:true}}
 const body={event:e,previousChecksum:v.chain},record={...body,checksum:hash(body)};
 const updated={...state,events:[...state.events,record]},next=replay(updated,expected);
 return {state:updated,result:next.result,replayed:false};
}
const file='packet-round-fixture.json';
async function load(dir){return JSON.parse(await readFile(join(dir,file),'utf8'))}
async function persist(dir,state){
 const tmp=join(dir,file+'.tmp'),fd=await open(tmp,'wx',0o600);
 try{await fd.writeFile(JSON.stringify(state));await fd.sync()}finally{await fd.close()}
 await rename(tmp,join(dir,file));const parent=await open(dir,'r');try{await parent.sync()}finally{await parent.close()}
}
async function locked(dir,fn){
 const path=join(dir,'packet-round-fixture.lock'),fd=await open(path,'wx',0o600);
 try{return await fn()}finally{await fd.close();await unlink(path)}
}
export async function initializePacketRound(dir,input){
 const state=createPacketFixture(input),frozen=state.input;await mkdir(dir,{recursive:true,mode:0o700});
 return locked(dir,async()=>{
  try{await load(dir);throw Error('Packet round already exists')}catch(e){if(e.code!=='ENOENT')throw e}
  const v=replay(state,frozen);await persist(dir,state);return v.result;
 });
}
export async function readPacketRound(dir,expected,{asOf}={}){
 const state=await load(dir),v=replay(state,expected);
 if(asOf===undefined)return v.result;
 check(nat(asOf)&&asOf>=v.lastTime,'Observation time regressed');
 return asOf>=state.input.expiresAt&&v.result.status==='review-next-fixture'?{...v.result,status:'expired-review-required',nextOperation:null}:v.result;
}
export async function appendPacketEvent(dir,expected,event){
 const e=structuredClone(event);check(id(e?.eventId),'Invalid packet event ID');
 return locked(dir,async()=>{
  const next=applyPacketFixture(await load(dir),expected,e);
  if(!next.replayed)await persist(dir,next.state);
  return {...next.result,replayed:next.replayed};
 });
}
