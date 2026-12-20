import test from 'node:test';
import assert from 'node:assert/strict';
import {auditDropPacket} from './drop-receipt-evidence.mjs';
const TOKEN='TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA',ATA='ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL',SYSTEM='11111111111111111111111111111111',CB='ComputeBudget111111111111111111111111111111';
const ix=(programId,type,info)=>({programId,parsed:{type,info}});
function fixture(){
 const scope={payer:'payer',treasury:'treasury',source:'source',mint:'mint',recipients:[{wallet:'wallet1',destination:'dest1'},{wallet:'wallet2',destination:'dest2'}]};
 const names=['payer','treasury','source','mint','wallet1','wallet2','dest1','dest2',TOKEN,ATA,SYSTEM,CB];
 const row=(name,owner,n)=>({accountIndex:names.indexOf(name),owner,mint:'mint',programId:TOKEN,uiTokenAmount:{amount:String(n),decimals:6}});
 const create=(dest,wallet)=>ix(ATA,'createIdempotent',{account:dest,wallet,mint:'mint',source:'payer',tokenProgram:TOKEN,systemProgram:SYSTEM});
 const transfer=dest=>ix(TOKEN,'transferChecked',{source:'source',destination:dest,authority:'treasury',mint:'mint',tokenAmount:{amount:'10000000',decimals:6}});
 const receipt={slot:100,blockTime:100,transaction:{message:{accountKeys:names.map(pubkey=>({pubkey,signer:['payer','treasury'].includes(pubkey),writable:['payer','source','dest1','dest2'].includes(pubkey)})),
 instructions:[{programId:CB,accounts:[],data:'K1FDJ7'},create('dest1','wallet1'),transfer('dest1'),create('dest2','wallet2'),transfer('dest2')]}},
 meta:{err:null,fee:10000,preBalances:[2000000,1000,754475,500,0,0,0,754475,1,1,1,1],postBalances:[1235525,1000,754475,500,0,0,754475,754475,1,1,1,1],
 preTokenBalances:[row('source','treasury',90000000),row('dest2','wallet2',20000000)],postTokenBalances:[row('source','treasury',70000000),row('dest1','wallet1',10000000),row('dest2','wallet2',30000000)],
 innerInstructions:[{index:1,instructions:[ix(TOKEN,'getAccountDataSize',{mint:'mint'}),ix(SYSTEM,'createAccount',{newAccount:'dest1',owner:TOKEN,source:'payer',space:165,lamports:754475}),ix(TOKEN,'initializeImmutableOwner',{account:'dest1'}),ix(TOKEN,'initializeAccount3',{account:'dest1',mint:'mint',owner:'wallet1'})]}]}};
 return {network:'devnet',scope,receipt};
}
test('two destinations, one new account and one existing account; full SOL and token conservation',()=>{
 const r=auditDropPacket(fixture());assert.equal(r.recipientCount,2);assert.equal(r.newAccounts,1);assert.equal(r.rentLamports,'754475');assert.equal(r.feeLamports,'10000');assert.equal(r.deliveryCostLamports,'764475');assert.equal(r.tokenDebitRaw,'20000000');assert.equal(r.historyComplete,false);assert.equal(r.transactionsSent,0);assert.equal(r.spendableTokenAmount,'0');
});
test('reject tampered costs, signer, native/token deltas, duplicate/unknown recipient and non-delivery instructions',()=>{
 for(const edit of [
  x=>x.network='mainnet',x=>x.receipt.meta.err={failed:true},
  x=>x.scope.recipients[1].wallet='wallet1',
  x=>x.receipt.meta.fee=9999,x=>x.receipt.meta.postBalances[0]++,
  x=>x.receipt.meta.postBalances[1]++,x=>x.receipt.meta.postBalances[6]++,
  x=>x.receipt.meta.preBalances[0]=Number.MAX_SAFE_INTEGER+1,
  x=>x.receipt.transaction.message.accountKeys[1].signer=false,
  x=>x.receipt.transaction.message.accountKeys[4].signer=true,
  x=>x.receipt.transaction.message.accountKeys[3].writable=true,
  x=>x.receipt.meta.postTokenBalances[0].uiTokenAmount.amount='70000001',
  x=>x.receipt.meta.postTokenBalances[1].owner='wallet2',
  x=>x.receipt.meta.postTokenBalances[1].uiTokenAmount.amount='10000001',
  x=>x.receipt.meta.preTokenBalances.push(structuredClone(x.receipt.meta.preTokenBalances[0])),
  x=>x.receipt.meta.innerInstructions[0].instructions[1].parsed.info.lamports++,
  x=>x.receipt.meta.innerInstructions[0].instructions[1].parsed.info.source='treasury',
  x=>x.receipt.meta.innerInstructions[0].instructions[3].parsed.info.owner='wallet2',
  x=>x.receipt.meta.innerInstructions[0].index=2,
  x=>x.receipt.meta.innerInstructions.push(structuredClone(x.receipt.meta.innerInstructions[0])),
  x=>x.receipt.transaction.message.instructions.pop(),
  x=>x.receipt.transaction.message.instructions.push(structuredClone(x.receipt.transaction.message.instructions[2])),
  x=>x.receipt.transaction.message.instructions[4].parsed.info.tokenAmount.amount='20000000',
  x=>x.receipt.transaction.message.instructions[4].programId=SYSTEM
 ]){const f=fixture();edit(f);assert.throws(()=>auditDropPacket(f))}
});
