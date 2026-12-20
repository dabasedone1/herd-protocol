import {test} from 'node:test';
import assert from 'node:assert/strict';
import {inspectSelfPaidClaim} from './self-paid-claim.mjs';
import {reviewDualPoolHistory} from './dual-pool-review.mjs';
import {TESTNET} from '../analytics.mjs';
const TOKEN='TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA',SOL=TESTNET.quote,TOKEN22='TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb',SYSTEM='11111111111111111111111111111111',ATA='ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL',CB='ComputeBudget111111111111111111111111111111';
const DBC='dbcij3LWUppWqq96dh6gJWwBifmcGfLSB5D4DuSMaqN',DAMM='cpamdpZCGKUy5JxQXB4dcpGPiikHawvSWAd6mEn1sGG',AUTH='FhVo3mqL8PW5pH5U2CN4XE33DokiyZnUwuGpH2hmHLuM',DAUTH='HLnpSz9h2S4hiLQ43rnSD9XkcUThA7B8hQMKmDaiTLcC';
const a=k=>k.repeat(32),base={network:'devnet',mode:'read-only',mint:a('A'),treasury:a('B'),payer:a('B'),claimer:a('B'),baseReceiver:a('C'),receiver:a('D'),quoteMint:SOL,baseTokenProgram:TOKEN,quoteTokenProgram:TOKEN};
const dbc={...base,route:'dbc',program:DBC,pool:a('E'),config:a('F'),baseVault:a('G'),quoteVault:a('H'),eventAuthority:a('J')};
const damm={...base,route:'damm',program:DAMM,pool:a('K'),position:a('L'),positionNft:a('M'),positionNftMint:a('N'),baseVault:a('P'),quoteVault:a('Q'),eventAuthority:a('R')};
const p=(programId,type,info)=>({programId,parsed:{type,info}});
function encode(bytes){let n=BigInt('0x'+bytes.toString('hex')),s='';while(n){s='123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz'[Number(n%58n)]+s;n/=58n}for(const b of bytes){if(b)break;s='1'+s}return s}
function claim(s=dbc,{slot=10,signature='S'.repeat(64),fee=5000,claimed=100000}={}){
 const isDbc=s.route==='dbc',auth=isDbc?AUTH:DAUTH;
 const accounts=[auth,...(isDbc?[s.config,s.pool]:[s.pool,s.position]),s.baseReceiver,s.receiver,s.baseVault,s.quoteVault,s.mint,SOL,...(isDbc?[]:[s.positionNft]),s.claimer,TOKEN,TOKEN,s.eventAuthority,s.program];
 const names=[...new Set([s.treasury,...accounts,TOKEN,CB,SYSTEM,ATA])],accountKeys=names.map(pubkey=>({pubkey,signer:pubkey===s.treasury,writable:[s.treasury,s.baseReceiver,s.receiver,s.baseVault,s.quoteVault,isDbc?s.pool:s.position].includes(pubkey)}));
 const add=(type,info)=>p(TOKEN,type,info);
 const ata=(account,mint)=>p(ATA,'createIdempotent',{source:s.treasury,wallet:s.treasury,account,mint,systemProgram:SYSTEM,tokenProgram:TOKEN});
 const raw=Buffer.alloc(isDbc?24:8);Buffer.from(isDbc?[8,236,89,49,152,125,177,81]:[180,38,154,17,133,33,162,211]).copy(raw);
 if(isDbc)raw.writeBigUInt64LE(1000000n,16);
 const instructions=[{programId:CB,accounts:[],data:encode(Buffer.from([2,0,0,1,0]))},...(isDbc?[]:[ata(s.baseReceiver,s.mint)]),ata(s.receiver,SOL),{programId:s.program,accounts,data:encode(raw)},add('closeAccount',{account:s.receiver,owner:s.treasury,destination:s.treasury})];
 const ci=instructions.length-2,nativeIndex=ci-1,ev=Buffer.alloc(isDbc?64:128);
 Buffer.from(isDbc?'e445a52e51cb9a1d1a5375f05cca70fe':'e445a52e51cb9a1dc6b6b734610c3138','hex').copy(ev);
 const innerInstructions=[{index:nativeIndex,instructions:[add('getAccountDataSize',{mint:SOL}),p(SYSTEM,'createAccount',{source:s.treasury,newAccount:s.receiver,owner:TOKEN,space:165,lamports:754475}),add('initializeImmutableOwner',{account:s.receiver}),add('initializeAccount3',{account:s.receiver,mint:SOL,owner:s.treasury})]},{index:ci,instructions:[add('transferChecked',{source:s.quoteVault,destination:s.receiver,authority:auth,mint:SOL,tokenAmount:{decimals:9,amount:String(claimed)}}),{programId:s.program,accounts:[s.eventAuthority],data:encode(ev)}]}];
 const preBalances=names.map(k=>k===s.receiver?0:10000000),postBalances=[...preBalances];postBalances[0]+=claimed-fee;postBalances[names.indexOf(s.quoteVault)]-=claimed;
 const row=(account,mint,owner,decimals,n,programId=TOKEN)=>({accountIndex:names.indexOf(account),mint,owner,uiTokenAmount:{decimals,amount:String(n)},programId});
 const preTokenBalances=[row(s.baseReceiver,s.mint,s.treasury,6,40000000),row(s.baseVault,s.mint,auth,6,100000000),row(s.quoteVault,SOL,auth,9,2000000),...(isDbc?[]:[row(s.positionNft,s.positionNftMint,s.treasury,0,1,TOKEN22)])];
 const postTokenBalances=structuredClone(preTokenBalances);postTokenBalances[2].uiTokenAmount.amount=String(2000000-claimed);
 return {signature,slot,time:slot*1000,order:0,status:'unclassified',tx:{slot,blockTime:slot,transaction:{signatures:[signature],message:{accountKeys,instructions}},meta:{err:null,fee,innerInstructions,preBalances,postBalances,preTokenBalances,postTokenBalances}}};
}
test('synthetic DBC and DAMM self-paid fee income reconciles separately from network fee and refundable rent',()=>{
 for(const s of [dbc,damm]){
  const x=inspectSelfPaidClaim(claim(s),s);
  assert.equal(x.observedFeeLamports,'100000');assert.equal(x.transactionFeeLamports,'5000');assert.equal(x.observedNetTreasuryIncreaseLamports,'95000');assert.equal(x.refundedTemporaryFundingLamports,'754475');assert.equal(x.spendableLamports,'0');assert.equal(x.transactionsSent,0);
 }
});
test('reject unrelated native movement, preexisting wrapped funds, token credits, malformed NFT and incomplete CPI',()=>{
 for(const s of [dbc,damm]){
  const muts=[r=>r.tx.meta.postBalances[0]++,r=>r.tx.meta.postBalances[2]++,r=>r.tx.meta.preBalances[r.tx.transaction.message.accountKeys.findIndex(k=>k.pubkey===s.receiver)]=10,r=>r.tx.meta.postTokenBalances[0].uiTokenAmount.amount='40000001',r=>r.tx.meta.innerInstructions[0].instructions.pop(),r=>r.tx.meta.innerInstructions.at(-1).instructions[1].data='1',r=>r.tx.meta.innerInstructions.at(-1).instructions.push(r.tx.meta.innerInstructions.at(-1).instructions[0]),r=>r.tx.transaction.message.instructions.push(p(SYSTEM,'transfer',{source:s.treasury,destination:s.receiver,lamports:1})),r=>r.tx.meta.err={InstructionError:[0,'Failed']},r=>r.tx.meta.postTokenBalances[2].uiTokenAmount.decimals=6,r=>r.tx.transaction.message.accountKeys[1].signer=true];
  for(const f of muts){const r=claim(s);f(r);assert.throws(()=>inspectSelfPaidClaim(r,s))}
 }
 const nft=claim(damm);nft.tx.meta.preTokenBalances.at(-1).uiTokenAmount.amount='0';assert.throws(()=>inspectSelfPaidClaim(nft,damm));
 assert.throws(()=>inspectSelfPaidClaim(claim(),{...dbc,network:'mainnet-beta'}),/Devnet/);
 assert.throws(()=>inspectSelfPaidClaim(claim(),{...dbc,baseReceiver:dbc.quoteVault}),/aliased/);
});
const scopes=[dbc,damm],addresses=[dbc.pool,dbc.baseVault,dbc.quoteVault,damm.pool,damm.baseVault,damm.quoteVault,dbc.treasury,damm.position,damm.positionNft];
const old='T'.repeat(64),first=claim(dbc),second=claim(damm,{slot:11,signature:'U'.repeat(64),claimed:200000});
const config={network:'devnet',mode:'read-only',claimScopes:scopes,anchors:addresses.map(address=>({address,signature:old,slot:5})),priorWatermark:5,pageSize:2,maxPages:5,maxReceipts:5};
function adapter(receipts=[first,second],{omit=null,missingAnchor=false,finalized=11}={}){
 const calls=[];
 const call=async(method,[arg,options])=>{
  calls.push(method);
  if(method==='getGenesisHash')return TESTNET.genesis;
  if(method==='getSlot')return finalized;
  if(method==='getSignaturesForAddress'){
   const found=receipts.filter(r=>r.tx.transaction.message.accountKeys.some(k=>k.pubkey===arg)&&!(omit===arg&&r.signature===second.signature)).sort((a,b)=>b.slot-a.slot).map(r=>({signature:r.signature,slot:r.slot,err:r.tx.meta.err,confirmationStatus:'finalized'}));
   if(!missingAnchor)found.push({signature:old,slot:5,err:null,confirmationStatus:'finalized'});
   const offset=options.before?found.findIndex(r=>r.signature===options.before)+1:0;return found.slice(offset,offset+options.limit);
  }
  if(method==='getTransaction')return receipts.find(r=>r.signature===arg)?.tx;
  if(method==='getBlock'){const rows=receipts.filter(r=>r.slot===arg);return {blockTime:rows[0].tx.blockTime,signatures:rows.map(r=>r.signature)}}
  throw Error('Unexpected RPC');
 };
 return {call,calls};
}
test('both routes collected and deduplicated from nine anchored indexes; totals are observations not custody',async()=>{
 const f=adapter(),r=await reviewDualPoolHistory({...config,call:f.call});
 assert.equal(r.status,'observed-not-committed');assert.equal(r.observations.length,2);assert.equal(r.observedFeeLamports,'300000');assert.equal(r.claimFeeLamports,'10000');assert.equal(r.spendableLamports,'0');assert.equal(r.cursorCommitted,false);assert.equal(r.transactionsSent,0);
 assert.equal(f.calls.filter(m=>m==='getTransaction').length,2);
 const bounded=await reviewDualPoolHistory({...config,call:adapter().call,throughSlot:10});
 assert.equal(bounded.observedReceipts,1);assert.equal(bounded.observedFeeLamports,'100000');
});
test('unknown, failed, late or cross-index-missing evidence suppresses all candidate cursors and amounts',async()=>{
 const unknown=structuredClone(second);unknown.tx.transaction.message.instructions[0].data='1';
 const failed=structuredClone(second);failed.tx.meta.err={InstructionError:[0,'Failed']};
 for(const [f,reason] of [[adapter([first,unknown]),'unsupported-or-ambiguous-receipt'],[adapter([first,failed]),'failed-receipt-review-required'],[adapter([first,second],{omit:damm.positionNft}),'missing-cross-anchor-evidence']]){
  const r=await reviewDualPoolHistory({...config,call:f.call});assert.equal(r.status,'blocked-unclassified');assert.equal(r.unclassified[0].reason,reason);assert.equal(r.observedFeeLamports,'0');assert.deepEqual(r.candidateAnchors,[]);assert.deepEqual(r.observations,[]);
 }
 const late=await reviewDualPoolHistory({...config,priorWatermark:10,call:adapter().call});assert.equal(late.status,'blocked-unclassified');assert.equal(late.unclassified[0].reason,'late-or-replayed-history');
 await assert.rejects(reviewDualPoolHistory({...config,call:adapter([first,second],{missingAnchor:true}).call}),/anchor missing/);
 const f=adapter();await assert.rejects(reviewDualPoolHistory({...config,anchors:config.anchors.slice(0,-1),call:f.call}),/Missing pinned/);assert.deepEqual(f.calls,[]);
});

test('mixed continuous review checks two claims, an expected delivery and an expected reward against opening/closing balances',async()=>{
 const c1=claim(dbc),c2=claim(damm,{slot:11,signature:'U'.repeat(64),claimed:200000});
 c2.tx.meta.preBalances[0]=c1.tx.meta.postBalances[0];c2.tx.meta.postBalances[0]=c2.tx.meta.preBalances[0]+195000;
 const recipient=a('V'),dest=a('W'),rewardWallet=a('X'),deliverySig='Y'.repeat(64),rewardSig='Z'.repeat(64),inventorySource=dbc.baseReceiver;
 const payerBefore=c2.tx.meta.postBalances[0];
 const names=[dbc.treasury,inventorySource,dbc.mint,recipient,dest,TOKEN];
 const row=(account,owner,n)=>({accountIndex:names.indexOf(account),owner,mint:dbc.mint,programId:TOKEN,uiTokenAmount:{decimals:6,amount:String(n)}});
 const drop={signature:deliverySig,slot:12,time:12000,order:0,status:'unclassified',tx:{slot:12,blockTime:12,transaction:{signatures:[deliverySig],message:{accountKeys:names.map((pubkey,i)=>({pubkey,signer:i===0,writable:[0,1,4].includes(i)})),instructions:[p(TOKEN,'transferChecked',{source:inventorySource,destination:dest,authority:dbc.treasury,mint:dbc.mint,tokenAmount:{decimals:6,amount:'10000000'}})]}},meta:{err:null,fee:5000,innerInstructions:[],preBalances:[payerBefore,754475,1,0,754475,1],postBalances:[payerBefore-5000,754475,1,0,754475,1],preTokenBalances:[row(inventorySource,dbc.treasury,40000000),row(dest,recipient,0)],postTokenBalances:[row(inventorySource,dbc.treasury,30000000),row(dest,recipient,10000000)]}}};
 const reward={signature:rewardSig,slot:13,time:13000,order:0,status:'unclassified',tx:{slot:13,blockTime:13,transaction:{signatures:[rewardSig],message:{accountKeys:[dbc.treasury,rewardWallet,SYSTEM].map((pubkey,i)=>({pubkey,signer:i===0,writable:i!==2})),instructions:[p(SYSTEM,'transfer',{source:dbc.treasury,destination:rewardWallet,lamports:20000})]}},meta:{err:null,fee:5000,innerInstructions:[],preBalances:[payerBefore-5000,1000,1],postBalances:[payerBefore-30000,21000,1],preTokenBalances:[],postTokenBalances:[]}}};
 const all=[c1,c2,drop,reward],expected=[
  {signature:deliverySig,kind:'delivery',notBefore:11000,expiresAt:14000,maxFeeLamports:'6000',maxRentLamports:'0',recipients:[{wallet:recipient,destination:dest}]},
  {signature:rewardSig,kind:'reward',notBefore:11000,expiresAt:14000,maxFeeLamports:'6000',payments:[{wallet:rewardWallet,lamports:'20000'}]}
 ];
 const sr={source:inventorySource,opening:{slot:5,treasuryLamports:'10000000',inventoryRaw:'40000000'},closing:{slot:13,treasuryLamports:String(payerBefore-30000),inventoryRaw:'30000000'},expectedSettlements:expected};
 const mixedAnchors=[...config.anchors,{address:inventorySource,signature:old,slot:5}];
 const run=(receipts=all,review=sr,extra={})=>reviewDualPoolHistory({...config,anchors:mixedAnchors,settlementReview:review,call:adapter(receipts,{finalized:13}).call,...extra});
 const r=await run();
 assert.equal(r.status,'observed-not-committed');assert.deepEqual(r.observations.map(x=>x.kind),['self-paid-claim','self-paid-claim','expected-delivery','expected-reward']);
 assert.equal(r.observedFeeLamports,'300000');assert.equal(r.claimFeeLamports,'10000');assert.equal(r.observedDeliveryAtomic,'10000000');assert.equal(r.observedDeliveryNetworkFeesLamports,'5000');assert.equal(r.observedDeliveryRentLamports,'0');assert.equal(r.observedRewardPaidLamports,'20000');assert.equal(r.observedRewardNetworkFeesLamports,'5000');
 assert.equal(r.balanceSummary.observedTreasuryDeltaLamports,'260000');assert.equal(r.balanceSummary.observedInventoryDeltaAtomic,'-10000000');
 assert.equal(r.spendableLamports,'0');assert.equal(r.spendableTokenAmount,'0');assert.equal(r.transactionsSent,0);assert.equal(r.completeHistoryVerified,false);
 const badExpected=structuredClone(sr);badExpected.expectedSettlements[1].payments[0].lamports='20001';
 const overFee=structuredClone(sr);overFee.expectedSettlements[0].maxFeeLamports='4999';
 const wrongTime=structuredClone(sr);wrongTime.expectedSettlements[1].expiresAt=13000;
 const wrongRecipient=structuredClone(sr);wrongRecipient.expectedSettlements[0].recipients[0].wallet=a('2');
 const discontinuous=structuredClone(all);discontinuous[1].tx.meta.preBalances[0]++;discontinuous[1].tx.meta.postBalances[0]++;
 const wrongClose=structuredClone(sr);wrongClose.closing.inventoryRaw='30000001';
 for(const [rows,review,reason] of [[all,badExpected,'expected-settlement-mismatch'],[all,overFee,'expected-settlement-mismatch'],[all,wrongTime,'expected-settlement-mismatch'],[all,wrongRecipient,'expected-settlement-mismatch'],[discontinuous,sr,'balance-continuity-mismatch'],[all,wrongClose,'closing-checkpoint-mismatch'],[all.slice(0,-1),sr,'missing-expected-settlement'],[all,{...sr,expectedSettlements:[]},'unsupported-or-ambiguous-receipt']]){
  const denied=await run(rows,review);assert.equal(denied.status,'blocked-unclassified');assert(denied.unclassified.some(x=>x.reason===reason),reason);assert.deepEqual(denied.observations,[]);assert.deepEqual(denied.candidateAnchors,[]);assert.equal(denied.observedFeeLamports,'0');assert.equal(denied.transactionsSent,0);
 }
 await assert.rejects(run(all,sr,{anchors:config.anchors}),/Missing pinned/);
 await assert.rejects(run(all,{...sr,expectedSettlements:[...expected,expected[0]]}),/Duplicate/);
 await assert.rejects(run(all,sr,{throughSlot:12}),/window mismatch/);
});
