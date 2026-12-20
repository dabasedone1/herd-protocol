// Disabled transaction lifecycle rehearsal. Uses exact draft/approval/receipt
// review. A synthetic budget is deliberately never a real spendable balance.
// Production admission must independently derive funding and obligations from
// finalized receipts and complete holder/recipient state.
import {DatabaseSync} from 'node:sqlite';
import {openSync,closeSync,lstatSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {draftScopedIntent} from './scoped-intent.mjs';
import {reviewExecutionActivity,reviewExecutionReceipt} from './execution-review.mjs';
const check=(ok,m)=>{if(!ok)throw Error(m)};
const hash=x=>createHash('sha256').update(JSON.stringify(x)).digest('hex');
const u=x=>{check(typeof x==='string'&&/^(0|[1-9][0-9]{0,19})$/.test(x)&&BigInt(x)<2n**64n,'Invalid amount');return BigInt(x)};
const id=x=>typeof x==='string'&&/^fixture-[a-zA-Z0-9_-]{1,100}$/.test(x);
function open(path,fn){
 try{closeSync(openSync(path,'wx',0o600))}catch(e){if(e.code!=='EEXIST')throw e}
 const s=lstatSync(path);check(s.isFile()&&!s.isSymbolicLink()&&(s.mode&0o077)===0,'Private journal required');
 const db=new DatabaseSync(path);
 try{
  db.exec("PRAGMA synchronous=FULL;PRAGMA busy_timeout=5000;CREATE TABLE IF NOT EXISTS settings(id INTEGER PRIMARY KEY CHECK(id=1),scope TEXT NOT NULL,budget TEXT NOT NULL);CREATE TABLE IF NOT EXISTS intents(obligation TEXT PRIMARY KEY,message TEXT NOT NULL UNIQUE,bucket TEXT NOT NULL,native TEXT NOT NULL,tokens TEXT NOT NULL,deliveryReserve TEXT NOT NULL,deliveryConsumed TEXT NOT NULL,state TEXT NOT NULL,activity TEXT UNIQUE,signature TEXT UNIQUE,receipt TEXT);CREATE TABLE IF NOT EXISTS recipient_keys(key TEXT PRIMARY KEY,obligation TEXT NOT NULL REFERENCES intents(obligation));BEGIN IMMEDIATE");
  try{const r=fn(db);db.exec('COMMIT');return r}catch(e){db.exec('ROLLBACK');throw e}
 }finally{db.close()}
}
function identity(intent,campaign){return hash([campaign,intent.scope.network,intent.scope.execution,intent.scope.treasury,intent.scope.mint,intent.scope.config,intent.scope.dbcPool,intent.scope.dammPool??null,intent.scope.positionNft??null,...intent.approvalUsers]);}
function admission(db,args){
 const {intent,campaign,budget,transactionsEnabled}=args;
 check(transactionsEnabled===false&&intent.transactionsEnabled===false&&intent.scope.network==='devnet'&&id(campaign),'Only disabled devnet fixture journal');
 const scope=identity(intent,campaign);
 const b={airdrop:String(u(budget.airdropLamports)),reward:String(u(budget.rewardLamports)),tokens:String(u(budget.inventoryAtomic)),balance:String(u(budget.executionBalanceLamports)),other:String(u(budget.otherEncumberedLamports))};
 const encoded=JSON.stringify(b),old=db.prepare('SELECT scope,budget FROM settings WHERE id=1').get();
 if(old)check(old.scope===scope&&old.budget===encoded,'Journal scope or initial fixture funding changed');else db.prepare('INSERT INTO settings VALUES(1,?,?)').run(scope,encoded);
 return b;
}
function totals(db){
 let airdrop=0n,reward=0n,tokens=0n,deliveryCommitted=0n,deliveryDebits=0n;
 for(const r of db.prepare('SELECT * FROM intents').all()){
  const final=r.state==='finalized',receipt=final?JSON.parse(r.receipt):null;
  const cost=final?u(receipt.actualNativeDebitLamports):u(r.native);
  if(r.bucket==='airdrop')airdrop+=cost;else reward+=cost;
  if(final)tokens-=BigInt(receipt.tokenDeltaAtomic);else tokens+=u(r.tokens);
  // Delivery reserve remains held after buyback finality until actual/
  // reserved airdrop delivery costs consume it. No automatic release.
  deliveryCommitted+=u(r.deliveryReserve);const consumed=u(r.deliveryConsumed);deliveryDebits+=cost<consumed?cost:consumed;
 }
 return {airdrop,reward,tokens,delivery:deliveryCommitted>deliveryDebits?deliveryCommitted-deliveryDebits:0n};
}
const expose=x=>({...x,dailyCapLamports:null,productionSpendableLamports:'0',signingAuthorized:false,broadcastAuthorized:false,transactionsSent:0,mainnetReady:false});
export function reserveExecution(args){
 return open(args.path,db=>{
  const b=admission(db,args),{intent,obligation,boundary,deliveryReserveLamports}=args;
  check(id(obligation)&&Number.isSafeInteger(boundary)&&boundary>=0&&boundary%900000===0,'Invalid fixture obligation');
  const draft=draftScopedIntent(intent),route=intent.route;
  check(['reward','airdrop','dbc-buyback','damm-buyback'].includes(route),'Fee claim/unwrap credit must use separate finalized pair review');
  const bucket=route==='reward'?'reward':'airdrop',debit=u(draft.maximumNativeDebitLamports),tokens=u(draft.tokenDebitAtomic),delivery=u(deliveryReserveLamports);
  check(route.endsWith('-buyback')?delivery>0n:delivery===0n,'Buyback requires dedicated delivery reserve');
  if(route==='airdrop')check(tokens===10000000n,'Expected ten tokens');
  const t=totals(db),keys=route==='reward'?intent.params.recipients.map(r=>hash(['reward',boundary,r.wallet])):route==='airdrop'?[hash(['airdrop',intent.params.recipient])]:[];
  check(!db.prepare('SELECT 1 FROM intents WHERE obligation=? OR message=?').get(obligation,draft.messageSha256),'Duplicate obligation or message');
  for(const key of keys)check(!db.prepare('SELECT 1 FROM recipient_keys WHERE key=?').get(key),'Recipient already reserved');
  const newAir=t.airdrop+(bucket==='airdrop'?debit:0n),newReward=t.reward+(bucket==='reward'?debit:0n);
  const consumed=route==='airdrop'?(t.delivery<debit?t.delivery:debit):0n;
  const remainingDelivery=t.delivery+delivery-consumed;
  check(newAir+remainingDelivery<=u(b.airdrop)&&newReward<=u(b.reward),'Fee allocation exceeded');
  // Reward allocation remains protected even when not yet reserved for payout.
  check(newAir+remainingDelivery+u(b.reward)+u(b.other)<=u(b.balance)&&newReward<=u(b.balance)-u(b.other)-newAir-remainingDelivery,'Execution balance insufficient after protecting liabilities');
  check(t.tokens+tokens<=u(b.tokens),'Insufficient token inventory');
  db.prepare("INSERT INTO intents(obligation,message,bucket,native,tokens,deliveryReserve,deliveryConsumed,state) VALUES(?,?,?,?,?,?,?,'reserved')").run(obligation,draft.messageSha256,bucket,String(debit),String(tokens),String(delivery),String(consumed));
  for(const key of keys)db.prepare('INSERT INTO recipient_keys VALUES(?,?)').run(key,obligation);
  return expose({status:'execution-reserved-rehearsal',obligation,messageSha256:draft.messageSha256,nativeReservedLamports:String(debit),deliveryReserveLamports:String(delivery)});
 });
}
export function bindExecutionApproval(args){
 return open(args.path,db=>{
  admission(db,args);
  const a=reviewExecutionActivity({...args,completed:true}),row=db.prepare('SELECT * FROM intents WHERE obligation=?').get(args.obligation);
  check(row&&row.message===a.messageSha256,'Approval differs from reservation');
  if(row.state==='approved-unknown'||row.state==='finalized'){check(row.activity===args.activityId&&row.signature===a.signature,'Conflicting approval replay');return expose({status:row.state,duplicatePrevented:true})}
  check(row.state==='reserved','Invalid lifecycle transition');
  // Store the signature before any future transmission attempt. Unknown
  // outcome never releases the reservation or permits a replacement message.
  db.prepare("UPDATE intents SET state='approved-unknown',activity=?,signature=? WHERE obligation=?").run(args.activityId,a.signature,args.obligation);
  return expose({status:'approved-unknown',duplicatePrevented:false});
 });
}
export function reconcileExecution(args){
 return open(args.path,db=>{
  admission(db,args);
  const r=reviewExecutionReceipt(args),row=db.prepare('SELECT * FROM intents WHERE obligation=?').get(args.obligation);
  check(row&&row.message===r.messageSha256&&row.signature===r.signature&&row.activity===args.activityId&&!r.requiresPairedClaimReview,'Finalized receipt does not match reservation');
  check(u(r.actualNativeDebitLamports)<=u(row.native),'Final debit exceeds reservation');
  const encoded=JSON.stringify(r);
  if(row.state==='finalized'){check(row.receipt===encoded,'Conflicting finalized receipt');return expose({status:'finalized-rehearsal',duplicatePrevented:true})}
  check(row.state==='approved-unknown','Approval must precede reconciliation');
  db.prepare("UPDATE intents SET state='finalized',receipt=? WHERE obligation=?").run(encoded,args.obligation);
  return expose({status:'finalized-rehearsal',duplicatePrevented:false,actualNativeDebitLamports:r.actualNativeDebitLamports});
 });
}
