import test from 'node:test';
import assert from 'node:assert/strict';
import {GENESIS,MANIFEST,exportKnownReceipts} from './export-known-devnet-receipts.mjs';
function fixture(fault){
 const calls=[];
 const call=async(method,params)=>{
  calls.push(method);
  let result;
  if(method==='getGenesisHash')result=fault==='network'?'wrong':GENESIS;
  if(method==='getSignatureStatuses')result={value:MANIFEST.map((r,i)=>({slot:r.slot??100+i,err:null,confirmationStatus:fault==='status'&&i===0?'confirmed':'finalized'}))};
  if(method==='getTransaction'){
   const i=MANIFEST.findIndex(r=>r.signature===params[0]),r=MANIFEST[i];
   result={slot:r.slot??100+i,blockTime:r.blockTime,transaction:{signatures:[fault==='signature'?'wrong':r.signature]},meta:{err:null}};
   if(fault==='missing')result=null;
  }
  return JSON.stringify({jsonrpc:'2.0',id:calls.length,result}).replace('"err":null','"err":null,"large":18446744073709551615');
 };
 return {call,calls};
}
test('fixed manifest is 15 analytics, one funding and nine signer receipts; retains raw JSON',async()=>{
 assert.equal(MANIFEST.length,25);assert.equal(new Set(MANIFEST.map(x=>x.signature)).size,25);
 const {call,calls}=fixture();const out=await exportKnownReceipts(call);
 assert.equal(out.receipts.length,25);assert.equal(out.transactionsSent,0);
 assert.ok(out.receipts.every(x=>x.raw.includes('18446744073709551615')));
 assert.deepEqual([...new Set(calls)],['getGenesisHash','getSignatureStatuses','getTransaction']);
});
test('wrong network fails before reading signatures',async()=>{const {call,calls}=fixture('network');await assert.rejects(exportKnownReceipts(call));assert.deepEqual(calls,['getGenesisHash']);});
for(const fault of ['status','signature','missing'])test('fails closed: '+fault,async()=>{await assert.rejects(exportKnownReceipts(fixture(fault).call));});
