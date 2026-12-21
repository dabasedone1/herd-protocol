import test from 'node:test';
import assert from 'node:assert/strict';
import {TESTNET} from '../analytics.mjs';
import {RECOVERY_INCIDENTS,inspectRecoveryReceiptShape,reviewRecoveryEvidence} from './review-recovery-evidence.mjs';
import {recordRuntimeIncident} from './validate-runtime-incident.mjs';
const SYSTEM='11111111111111111111111111111111',EXECUTION='FdAch9AJ35ZkJ1EWRJxiwT5rJ6BpXSV6gp1HFLMeCneQ';
const PAYER='GeEZ6MSk4dmbEVPohnUH5j6mgcaWe7iMzZGVdnf52wie',CONFIG='APLvVFtamP6MBK3fkL7v5x56L81u3YvqNPJFpZVwGk9q',EVENT='8Ks12pbrD6PXxfty1hVQiE9sc289zgU1zHkvXhrSdriF',DBC='dbcij3LWUppWqq96dh6gJWwBifmcGfLSB5D4DuSMaqN';
const accounts=(xs,n,w)=>xs.map((pubkey,i)=>({pubkey,signer:i<n,writable:i<w,source:'transaction'}));
// Synthetic receipt metadata with public identifiers from the deployed source;
// these are not genuine incident receipts and do not include valid signatures.
const custody=()=>({slot:100,blockTime:100,version:'legacy',transaction:{signatures:[RECOVERY_INCIDENTS.custody],message:{accountKeys:accounts([EXECUTION,TESTNET.treasury,SYSTEM],1,2),recentBlockhash:SYSTEM,instructions:[{programId:SYSTEM,program:'system',parsed:{type:'transfer',info:{source:EXECUTION,destination:TESTNET.treasury,lamports:1000}}}]}},meta:{err:null,fee:5000,preBalances:[10000,3000,1],postBalances:[4000,4000,1],preTokenBalances:[],postTokenBalances:[],innerInstructions:[]}});
const config=()=>({slot:535274882,blockTime:1797801584,version:'legacy',transaction:{signatures:[RECOVERY_INCIDENTS.config,'Qs6GfHxgDrVnddMEJovFvQquhHHwLaYzt2iUYdDNPLBzSQqSNqwBrg8kVWzqPYxmYikoFYgbpnvcRCFtCX81Mu2'],message:{accountKeys:accounts([PAYER,CONFIG,SYSTEM,EVENT,DBC,EXECUTION,TESTNET.treasury,TESTNET.quote],2,2),recentBlockhash:SYSTEM,instructions:[{programId:DBC,accounts:[CONFIG,EXECUTION,TESTNET.treasury,TESTNET.quote,PAYER,SYSTEM,EVENT,DBC],data:'oYxr8HMYPYF8ADMRtP3adjmSAEDs2DXQTbuUdSUZkbnABMeVLeyLJSwLiimgVUAWKCR5GYdiPCsUBitH3CtdMcRfspwt82y9D3CHhpLDNcogCLeP9bZq1Q7ESn7v6WUJJHJfKuTjSHBNoRXDCGeE4w6vUmdCTHpLomsoyW26SBynwfFkx5VvJfaW5abkTjAgrT4uaukeq6P26bxzUpt4RctNfCBhavz2GpJh59z4wrNQDHqigaCk9M1jD1ekbLggDo1cfWSTsVqTm6ybSQ3oxqDbSisjXMvpHWmjh2WJKJRDCuyZbJkxQ7'}]}},meta:{err:null,fee:10000,preBalances:[5000000,0,1,1,1,1,999999,1],postBalances:[1961800,3028200,1,1,1,1,999999,1],preTokenBalances:[],postTokenBalances:[],innerInstructions:[{index:0,instructions:[{programId:SYSTEM,parsed:{type:'createAccount',info:{source:PAYER,newAccount:CONFIG,owner:DBC,lamports:3028200,space:1048}}},{programId:DBC,accounts:[EVENT],data:'1'},{programId:DBC,accounts:[EVENT],data:'2'}]}]}});
test('two externally described incident shapes reconcile native deltas without admitting revenue',()=>{
 const c=inspectRecoveryReceiptShape(RECOVERY_INCIDENTS.custody,custody()),s=inspectRecoveryReceiptShape(RECOVERY_INCIDENTS.config,config());
 const first=custody();first.transaction.signatures=[RECOVERY_INCIDENTS.firstCustody];assert.equal(inspectRecoveryReceiptShape(RECOVERY_INCIDENTS.firstCustody,first).observedTreasuryDeltaLamports,'1000');
 assert.equal(c.observedTreasuryDeltaLamports,'1000');assert.equal(s.observedTreasuryDeltaLamports,'0');assert.equal(s.observedExternalRentLamports,'3028200');
 for(const r of [c,s]){assert.equal(r.observedTradingRevenueLamports,'0');assert.equal(r.spendableLamports,'0');assert.equal(r.classificationAuthorized,false);assert.equal(r.restartAuthorized,false)}
});
test('scope, fees, extra instructions, account flags, token movements and changed config bytes fail closed',()=>{
 for(const f of [custody,config]){
  for(const mutate of [x=>x.meta.err={},x=>x.meta.fee++,x=>x.meta.postBalances[0]++,x=>x.meta.preTokenBalances.push({}),x=>x.transaction.message.accountKeys[0].signer=false,x=>x.transaction.message.instructions.push({}),x=>x.meta.loadedAddresses={writable:[PAYER],readonly:[]}]){const x=f();mutate(x);assert.throws(()=>inspectRecoveryReceiptShape(x.transaction.signatures[0],x))}
 }
 for(const mutate of [x=>x.slot++,x=>x.transaction.signatures[1]=RECOVERY_INCIDENTS.custody,x=>x.transaction.message.instructions[0].data+='1',x=>x.transaction.message.accountKeys[6].writable=true,x=>x.meta.postBalances[6]++,x=>x.meta.innerInstructions[0].instructions[0].parsed.info.space++,x=>x.meta.innerInstructions[0].instructions[1].accounts.push(TESTNET.treasury)]){const x=config();mutate(x);assert.throws(()=>inspectRecoveryReceiptShape(RECOVERY_INCIDENTS.config,x))}
 const x=custody();x.transaction.signatures[0]=RECOVERY_INCIDENTS.config;assert.throws(()=>inspectRecoveryReceiptShape(RECOVERY_INCIDENTS.custody,x));
});
async function capture(tx,{missing=false}={}){
 const signature=tx.transaction.signatures[0];
 return recordRuntimeIncident({signature,clock:()=>tx.blockTime*1000+1000,call:async(method)=>{
  if(method==='getGenesisHash')return TESTNET.genesis;
  if(method==='getSlot')return tx.slot+1;
  if(method==='getTransaction')return tx;
  if(method==='getBlock')return {blockTime:tx.blockTime,signatures:[signature]};
  if(method==='getSignaturesForAddress')return missing?[]:[{signature,slot:tx.slot,confirmationStatus:'finalized',err:null}];
  throw Error('Unexpected test request');
 }});
}
test('missing evidence blocks; synthetic exact metadata cannot pass detached signature verification',async()=>{
 const missing=await reviewRecoveryEvidence();assert.equal(missing.status,'blocked-missing-incident-evidence');assert.equal(missing.missing.length,3);assert.equal(missing.restartAuthorized,false);
 for(const fn of [custody,()=>{const x=custody();x.transaction.signatures=[RECOVERY_INCIDENTS.firstCustody];return x},config]){
  const b=await capture(fn());await assert.rejects(reviewRecoveryEvidence([b]),/signed message not verified/);
  const absent=await capture(fn(),{missing:true});await assert.rejects(reviewRecoveryEvidence([absent]),/index or execution evidence incomplete/);
  const changed=structuredClone(b);changed.summary.signedMessageVerified=true;await assert.rejects(reviewRecoveryEvidence([changed]),/digest mismatch/);
 }
 await assert.rejects(reviewRecoveryEvidence([{signature:'unknown'}]),/Unexpected or duplicated/);
});
