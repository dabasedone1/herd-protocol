// Synthetic end-to-end campaign journal. Never opens an RPC, signs or broadcasts.
// One atomic record stream binds fee allocations, rewards and packet reservations.
import {createHash} from 'node:crypto';
import {mkdir,open,readFile,rename,unlink} from 'node:fs/promises';
import {join} from 'node:path';
import {initialLaunchState,planRound,INTERVAL} from './planner.mjs';
import {rankActive90dFixtures} from './recipient-queue.mjs';
import {planAirdrop} from '../airdrop-plan.mjs';
import {createPacketFixture,inspectPacketFixture,applyPacketFixture} from './packet-round-journal.mjs';
import {prepareUnsignedRewardFixtures} from './unsigned-intents.mjs';
import {reconcileRewardSettlementFixtures} from './reward-settlement.mjs';

const check=(ok,msg)=>{if(!ok)throw Error(msg)};
const label=x=>typeof x==='string'&&/^fixture-[A-Za-z0-9_-]{1,100}$/.test(x);
const nat=x=>Number.isSafeInteger(x)&&x>=0;
const keys=(x,k)=>x&&typeof x==='object'&&!Array.isArray(x)&&Object.keys(x).length===k.length&&k.every(y=>Object.hasOwn(x,y));
const hash=x=>createHash('sha256').update(JSON.stringify(x)).digest('hex');
const sum=xs=>xs.reduce((a,b)=>a+b,0n);
function amount(x){check(typeof x==='string'&&/^(0|[1-9][0-9]{0,19})$/.test(x),'Invalid fixture amount');const n=BigInt(x);check(n<2n**64n,'Amount overflow');return n}
function scope(s){check(s?.network==='devnet'&&s.mode==='fixture-only'&&label(s.campaign),'Devnet synthetic campaign only');return {network:s.network,mode:s.mode,campaign:s.campaign}}
function config(c){
 const s=scope(c);
 check(keys(c,['network','mode','campaign','openingAt','inventoryRaw','rewardFeeBudget','treasury','feePayer','excludedWallets','previousRecipients','minBalanceLamports'])&&nat(c.openingAt)&&c.openingAt%INTERVAL===0&&c.openingAt>=90*86400000&&label(c.treasury)&&label(c.feePayer)&&c.treasury!==c.feePayer,'Invalid campaign opening fixture');
 for(const k of ['inventoryRaw','rewardFeeBudget','minBalanceLamports'])amount(c[k]);
 for(const k of ['excludedWallets','previousRecipients'])check(Array.isArray(c[k])&&c[k].length<=200000&&c[k].every(label)&&new Set(c[k]).size===c[k].length,'Invalid opening exclusions');
 return s;
}
const exclusions=c=>[...new Set([...c.excludedWallets,c.treasury,c.feePayer])].sort();
function pricing(p){
 check(keys(p,['maxRecipientsPerPacket','packetBytesUpperBound','maxPacketFee','maxRecipientRent','maxSwapFee','maxInputPerWholeToken'])&&Number.isInteger(p.maxRecipientsPerPacket)&&p.maxRecipientsPerPacket>0&&p.maxRecipientsPerPacket<=10&&nat(p.packetBytesUpperBound)&&p.packetBytesUpperBound>0&&p.packetBytesUpperBound<=1232,'Invalid synthetic packet price model');
 const fee=amount(p.maxPacketFee),rent=amount(p.maxRecipientRent),swapFee=amount(p.maxSwapFee),price=amount(p.maxInputPerWholeToken);
 check(fee>0n&&swapFee>0n&&price>0n,'Missing synthetic fee or swap ceiling');
 return {fee,rent,swapFee,price};
}
function fresh(c){return {planner:initialLaunchState(c.campaign,c.openingAt),inventory:amount(c.inventoryRaw),spent:0n,paid:0n,rewardFees:0n,served:new Set(c.previousRecipients),signatures:new Set(),cycle:null,lastTime:c.openingAt,lastSlot:-1,events:new Map()}}
function packetReview(v){return v.cycle?.packet?inspectPacketFixture(v.cycle.packet,v.cycle.packet.input):null}
function next(v){
 const c=v.cycle;if(!c)return null;
 const p=packetReview(v);
 if(c.halted||p?.status==='halted-review-required')return null;
 if(p&&p.status!=='settled-fixture-only')return p.pending?null:p.nextOperation;
 if(c.pending)return null;
 return c.rewardPlan.intents[c.rewardReceipts.length]?.intentId??null;
}
function complete(v){
 const c=v.cycle,p=packetReview(v);
 return !c||(!c.halted&&!c.pending&&(!p||p.status==='settled-fixture-only')&&c.rewardReceipts.length===c.rewardPlan.intents.length);
}
function status(v){
 const c=v.cycle,p=packetReview(v);
 if(c?.halted||p?.status==='halted-review-required')return 'halted-review-required';
 if(c?.pending||p?.pending)return 'awaiting-finality-fixture';
 if(complete(v))return 'ready-next-boundary-fixture';
 return 'review-next-fixture';
}
async function openCycle(v,c,input){
 check(complete(v),'Unresolved previous cycle; no new reservation');
 check(keys(input,['planner','activity','pricing','rewardQuotes','expiresAt']),'Invalid cycle request');
 const x=input.planner;
 check(x?.network==='devnet'&&x.mode==='fixture-only'&&x.campaign===c.campaign&&Array.isArray(x.events)&&x.events.every(e=>label(e.id)&&(e.type==='fee'||label(e.wallet)))&&Array.isArray(x.candidates)&&x.candidates.length===0&&x.airdropRoundCap==='0','Use launch scope and adaptive airdrop exclusively');
 check(JSON.stringify([...x.excluded].sort())===JSON.stringify(exclusions(c)),'Fixed reward exclusions required');
 check(nat(input.expiresAt)&&x.boundary>=v.lastTime&&input.expiresAt>x.boundary&&input.expiresAt<=x.boundary+INTERVAL,'Invalid round time or quote expiry');
 const a=input.activity;
 check(keys(a,['asOf','complete','wallets'])&&a.asOf===x.boundary&&Array.isArray(a.wallets)&&a.wallets.every(w=>label(w.id)),'Require same-boundary activity fixture');
 // No synthetic receipt can be reused as a new income or holder event.
 for(const e of x.events)check(!v.signatures.has(e.id)&&nat(e.slot)&&e.slot>v.lastSlot,'Reused or regressed receipt identity');
 const planned=planRound(v.planner,x);check(!planned.replayed,'Repeated boundary');
 const state=planned.state,round=planned.round,available=BigInt(state.airdrop)-v.spent;
 check(available>=0n&&state.airdropReserved==='0','Airdrop budget mismatch');
 const blocked=[...new Set([...exclusions(c),...v.served,...state.dropReservations,...state.lots.map(l=>l.wallet)])];
 const ranked=rankActive90dFixtures({...scope(c),...a,minBalanceLamports:c.minBalanceLamports,excludedWallets:blocked});
 const p=pricing(input.pricing),n=input.pricing.maxRecipientsPerPacket;
 const air=await planAirdrop({pending:ranked.queue.map(w=>w.wallet),decimals:6,availableRaw:v.inventory,walletLamports:available,
  estimateReserve:(rs,buy)=>BigInt(rs.length)*p.rent+BigInt(Math.ceil(rs.length/n))*p.fee+(buy?p.swapFee:0n),
  quoteExactOut:outRaw=>({outRaw,maxInLamports:(outRaw*p.price+999999n)/1000000n})});
 const roundId='fixture-cycle-'+x.boundary;
 let packet=null;
 if(air.recipients.length){
  const windows=[];
  for(let start=0;start<air.recipients.length;start+=n){
   const end=Math.min(start+n,air.recipients.length);
   windows.push({start,end,bytes:input.pricing.packetBytesUpperBound,maxFee:String(p.fee),maxRent:String(BigInt(end-start)*p.rent)});
  }
  packet=createPacketFixture({...scope(c),roundId,asOf:x.boundary,expiresAt:input.expiresAt,openingInventory:String(v.inventory),walletLamports:String(available),recipients:air.recipients,maxSwapInput:String(air.maxSwapLamports),maxSwapFee:String(air.deficit?p.swapFee:0n),windows});
  check(BigInt(inspectPacketFixture(packet,packet.input).reservedLamports)===air.deliveryAndFeeReserve+air.maxSwapLamports,'Packet reserve differs from adaptive plan');
 }
 const rewardInput={...scope(c),treasury:c.treasury,roundId:round.id,state,asOf:x.boundary,excludedWallets:exclusions(c),feeBudgetLamports:String(amount(c.rewardFeeBudget)-v.rewardFees),quotes:input.rewardQuotes};
 const rewardPlan=prepareUnsignedRewardFixtures(rewardInput);
 check(rewardPlan.intents.every(i=>i.quote.expiresAt<=input.expiresAt),'Reward quote exceeds cycle expiry');
 // Reserve recipient identities immediately and keep them reserved even on failure.
 for(const w of air.recipients)v.served.add(w);
 v.planner=state;v.cycle={roundId,expiresAt:input.expiresAt,packet,rewardInput,rewardPlan,rewardReceipts:[],pending:null,halted:false,eligibleCount:ranked.eligibleCount,deferredCount:air.deferredCount};
 v.lastTime=x.boundary;
 for(const e of x.events){v.signatures.add(e.id);v.lastSlot=Math.max(v.lastSlot,e.slot)}
}
function acceptReceipt(v,sig,slot){
 check(label(sig)&&!v.signatures.has(sig)&&nat(slot)&&slot>v.lastSlot,'Repeated or out-of-order receipt across campaign');
 v.signatures.add(sig);v.lastSlot=slot;
}
async function apply(v,c,e){
 check(label(e?.eventId)&&nat(e.at)&&e.at>=v.lastTime&&!v.events.has(e.eventId),'Invalid, replayed or regressed campaign event');
 if(e.type==='cycle'){
  check(keys(e,['eventId','at','type','input'])&&e.at===e.input?.planner?.boundary,'Invalid cycle event');
  await openCycle(v,c,e.input);
 }else{
  const r=v.cycle;
  check(r&&!complete(v)&&status(v)!=='halted-review-required','Cycle not active or halted');
  if(e.type==='packet'){
   check(keys(e,['eventId','at','type','event'])&&r.packet&&e.event?.at===e.at&&e.event.eventId===e.eventId&&!r.pending,'Invalid packet campaign event');
   const before=packetReview(v),updated=applyPacketFixture(r.packet,r.packet.input,e.event);
   check(!updated.replayed,'Repeated packet transition');
   if(e.event.type==='finalized')acceptReceipt(v,e.event.signature,e.event.slot);
   r.packet=updated.state;
   v.spent+=BigInt(updated.result.spentLamports)-BigInt(before.spentLamports);
   v.inventory=BigInt(updated.result.remainingInventoryRaw);
   check(v.spent<=BigInt(v.planner.airdrop),'Airdrop allocation overspent');
  }else if(e.type==='reward-begin'){
   check(keys(e,['eventId','at','type','intentId'])&&typeof e.intentId==='string'&&next(v)===e.intentId&&e.at<r.expiresAt,'Reward not ready or expired');
   const i=r.rewardPlan.intents[r.rewardReceipts.length];
   check(e.at<i.quote.expiresAt,'Expired reward fee quote');
   r.pending={eventId:e.eventId,intentId:e.intentId,at:e.at};
  }else if(e.type==='reward-uncertain'){
   check(keys(e,['eventId','at','type','beginId'])&&r.pending?.eventId===e.beginId,'Unknown pending reward');
   r.halted=true;
  }else if(e.type==='reward-finalized'){
   check(keys(e,['eventId','at','type','beginId','receipt'])&&r.pending?.eventId===e.beginId&&e.receipt?.intentId===r.pending.intentId&&e.receipt.executedAt>=r.pending.at,'Reward does not match pending intent');
   const rr=reconcileRewardSettlementFixtures({plannerInput:r.rewardInput,feePayer:c.feePayer,receipts:[...r.rewardReceipts,e.receipt],observedAt:e.at});
   const b=rr.batches[r.rewardReceipts.length];
   check(rr.receiptCount===r.rewardReceipts.length+1&&b?.receipts[0]===e.receipt.signature,'Reward receipt did not resolve current obligation');
   acceptReceipt(v,e.receipt.signature,e.receipt.slot);
   r.rewardReceipts.push(e.receipt);r.pending=null;
   v.paid+=BigInt(b.paidLamports);v.rewardFees+=BigInt(b.feeLamports);
   check(v.paid<=BigInt(v.planner.rewardReserved)&&v.rewardFees<=amount(c.rewardFeeBudget),'Reward budget overspent');
   if(b.status!=='settled-fixture-only')r.halted=true;
  }else throw Error('Unknown campaign event');
 }
 v.events.set(e.eventId,hash(e));v.lastTime=e.at;
}
function view(v,c,asOf=v.lastTime){
 check(nat(asOf)&&asOf>=v.lastTime,'Observation time regressed');
 let s=status(v);const r=v.cycle,p=packetReview(v);
 if(s==='review-next-fixture'&&asOf>=r.expiresAt)s='expired-review-required';
 if(s==='review-next-fixture'&&r.rewardPlan.intents[r.rewardReceipts.length]?.intentId===next(v)&&asOf>=r.rewardPlan.intents[r.rewardReceipts.length].quote.expiresAt)s='expired-review-required';
 const remaining=BigInt(v.planner.airdrop)-v.spent;
 const reserved=p&&p.status!=='settled-fixture-only'?BigInt(p.reservedLamports)-BigInt(p.spentLamports):0n;
 return {...scope(c),status:s,boundary:v.planner.boundary,feesCollectedLamports:v.planner.fees,feePolicyVersion:v.planner.rounds.at(-1)?.feePolicy.version??1,scheduledFeePolicyVersion:v.planner.rounds.at(-1)?.scheduledFeePolicy?.version??null,liquidityAllocationLamports:v.planner.liquidity,airdropAllocationLamports:v.planner.airdrop,airdropSpentLamports:String(v.spent),airdropRemainingLamports:String(remaining),airdropReservedLamports:String(reserved),airdropAvailableLamports:String(remaining-reserved),inventoryRaw:String(v.inventory),reservedOrServedRecipients:v.served.size-c.previousRecipients.length,rewardReservedLamports:v.planner.rewardReserved,rewardPaidLamports:String(v.paid),rewardOutstandingLamports:String(BigInt(v.planner.rewardReserved)-v.paid),rewardFeeRemainingLamports:String(amount(c.rewardFeeBudget)-v.rewardFees),eligibleCount:r?.eligibleCount??0,deferredCount:r?.deferredCount??0,packet:p,selectedRecipients:r?.packet?.input.recipients??[],rewardIntents:r?.rewardPlan.intents??[],nextOperation:s==='review-next-fixture'?next(v):null,liveSettlementVerified:false,transactionsSent:0};
}
const file='campaign-rehearsal.json';
async function replay(state,expected){
 const c=state.config,s=config(c);
 check(keys(state,['version','config','checksum','records'])&&state.version===1&&Array.isArray(state.records)&&s.campaign===scope(expected).campaign&&state.checksum===hash(c),'Campaign journal opening mismatch');
 const v=fresh(c);let chain=state.checksum;
 for(const record of state.records){
  const {checksum,...body}=record;
  check(keys(record,['event','previousChecksum','checksum'])&&record.previousChecksum===chain&&hash(body)===checksum,'Campaign journal checksum mismatch');
  await apply(v,c,record.event);chain=checksum;
 }
 return {v,c,chain};
}
async function load(dir){return JSON.parse(await readFile(join(dir,file),'utf8'))}
async function persist(dir,state){
 const tmp=join(dir,file+'.tmp'),fd=await open(tmp,'wx',0o600);
 try{await fd.writeFile(JSON.stringify(state));await fd.sync()}finally{await fd.close()}
 await rename(tmp,join(dir,file));const parent=await open(dir,'r');try{await parent.sync()}finally{await parent.close()}
}
async function locked(dir,fn){
 const path=join(dir,file+'.lock'),fd=await open(path,'wx',0o600);
 try{return await fn()}finally{await fd.close();await unlink(path)}
}
export async function initializeCampaignRehearsal(dir,input){
 const c=structuredClone(input);config(c);await mkdir(dir,{recursive:true,mode:0o700});
 return locked(dir,async()=>{
  try{await load(dir);throw Error('Campaign journal already exists')}catch(e){if(e.code!=='ENOENT')throw e}
  const state={version:1,config:c,checksum:hash(c),records:[]};await persist(dir,state);return view(fresh(c),c);
 });
}
export async function readCampaignRehearsal(dir,expected,{asOf}={}){
 const {v,c}=await replay(await load(dir),expected);return view(v,c,asOf);
}
export async function appendCampaignEvent(dir,expected,event){
 const e=structuredClone(event);
 return locked(dir,async()=>{
  const state=await load(dir),{v,c,chain}=await replay(state,expected),known=v.events.get(e.eventId);
  if(known){check(known===hash(e),'Conflicting campaign event replay');return {...view(v,c),replayed:true}}
  await apply(v,c,e);
  const result=view(v,c),body={event:e,previousChecksum:chain};
  await persist(dir,{...state,records:[...state.records,{...body,checksum:hash(body)}]});
  return {...result,replayed:false};
 });
}
