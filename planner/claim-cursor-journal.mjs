// Narrow read-only devnet claim-history reconciler. No transaction data construction,
// custody, receipt promotion, signing or broadcasting. Unknown/failed activity halts.
import {createHash} from 'node:crypto';
import {mkdir,open,readFile,rename,unlink} from 'node:fs/promises';
import {join} from 'node:path';
import {collectFinalized} from './receipt-scan.mjs';
import {verifyNativeSettlement} from './claim-settlement.mjs';
const check=(ok,m)=>{if(!ok)throw Error(m)};
const nat=x=>Number.isSafeInteger(x)&&x>=0;
const addr=x=>typeof x==='string'&&/^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(x);
const sig=x=>typeof x==='string'&&/^[1-9A-HJ-NP-Za-km-z]{64,88}$/.test(x);
const hex=x=>typeof x==='string'&&/^[a-f0-9]{64}$/.test(x);
const keys=(x,ks)=>x&&typeof x==='object'&&!Array.isArray(x)&&Object.keys(x).length===ks.length&&ks.every(k=>Object.hasOwn(x,k));
const SOL='So11111111111111111111111111111111111111112',TOKEN='TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA';
const ROUTES={dbc:'dbcij3LWUppWqq96dh6gJWwBifmcGfLSB5D4DuSMaqN',damm:'cpamdpZCGKUy5JxQXB4dcpGPiikHawvSWAd6mEn1sGG'};
const stateFile='claim-cursor-readonly.json';
const sorted=(a,b)=>a<b?-1:a>b?1:0;
function canonical(x){if(Array.isArray(x))return x.map(canonical);if(x&&typeof x==='object')return Object.fromEntries(Object.keys(x).sort().map(k=>[k,canonical(x[k])]));return x}
const hash=x=>createHash('sha256').update(JSON.stringify(canonical(x))).digest('hex');
function amount(x){check(typeof x==='string'&&/^(0|[1-9][0-9]{0,19})$/.test(x),'Invalid evidence amount');const n=BigInt(x);check(n<=18446744073709551615n,'Evidence amount exceeds u64');return n}
function scope(x){check(x?.network==='devnet'&&x.mode==='read-only'&&typeof x.campaign==='string'&&/^[A-Za-z0-9_-]{1,100}$/.test(x.campaign),'Devnet read-only claim journal only');return {network:x.network,mode:x.mode,campaign:x.campaign}}
function anchors(list,watermark){
 check(nat(watermark)&&Array.isArray(list)&&list.length>=1&&list.length<=32,'Missing checkpoint anchors');
 const seen=new Set();return list.map(a=>{check(keys(a,['address','signature','slot'])&&addr(a.address)&&sig(a.signature)&&nat(a.slot)&&a.slot<=watermark&&!seen.has(a.address),'Invalid checkpoint anchor');seen.add(a.address);return {...a}}).sort((a,b)=>sorted(a.address,b.address));
}
function claimScope(s){
 const common=['network','route','program','pool','receiver','baseVault','quoteVault','mint','quoteMint','claimer','baseTokenProgram','quoteTokenProgram','eventAuthority','treasury','payer'];
 check(s?.network==='devnet'&&Object.hasOwn(ROUTES,s.route)&&s.program===ROUTES[s.route]&&s.quoteMint===SOL&&s.quoteTokenProgram===TOKEN&&keys(s,[...common,...(s.route==='dbc'?['config']:['position','positionNft'])]),'Invalid pinned claim scope');
 check(Object.entries(s).every(([k,v])=>['network','route'].includes(k)||addr(v)),'Invalid claim address');
 check(new Set([s.pool,s.receiver,s.baseVault,s.quoteVault,s.mint,s.treasury]).size===6&&s.mint!==SOL&&s.treasury!==s.payer&&s.treasury!==s.claimer,'Aliased claim scope');
 return canonical(s);
}
// The prior native settlement parser checks treasury and wrapped-SOL deltas.
// For continuous cursor advancement also reject unrelated instructions anywhere
// in the receipt. Only the event CPI shape seen in the fixed DBC export is accepted.
const ATA='ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL',SYSTEM='11111111111111111111111111111111',CB='ComputeBudget111111111111111111111111111111';
function dbcEvent(ix,s){
 if(s.route!=='dbc'||ix.programId!==s.program||ix.accounts?.length!==1||ix.accounts[0]!==s.eventAuthority||typeof ix.data!=='string'||ix.data.length>100)return false;
 const alphabet='123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';let n=0n;for(const c of ix.data){const k=alphabet.indexOf(c);if(k<0)return false;n=n*58n+BigInt(k)}
 const raw=Buffer.from(n.toString(16).padStart(Math.ceil(n.toString(16).length/2)*2,'0'),'hex');return raw.length===64&&raw.subarray(0,16).toString('hex')==='e445a52e51cb9a1d1a5375f05cca70fe';
}
function claimEnvelope(receipt,s){
 const t=receipt.tx,m=t.meta,msg=t.transaction.message,ixs=msg.instructions;
 const ci=ixs.findIndex(ix=>ix.programId===s.program),claim=ixs[ci];check(ci>=0,'Missing claim envelope');
 const baseReceiver=claim.accounts[3],groups=new Map(),created=new Set();
 for(const g of m.innerInstructions){check(nat(g.index)&&g.index<ixs.length&&Array.isArray(g.instructions)&&!groups.has(g.index),'Ambiguous inner group');groups.set(g.index,g.instructions)}
 for(const [i,ix] of ixs.entries()){
  const p=ix.parsed,q=p?.info,inner=groups.get(i)??[];
  if(i===ci){
   let transfers=0,events=0;for(const child of inner){const c=child.parsed?.info;if(child.programId===TOKEN&&['transfer','transferChecked'].includes(child.parsed?.type)&&c?.source===s.quoteVault&&c.destination===s.receiver){transfers++;continue}if(dbcEvent(child,s)){events++;continue}throw Error('Unclassified claim CPI')}
   check(transfers===1&&events<=1,'Unexpected claim CPI count');continue;
  }
  if(ix.programId===CB){check(!ix.parsed&&Array.isArray(ix.accounts)&&ix.accounts.length===0&&inner.length===0,'Unexpected budget instruction');continue}
  if(ix.programId===TOKEN&&p?.type==='closeAccount'&&q?.account===s.receiver){check(inner.length===0,'Unexpected close CPI');continue}
  check(ix.programId===ATA&&['create','createIdempotent'].includes(p?.type)&&q?.source===s.payer&&i<ci&&!created.has(q.account),'Unclassified outer instruction');created.add(q.account);
  const native=q.account===s.receiver,expectedMint=native?SOL:s.mint,owner=native?s.claimer:s.treasury,program=native?TOKEN:s.baseTokenProgram;
  check((native||q.account===baseReceiver)&&q.mint===expectedMint&&q.wallet===owner&&(!q.tokenProgram||q.tokenProgram===program),'Unexpected ATA scope');
  if(!inner.length)continue; // Already present, or rejected by native settlement checks.
  let step=0,create=null;for(const child of inner){const cp=child.parsed,cq=cp?.info;
   if(step===0&&child.programId===program&&cp?.type==='getAccountDataSize'&&cq?.mint===expectedMint){step=1;continue}
   if(step<=1&&child.programId===SYSTEM&&cp?.type==='createAccount'&&cq?.newAccount===q.account&&cq.source===s.payer&&cq.owner===program&&Number(cq.space)===165){create=cq;step=2;continue}
   if(step===2&&child.programId===program&&cp?.type==='initializeImmutableOwner'&&cq?.account===q.account){step=3;continue}
   if((step===2||step===3)&&child.programId===program&&['initializeAccount','initializeAccount2','initializeAccount3'].includes(cp?.type)&&cq?.account===q.account&&cq.mint===expectedMint&&cq.owner===owner){step=4;continue}
   throw Error('Unclassified ATA CPI');
  }
  check(step===4&&create,'Incomplete ATA creation');
  if(!native){const at=msg.accountKeys.findIndex(k=>k.pubkey===q.account),pre=m.preTokenBalances.filter(r=>r.accountIndex===at),post=m.postTokenBalances.filter(r=>r.accountIndex===at);
   check(at>=0&&String(m.preBalances[at])==='0'&&String(m.postBalances[at])===String(create.lamports)&&pre.length===0&&post.length===1&&post[0].mint===expectedMint&&post[0].owner===owner&&post[0].uiTokenAmount?.amount==='0','Unexpected base-account inventory or funding');
  }
 }
 // No unrecognized base token credit may be silently treated as a SOL fee.
 const at=msg.accountKeys.findIndex(k=>k.pubkey===baseReceiver);const read=rows=>{const found=rows.filter(r=>r.accountIndex===at);check(found.length<=1,'Ambiguous base receiver balance');if(!found.length)return 0n;check(found[0].mint===s.mint&&found[0].owner===s.treasury,'Unexpected base receiver ownership');return amount(found[0].uiTokenAmount?.amount)};
 check(at>=0&&read(m.preTokenBalances)===read(m.postTokenBalances),'Unclassified base token movement');
}
export function inspectClaimCursorEvidence(receipt,s){const scope=claimScope(s),e=verifyNativeSettlement(receipt,scope);claimEnvelope(receipt,scope);return e}
const scopeId=s=>s.route+':'+s.pool;
function config(x){
 const s=scope(x);
 check(keys(x,['network','mode','campaign','watermark','anchors','scopes','limits'])&&Array.isArray(x.scopes)&&x.scopes.length>=1&&x.scopes.length<=8,'Invalid fixed journal config');
 const a=anchors(x.anchors,x.watermark),scopes=x.scopes.map(claimScope).sort((a,b)=>sorted(scopeId(a),scopeId(b)));
 check(new Set(scopes.map(scopeId)).size===scopes.length,'Duplicate claim scope');
 const addresses=new Set(a.map(a=>a.address));
 for(const s of scopes)check([s.pool,s.quoteVault,s.treasury].every(k=>addresses.has(k)),'Claim scope missing mandatory scan anchors');
 const l=x.limits;check(keys(l,['pageSize','maxPages','maxReceipts'])&&[l.pageSize,l.maxPages,l.maxReceipts].every(n=>nat(n)&&n>0)&&l.pageSize<=1000&&l.maxPages<=100&&l.maxReceipts<=5000,'Invalid fixed scan limits');
 return {...s,watermark:x.watermark,anchors:a,scopes,limits:{...l}};
}
function applyRecord(v,r){
 check(keys(r,['watermark','anchors','claims','previousChecksum','checksum'])&&nat(r.watermark)&&r.watermark>v.watermark&&r.previousChecksum===v.checksum&&Array.isArray(r.claims)&&r.claims.length<=v.c.limits.maxReceipts,'Invalid journal scan record');
 const {checksum,...body}=r;check(checksum===hash(body),'Scan record checksum mismatch');
 const next=anchors(r.anchors,r.watermark);check(next.length===v.anchors.length&&next.every((a,i)=>a.address===v.anchors[i].address),'Changed anchor address set');
 const head=new Map(v.anchors.map(a=>[a.address,a]));let lastSlot=v.watermark,lastOrder=-1;
 for(const c of r.claims){
  check(keys(c,['signature','slot','order','time','addresses','scopeId','rawDigest','grossCreditLamports','excludedAccountFundingLamports','verifiedFeeLamports'])&&sig(c.signature)&&!v.seen.has(c.signature)&&nat(c.slot)&&c.slot>v.watermark&&c.slot<=r.watermark&&nat(c.order)&&nat(c.time)&&hex(c.rawDigest),'Invalid or repeated claim evidence');
  check(c.slot>lastSlot||(c.slot===lastSlot&&c.order>lastOrder),'Ambiguous claim order');lastSlot=c.slot;lastOrder=c.order;
  const s=v.scopeMap.get(c.scopeId);check(s&&Array.isArray(c.addresses)&&new Set(c.addresses).size===c.addresses.length&&c.addresses.every(a=>head.has(a))&&[s.pool,s.quoteVault,s.treasury].every(a=>c.addresses.includes(a)),'Incomplete cross-anchor evidence');
  const fee=amount(c.verifiedFeeLamports),rent=amount(c.excludedAccountFundingLamports),gross=amount(c.grossCreditLamports);check(fee>0n&&gross===fee+rent,'Claim credit does not reconcile');
  for(const a of c.addresses)head.set(a,{address:a,signature:c.signature,slot:c.slot});
  v.seen.add(c.signature);v.fees+=fee;
 }
 check(next.every(a=>hash(a)===hash(head.get(a.address))),'Proposed cursor is not latest reconciled receipt');
 v.watermark=r.watermark;v.anchors=next;v.checksum=checksum;v.records++;
}
function verify(state,expected){
 check(keys(state,['version','config','openingChecksum','records'])&&state.version===1&&Array.isArray(state.records),'Invalid journal schema');
 const c=config(state.config),s=scope(expected);check(c.campaign===s.campaign&&state.openingChecksum===hash(c),'Journal opening mismatch');
 const v={c,scopeMap:new Map(c.scopes.map(s=>[scopeId(s),s])),anchors:c.anchors,watermark:c.watermark,seen:new Set(c.anchors.map(a=>a.signature)),fees:0n,checksum:state.openingChecksum,records:0,openingCount:new Set(c.anchors.map(a=>a.signature)).size};
 for(const r of state.records)applyRecord(v,r);return v;
}
const summary=v=>({network:'devnet',status:'read-only-claim-reconciliation',watermark:v.watermark,cursorCommitted:true,claimReceipts:v.seen.size-v.openingCount,observedFeeLamports:String(v.fees),spendableLamports:'0',completeHistoryVerified:false,programEntitlementVerified:false,transactionsSent:0});
async function load(dir){return JSON.parse(await readFile(join(dir,stateFile),'utf8'))}
async function persist(dir,state){
 const tmp=join(dir,stateFile+'.tmp'),fd=await open(tmp,'wx',0o600);
 try{await fd.writeFile(JSON.stringify(state));await fd.sync()}finally{await fd.close()}
 await rename(tmp,join(dir,stateFile));const parent=await open(dir,'r');try{await parent.sync()}finally{await parent.close()}
}
async function locked(dir,fn){const path=join(dir,'claim-cursor-readonly.lock'),fd=await open(path,'wx',0o600);try{return await fn()}finally{await fd.close();await unlink(path)}}
export async function initializeClaimCursor(dir,input){
 const c=config(input);await mkdir(dir,{recursive:true,mode:0o700});
 return locked(dir,async()=>{try{await load(dir);throw Error('Claim cursor already exists')}catch(e){if(e.code!=='ENOENT')throw e}const state={version:1,config:c,openingChecksum:hash(c),records:[]};await persist(dir,state);return summary(verify(state,c))});
}
export async function readClaimCursor(dir,input){return summary(verify(await load(dir),scope(input)))}
export async function refreshClaimCursor(dir,input){
 const s=scope(input);check(keys(input,['network','mode','campaign','call'])&&typeof input.call==='function','Read-only RPC adapter required');
 return locked(dir,async()=>{
  const state=await load(dir),v=verify(state,s);
  const scan=await collectFinalized({network:'devnet',call:input.call,anchors:v.anchors,...v.c.limits});
  check(scan.watermark>=v.watermark,'Finalized watermark regressed');
  const claims=[],unclassified=[];
  for(const receipt of scan.receipts){
   // Any unseen receipt at or below the previously committed watermark indicates
   // delayed/inconsistent history. Never reinterpret it as a fresh fee credit.
   if(v.seen.has(receipt.signature)||receipt.slot<=v.watermark){unclassified.push({signature:receipt.signature,reason:'replay-or-delayed-history'});continue}
   if(receipt.status==='failed'){unclassified.push({signature:receipt.signature,reason:'failed-receipt-review-required'});continue}
   const matches=[];
   for(const scope of v.c.scopes){try{const e=inspectClaimCursorEvidence(receipt,scope);matches.push({scope,e})}catch{/* unsupported scope, no credit */}}
   if(matches.length!==1){unclassified.push({signature:receipt.signature,reason:'unsupported-or-ambiguous-claim'});continue}
   const {scope,e}=matches[0],addresses=[...receipt.addresses].sort(sorted);
   if(![scope.pool,scope.quoteVault,scope.treasury].every(a=>addresses.includes(a))){unclassified.push({signature:receipt.signature,reason:'missing-cross-anchor-evidence'});continue}
   claims.push({signature:receipt.signature,slot:receipt.slot,order:receipt.order,time:receipt.time,addresses,scopeId:scopeId(scope),rawDigest:hash(receipt.tx),grossCreditLamports:e.grossCreditLamports,excludedAccountFundingLamports:e.excludedAccountFundingLamports,verifiedFeeLamports:e.verifiedFeeLamports});
  }
  if(unclassified.length)return {...summary(v),status:'blocked-unclassified',cursorCommitted:false,proposedWatermark:scan.watermark,unclassified,transactionsSent:0};
  if(scan.watermark===v.watermark){check(claims.length===0,'Unexpected same-watermark claims');return {...summary(v),status:'unchanged',unclassified:[]}}
  const body={watermark:scan.watermark,anchors:anchors(scan.candidateAnchors,scan.watermark),claims,previousChecksum:v.checksum},record={...body,checksum:hash(body)};
  // Rebuild and verify the candidate state before writing; a single unresolved
  // receipt or cursor mismatch leaves all persistent state unchanged.
  const next={...state,records:[...state.records,record]},reviewed=verify(next,s);await persist(dir,next);
  return {...summary(reviewed),newClaimReceipts:claims.length,unclassified:[]};
 });
}
