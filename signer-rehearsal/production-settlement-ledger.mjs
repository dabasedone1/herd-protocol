// Durable settlement accounting, deliberately SHADOW ONLY. No signing/broadcast
// imports. Event admission by a trusted verifier is still required for mainnet.
import {DatabaseSync} from 'node:sqlite';
import {openSync,closeSync,lstatSync} from 'node:fs';
import {createHash} from 'node:crypto';
const check=(x,m)=>{if(!x)throw Error(m)};
const amount=x=>{check(typeof x==='string'&&/^(0|[1-9][0-9]{0,19})$/.test(x)&&BigInt(x)<2n**64n,'invalid atomic amount');return BigInt(x)};
const ident=x=>{check(typeof x==='string'&&/^[a-zA-Z0-9:_-]{1,180}$/.test(x),'invalid identifier');return x};
const fields=(x,required)=>check(x&&typeof x==='object'&&!Array.isArray(x)&&Object.keys(x).sort().join(',')===[...required].sort().join(','),'unexpected ledger event fields');
function validateEvent(e){
 fields(e,['id','kind','data']);ident(e.id);
 const v=e.data;
 switch(e.kind){
 case 'round': fields(v,['boundary']);break;
 case 'credit': fields(v,['net','externalFees','claim','unwrap']);break;
 case 'reserve':
  fields(v,['boundary','route','native','token','deliveryReserve','recipients',...(v?.route==='delivery'?['parent']:[])]);
  if(v.route==='delivery')ident(v.parent);
  check(Array.isArray(v.recipients)&&v.recipients.length<=5000,'invalid recipient count');break;
 case 'settle': fields(v,['obligation','signature','native','token']);ident(v.obligation);break;
 default: throw Error('unknown event');
 }
}
const digest=x=>createHash('sha256').update(JSON.stringify(x)).digest('hex');
export const ROUND_MS=900000;
const round=x=>{check(Number.isSafeInteger(x)&&x>=0,'invalid clock');return Math.floor(x/ROUND_MS)*ROUND_MS};
const init=()=>({airdrop:0n,reward:0n,inventory:0n,netCredits:0n,tokenAcquired:0n,tokenDelivered:0n,fees:0n,airSpent:0n,rewardSpent:0n,round:null,credits:0,ops:new Map(),receipts:new Set(),recipients:new Set()});
function apply(s,e){
 validateEvent(e);
 const v=e.data;
 if(e.kind==='round'){check(round(v.boundary)===v.boundary&&(s.round===null||v.boundary>s.round),'nonmonotonic round');s.round=v.boundary;return}
 if(e.kind==='credit'){
  const n=amount(v.net),f=amount(v.externalFees);
  check(n>0n&&v.claim!==v.unwrap&&!s.receipts.has(ident(v.claim))&&!s.receipts.has(ident(v.unwrap)),'duplicate fee receipt');
  s.receipts.add(v.claim);s.receipts.add(v.unwrap);
  const a=n*120n/264n;s.airdrop+=a;s.reward+=n-a;s.fees+=f;s.credits++;s.netCredits+=n;return;
 }
 if(e.kind==='reserve'){
  check(s.round===v.boundary&&!s.ops.has(e.id),'wrong round or duplicate obligation');
  check(['buyback','delivery','reward'].includes(v.route),'invalid route');
  const native=amount(v.native),token=amount(v.token),delivery=amount(v.deliveryReserve);
  const available=snapshot(s);
  check(native>0n&&Array.isArray(v.recipients)&&new Set(v.recipients).size===v.recipients.length,'invalid reservation');
  const keys=v.recipients.map(w=>[v.route,v.route==='delivery'?'lifetime':v.boundary,ident(w)].join(':'));
  check(keys.every(k=>!s.recipients.has(k)),'duplicate recipient obligation');
  if(v.route==='buyback')check(token===0n&&delivery>0n&&v.recipients.length===0&&native+delivery<=BigInt(available.airdropAvailableLamports),'delivery reserve or airdrop budget insufficient');
  else if(v.route==='delivery'){
   const parent=s.ops.get(v.parent);
   check(parent?.route==='buyback'&&parent.status==='settled'&&parent.delivery>=native&&delivery===0n&&token>0n&&token<=parent.tokenUnallocated&&token<=BigInt(available.tokenAvailableAtomic)&&keys.length>0,'delivery not backed by reserved SOL and inventory');
   parent.delivery-=native;parent.tokenUnallocated-=token;
  }else check(delivery===0n&&token===0n&&keys.length>0&&native<=BigInt(available.rewardAvailableLamports),'reward budget insufficient');
  for(const k of keys)s.recipients.add(k);
  s.ops.set(e.id,{route:v.route,native,token,delivery,status:'unknown'});return;
 }
 if(e.kind==='settle'){
  const op=s.ops.get(v.obligation);check(op?.status==='unknown'&&!s.receipts.has(ident(v.signature)),'unreserved or duplicate settlement');
  const native=amount(v.native),token=amount(v.token);
  check(native>0n&&native<=op.native,'settlement exceeds reserve');
  if(op.route==='buyback'){check(token>0n,'missing buyback output');s.inventory+=token;s.tokenAcquired+=token;op.tokenUnallocated=token;s.airdrop-=native;s.airSpent+=native}
  else if(op.route==='delivery'){check(token===op.token&&token<=s.inventory,'delivery quantity mismatch');s.inventory-=token;s.tokenDelivered+=token;s.airdrop-=native;s.airSpent+=native;}
  else {check(token===0n,'unexpected reward token');s.reward-=native;s.rewardSpent+=native;}
  op.status='settled';s.receipts.add(v.signature);return;
 }
 throw Error('unknown event');
}
function snapshot(s){
 let a=0n,r=0n,t=0n,unknown=0;
 for(const op of s.ops.values()){
  if(op.route==='buyback')a+=op.delivery;
  if(op.status==='unknown'){unknown++;if(op.route==='reward')r+=op.native;else a+=op.native;t+=op.token;}
 }
 check(s.netCredits===s.airdrop+s.reward+s.airSpent+s.rewardSpent&&s.tokenAcquired===s.inventory+s.tokenDelivered,'ledger conservation mismatch');
 check(s.airdrop>=a&&s.reward>=r&&s.inventory>=t,'liability deficit');
 return {airdropBalanceLamports:String(s.airdrop),rewardBalanceLamports:String(s.reward),airdropAvailableLamports:String(s.airdrop-a),rewardAvailableLamports:String(s.reward-r),airdropReservedLamports:String(a),rewardReservedLamports:String(r),tokenInventoryAtomic:String(s.inventory),tokenAvailableAtomic:String(s.inventory-t),claimAndUnwrapExternalFeesLamports:String(s.fees),airdropSpentLamports:String(s.airSpent),rewardSpentLamports:String(s.rewardSpent),roundBoundary:s.round,creditCount:s.credits,unknownObligations:unknown,settledObligations:[...s.ops.values()].filter(x=>x.status==='settled').length,receiptCount:s.receipts.size,productionSpendableLamports:'0',signingAuthorized:false,mainnetReady:false,transactionsSent:0};
}
export function updateShadowLedger({path,scope,events=[],transactionsEnabled}){
 check(transactionsEnabled===false&&scope?.network==='devnet','only devnet shadow journal supported');
 const scopeId=digest([scope.network,ident(scope.mint),ident(scope.execution),ident(scope.treasury),ident(scope.config),ident(scope.dbcPool)]);
 try{closeSync(openSync(path,'wx',0o600))}catch(e){if(e.code!=='EEXIST')throw e}
 const f=lstatSync(path);check(f.isFile()&&!f.isSymbolicLink()&&f.nlink===1&&(f.mode&0o077)===0,'private journal required');
 const db=new DatabaseSync(path);
 try{
 db.exec('PRAGMA busy_timeout=5000; PRAGMA synchronous=FULL; CREATE TABLE IF NOT EXISTS identity(id INTEGER PRIMARY KEY CHECK(id=1),scope TEXT NOT NULL); CREATE TABLE IF NOT EXISTS events(seq INTEGER PRIMARY KEY,id TEXT UNIQUE NOT NULL,body TEXT NOT NULL); BEGIN IMMEDIATE;');
 try{
 const old=db.prepare('SELECT scope FROM identity WHERE id=1').get();
 if(old)check(old.scope===scopeId,'campaign scope changed');else db.prepare('INSERT INTO identity VALUES(1,?)').run(scopeId);
 const s=init(),rows=db.prepare('SELECT id,body FROM events ORDER BY seq').all();const existing=new Map();
 for(const row of rows){const e=JSON.parse(row.body);check(e?.id===row.id,'stored event identifier mismatch');apply(s,e);snapshot(s);existing.set(row.id,row.body)}
 let appended=0,replayed=0;
 for(const e of events){validateEvent(e);const body=JSON.stringify(e);if(existing.has(e.id)){check(existing.get(e.id)===body,'conflicting event replay');replayed++;continue}
  apply(s,e);snapshot(s);db.prepare('INSERT INTO events(id,body) VALUES(?,?)').run(e.id,body);existing.set(e.id,body);appended++;
 }
 const result={...snapshot(s),appended,replayed,eventCount:rows.length+appended};
 db.exec('COMMIT');return result;
 }catch(e){db.exec('ROLLBACK');throw e}
 }finally{db.close()}
}

