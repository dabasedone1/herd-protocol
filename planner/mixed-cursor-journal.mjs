// Durable observation-only mixed settlement cursor. No custody, planner credit or RPC writes.
import {createHash} from 'node:crypto';
import {mkdir,open,readFile,rename,unlink,lstat} from 'node:fs/promises';
import {join} from 'node:path';
import {TESTNET} from '../analytics.mjs';
import {checkFixedCustodyObservation} from './fixed-custody-proof.mjs';
import {validateSelfPaidClaimScope} from './self-paid-claim.mjs';
import {validateSettlementExpectation} from './expected-settlement-review.mjs';
import {reviewDualPoolHistory} from './dual-pool-review.mjs';

const TOKEN='TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA',SYSTEM='11111111111111111111111111111111';
const file='mixed-settlement-readonly.json';
const check=(ok,m)=>{if(!ok)throw Error(m)};
const nat=x=>Number.isSafeInteger(x)&&x>=0;
const addr=x=>typeof x==='string'&&/^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(x);
const sig=x=>typeof x==='string'&&/^[1-9A-HJ-NP-Za-km-z]{64,88}$/.test(x);
const keys=(x,ks)=>x&&typeof x==='object'&&!Array.isArray(x)&&Object.keys(x).length===ks.length&&ks.every(k=>Object.hasOwn(x,k));
const canonical=x=>Array.isArray(x)?x.map(canonical):x&&typeof x==='object'?Object.fromEntries(Object.keys(x).sort().map(k=>[k,canonical(x[k])])):x;
const hash=x=>createHash('sha256').update(JSON.stringify(canonical(x))).digest('hex');
const eq=(a,b)=>hash(a)===hash(b);
function amount(x){
 check(nat(x)||typeof x==='string'&&/^(0|[1-9][0-9]{0,19})$/.test(x),'Invalid exact snapshot amount');
 const n=BigInt(x);check(n<2n**64n,'Snapshot amount overflow');return n;
}
function scope(x){
 check(x?.network==='devnet'&&x.mode==='read-only'&&typeof x.campaign==='string'&&/^[A-Za-z0-9_-]{1,100}$/.test(x.campaign),'Devnet read-only mixed cursor only');
 return {network:x.network,mode:x.mode,campaign:x.campaign};
}
const anchorList=(rows,slot)=>{
 check(nat(slot)&&Array.isArray(rows)&&rows.length>0&&rows.length<=32&&rows.every(a=>keys(a,['address','signature','slot'])&&addr(a.address)&&sig(a.signature)&&nat(a.slot)&&a.slot<=slot)&&new Set(rows.map(a=>a.address)).size===rows.length,'Invalid reviewed mixed anchors');
 return [...rows].sort((a,b)=>a.address.localeCompare(b.address));
};
function balances(x){check(keys(x,['treasuryLamports','inventoryRaw']),'Invalid balance evidence');return {treasuryLamports:String(amount(x.treasuryLamports)),inventoryRaw:String(amount(x.inventoryRaw))}}
function checkpoint(x){check(keys(x,['slot','treasuryLamports','inventoryRaw'])&&nat(x.slot),'Invalid reviewed checkpoint');return {slot:x.slot,...balances({treasuryLamports:x.treasuryLamports,inventoryRaw:x.inventoryRaw})}}
const withoutSlot=x=>({treasuryLamports:x.treasuryLamports,inventoryRaw:x.inventoryRaw});
function config(x){
 const s=scope(x);
 check(keys(x,['network','mode','campaign','claimScopes','opening','anchors','supplyAtomic','limits'])&&Array.isArray(x.claimScopes)&&x.claimScopes.length===2,'Invalid pinned mixed configuration');
 const claimScopes=x.claimScopes.map(q=>{
  const common=['network','mode','route','program','pool','payer','claimer','treasury','mint','quoteMint','baseReceiver','receiver','baseVault','quoteVault','baseTokenProgram','quoteTokenProgram','eventAuthority'];
  check(keys(q,[...common,...(q.route==='dbc'?['config']:['position','positionNft','positionNftMint'])]),'Unexpected claim scope fields');
  return canonical(validateSelfPaidClaimScope(q));
 }).sort((a,b)=>a.route.localeCompare(b.route));
 const dbc=claimScopes.find(q=>q.route==='dbc'),damm=claimScopes.find(q=>q.route==='damm');
 check(dbc&&damm&&dbc.mint===damm.mint&&dbc.treasury===damm.treasury&&dbc.baseReceiver===damm.baseReceiver,'Conflicting shared inventory scope');
 const required=[dbc.pool,dbc.baseVault,dbc.quoteVault,damm.pool,damm.baseVault,damm.quoteVault,dbc.treasury,damm.position,damm.positionNft,dbc.baseReceiver];
 check(new Set(required).size===required.length,'Aliased mixed anchors');
 const opening=checkpoint(x.opening),anchors=anchorList(x.anchors,opening.slot);
 check(anchors.length===required.length&&required.every(k=>anchors.some(a=>a.address===k)),'All mixed addresses must be anchored');
 const limits=x.limits;
 check(keys(limits,['pageSize','maxPages','maxReceipts'])&&[limits.pageSize,limits.maxPages,limits.maxReceipts].every(n=>nat(n)&&n>0)&&limits.pageSize<=1000&&limits.maxPages<=100&&limits.maxReceipts<=5000,'Invalid mixed scan limits');
 const supplyAtomic=String(amount(x.supplyAtomic));check(BigInt(supplyAtomic)>0n&&amount(opening.inventoryRaw)<=BigInt(supplyAtomic),'Invalid reviewed mint supply');
 return {...s,claimScopes,opening,anchors,supplyAtomic,limits:{...limits}};
}
const settlementScope=c=>{const s=c.claimScopes[0];return {network:'devnet',mode:'read-only',mint:s.mint,treasury:s.treasury,source:s.baseReceiver}};
function expectations(xs,c,seen){
 check(Array.isArray(xs)&&xs.length<=c.limits.maxReceipts,'Invalid expected settlement list');
 const rows=xs.map(e=>validateSettlementExpectation(e,settlementScope(c)));
 check(new Set(rows.map(e=>e.signature)).size===rows.length&&rows.every(e=>!seen.has(e.signature)),'Duplicate or already observed settlement expectation');return rows;
}
// Fetch a single finalized context for all three accounts. An RPC context is
// not an independently authenticated historical snapshot.
async function readSnapshot(c,prior,call){
 const s=settlementScope(c);
 check(await call('getGenesisHash',[])===TESTNET.genesis,'Devnet genesis mismatch');
 const r=await call('getMultipleAccounts',[[s.treasury,s.source,s.mint],{encoding:'jsonParsed',commitment:'finalized',minContextSlot:prior.slot}]);
 check(nat(r?.context?.slot)&&r.context.slot>=prior.slot&&Array.isArray(r.value)&&r.value.length===3,'Missing finalized mixed snapshot');
 const [t,i,m]=r.value,pi=i?.data?.parsed,pm=m?.data?.parsed;
 check(t?.owner===SYSTEM&&t.executable===false&&Array.isArray(t.data)&&t.data.length===2&&t.data[0]===''&&t.data[1]==='base64'&&(t.space===undefined||t.space===0),'Invalid plain treasury account');
 check(i?.owner===TOKEN&&i.executable===false&&pi?.type==='account'&&pi.info?.state==='initialized'&&pi.info.mint===s.mint&&pi.info.owner===s.treasury&&pi.info.tokenAmount?.decimals===6&&typeof pi.info.tokenAmount.amount==='string'&&pi.info.delegate==null&&pi.info.closeAuthority==null,'Invalid pinned inventory account');
 check(m?.owner===TOKEN&&m.executable===false&&pm?.type==='mint'&&pm.info?.isInitialized===true&&pm.info.decimals===6&&pm.info.supply===c.supplyAtomic&&pm.info.mintAuthority===null&&pm.info.freezeAuthority===null,'Mint supply or authority changed');
 const result=checkpoint({slot:r.context.slot,treasuryLamports:t.lamports,inventoryRaw:pi.info.tokenAmount.amount});
 check(amount(result.inventoryRaw)<=amount(c.supplyAtomic),'Inventory exceeds mint supply');return result;
}
const fields=['grossClaimLamports','claimNetworkFeesLamports','rewardPaidLamports','rewardNetworkFeesLamports','deliveredAtomic','deliveryNetworkFeesLamports','deliveryRentLamports','buyReceipts','externalCustodyCreditLamports'];
const fresh=c=>({checkpoint:c.opening,anchors:c.anchors,seen:new Set(c.anchors.map(a=>a.signature)),checksum:hash(c),count:0,windows:0,totals:Object.fromEntries(fields.map(f=>[f,0n]))});
const byWallet=rows=>[...rows].sort((a,b)=>a.wallet.localeCompare(b.wallet));
function applyRecord(v,c,r){
 check(keys(r,['closing','anchors','expected','observations','previousChecksum','checksum'])&&r.previousChecksum===v.checksum,'Mixed journal record mismatch');
 const {checksum,...body}=r;check(checksum===hash(body),'Mixed journal checksum mismatch');
 const close=checkpoint(r.closing);
 check(close.slot>v.checkpoint.slot&&amount(close.inventoryRaw)<=amount(c.supplyAtomic)&&Array.isArray(r.observations)&&r.observations.length<=c.limits.maxReceipts,'Invalid mixed checkpoint advance');
 const expected=new Map(expectations(r.expected,c,v.seen).map(e=>[e.signature,e])),next=anchorList(r.anchors,close.slot),heads=new Map(v.anchors.map(a=>[a.address,a])),s=settlementScope(c);
 check(next.length===heads.size&&next.every(a=>heads.has(a.address)),'Changed mixed anchor scope');
 let current=withoutSlot(v.checkpoint),slot=v.checkpoint.slot,order=-1;
 for(const o of r.observations){
  check(sig(o.signature)&&!v.seen.has(o.signature)&&nat(o.slot)&&o.slot>v.checkpoint.slot&&o.slot<=close.slot&&nat(o.order)&&(o.slot>slot||o.slot===slot&&o.order>order)&&nat(o.time)&&/^[a-f0-9]{64}$/.test(o.receiptDigest)&&o.transactionsSent===0&&(!Object.hasOwn(o,'spendableLamports')||o.spendableLamports==='0')&&(!Object.hasOwn(o,'spendableTokenAmount')||o.spendableTokenAmount==='0'),'Invalid or replayed mixed observation');
  check(Array.isArray(o.receiptAddresses)&&o.receiptAddresses.length>0&&new Set(o.receiptAddresses).size===o.receiptAddresses.length&&o.receiptAddresses.every(a=>heads.has(a)),'Mixed receipt anchor evidence mismatch');
  const before=balances(o.balanceEvidence?.before),after=balances(o.balanceEvidence?.after);
  check(eq(before,current)&&amount(after.inventoryRaw)<=amount(c.supplyAtomic),'Mixed receipt balance discontinuity');
  const dt=amount(after.treasuryLamports)-amount(before.treasuryLamports),di=amount(after.inventoryRaw)-amount(before.inventoryRaw);
  check((o.receiptAddresses.includes(s.treasury)||dt===0n)&&(o.receiptAddresses.includes(s.source)||di===0n),'Unindexed mixed balance change');
  const fee=amount(o.transactionFeeLamports),e=expected.get(o.signature);
  check(fee>0n,'Missing observed network fee');
  if(o.kind==='self-paid-claim'){
   const q=c.claimScopes.find(q=>q.pool===o.pool&&q.route===o.route);
   check(!e&&q&&o.treasury===s.treasury&&[q.pool,q.baseVault,q.quoteVault,s.source,s.treasury,...(q.route==='damm'?[q.position,q.positionNft]:[])].every(a=>o.receiptAddresses.includes(a)),'Mixed claim scope mismatch');
   const gross=amount(o.observedFeeLamports);check(gross>0n&&di===0n&&dt===gross-fee&&String(dt)===o.observedNetTreasuryIncreaseLamports,'Mixed claim amount mismatch');
   v.totals.grossClaimLamports+=gross;v.totals.claimNetworkFeesLamports+=fee;
  }else if(o.kind==='fixed-external-custody-proof'){
   check(!e,'Custody receipt cannot settle a payment expectation');
   checkFixedCustodyObservation(o,s,dt,di);
   v.totals.externalCustodyCreditLamports+=dt;
  }else if(o.kind==='expected-delivery'||o.kind==='expected-reward'){
   check(e&&o.time>=e.notBefore&&o.time<e.expiresAt&&fee<=amount(e.maxFeeLamports)&&o.receiptAddresses.includes(s.treasury),'Mixed expected settlement mismatch');
   if(o.kind==='expected-delivery'){
    const rent=amount(o.rentLamports),n=amount(o.deliveredTokenAtomic);
    check(e.kind==='delivery'&&o.receiptAddresses.includes(s.source)&&eq(byWallet(o.recipients),byWallet(e.recipients))&&n===BigInt(e.recipients.length)*10000000n&&rent<=amount(e.maxRentLamports)&&dt===-fee-rent&&di===-n,'Mixed delivery amount mismatch');
    v.totals.deliveredAtomic+=n;v.totals.deliveryNetworkFeesLamports+=fee;v.totals.deliveryRentLamports+=rent;
   }else{
    const paid=amount(o.paidLamports);
    check(e.kind==='reward'&&eq(byWallet(o.payments),byWallet(e.payments))&&paid===e.payments.reduce((n,p)=>n+amount(p.lamports),0n)&&dt===-paid-fee&&di===0n,'Mixed reward amount mismatch');
    v.totals.rewardPaidLamports+=paid;v.totals.rewardNetworkFeesLamports+=fee;
   }
   expected.delete(o.signature);
  }else{
   check(!e&&['self-funded-buy','sponsored-buy','treasury-buyback'].includes(o.kind)&&amount(o.tokenCredit)>0n&&amount(o.swapInputLamports)>0n&&c.claimScopes.some(q=>[q.pool,q.baseVault,q.quoteVault].every(a=>o.receiptAddresses.includes(a))),'Unsupported mixed buy observation');
   check(di===(o.baseAccount===s.source?amount(o.tokenCredit):0n),'Mixed inventory buy credit mismatch');
   v.totals.buyReceipts++;
  }
  for(const a of o.receiptAddresses)heads.set(a,{address:a,signature:o.signature,slot:o.slot});
  v.seen.add(o.signature);v.count++;slot=o.slot;order=o.order;current=after;
 }
 check(expected.size===0&&eq(current,withoutSlot(close))&&next.every(a=>eq(a,heads.get(a.address))),'Missing expected receipt, closing balance or cursor mismatch');
 v.checkpoint=close;v.anchors=next;v.checksum=checksum;v.windows++;
}
function verify(state,expected){
 check(keys(state,['version','config','openingChecksum','records'])&&state.version===1&&Array.isArray(state.records)&&state.records.length<=2000,'Invalid or oversized mixed journal');
 const c=config(state.config);check(c.campaign===scope(expected).campaign&&state.openingChecksum===hash(c),'Mixed journal opening mismatch');
 const v=fresh(c);for(const r of state.records){applyRecord(v,c,r);check(v.count<=10000,'Mixed receipt history bound')}return {v,c};
}
const summary=(v,c)=>({...scope(c),status:'read-only-mixed-reconciled',watermark:v.checkpoint.slot,windows:v.windows,observedReceipts:v.count,observedCheckpoint:v.checkpoint,observedTotals:Object.fromEntries(fields.filter(k=>k!=='externalCustodyCreditLamports'||v.totals[k]>0n).map(k=>[k,String(v.totals[k])])),cursorCommitted:true,rawReceiptSourceAuthenticated:false,checkpointsSourceAuthenticated:false,completeHistoryVerified:false,programEntitlementVerified:false,eligibleRecipients:0,spendableLamports:'0',spendableTokenAmount:'0',transactionsSent:0});
async function load(dir){const p=join(dir,file),f=await lstat(p);check(f.isFile()&&(f.mode&0o077)===0&&f.size<=32*1024*1024,'Private bounded mixed journal required');return JSON.parse(await readFile(p,'utf8'))}
async function persist(dir,state){
 const encoded=JSON.stringify(state);check(Buffer.byteLength(encoded)<=32*1024*1024,'Mixed journal size limit');
 const tmp=join(dir,file+'.tmp'),fd=await open(tmp,'wx',0o600);
 try{await fd.writeFile(encoded);await fd.sync()}finally{await fd.close()}
 await rename(tmp,join(dir,file));const parent=await open(dir,'r');try{await parent.sync()}finally{await parent.close()}
}
async function locked(dir,fn){
 const p=join(dir,file+'.lock'),fd=await open(p,'wx',0o600);
 try{
  try{await lstat(join(dir,file+'.tmp'));throw Error('Interrupted mixed journal write requires review')}catch(e){if(e.code!=='ENOENT')throw e}
  return await fn();
 }finally{await fd.close();await unlink(p)}
}
export async function initializeMixedCursor(dir,input){
 const c=config(structuredClone(input));await mkdir(dir,{recursive:true,mode:0o700});
 return locked(dir,async()=>{
  try{await load(dir);throw Error('Mixed cursor already exists')}catch(e){if(e.code!=='ENOENT')throw e}
  const state={version:1,config:c,openingChecksum:hash(c),records:[]};await persist(dir,state);
  return summary(fresh(c),c);
 });
}
export async function readMixedCursor(dir,input){
 const {v,c}=verify(await load(dir),scope(input));return summary(v,c);
}
// Internal read-only evidence for cross-cursor consistency. Never expose this
// detailed account/signature material directly through a public website API.
export async function readMixedCursorEvidence(dir,input){
 const state=await load(dir),{v,c}=verify(state,scope(input));
 return {config:c,checkpoint:v.checkpoint,anchors:v.anchors,checksum:v.checksum,lineage:[state.openingChecksum,...state.records.map(r=>r.checksum)],observations:state.records.flatMap(r=>r.observations),summary:summary(v,c)};
}
export async function refreshMixedCursor(dir,input){
 const s=scope(input);check(keys(input,['network','mode','campaign','expectedSettlements','call'])&&typeof input.call==='function','Read-only mixed RPC adapter required');
 // Clone review input before await; no caller mutation can change expectations.
 const requested=structuredClone(input.expectedSettlements),call=input.call;
 return locked(dir,async()=>{
  const state=await load(dir),{v,c}=verify(state,s);
  check(state.records.length<2000,'Mixed review window limit; no automatic history pruning');
  const expected=expectations(requested,c,v.seen),close=await readSnapshot(c,v.checkpoint,call);
  const r=await reviewDualPoolHistory({...s,claimScopes:c.claimScopes,anchors:v.anchors,priorWatermark:v.checkpoint.slot,...c.limits,throughSlot:close.slot,settlementReview:{source:settlementScope(c).source,opening:v.checkpoint,closing:close,expectedSettlements:expected},call});
  if(r.status!=='observed-not-committed')return {...summary(v,c),status:'blocked-unclassified',cursorCommitted:false,proposedWatermark:close.slot,unclassified:r.unclassified};
  check(r.snapshotSlot===close.slot&&r.observedReceipts===r.observations.length,'Mixed scan/checkpoint mismatch');
  if(close.slot===v.checkpoint.slot){check(!r.observations.length&&!expected.length&&eq(close,v.checkpoint)&&eq(anchorList(r.candidateAnchors,close.slot),v.anchors),'Conflicting same-slot observation');return {...summary(v,c),status:'unchanged',unclassified:[]}}
  const body={closing:close,anchors:r.candidateAnchors,expected,observations:r.observations,previousChecksum:v.checksum},record={...body,checksum:hash(body)};
  const next={...state,records:[...state.records,record]},reviewed=verify(next,s);
  await persist(dir,next);return {...summary(reviewed.v,c),newObservedReceipts:r.observations.length,unclassified:[]};
 });
}
