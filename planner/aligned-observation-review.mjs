// Read-only cross-check of two independently validated durable journals.
// Neither an entitlement calculation nor a production authorization.
import {readMixedCursorEvidence,refreshMixedCursor} from './mixed-cursor-journal.mjs';
import {readHolderCursorEvidence,refreshHolderCursor} from './holder-cursor-journal.mjs';
import {validateHolderExpansion} from './mint-window-review.mjs';
import {TESTNET} from '../analytics.mjs';
const check=(ok,m)=>{if(!ok)throw Error(m)};
const nat=n=>Number.isSafeInteger(n)&&n>=0;
const sorted=xs=>[...xs].sort();
const eq=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
const METHODS=new Set(['getGenesisHash','getSlot','getSignaturesForAddress','getTransaction','getBlock']);
const scope=x=>{check(x?.network==='devnet'&&x.mode==='read-only'&&typeof x.campaign==='string'&&/^[A-Za-z0-9_-]{1,100}$/.test(x.campaign),'Devnet read-only paired observation only');return {network:x.network,mode:x.mode,campaign:x.campaign}};
const intersect=(a,b)=>sorted(a.filter(x=>b.has(x)));
function inspectScope(m,h){
 const mc=m.config,hc=h.config,source=mc.claimScopes[0].baseReceiver;
 check(mc.campaign===hc.campaign&&mc.claimScopes.every(s=>s.mint===hc.mint&&s.treasury===hc.treasury)&&mc.supplyAtomic===hc.supplyAtomic,'Paired campaign, mint, treasury or supply mismatch');
 check(mc.requireSignedMessages===hc.requireSignedMessages,'Paired signed-message review mode mismatch');
 check(mc.opening.slot===hc.opening.slot,'Different opening watermarks require review');
 check(hc.buyScopes.length===mc.claimScopes.length&&mc.claimScopes.every(s=>hc.buyScopes.some(b=>b.route===s.route&&['pool','baseVault','quoteVault','mint','treasury','eventAuthority',...(s.route==='dbc'?['config']:[])].every(k=>b[k]===s[k]))),'Paired route scope mismatch');
 const ma=new Set(mc.anchors.map(a=>a.address)),ha=new Set(hc.anchors.map(a=>a.address)),shared=intersect([...ma],ha);
 check([source,...mc.claimScopes.map(q=>q.baseVault)].every(k=>shared.includes(k)),'Missing shared inventory/pool indexes');
 const heads=(a,keys)=>keys.map(k=>{const x=a.find(r=>r.address===k);return [k,x?.slot,x?.signature]});
 check(eq(heads(mc.anchors,shared),heads(hc.anchors,shared)),'Shared opening anchors disagree');
 const inv=cp=>{const a=cp.accounts.find(q=>q.account===source);check(a?.owner===hc.treasury,'Holder inventory owner mismatch');return a.atomicAmount};
 check(mc.opening.inventoryRaw===inv(hc.opening),'Opening inventory disagrees');
 return {source,shared,heads,inv};
}
const resultBase=s=>({...s,completeHistoryVerified:false,rawReceiptSourceAuthenticated:false,holdingAgeVerified:false,programEntitlementVerified:false,eligibleRecipients:0,spendableLamports:'0',spendableTokenAmount:'0',transactionsSent:0});
function compare(m,h,s){
 const base=resultBase(s),{source,shared,heads,inv}=inspectScope(m,h);
 const blocked=reason=>({...base,status:'blocked-paired-observation',reason,mixedWatermark:m.checkpoint.slot,holderWatermark:h.checkpoint.slot});
 if(m.checkpoint.slot!==h.checkpoint.slot)return blocked('watermarks-not-aligned');
 if(m.checkpoint.slot===m.config.opening.slot)return blocked('opening-only-no-reviewed-window');
 if(m.checkpoint.inventoryRaw!==inv(h.checkpoint))return blocked('closing-inventory-mismatch');
 if(m.observations.some(o=>o.time>h.checkpoint.asOf))return blocked('mixed-receipt-after-holder-clock');
 if(!eq(heads(m.anchors,shared),heads(h.anchors,shared)))return blocked('shared-closing-anchors-mismatch');
 const index=new Set(shared),mm=new Map(m.observations.map(o=>[o.signature,o])),hm=new Map(h.observations.map(o=>[o.signature,o]));
 let matches=0,sharedMatches=0;
 for(const id of new Set([...mm.keys(),...hm.keys()])){
  const a=mm.get(id),b=hm.get(id),ai=intersect(a?.receiptAddresses??[],index),bi=intersect(b?.receiptAddresses??[],index);
  if(!a||!b){
   if(ai.length||bi.length)return blocked('shared-receipt-missing');
   continue;
  }
  if(a.signedMessageDigest!==b.signedMessageDigest||a.receiptDigest!==b.receiptDigest||a.slot!==b.slot||a.order!==b.order||a.time!==b.time||!eq(ai,bi))return blocked('shared-receipt-evidence-mismatch');
  const delta=b.moves.reduce((n,x)=>n+(x.destination===source?BigInt(x.atomicAmount):0n)-(x.source===source?BigInt(x.atomicAmount):0n),0n);
  if(delta!==BigInt(a.balanceEvidence.after.inventoryRaw)-BigInt(a.balanceEvidence.before.inventoryRaw))return blocked('shared-receipt-inventory-delta-mismatch');
  if(a.kind==='expected-delivery'){
   const actual=b.moves.map(x=>[x.source,x.destination,x.destinationOwner,x.atomicAmount]).sort((x,y)=>x[1].localeCompare(y[1]));
   const expected=a.recipients.map(x=>[source,x.destination,x.wallet,'10000000']).sort((x,y)=>x[1].localeCompare(y[1]));
   if(!eq(actual,expected))return blocked('shared-delivery-movement-mismatch');
  }
  matches++;if(ai.length)sharedMatches++;
 }
 // Return aggregates only. Even a matched digest is not RPC authentication.
 const holders=h.summary.holders;
 return {...base,status:sharedMatches?'aligned-observations-not-eligibility':'aligned-no-shared-receipts',watermark:m.checkpoint.slot,asOf:h.checkpoint.asOf,mixedReceipts:m.observations.length,holderReceipts:h.observations.length,matchedReceipts:matches,...(m.config.requireSignedMessages?{signedMessageReviewMode:true,signedMessagesMatched:matches}:{}),sharedIndexReceipts:sharedMatches,sharedIndexes:shared.length,observedInventoryAtomic:m.checkpoint.inventoryRaw,observedTreasuryLamports:m.checkpoint.treasuryLamports,observedTotals:m.summary.observedTotals,observedHolderCount:holders.length,observedSelfFundedAtomic:String(holders.reduce((n,x)=>n+BigInt(x.observedSelfFundedAtomic),0n)),observedSponsoredAtomic:String(holders.reduce((n,x)=>n+BigInt(x.observedSponsoredAtomic),0n))};
}
const readPair=async(mixedDir,holderDir,s)=>[await readMixedCursorEvidence(mixedDir,s),await readHolderCursorEvidence(holderDir,s)];
export async function readAlignedObservations({mixedDir,holderDir,...input}){
 const s=scope(input),[m,h]=await readPair(mixedDir,holderDir,s);return compare(m,h,s);
}
// Internal private read-model input: compare the exact two journal readbacks
// once, then return that same reviewed pair. Do not expose via HTTP.
export async function readAlignedObservationEvidence({mixedDir,holderDir,...input}){
 const s=scope(input),[mixed,holder]=await readPair(mixedDir,holderDir,s),report=compare(mixed,holder,s);
 check(['aligned-observations-not-eligibility','aligned-no-shared-receipts'].includes(report.status),'Paired read model blocked: '+report.reason);
 return {mixed,holder,report};
}
// Pin both scans to one union getMultipleAccounts context. The wrapper
// serves only the exact subset queries of the two existing read-only cursors.
export async function refreshAlignedObservations({mixedDir,holderDir,expectedSettlements,expandedAccounts=[],expectedPriorPair,call,...input}){
 const s=scope(input);check(typeof call==='function'&&Array.isArray(expectedSettlements),'Explicit read-only pair and settlement expectations required');
 const expected=structuredClone(expectedSettlements),requestedExpansion=structuredClone(expandedAccounts),pin=structuredClone(expectedPriorPair),[m,h]=await readPair(mixedDir,holderDir,s);inspectScope(m,h);
 if(pin!==undefined){
  check(pin&&Object.keys(pin).length===2&&typeof pin.mixedChecksum==='string'&&typeof pin.holderChecksum==='string'&&/^[a-f0-9]{64}$/.test(pin.mixedChecksum)&&/^[a-f0-9]{64}$/.test(pin.holderChecksum)&&pin.mixedChecksum===m.checksum&&pin.holderChecksum===h.checksum,'Independent prior paired checkpoint mismatch or rollback');
 }
 const mc=m.config,hc=h.config,source=mc.claimScopes[0].baseReceiver;
 const expansion=validateHolderExpansion(h.checkpoint,hc.mint,requestedExpansion);
 const mixedAddresses=new Set([hc.treasury,...m.anchors.map(a=>a.address)]);
 check(expansion.every(a=>!mixedAddresses.has(a.account)),'New holder token account aliases a mixed index');
 const mixedKeys=[hc.treasury,source,hc.mint],holderKeys=[hc.mint,...h.checkpoint.accounts.map(a=>a.account),...expansion.map(a=>a.account)],union=[...new Set([...mixedKeys,...holderKeys])];
 check(union.length<=33,'Paired snapshot account bound');
 const min=Math.max(m.checkpoint.slot,h.checkpoint.slot);
 check(await call('getGenesisHash',[])===TESTNET.genesis,'Devnet genesis mismatch');
 const snapshot=await call('getMultipleAccounts',[union,{encoding:'jsonParsed',commitment:'finalized',minContextSlot:min}]);
 check(nat(snapshot?.context?.slot)&&snapshot.context.slot>=min&&Array.isArray(snapshot.value)&&snapshot.value.length===union.length,'Incomplete paired snapshot');
 check(expansion.every(a=>a.creationSlot<=snapshot.context.slot),'New holder account creation beyond paired snapshot');
 const fixed=structuredClone(snapshot),slots=new Map(union.map((k,i)=>[k,i]));
 let served=0;
 const reader=async(method,params)=>{
  if(method!=='getMultipleAccounts'){check(METHODS.has(method),'Read-only paired RPC method required');return call(method,params)}
  const [keys,options]=params,want=served===0?mixedKeys:holderKeys,prior=served===0?m.checkpoint.slot:h.checkpoint.slot;
  check(served<2&&Array.isArray(keys)&&eq(sorted(keys),sorted(want))&&options.commitment==='finalized'&&options.encoding==='jsonParsed'&&options.minContextSlot===prior,'Unexpected paired snapshot request');
  served++;
  return {context:structuredClone(fixed.context),value:keys.map(k=>structuredClone(fixed.value[slots.get(k)]))};
 };
 // The journals remain independent. A partial success is possible; never
 // advertise a joined checkpoint until both durable readbacks reconcile.
 const mr=await refreshMixedCursor(mixedDir,{...s,expectedSettlements:expected,expectedPriorChecksum:m.checksum,call:reader});
 if(!mr.cursorCommitted)return {...resultBase(s),status:'blocked-paired-observation',reason:'mixed-refresh-blocked',mixedWatermark:mr.watermark,holderWatermark:h.checkpoint.slot};
 const hr=await refreshHolderCursor(holderDir,{...s,expandedAccounts:expansion,expectedPriorChecksum:h.checksum,call:reader});
 if(!hr.cursorCommitted)return {...resultBase(s),status:'blocked-paired-observation',reason:'holder-refresh-blocked-after-mixed',mixedWatermark:mr.watermark,holderWatermark:hr.watermark};
 check(served===2&&mr.watermark===fixed.context.slot&&hr.watermark===fixed.context.slot,'Paired refresh watermark changed');
 const [afterM,afterH]=await readPair(mixedDir,holderDir,s);
 check(afterM.checkpoint.slot===fixed.context.slot&&afterH.checkpoint.slot===fixed.context.slot&&afterM.lineage[m.lineage.length-1]===m.checksum&&afterH.lineage[h.lineage.length-1]===h.checksum,'Paired durable readback changed');
 check(expansion.every(a=>afterH.checkpoint.accounts.some(x=>x.account===a.account&&x.owner===a.owner)&&afterH.observations.some(o=>o.signature===a.creationSignature&&o.slot===a.creationSlot&&o.createdAccounts.includes(a.account))),'Paired expansion missing from durable readback');
 return compare(afterM,afterH,s);
}
