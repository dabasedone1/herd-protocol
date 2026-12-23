// Read-only devnet RPC collection. No signer, fee claim, sends or custody.
import {verifyParsedSignedMessage} from './signed-message-audit.mjs';
import {TESTNET} from '../analytics.mjs';
const check=(ok,m)=>{if(!ok)throw Error(m)};
const safe=n=>Number.isSafeInteger(n)&&n>=0;
const base58=x=>typeof x==='string'&&/^[1-9A-HJ-NP-Za-km-z]+$/.test(x);
const pubkey=x=>base58(x)&&x.length>=32&&x.length<=44;
const signature=x=>base58(x)&&x.length>=64&&x.length<=88;
const methods=new Set(['getGenesisHash','getSlot','getSignaturesForAddress','getTransaction','getBlock']);
const errJSON=e=>JSON.stringify(e??null);
export async function collectFinalized({call,network,anchors,pageSize=100,maxPages=10,maxReceipts=500,throughSlot,requireSignedMessages=false}){
 check(network==='devnet','Devnet only');check(typeof requireSignedMessages==='boolean','Invalid signed-message review mode');check(typeof call==='function','Read RPC required');check(Array.isArray(anchors)&&anchors.length>0&&anchors.length<=32,'Explicit address anchors required');
 check([pageSize,maxPages,maxReceipts].every(n=>Number.isSafeInteger(n)&&n>0)&&pageSize<=1000&&maxPages<=100&&maxReceipts<=5000,'Scan limits invalid');
 const addressSet=new Set();for(const a of anchors){check(pubkey(a.address)&&signature(a.signature)&&safe(a.slot)&&!addressSet.has(a.address),'Invalid or duplicate anchor');addressSet.add(a.address)}
 const rpc=(method,params)=>{check(methods.has(method),'Read methods only');return call(method,params)};
 check(await rpc('getGenesisHash',[])===TESTNET.genesis,'Devnet genesis mismatch');const finalized=await rpc('getSlot',[{commitment:'finalized'}]);check(safe(finalized),'Missing finalized watermark');
 // A snapshot may precede the scan: pin the ending slot, still require a
 // finalized node at or beyond it, and defer all newer history.
 check(throughSlot===undefined||(safe(throughSlot)&&throughSlot<=finalized),'Snapshot slot not finalized');
 const watermark=throughSlot??finalized;
 const candidates=new Map(),nextAnchors=[],anchorRows=[],indexRows=[];
 for(const anchor of anchors){check(anchor.slot<=watermark,'Anchor ahead of finalized watermark');let before,found=false,newHead=null,lastSlot=Infinity;const seen=new Set(),indexed=[];
  for(let page=0;page<maxPages&&!found;page++){
   const options={limit:pageSize,commitment:'finalized',minContextSlot:watermark,...(before?{before}:{})};const rows=await rpc('getSignaturesForAddress',[anchor.address,options]);check(Array.isArray(rows)&&rows.length<=pageSize,'Malformed history page');if(!rows.length)break;
   for(const r of rows){check(signature(r.signature)&&safe(r.slot)&&r.slot<=lastSlot&&r.confirmationStatus==='finalized'&&!seen.has(r.signature),'Invalid/non-progressing history');seen.add(r.signature);lastSlot=r.slot;
    if(r.signature===anchor.signature){check(r.slot===anchor.slot,'Anchor slot mismatch');anchorRows.push({signature:r.signature,slot:r.slot,err:r.err??null});found=true;break}
    if(r.slot>watermark)continue;indexed.push({signature:r.signature,slot:r.slot});newHead??={address:anchor.address,signature:r.signature,slot:r.slot};
    const old=candidates.get(r.signature);if(old){check(old.slot===r.slot&&errJSON(old.err)===errJSON(r.err),'Conflicting signature metadata');old.addresses.push(anchor.address)}else candidates.set(r.signature,{signature:r.signature,slot:r.slot,err:r.err??null,addresses:[anchor.address]});check(candidates.size<=maxReceipts,'Receipt budget exceeded');
   }
   before=rows.at(-1).signature;
  }
  check(found,'History anchor missing: no cursor advance');nextAnchors.push(newHead??{...anchor});indexRows.push({anchor,indexed});
 }
 const observedAnchorMetadata=new Map();
 for(const a of anchorRows){
  const receipt=candidates.get(a.signature),prior=observedAnchorMetadata.get(a.signature);
  check((!receipt||receipt.slot===a.slot&&errJSON(receipt.err)===errJSON(a.err))&&(!prior||prior.slot===a.slot&&errJSON(prior.err)===errJSON(a.err)),'Conflicting indexed anchor metadata');
  observedAnchorMetadata.set(a.signature,a);
 }
 // Cache exact block-order indexes once per slot. Bound aggregate block
 // work separately from selected receipt count: even a single candidate
 // per block must not cause an unbounded block-membership search.
 const blocks=new Map(),receipts=[];let blockEntries=0;
 const blockAt=async slot=>{
  let block=blocks.get(slot);if(block)return block;
  const r=await rpc('getBlock',[slot,{commitment:'finalized',transactionDetails:'signatures',rewards:false,maxSupportedTransactionVersion:0}]);
  check(Array.isArray(r?.signatures)&&safe(r.blockTime)&&safe(r.blockTime*1000),'Missing finalized block order/time');
  blockEntries+=r.signatures.length;check(blockEntries<=1000000,'Finalized block membership budget exceeded');
  const orders=new Map();for(const [i,id] of r.signatures.entries()){check(signature(id)&&!orders.has(id),'Malformed or duplicate finalized block signature');orders.set(id,i)}
  block={time:r.blockTime,orders};blocks.set(slot,block);return block;
 };
 for(const row of candidates.values()){
  const tx=await rpc('getTransaction',[row.signature,{encoding:'jsonParsed',commitment:'finalized',maxSupportedTransactionVersion:0}]);check(tx?.meta&&tx.slot===row.slot&&tx.transaction?.signatures?.[0]===row.signature&&errJSON(tx.meta.err)===errJSON(row.err),'Incomplete or conflicting finalized transaction');
  const keys=tx.transaction.message?.accountKeys?.map(k=>typeof k==='string'?k:k.pubkey);check(Array.isArray(keys)&&keys.every(pubkey)&&new Set(keys).size===keys.length&&row.addresses.every(a=>keys.includes(a)),'Invalid transaction keys or missing scan address');
  const block=await blockAt(row.slot),order=block.orders.get(row.signature);check(safe(order)&&tx.blockTime===block.time,'Block membership/time mismatch');const signed=requireSignedMessages?verifyParsedSignedMessage(tx):null;
  receipts.push({...row,order,time:block.time*1000,tx,status:row.err?'failed':'unclassified',...(signed?{signedMessageDigest:signed.messageDigest}: {})});
 }
 // getSignaturesForAddress pages are newest-first. A same-slot
 // reversal can otherwise choose an earlier proposed head and hide/replay
 // work at restart. Also prove the exact anchor's block position if the
 // same slot contains newer observations (including new-account creation).
 for(const {anchor,indexed} of indexRows){
  for(let i=0;i<indexed.length;i++){
   const newer=indexed[i],older=indexed[i+1]??anchor;
   check(newer.slot>=older.slot,'Index row predates its anchor');
   if(newer.slot!==older.slot)continue;
   const block=blocks.get(newer.slot),a=block?.orders.get(newer.signature),b=block?.orders.get(older.signature);
   check(safe(a)&&safe(b)&&a>b,'Finalized same-slot index/anchor order mismatch');
  }
 }
 receipts.sort((a,b)=>a.slot-b.slot||a.order-b.order);return {network:'devnet',watermark,receipts,candidateAnchors:nextAnchors,status:'observed-not-reconciled',cursorCommitted:false,transactionsSent:0};
}
