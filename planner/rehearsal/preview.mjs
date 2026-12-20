// Unsigned live DAMM v2 rehearsal. The budget and eligible balances are fixtures.
// No key files, signatures, submissions or writes. Uses the fixed devnet test pool.
import assert from 'node:assert/strict';
import {Connection,PublicKey,TransactionMessage,VersionedTransaction,SystemProgram} from '@solana/web3.js';
import {TOKEN_PROGRAM_ID,NATIVE_MINT,getAssociatedTokenAddressSync as ata,
 createAssociatedTokenAccountIdempotentInstruction as createAta,
 createTransferCheckedInstruction as transfer} from '@solana/spl-token';
import {CpAmm,SwapMode} from '@meteora-ag/cp-amm-sdk';
import BN from 'bn.js';
import {TESTNET as net} from '../../analytics.mjs';
import {previewDevnetAirdrop} from '../devnet-airdrop-preview.mjs';
import {planRound,initialLaunchState,INTERVAL} from '../planner.mjs';

const c=new Connection('https://api.devnet.solana.com',{commitment:'finalized',fetch:globalThis.fetch});
assert.equal(await c.getGenesisHash(),net.genesis);
const key=s=>new PublicKey(s), payer=key(net.treasury), mint=key(net.mint), pool=key(net.damm);
const requested=Number(process.argv[2]??5);
let count=requested;
assert(Number.isInteger(count)&&count>=1&&count<=5);
const queue=Array.from({length:count},(_,i)=>PublicKey.findProgramAddressSync(
 [Buffer.from('herd-preview-only-'+i)],mint)[0]);
const target=queue[0];
const each=10000000n;
let existing=0n;
const dest=ata(mint,target,true), source=ata(mint,payer);
const addrs=[payer,source,dest,...net.holders.map(key),...queue.slice(1).map(w=>ata(mint,w,true))];
const pre=await c.getMultipleAccountsInfo(addrs);
assert(pre[0] && pre[1] && !pre[2] && pre.slice(3,6).every(Boolean) && pre.slice(6).every(a=>a===null));
const campaign='unsigned-rehearsal';
const input={campaign,network:'devnet',mode:'fixture-only',boundary:INTERVAL,complete:true,
 unclassified:[],candidates:[],excluded:[net.treasury],rewardMin:'1000000',maxRewardBatch:3,
 maxAirdropBatch:1,airdropRoundCap:'12000000',
 events:[...net.holders.map((wallet,i)=>({wallet,type:'buy',amount:String(i+1)})),
 {type:'fee',amount:'26400000'}].map((e,i)=>({...e,time:0,slot:1,order:i,id:'demo'+i,finalized:true}))};
const {state,round}=planRound(initialLaunchState(campaign,0),input);
assert.equal(state.airdrop,'12000000');
assert.equal(state.rewardReserved,'14400000');
assert.equal(round.allocations.length,3);
assert(planRound(state,input).replayed);
const amm=new CpAmm(c);
const quoteStarted=Date.now();
const [dp,slot,latest]=await Promise.all([amm.fetchPoolState(pool),c.getSlot(),c.getLatestBlockhash()]);
assert(dp.tokenAMint.equals(mint)&&dp.tokenBMint.equals(NATIVE_MINT));
assert.equal(dp.poolStatus,0);
const point=dp.activationType===0?slot:await c.getBlockTime(slot);
assert(Number.isSafeInteger(point));
const rent=await c.getMinimumBalanceForRentExemption(165);
const build=async (outRaw,targets)=>{
 const amountOut=new BN(String(outRaw)), swapMode=SwapMode.ExactOut;
 const q=!outRaw?{maximumAmountIn:new BN(0)}:amm.getQuote2({inputTokenMint:NATIVE_MINT,slippage:1,currentPoint:new BN(point),
  poolState:dp,tokenADecimal:6,tokenBDecimal:9,hasReferral:false,swapMode,amountOut});
 const tx=!outRaw?{instructions:[]}:await amm.swap2({payer,pool,inputTokenMint:NATIVE_MINT,outputTokenMint:mint,
  tokenAMint:mint,tokenBMint:NATIVE_MINT,tokenAVault:dp.tokenAVault,tokenBVault:dp.tokenBVault,
  tokenAProgram:TOKEN_PROGRAM_ID,tokenBProgram:TOKEN_PROGRAM_ID,referralTokenAccount:null,
  poolState:dp,swapMode,amountOut,maximumAmountIn:q.maximumAmountIn});
 const instructions=[...tx.instructions,...targets.flatMap(w=>[createAta(payer,ata(mint,w,true),w,mint),
  transfer(source,mint,ata(mint,w,true),payer,each,6)]),...round.allocations.map(x=>
    SystemProgram.transfer({fromPubkey:payer,toPubkey:key(x.wallet),lamports:BigInt(x.lamports)}))];
 const msg=new TransactionMessage({payerKey:payer,recentBlockhash:latest.blockhash,instructions}).compileToV0Message();
 assert.equal(msg.header.numRequiredSignatures,1);
 const unsigned=new VersionedTransaction(msg);
 const bytes=unsigned.serialize().length;
 console.log({count,bytes});
 if(bytes>1232)return null;
 const fee=(await c.getFeeForMessage(msg)).value;
 assert(Number.isSafeInteger(fee)&&fee>0);
 return {unsigned,fee,max:BigInt(q.maximumAmountIn.toString())};
};
// Try shorter queue prefixes when the full message is too big or unaffordable.
const budget=BigInt(process.argv[3]??state.airdrop);
assert(budget>=0n&&budget<=BigInt(state.airdrop));
let candidate,preview,targets,out;
for(;count>0;count--){
 targets=queue.slice(0,count);
 existing=requested>1?each:0n;
 out=each*BigInt(count)-existing;
 candidate=await build(out,targets);
 if(!candidate)continue;
 const {fee,max}=candidate;
 if(BigInt(count*(rent+fee)+(out?rent:0))+max>budget)continue;
 preview=await previewDevnetAirdrop({pending:targets.map(String),inventoryLimitRaw:existing,
  acquisitionLamports:budget,deliveryFeeCeilingPerWallet:BigInt(fee),
  buyFeeCeiling:BigInt(rent),quoteExactOut:async req=>{
    assert.equal(req.outRaw,out);
    return {...req,maxInLamports:max,issuedAt:quoteStarted,expiresAt:quoteStarted+60000};
  }});
 break;
}
if(!preview){
 console.log({status:'wait-for-sol',queued:queue.length,transactionsSent:0});
 process.exit(0);
}
const {unsigned,fee,max}=candidate;
assert.equal(preview.maxSwapLamports,max);
assert.equal(preview.rentLamports,BigInt(rent));
assert.deepEqual(preview.recipients,targets.map(String));
const deferred=queue.slice(count).map(String);
assert.deepEqual([...preview.recipients,...deferred],queue.map(String));
addrs.length=5+count;
if(out)assert(Date.now()<preview.expiresAt);
else assert.equal(preview.status,'inventory-ready');
const {value:v}=await c.simulateTransaction(unsigned,{sigVerify:false,commitment:'finalized',
 accounts:{encoding:'base64',addresses:addrs.map(String)}});
assert(!v.err,JSON.stringify([v.err,v.logs?.slice(-5)]));
const post=v.accounts;
const data=i=>Buffer.from(post[i].data[0],'base64');
for(const [i,w] of targets.entries()){
 const j=i===0?2:5+i;
 assert.equal(post[j].owner,TOKEN_PROGRAM_ID.toString());
 assert(new PublicKey(data(j).subarray(0,32)).equals(mint));
 assert(new PublicKey(data(j).subarray(32,64)).equals(w));
 assert.equal(data(j).readBigUInt64LE(64),each);
 assert.equal(post[j].lamports,rent);
}
assert.equal(data(1).readBigUInt64LE(64),pre[1].data.readBigUInt64LE(64)-existing);
for(const [i,wallet] of net.holders.entries()){
 assert.equal(String(post[i+3].lamports-pre[i+3].lamports),round.allocations.find(x=>x.wallet===wallet).lamports);
}
const spend=pre[0].lamports-post[0].lamports-Number(state.rewardReserved);
const swap=spend-fee-rent*count;
assert((out?swap>0:swap===0) && BigInt(swap)<=max && BigInt(spend)<=budget);
console.log({network:'devnet',requested,count,deferred:deferred.length,slot,units:v.unitsConsumed,fee,rent,swap,max:String(max),
 acquisitionSpent:spend,rewards:state.rewardReserved,boughtRaw:String(out),deliveredRaw:String(each*BigInt(count)),transactionsSent:0});

