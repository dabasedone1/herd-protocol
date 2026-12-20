import test from 'node:test';import assert from 'node:assert/strict';
import {auditBuybackDropPair} from './buyback-delivery-evidence.mjs';
const TOKEN='TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA',DBC='dbcij3LWUppWqq96dh6gJWwBifmcGfLSB5D4DuSMaqN',AUTH='FhVo3mqL8PW5pH5U2CN4XE33DokiyZnUwuGpH2hmHLuM',SOL='So11111111111111111111111111111111111111112';
const scope={mint:'mint',pool:'pool',treasury:'treasury',payer:'payer',source:'source',recipient:'recipient',destination:'destination',baseVault:'base',quoteVault:'quote',wrapped:'wrapped'};
const names=['payer','treasury','source','recipient','destination','base','quote','wrapped','mint','pool',AUTH,SOL];
const keys=names.map(pubkey=>({pubkey,signer:['payer','treasury'].includes(pubkey)}));
const row=(k,owner,mint,n,decimals=6)=>({accountIndex:names.indexOf(k),owner,mint,programId:TOKEN,uiTokenAmount:{amount:String(n),decimals}});
const tr=(source,destination,authority,mint,n,decimals=6)=>({programId:TOKEN,parsed:{type:'transferChecked',info:{source,destination,authority,mint,tokenAmount:{amount:String(n),decimals}}}});
function tx(slot,pre,post,instructions,innerInstructions=[]){return {slot,blockTime:slot,transaction:{message:{accountKeys:structuredClone(keys),instructions}},meta:{err:null,preTokenBalances:pre,postTokenBalances:post,innerInstructions}}}
function fixture(){
 const before=200000000000n,out=90000000000n,drop=10000000n;
 const buy=tx(1,[row('source','treasury','mint',before),row('base',AUTH,'mint',400000000000n),row('quote',AUTH,SOL,1000000,9)],[row('source','treasury','mint',before+out),row('base',AUTH,'mint',400000000000n-out),row('quote',AUTH,SOL,1100000,9)],[{programId:DBC,accounts:[AUTH,'config','pool','wrapped','source','base','quote','mint',SOL,'treasury',TOKEN,TOKEN,DBC,'event',DBC],data:'TGq5We4UqkudxFiPDRTMqFAAtcTZQLWBVh'}],[{index:0,instructions:[tr('wrapped','quote','treasury',SOL,100000,9),tr('base','source',AUTH,'mint',out)]}]);
 const delivery=tx(2,[row('source','treasury','mint',before+out)],[row('source','treasury','mint',before+out-drop),row('destination','recipient','mint',drop)],[tr('source','destination','treasury','mint',drop)]);
 return {network:'devnet',scope:structuredClone(scope),buy,drop:delivery};
}
test('paired synthetic buyback inventory and exact recipient credits reconcile with no spendable balance',()=>{const x=fixture(),r=auditBuybackDropPair(x);assert.equal(r.buybackInputLamports,'100000');assert.equal(r.buybackTokenCredit,'90000000000');assert.equal(r.recipientTokenCredit,'10000000');assert.equal(r.observedRemainingAccountTokens,'289990000000');assert.equal(r.historyComplete,false);assert.equal(r.spendableTokenAmount,'0');assert.equal(r.transactionsSent,0)});
test('reject altered scope, direction, amount, token owner, vault delta, selector, minimum output, delivery and chronology',()=>{
 for(const edit of [x=>x.network='mainnet',x=>x.scope.pool='wrong',x=>x.buy.meta.innerInstructions[0].instructions.reverse(),x=>x.buy.meta.innerInstructions[0].instructions[1].parsed.info.tokenAmount.amount='80000000000',x=>x.buy.meta.postTokenBalances[1].uiTokenAmount.amount='1',x=>x.buy.transaction.message.instructions[0].data='1111111111111111111111111',x=>x.buy.transaction.message.instructions[0].data='TGq5We4UqkudxFiPDRTMqG3mMXQhqTDqw5',x=>x.drop.meta.postTokenBalances[1].owner='wrong',x=>x.drop.meta.preTokenBalances[0].uiTokenAmount.amount='1',x=>x.drop.transaction.message.instructions.push(structuredClone(x.drop.transaction.message.instructions[0])),x=>x.drop.meta.err={failed:true},x=>x.drop.slot=1,x=>x.drop.transaction.message.accountKeys[1].signer=false]){const x=fixture();edit(x);assert.throws(()=>auditBuybackDropPair(x))}
});
