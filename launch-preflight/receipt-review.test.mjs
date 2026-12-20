import {test} from 'node:test';
import assert from 'node:assert/strict';
import {Keypair,PublicKey} from '@solana/web3.js';
import {deriveDbcPoolAddress,deriveDbcTokenVaultAddress} from '@meteora-ag/dynamic-bonding-curve-sdk';
import {previewPartnerClaim} from './claim-preview.mjs';
import {reviewClaimAndUnwrap} from './receipt-review.mjs';
function fixture(){
 const addr=()=>Keypair.generate().publicKey;
 const quoteMint=new PublicKey('So11111111111111111111111111111111111111112');
 const expected={execution:addr(),treasury:addr(),config:addr(),mint:addr()};
 expected.pool=deriveDbcPoolAddress(quoteMint,expected.mint,expected.config);
 const config={quoteMint,feeClaimer:expected.execution,creatorTradingFeePercentage:0,quoteTokenFlag:0,poolFees:{baseFee:{cliffFeeNumerator:33000000n,baseFeeMode:0,firstFactor:0,secondFactor:0,thirdFactor:0},dynamicFee:{initialized:0}},collectFeeMode:0,transferFeeBasisPoints:0,tokenType:0,migrationOption:1,migrationFeeOption:6,migratedPoolFeeBps:330,migratedDynamicFee:0,migratedPoolBaseFeeMode:0,migratedCollectFeeMode:0};
 const pool={config:expected.config,baseMint:expected.mint,creator:expected.treasury,isMigrated:0,baseVault:deriveDbcTokenVaultAddress(expected.pool,expected.mint),quoteVault:deriveDbcTokenVaultAddress(expected.pool,quoteMint),partnerBaseFee:0n,partnerQuoteFee:5000n};
 return {expected,config,pool,maxQuoteLamports:'1000'};
}

const ABC='123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';
const b58=b=>{let n=BigInt('0x'+Buffer.from(b).toString('hex')),out='';while(n){out=ABC[Number(n%58n)]+out;n/=58n}for(const i of b){if(i!==0)break;out='1'+out}return out};
async function receipts(){
 const scope=fixture(),p=await previewPartnerClaim(scope),a=p.instruction.accounts.map(x=>x.address),owner=a[9],receiver=a[4],vault=a[6],token=a[10],sol=a[8],rent=2039280,amount=1000;
 const keys=[{pubkey:owner,signer:true,writable:true},...p.instruction.accounts.filter((x,i)=>x.address!==owner&&a.indexOf(x.address)===i).map(x=>({pubkey:x.address,signer:x.signer,writable:x.writable}))];
 const idx=k=>keys.findIndex(x=>x.pubkey===k),pre=keys.map(()=>10000000),post=pre.slice();pre[idx(receiver)]=rent;post[idx(receiver)]=rent+amount;post[idx(vault)]-=amount;post[0]-=5000;
 const balance=(address,mint,holder,n)=>({accountIndex:idx(address),mint,owner:holder,programId:token,uiTokenAmount:{amount:String(n),decimals:mint===sol?9:6}});
 const event=Buffer.alloc(64);Buffer.from('e445a52e51cb9a1d1a5375f05cca70fe','hex').copy(event);
 const base=[balance(a[3],a[7],owner,0),balance(a[5],a[7],a[0],10000)];
 const claim={slot:100,blockTime:100,transaction:{signatures:[b58(Buffer.alloc(64,1))],message:{accountKeys:keys,instructions:[{programId:p.instruction.programId,accounts:a,data:b58(Buffer.from(p.instruction.dataHex,'hex'))}]}},meta:{err:null,fee:5000,preBalances:pre,postBalances:post,preTokenBalances:[...base,balance(receiver,sol,owner,0),balance(vault,sol,a[0],5000)],postTokenBalances:[...base.map(x=>structuredClone(x)),balance(receiver,sol,owner,amount),balance(vault,sol,a[0],4000)],innerInstructions:[{index:0,instructions:[{programId:token,parsed:{type:'transferChecked',info:{source:vault,destination:receiver,authority:a[0],mint:sol,tokenAmount:{amount:String(amount),decimals:9}}}},{programId:p.instruction.programId,accounts:[a[12]],data:b58(event)}]}]}};
 const unwrap={slot:101,blockTime:101,transaction:{signatures:[b58(Buffer.alloc(64,2))],message:{accountKeys:[{pubkey:owner,signer:true,writable:true},{pubkey:receiver,signer:false,writable:true},{pubkey:token,signer:false,writable:false}],instructions:[{programId:token,parsed:{type:'closeAccount',info:{account:receiver,destination:owner,owner}}}]}},meta:{err:null,fee:5000,preBalances:[post[0],rent+amount,1],postBalances:[post[0]+rent+amount-5000,0,1],preTokenBalances:[{...balance(receiver,sol,owner,amount),accountIndex:1}],postTokenBalances:[],innerInstructions:[]}};
 return {claim,unwrap,scope,maxFeeLamports:'10000'};
}
test('claim and unwrap reconcile only quote fees, excluding returned rent and keeping funds nonspendable',async()=>{const r=await reviewClaimAndUnwrap(await receipts());assert.equal(r.quoteFeeLamports,'1000');assert.equal(r.excludedRentLamports,'2039280');assert.equal(r.networkFeesLamports,'10000');assert.equal(r.proposedAllocation.airdropLamports,'454');assert.equal(r.proposedAllocation.rewardLamports,'546');assert.equal(r.spendableNativeLamports,'0');assert.equal(r.rpcFinalityVerified,false)});
test('rejected receipts: unrelated transfer, wrong recipient, wrong amount, extra token fees, excessive network fees, failed receipt, slot mismatch, duplicate signature, preexisting WSOL',async()=>{for(const alter of [x=>x.claim.transaction.message.instructions.push({}),x=>x.unwrap.transaction.message.instructions[0].parsed.info.destination=x.scope.expected.treasury.toBase58(),x=>x.unwrap.meta.postBalances[0]++,x=>x.claim.meta.postTokenBalances[0].uiTokenAmount.amount='1',x=>x.maxFeeLamports='9999',x=>x.claim.meta.err={},x=>x.unwrap.slot=100,x=>x.unwrap.transaction.signatures=x.claim.transaction.signatures,x=>x.claim.meta.preTokenBalances[2].uiTokenAmount.amount='1',x=>x.claim.meta.innerInstructions[0].instructions[0].parsed.info.tokenAmount.amount='999']){const x=await receipts();alter(x);await assert.rejects(reviewClaimAndUnwrap(x))}});
import {recordOfflineReceiptPair} from './receipt-journal.mjs';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
test('durable journal deduplicates identical receipts after reopen, rejects conflicting replay and cross-claim unwrap reuse',async()=>{
 const directory=await mkdtemp(join(tmpdir(),'herd-receipts-'));try{
  const input=await receipts();let r=await recordOfflineReceiptPair({directory,input});assert.equal(r.journalStatus,'offline-evidence-recorded');assert.equal(r.newSpendableLamports,'0');
  r=await recordOfflineReceiptPair({directory,input});assert.equal(r.journalStatus,'already-recorded');
  const conflicting=await receipts();conflicting.claim.transaction.signatures=input.claim.transaction.signatures;
  await assert.rejects(recordOfflineReceiptPair({directory,input:conflicting}),/Conflicting claim evidence/);
  const other=await receipts();other.claim.transaction.signatures=[b58(Buffer.alloc(64,3))];
  await assert.rejects(recordOfflineReceiptPair({directory,input:other}),/UNIQUE constraint failed/);
 }finally{await rm(directory,{recursive:true,force:true})}
});
import {reviewReceiptViaRpc} from './receipt-rpc-review.mjs';
test('bounded finalized RPC receipt and uninterrupted address history; never authorizes spending',async()=>{
 const x=await receipts(),signatures=[x.claim.transaction.signatures[0],x.unwrap.transaction.signatures[0]],calls=[];
 const history=[{signature:signatures[1],slot:101,err:null,confirmationStatus:'finalized'},{signature:signatures[0],slot:100,err:null,confirmationStatus:'finalized'}];
 const makeRpc=(mutate=()=>{})=>async(url,init)=>{
  const q=JSON.parse(init.body);calls.push(q.method);
  const result=q.method==='getGenesisHash'?'5eykt4UsFv8P8NJdTREpY1vzqKqZKvdpKuc147dw2N9d':q.method==='getSignatureStatuses'?{value:history.slice().reverse()}:q.method==='getTransaction'?(q.params[0]===signatures[0]?x.claim:x.unwrap):history;
  const body={jsonrpc:'2.0',id:q.id,result:structuredClone(result)};mutate(q,body);return {ok:true,json:async()=>body};
 };
 const base={url:'https://mainnet.helius-rpc.com/?api-key=fixture',claimSignature:signatures[0],unwrapSignature:signatures[1],scope:x.scope,maxFeeLamports:x.maxFeeLamports,transactionsEnabled:false};
 const r=await reviewReceiptViaRpc({...base,fetchImpl:makeRpc()});assert.equal(r.status,'provider-reported-finalized-receipts-reconciled');assert.equal(r.spendableNativeLamports,'0');assert.equal(calls.length,5);
 for(const mutate of [(q,b)=>{if(q.method==='getGenesisHash')b.result='devnet'},(q,b)=>{if(q.method==='getSignatureStatuses')b.result.value[0].confirmationStatus='confirmed'},(q,b)=>{if(q.method==='getSignaturesForAddress')b.result.splice(1,0,{signature:b58(Buffer.alloc(64,9)),slot:100,err:null,confirmationStatus:'finalized'})},(q,b)=>{if(q.method==='getSignaturesForAddress')b.result.pop()}])assert.equal((await reviewReceiptViaRpc({...base,fetchImpl:makeRpc(mutate)})).status,'rpc-receipt-review-blocked');
 assert.equal((await reviewReceiptViaRpc({...base,transactionsEnabled:true,fetchImpl:()=>{throw Error('not called')}})).status,'rpc-receipt-review-blocked');
});
import {planOfflineBudgetRound} from './receipt-journal.mjs';
test('15-minute round atomically assigns each receipt once, late evidence rolls to next round, separate campaign never mixes',async()=>{
 const directory=await mkdtemp(join(tmpdir(),'herd-budget-'));try{
  const input=await receipts();const scope=input.scope.expected;
  await recordOfflineReceiptPair({directory,input});
  const plan=(boundary,asOf=boundary,s=scope)=>planOfflineBudgetRound({directory,scope:s,boundary,asOf,transactionsEnabled:false});
  const before=plan(0);assert.equal(before.receiptCount,0);
  const r=plan(900000);assert.equal(r.receiptCount,1);assert.equal(r.quoteFeeLamports,'1000');assert.equal(r.buybackAirdropBudgetLamports,'454');assert.equal(r.holderRewardBudgetLamports,'546');assert.equal(r.separateNetworkCostsLamports,'10000');assert.equal(r.newSpendableLamports,'0');assert.equal(r.eligibleRecipients,0);
  assert.equal(plan(900000).roundStatus,'already-planned');
  const other={...input,claim:structuredClone(input.claim),unwrap:structuredClone(input.unwrap)};
  other.claim.transaction.signatures=[b58(Buffer.alloc(64,5))];other.unwrap.transaction.signatures=[b58(Buffer.alloc(64,6))];
  await recordOfflineReceiptPair({directory,input:other});
  assert.equal(plan(900000).receiptCount,1);assert.equal(plan(1800000).receiptCount,1);assert.equal(plan(2700000).receiptCount,0);
  assert.equal(plan(900000,900000,{...scope,mint:Keypair.generate().publicKey}).receiptCount,0);
  assert.throws(()=>plan(3600000,4500000),/retroactive/);
  assert.throws(()=>planOfflineBudgetRound({directory,scope,boundary:3600000,asOf:3600000,transactionsEnabled:true}));
  assert.throws(()=>plan(3600001));
 }finally{await rm(directory,{recursive:true,force:true})}
});
import {simulateOfflineSettlementRound} from './receipt-journal.mjs';
test('reviewed receipt allocation drives synthetic holder rewards and buyback/airdrop reservation, preserving remainder and replay safety',async()=>{
 const directory=await mkdtemp(join(tmpdir(),'herd-settlement-'));try{
  const input=await receipts(),scope=input.scope.expected;await recordOfflineReceiptPair({directory,input});
  planOfflineBudgetRound({directory,scope,boundary:900000,asOf:900000,transactionsEnabled:false});
  const opts={directory,scope,boundary:900000,transactionsEnabled:false,activity:[{id:'fixture-buy',type:'buy',wallet:'fixture-holder',time:0,slot:1,order:0,amount:'1000',finalized:true}],candidates:[{wallet:'fixture-trader-a',cost:'200',tokenAmount:'100'},{wallet:'fixture-trader-b',cost:'200',tokenAmount:'100'},{wallet:'fixture-trader-c',cost:'200',tokenAmount:'100'}],rewardMin:'1',maxRewardBatch:20,maxAirdropBatch:20,airdropRoundCap:'454'};
  const r=simulateOfflineSettlementRound(opts);assert.equal(r.rewardReservedLamports,'546');assert.equal(r.airdropReservedLamports,'400');assert.equal(r.unallocatedAirdropLamports,'54');assert.equal(r.syntheticAirdropRecipients,2);assert.equal(r.transactionsSent,0);assert.equal(r.eligibleRecipients,0);
  assert.equal(simulateOfflineSettlementRound(opts).fixtureStatus,'already-planned');
  assert.throws(()=>simulateOfflineSettlementRound({...opts,candidates:[]}),/Conflicting/);
  assert.throws(()=>simulateOfflineSettlementRound({...opts,activity:[{...opts.activity[0],wallet:scope.execution.toBase58()}]}),/Only synthetic/);
  planOfflineBudgetRound({directory,scope,boundary:1800000,asOf:1800000,transactionsEnabled:false});
  const next=simulateOfflineSettlementRound({...opts,boundary:1800000,activity:[],candidates:opts.candidates});
  assert.equal(next.rewardReservedLamports,'0');assert.equal(next.airdropReservedLamports,'0');assert.equal(next.unallocatedAirdropLamports,'54');
 }finally{await rm(directory,{recursive:true,force:true})}
});
import {previewOfflineFeeFundedCohort} from './receipt-journal.mjs';
test('receipt-driven fixture cohort uses only assigned campaign allocation and protects all cumulative holder fees',async()=>{
 const directory=await mkdtemp(join(tmpdir(),'herd-cohort-'));try{
  const input=await receipts(),scope=input.scope.expected;await recordOfflineReceiptPair({directory,input});
  const opts={directory,scope,boundary:900000,balances:{executionBalanceLamports:'1000',existingTokenInventoryAtomic:'0',otherEncumberedLamports:'0'},costs:{maxRecipientsPerDeliveryTx:1,ataRentLamports:'0',deliveryTxFeeLamports:'1',buybackTxFeeLamports:'1',buybackAccountRentLamports:'0',otherDeliveryReserveLamports:'0',contingencyBps:0},candidates:[{wallet:'fixture-one',needsAta:false}],quotes:[{pool:'fixture-pool',slot:1,recipientCount:1,inputLamports:'452',minimumOutputAtomic:'10000000',expectedOutputAtomic:'10000000'}],pool:'fixture-pool',observedSlot:1,maxQuoteAgeSlots:1,transactionsEnabled:false};
  await assert.rejects(previewOfflineFeeFundedCohort(opts),/No reviewed budget/);
  planOfflineBudgetRound({directory,scope,boundary:900000,asOf:900000,transactionsEnabled:false});
  const r=await previewOfflineFeeFundedCohort({...opts,budget:{airdropBudgetLamports:'999999999'}});assert.equal(r.airdropBudgetLamports,'454');assert.equal(r.holderRewardProtectedLamports,'546');assert.equal(r.plan.buybackInputLamports,'452');assert.equal(r.spendableLamports,'0');
  const other={...input,claim:structuredClone(input.claim),unwrap:structuredClone(input.unwrap)};other.claim.transaction.signatures=[b58(Buffer.alloc(64,7))];other.unwrap.transaction.signatures=[b58(Buffer.alloc(64,8))];await recordOfflineReceiptPair({directory,input:other});
  const again=await previewOfflineFeeFundedCohort(opts);assert.equal(again.airdropBudgetLamports,'454');
  planOfflineBudgetRound({directory,scope,boundary:1800000,asOf:1800000,transactionsEnabled:false});
  await assert.rejects(previewOfflineFeeFundedCohort(opts),/Old budget round/);
  const next=await previewOfflineFeeFundedCohort({...opts,boundary:1800000,balances:{...opts.balances,executionBalanceLamports:'2000'}});assert.equal(next.airdropBudgetLamports,'908');assert.equal(next.holderRewardProtectedLamports,'1092');
  await assert.rejects(previewOfflineFeeFundedCohort({...opts,boundary:1800000,transactionsEnabled:true}));
 }finally{await rm(directory,{recursive:true,force:true})}
});
