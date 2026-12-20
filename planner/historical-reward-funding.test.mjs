import {test} from 'node:test';
import assert from 'node:assert/strict';
import {inspectSelfPaidReward,reviewHistoricalFunding} from './historical-reward-funding.mjs';
const S={network:'devnet',mode:'read-only',treasury:'A'.repeat(32),holders:['B'.repeat(32),'C'.repeat(32)]},SYS='11111111111111111111111111111111';
const reward=()=>{
 const names=[S.treasury,...S.holders,SYS],signature='D'.repeat(64);
 return {signature,status:'unclassified',slot:20,tx:{slot:20,blockTime:20,transaction:{signatures:[signature],message:{accountKeys:names.map(pubkey=>({pubkey,signer:pubkey===S.treasury,writable:pubkey!==SYS})),instructions:S.holders.map((destination,i)=>({programId:SYS,parsed:{type:'transfer',info:{source:S.treasury,destination,lamports:i===0?2000000:2200000}}}))}},meta:{err:null,fee:6400,preBalances:[10000000,1000000,1000000,1],postBalances:[5793600,3000000,3200000,1],innerInstructions:[],preTokenBalances:[],postTokenBalances:[]}}};
};
test('self-paid reward receipt reconciles all transfers and network fee separately',()=>{
 const r=inspectSelfPaidReward(reward(),S);assert.equal(r.paidLamports,'4200000');assert.equal(r.transactionFeeLamports,'6400');assert.equal(r.payments.length,2);assert.equal(r.transactionsSent,0);
 for(const mutate of [r=>r.tx.meta.postBalances[0]--,r=>r.tx.meta.postBalances[3]++,r=>r.tx.meta.postBalances[1]--,r=>r.tx.meta.innerInstructions.push({index:0,instructions:[]}),r=>r.tx.transaction.message.instructions[1].parsed.info.destination=S.holders[0],r=>r.tx.transaction.message.instructions[1].parsed.info.destination='E'.repeat(32),r=>r.tx.transaction.message.accountKeys[1].signer=true,r=>r.tx.meta.postTokenBalances.push({})]){const r=reward();mutate(r);assert.throws(()=>inspectSelfPaidReward(r,S))}
});
const claim=(letter,slot,n)=>({signature:letter.repeat(64),kind:'self-paid-claim',slot,time:slot*1000,observedFeeLamports:String(n),transactionFeeLamports:'6400',observedNetTreasuryIncreaseLamports:String(n-6400),spendableLamports:'0',transactionsSent:0});
const pay=(letter,slot,n)=>({signature:letter.repeat(64),kind:'self-paid-reward',slot,time:slot*1000,paidLamports:String(n),transactionFeeLamports:'6400',spendableLamports:'0',transactionsSent:0});
const observations=[claim('F',10,7920000),pay('G',11,4200000),claim('H',12,527999),claim('J',13,19380932),pay('K',14,10557766)];
const review=obs=>reviewHistoricalFunding({network:'devnet',mode:'read-only',observations:obs});
test('aggregate historical claim allocation between two payouts matches exact amount (not per-receipt rounding)',()=>{
 const r=review(observations);assert.equal(r.grossClaimLamports,'27828931');assert.equal(r.paidLamports,'14757766');assert.equal(r.rounds[1].historicalRewardAllocationLamports,'10557766');assert.equal(r.residualReserveAfterOnlyClaimAndRewardFeesLamports,'389651');assert.equal(r.fundingProvenanceVerified,false);assert.equal(r.spendableLamports,'0');
});
test('missing, replayed, overpaid, underpaid, regressed or inconsistent evidence never passes funding review',()=>{
 for(const obs of [observations.slice(0,-1),observations.slice(1),[...observations,observations[4]],[...observations.slice(0,-1),{...observations[4],paidLamports:'10557765'}],[...observations.slice(0,-1),{...observations[4],paidLamports:'10557767'}],[...observations.slice(0,-1),{...observations[4],time:1}],[{...observations[0],observedNetTreasuryIncreaseLamports:'1'},...observations.slice(1)]])assert.throws(()=>review(obs));
});
