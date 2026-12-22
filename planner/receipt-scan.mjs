// Read-only devnet RPC collection. No signer, fee claim, sends or custody.
import {TESTNET} from '../analytics.mjs';
const check=(ok,m)=>{if(!ok)throw Error(m)};
const safe=n=>Number.isSafeInteger(n)&&n>=0;
const base58=x=>typeof x==='string'&&/^[1-9A-HJ-NP-Za-km-z]+$/.test(x);
const pubkey=x=>base58(x)&&x.length>=32&&x.length<=44;
const signature=x=>base58(x)&&x.length>=64&&x.length<=88;
const methods=new Set(['getGenesisHash','getSlot','getSignaturesForAddress','getTransaction','getBlock']);
const errJSON=e=>JSON.stringify(e??null);
export async function collectFinalized({call,network,anchors,pageSize=100,maxPages=10,maxReceipts=500,throughSlot}){
 check(network==='devnet','Devnet only');check(typeof call==='function','Read RPC required');check(Array.isArray(anchors)&&anchors.length>0&&anchors.length<=32,'Explicit address anchors required');
 check([pageSize,maxPages,maxReceipts].every(n=>Number.isSafeInteger(n)&&n>0)&&pageSize<=1000&&maxPages<=100&&maxReceipts<=5000,'Scan limits invalid');
 const addressSet=new Set();for(const a of anchors){check(pubkey(a.address)&&signature(a.signature)&&safe(a.slot)&&!addressSet.has(a.address),'Invalid or duplicate anchor');addressSet.add(a.address)}
 const rpc=(method,params)=>{check(methods.has(method),'Read methods only');return call(method,params)};
 check(await rpc('getGenesisHash',[])===TESTNET.genesis,'Devnet genesis mismatch');const finalized=await rpc('getSlot',[{commitment:'finalized'}]);check(safe(finalized),'Missing finalized watermark');
 // A snapshot may precede the scan: pin the ending slot, still require a
 // finalized node at or beyond it, and defer all newer history.
 check(throughSlot===undefined||(safe(throughSlot)&&throughSlot<=finalized),'Snapshot slot not finalized');
 const watermark=throughSlot??finalized;
 const candidates=new Map(),nextAnchors=[],anchorRows=[];
 for(const anchor of anchors){check(anchor.slot<=watermark,'Anchor ahead of finalized watermark');let before,found=false,newHead=null,lastSlot=Infinity;const seen=new Set();
  for(let page=0;page<maxPages&&!found;page++){
   const options={limit:pageSize,commitment:'finalized',minContextSlot:watermark,...(before?{before}:{})};const rows=await rpc('getSignaturesForAddress',[anchor.address,options]);check(Array.isArray(rows)&&rows.length<=pageSize,'Malformed history page');if(!rows.length)break;
   for(const r of rows){check(signature(r.signature)&&safe(r.slot)&&r.slot<=lastSlot&&r.confirmationStatus==='finalized'&&!seen.has(r.signature),'Invalid/non-progressing history');seen.add(r.signature);lastSlot=r.slot;
    if(r.signature===anchor.signature){check(r.slot===anchor.slot,'Anchor slot mismatch');anchorRows.push({signature:r.signature,slot:r.slot,err:r.err??null});found=true;break}
    if(r.slot>watermark)continue;newHead??={address:anchor.address,signature:r.signature,slot:r.slot};
    const old=candidates.get(r.signature);if(old){check(old.slot===r.slot&&errJSON(old.err)===errJSON(r.err),'Conflicting signature metadata');old.addresses.push(anchor.address)}else candidates.set(r.signature,{signature:r.signature,slot:r.slot,err:r.err??null,addresses:[anchor.address]});check(candidates.size<=maxReceipts,'Receipt budget exceeded');
   }
   before=rows.at(-1).signature;
  }
  check(found,'History anchor missing: no cursor advance');nextAnchors.push(newHead??{...anchor});
 }
 for(const a of anchorRows){
  const receipt=candidates.get(a.signature);
  check(!receipt||receipt.slot===a.slot&&errJSON(receipt.err)===errJSON(a.err),'Conflicting indexed anchor metadata');
 }
 const blocks=new Map(),receipts=[];
 for(const row of candidates.values()){
  const tx=await rpc('getTransaction',[row.signature,{encoding:'jsonParsed',commitment:'finalized',maxSupportedTransactionVersion:0}]);check(tx?.meta&&tx.slot===row.slot&&tx.transaction?.signatures?.[0]===row.signature&&errJSON(tx.meta.err)===errJSON(row.err),'Incomplete or conflicting finalized transaction');
  const keys=tx.transaction.message?.accountKeys?.map(k=>typeof k==='string'?k:k.pubkey);check(Array.isArray(keys)&&row.addresses.every(a=>keys.includes(a)),'Transaction missing scan address');
  let block=blocks.get(row.slot);if(!block){block=await rpc('getBlock',[row.slot,{commitment:'finalized',transactionDetails:'signatures',rewards:false,maxSupportedTransactionVersion:0}]);check(Array.isArray(block?.signatures)&&new Set(block.signatures).size===block.signatures.length&&safe(block.blockTime),'Missing finalized block order/time');blocks.set(row.slot,block)}
  const order=block.signatures.indexOf(row.signature);check(order>=0&&tx.blockTime===block.blockTime,'Block membership/time mismatch');receipts.push({...row,order,time:block.blockTime*1000,tx,status:row.err?'failed':'unclassified'});
 }
 receipts.sort((a,b)=>a.slot-b.slot||a.order-b.order);return {network:'devnet',watermark,receipts,candidateAnchors:nextAnchors,status:'observed-not-reconciled',cursorCommitted:false,transactionsSent:0};
}
