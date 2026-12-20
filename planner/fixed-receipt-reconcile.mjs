// Offline evidence consistency audit for the two completed, fixed devnet campaigns.
// A file supplied by an operator is not authenticated chain history. No RPC, signer or state writes.
import {GENESIS,MANIFEST} from './export-known-devnet-receipts.mjs';
import {TEST_RECEIPTS,classifyTestReceipt,classifyTestFunding} from '../analytics.mjs';
import {auditCompletedSignerJournal} from './signer-journal-audit.mjs';
import {createHash} from 'node:crypto';
export const SIGNER_SCOPE=Object.freeze({
 address:'4A1X1i1jh8PKAJg3MKpDMuymXuGQJKTzrWSLPsUEgYst',
 pool:'5syprsgDvtT4xuFahgMwmVbt2YGsC7WNnQg5Zx9mDGUN',
 mint:'3ELTsnuZfgF6FBu1zn48QGLnWyCNo9DNivaCLhaf63eG',
 treasury:'5ifEUSiTkpv11TYVxMsmp1dMAzMxHtfPc4Vviqxzprka'
});
const check=(ok,m)=>{if(!ok)throw Error(m)};
const nat=x=>Number.isSafeInteger(x)&&x>=0;
const sum=xs=>xs.reduce((a,b)=>a+b,0n);
const addr=x=>typeof x==='string'&&/^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(x);
const eq=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
function amount(x){
 check(nat(x)||(typeof x==='string'&&/^(0|[1-9][0-9]{0,19})$/.test(x)),'Invalid unsigned chain amount');
 const n=BigInt(x);check(n<=18446744073709551615n,'Amount outside u64');return n;
}
// Preserve exact integer lexemes when RPC JSON contains an unsafe JS integer.
// Non-integer display values are not used for any balance calculation.
function rpc(raw){
 check(typeof raw==='string'&&Buffer.byteLength(raw)<=4*1024*1024,'Missing/oversized raw RPC reply');
 const j=JSON.parse(raw,(_k,v,ctx)=>{
  if(typeof v==='number'){
   check(typeof ctx?.source==='string','Exact JSON number source unavailable');
   if(!Number.isSafeInteger(v)||!/^[-]?(0|[1-9][0-9]*)$/.test(ctx.source))return ctx.source;
  }
  return v;
 });
 check(j?.jsonrpc==='2.0'&&j.error===undefined&&Object.hasOwn(j,'result'),'Invalid RPC reply');
 return j.result;
}
export function inspectFixedBundle(bundle){
 check(bundle?.schema===1&&bundle.network==='devnet'&&bundle.transactionsSent===0,'Unexpected bundle scope');
 check(Array.isArray(bundle.receipts)&&bundle.receipts.length===MANIFEST.length,'Incomplete fixed receipt bundle');
 check(rpc(bundle.genesis)===GENESIS,'Devnet genesis mismatch');
 const stat=rpc(bundle.statuses)?.value;
 check(Array.isArray(stat)&&stat.length===MANIFEST.length,'Incomplete statuses');
 const txs=new Map(),hash=createHash('sha256');
 for(const raw of [bundle.genesis,bundle.statuses])hash.update(JSON.stringify(raw));
 for(const [i,m] of MANIFEST.entries()){
  const r=bundle.receipts[i],s=stat[i];
  check(r?.signature===m.signature&&r.campaign===m.campaign&&r.label===m.label&&r.blockTime===m.blockTime&&r.slot===m.slot&&!txs.has(m.signature),'Fixed receipt order/scope mismatch');
  check(s?.confirmationStatus==='finalized'&&s.err===null&&nat(s.slot),'Not a successful finalized status');
  const t=rpc(r.raw);
  check(t?.meta?.err===null&&t.slot===s.slot&&(m.slot===undefined||m.slot===t.slot)&&t.blockTime===m.blockTime&&t.transaction?.signatures?.[0]===m.signature,'Raw receipt/status does not match manifest');
  txs.set(m.signature,t);hash.update(JSON.stringify(r.raw));
 }
 return {txs,digest:hash.digest('hex')};
}
function balances(t){
 const entries=t?.transaction?.message?.accountKeys,m=t?.meta;
 check(Array.isArray(entries)&&entries.length>0&&entries[0]?.signer===true&&entries.every(x=>addr(x?.pubkey)&&typeof x.signer==='boolean'),'Expected parsed transaction accounts');
 const keys=entries.map(x=>x.pubkey);
 check(new Set(keys).size===keys.length&&Array.isArray(m?.preBalances)&&Array.isArray(m?.postBalances)&&keys.length===m.preBalances.length&&keys.length===m.postBalances.length,'Malformed balance arrays');
 const deltas=new Map(keys.map((k,i)=>[k,amount(m.postBalances[i])-amount(m.preBalances[i])]));
 return {keys,payer:entries[0],delta:k=>{check(deltas.has(k),'Expected account missing');return deltas.get(k)}};
}
function tokenAmounts(list,mint,owner,keys){
 check(Array.isArray(list),'Missing token balances');
 const seen=new Set();let total=0n;
 for(const b of list){
  check(nat(b?.accountIndex)&&b.accountIndex<keys.length&&!seen.has(b.accountIndex)&&addr(b.mint),'Malformed token balance');
  seen.add(b.accountIndex);
  if(b.mint===mint){check(addr(b.owner),'Missing owner attribution');if(b.owner===owner)total+=amount(b.uiTokenAmount?.amount);}
 }
 return total;
}
// Compare reported signer debit and fee with exact net balance movement. Claim
// gross credit is checked; rent-source/position entitlement is intentionally not inferred.
export function reconcileSignerStep(t,step){
 const scope=SIGNER_SCOPE;
 check(t?.meta?.err===null&&t.transaction?.signatures?.[0]===step.signature&&nat(t.blockTime)&&t.blockTime*1000===step.time,'Signer receipt identity mismatch');
 const {keys,payer,delta}=balances(t);
 check(payer.pubkey===scope.address&&payer.signer===true&&amount(t.meta.fee)===amount(step.fee)&&-delta(scope.address)===amount(step.debit),'Signer fee/debit mismatch');
 if(['create','buy-a','buy-b','conversion','buyback','claim-1','claim-2'].includes(step.label))check(keys.includes(scope.pool),'Signer pool missing');
 if(['buy-a','buy-b','conversion'].includes(step.label)){
  check(keys.includes(scope.mint),'Signer mint missing');
  const pre=tokenAmounts(t.meta.preTokenBalances,scope.mint,step.buyer,keys),post=tokenAmounts(t.meta.postTokenBalances,scope.mint,step.buyer,keys);
  check(post-pre===amount(step.tokens)&&post>pre,'Buyer token delta mismatch');
 }
 if(step.label.startsWith('claim-'))check(delta(scope.treasury)===amount(step.treasuryCredit),'Treasury gross claim credit mismatch');
 if(step.label==='reward'){
  const payouts=new Map(step.payments.map(p=>[p.wallet,amount(p.lamports)]));
  check(payouts.size===step.payments.length&&-delta(scope.treasury)===sum([...payouts.values()]),'Reward treasury delta mismatch');
  const txIxs=t.transaction.message.instructions;
  check(Array.isArray(txIxs)&&Array.isArray(t.meta.innerInstructions??[]),'Missing reward instructions');
  const all=[...txIxs,...(t.meta.innerInstructions??[]).flatMap(i=>i.instructions??[])],seen=new Set();
  for(const ix of all){
   if(ix.programId==='ComputeBudget111111111111111111111111111111')continue;
   const tr=ix.parsed,info=tr?.info;
   check(ix.programId==='11111111111111111111111111111111'&&tr.type==='transfer'&&info.source===scope.treasury&&payouts.has(info.destination)&&!seen.has(info.destination)&&amount(info.lamports)===payouts.get(info.destination)&&delta(info.destination)===payouts.get(info.destination),'Unexpected reward transfer instruction or recipient delta');
   seen.add(info.destination);
  }
  check(seen.size===payouts.size,'Missing reward transfer');
 }
 return true;
}
function comparableActivity(row){
 check(Array.isArray(row?.purchases)&&Array.isArray(row?.payments),'Malformed analytics activity');
 const items=(list,field)=>list.map(x=>[x.wallet,amount(x[field]).toString()]).sort((a,b)=>a[0].localeCompare(b[0]));
 return [row.type,row.signature,row.slot,row.time,amount(row.volume).toString(),amount(row.claimed).toString(),amount(row.airdropped).toString(),items(row.purchases,'atomicAmount'),items(row.payments,'lamports')];
}
export function reconcileFixedBundle({bundle,snapshot,status}){
 const {txs,digest}=inspectFixedBundle(bundle);
 const reported=auditCompletedSignerJournal({status,snapshot,expectedScope:SIGNER_SCOPE});
 check(Array.isArray(snapshot.activity)&&snapshot.activity.length===TEST_RECEIPTS.length,'Incomplete analytics report');
 const activity=new Map(snapshot.activity.map(r=>[r.signature,r]));
 check(activity.size===TEST_RECEIPTS.length,'Duplicate analytics report receipt');
 const rows=[];
 for(const [label,sig] of TEST_RECEIPTS){
  const tx=txs.get(sig);check(tx&&activity.has(sig),'Missing analytics receipt');
  balances(tx);
  const row=classifyTestReceipt(label,sig,tx);
  check(eq(comparableActivity(row),comparableActivity(activity.get(sig))),'Raw analytics activity disagrees with report');
  rows.push(row);
 }
 const sums={volumeLamports:sum(rows.map(x=>amount(x.volume))),claimedLamports:sum(rows.map(x=>amount(x.claimed))),paidLamports:sum(rows.flatMap(x=>x.payments.map(p=>amount(p.lamports))))};
 for(const [key,total] of Object.entries(sums))check(total===amount(snapshot[key]),'Analytics totals mismatch: '+key);
 const f=snapshot.funding[0],fundTx=txs.get(f.signature);
 check(MANIFEST.some(x=>x.campaign==='signer'&&x.label==='funding'&&x.signature===f.signature)&&fundTx,'Unexpected funding receipt');
 const funding=classifyTestFunding(f.signature,fundTx);
 check(funding&&['type','signature','slot','time','lamports','recipient'].every(k=>funding[k]===f[k]),'Funding amount/scope mismatch');
 for(const step of status.journal.steps){
  check(MANIFEST.some(x=>x.campaign==='signer'&&x.label===step.label&&x.signature===step.signature),'Signer report differs from fixed manifest');
  reconcileSignerStep(txs.get(step.signature),step);
 }
 return {network:'devnet',status:'supplied-fixed-receipts-consistent-with-reports',receiptDigest:digest,analyticsReceipts:rows.length,signerReceipts:reported.completedSteps,fundingReceipts:1,analyticsTotals:Object.fromEntries(Object.entries(sums).map(([k,v])=>[k,v.toString()])),reportedSignerPaidLamports:reported.rewardPaidLamports,reportedSignerSpentLamports:reported.spentLamports,rawReceiptSourceAuthenticated:false,completeHistoryVerified:false,programEntitlementVerified:false,spendableLamports:'0',transactionsSent:0};
}
