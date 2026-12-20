// Bounded, cursor-paginated read-only history. A successful window means the
// provider returned the anchor or end-of-history, not independent archival proof.
import bs58 from 'bs58';
const check=(x,m)=>{if(!x)throw Error(m)},nat=x=>Number.isSafeInteger(x)&&x>=0;
const sig=x=>typeof x==='string'&&/^[1-9A-HJ-NP-Za-km-z]{64,88}$/.test(x)&&bs58.decode(x).length===64;
export const MAX_HISTORY_ROWS=200;
export async function readFinalizedHistory(conn,address,{anchor=null,maxSlot=Number.MAX_SAFE_INTEGER,pageSize=40,maxPages=5}={}){
 check(Number.isInteger(pageSize)&&pageSize>=1&&pageSize<=100&&Number.isInteger(maxPages)&&maxPages>=1&&pageSize*maxPages<=MAX_HISTORY_ROWS&&nat(maxSlot),'invalid history bounds');
 check(anchor===null||(sig(anchor.signature)&&nat(anchor.slot)&&anchor.slot<=maxSlot),'invalid history anchor');
 let cursor,head=null,previous=null,covered=false,exhausted=false,pages=0;
 const rows=[],seen=new Set();
 for(let i=0;i<maxPages;i++){
  const page=await conn.getSignaturesForAddress(address,{limit:pageSize,...(cursor?{before:cursor}:{})},'finalized');pages++;
  check(Array.isArray(page)&&page.length<=pageSize,'invalid history page');
  for(const row of page){
   check(sig(row?.signature)&&nat(row.slot)&&row.slot<=maxSlot&&row.confirmationStatus==='finalized'&&Object.hasOwn(row,'err')&&!seen.has(row.signature)&&(!previous||row.slot<previous.slot),'invalid or ambiguous history ordering');
   seen.add(row.signature);previous=row;if(!head)head=row;
   rows.push(row);
   if(anchor&&row.signature===anchor.signature){check(row.slot===anchor.slot,'history anchor slot mismatch');covered=true;break}
   if(anchor&&row.slot<=anchor.slot)throw Error('history anchor missing');
  }
  if(covered)break;
  if(page.length<pageSize){exhausted=true;break}
  cursor=page.at(-1).signature;
 }
 check(anchor?covered:exhausted,'history window incomplete; no eligibility or credit');
 await verifyHistoryHead(conn,address,head);
 return {rows,head,pages,anchorCovered:covered,providerHistoryExhausted:exhausted,independentProviderVerified:false};
}
export async function verifyHistoryHead(conn,address,head){
 const rows=await conn.getSignaturesForAddress(address,{limit:1},'finalized');
 check(Array.isArray(rows)&&rows.length<=1,'invalid history head');
 if(head===null)check(rows.length===0,'history changed during review');
 else{const x=rows[0];check(x?.signature===head.signature&&x.slot===head.slot&&x.blockTime===head.blockTime&&x.confirmationStatus==='finalized'&&JSON.stringify(x.err)===JSON.stringify(head.err),'history changed during review')}
}
