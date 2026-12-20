import {test} from 'node:test';import assert from 'node:assert/strict';
import {Keypair,PublicKey} from '@solana/web3.js';
import {CP_AMM_PROGRAM_ID,derivePoolAddress,derivePositionAddress,derivePositionNftAccount,deriveTokenVaultAddress} from '@meteora-ag/cp-amm-sdk';
import {TOKEN_2022_PROGRAM_ID} from '@solana/spl-token';import BN from 'bn.js';
const wsol=new PublicKey('So11111111111111111111111111111111111111112'),bn=x=>new BN(x),zero=()=>bn(0),key=()=>Keypair.generate().publicKey;
function fixture(){
 const expected={execution:key(),treasury:key(),mint:key(),nftMint:key(),migrationConfig:key(),poolAccountOwner:CP_AMM_PROGRAM_ID,positionAccountOwner:CP_AMM_PROGRAM_ID};
 expected.pool=derivePoolAddress(expected.migrationConfig,expected.mint,wsol);expected.position=derivePositionAddress(expected.nftMint);expected.nftAccount=derivePositionNftAccount(expected.nftMint);
 const data=Buffer.alloc(32);data.writeBigUInt64LE(33000000n);
 const pool={tokenAMint:expected.mint,tokenBMint:wsol,tokenAVault:deriveTokenVaultAddress(expected.mint,expected.pool),tokenBVault:deriveTokenVaultAddress(wsol,expected.pool),collectFeeMode:1,tokenAFlag:0,tokenBFlag:0,poolStatus:0,poolFees:{baseFee:{baseFeeInfo:{data}},protocolFeePercent:20,dynamicFee:{initialized:0},compoundingFeeBps:0},permanentLockLiquidity:bn(100),liquidity:bn(100),feeAPerLiquidity:Buffer.alloc(32),feeBPerLiquidity:Buffer.alloc(32),rewardInfos:[{initialized:0},{initialized:0}]};
 const position={pool:expected.pool,nftMint:expected.nftMint,unlockedLiquidity:zero(),vestedLiquidity:zero(),permanentLockedLiquidity:bn(100),delegatePermission:0,feeAPending:zero(),feeBPending:bn(120),feeAPerTokenCheckpoint:Buffer.alloc(32),feeBPerTokenCheckpoint:Buffer.alloc(32),rewardInfos:[{rewardPendings:zero()},{rewardPendings:zero()}]};
 const account=Buffer.alloc(165);expected.nftMint.toBuffer().copy(account,0);expected.execution.toBuffer().copy(account,32);account.writeBigUInt64LE(1n,64);account[108]=1;
 const mint=Buffer.alloc(82);mint.writeBigUInt64LE(1n,36);mint[45]=1;
 const info=data=>({owner:TOKEN_2022_PROGRAM_ID,data,executable:false,lamports:1000});
 return {pool,position,expected,nftAccount:info(account),nftMintAccount:info(mint),maxClaimLamports:200};
}

import {migratedReceiptScope,reviewMigratedClaimAndUnwrap} from './migrated-receipt.mjs';
const ABC='123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';
const b58=b=>{let n=BigInt('0x'+Buffer.from(b).toString('hex')),out='';while(n){out=ABC[Number(n%58n)]+out;n/=58n}for(const i of b){if(i!==0)break;out='1'+out}return out};
async function receipts(){
 const scope=fixture(),p=migratedReceiptScope(scope),a=p.instruction.accounts.map(x=>x.address),owner=a[10],receiver=a[4],vault=a[6],token=a[11],sol=a[8],rent=2039280,amount=100;
 const keys=[{pubkey:owner,signer:true,writable:true},...p.instruction.accounts.filter((x,i)=>x.address!==owner&&a.indexOf(x.address)===i).map(x=>({pubkey:x.address,signer:x.signer,writable:x.writable}))];
 const idx=k=>keys.findIndex(x=>x.pubkey===k),pre=keys.map(()=>10000000),post=pre.slice();pre[idx(receiver)]=rent;post[idx(receiver)]=rent+amount;post[idx(vault)]-=amount;post[0]-=5000;
 const balance=(address,mint,holder,n)=>({accountIndex:idx(address),mint,owner:holder,programId:token,uiTokenAmount:{amount:String(n),decimals:mint===sol?9:6}});
 const event=Buffer.alloc(128);Buffer.from('e445a52e51cb9a1dc6b6b734610c3138','hex').copy(event);
 const base=[balance(a[3],a[7],owner,0),balance(a[5],a[7],a[0],10000),{...balance(a[9],scope.expected.nftMint.toBase58(),owner,1),programId:TOKEN_2022_PROGRAM_ID.toBase58(),uiTokenAmount:{amount:'1',decimals:0}}];
 const claim={slot:100,blockTime:100,transaction:{signatures:[b58(Buffer.alloc(64,1))],message:{accountKeys:keys,instructions:[{programId:p.instruction.programId,accounts:a,data:b58(Buffer.from(p.instruction.dataHex,'hex'))}]}},meta:{err:null,fee:5000,preBalances:pre,postBalances:post,preTokenBalances:[...base,balance(receiver,sol,owner,0),balance(vault,sol,a[0],5000)],postTokenBalances:[...base.map(x=>structuredClone(x)),balance(receiver,sol,owner,amount),balance(vault,sol,a[0],4900)],innerInstructions:[{index:0,instructions:[{programId:token,parsed:{type:'transferChecked',info:{source:vault,destination:receiver,authority:a[0],mint:sol,tokenAmount:{amount:String(amount),decimals:9}}}},{programId:p.instruction.programId,accounts:[a[13]],data:b58(event)}]}]}};
 const unwrap={slot:101,blockTime:101,transaction:{signatures:[b58(Buffer.alloc(64,2))],message:{accountKeys:[{pubkey:owner,signer:true,writable:true},{pubkey:receiver,signer:false,writable:true},{pubkey:token,signer:false,writable:false}],instructions:[{programId:token,parsed:{type:'closeAccount',info:{account:receiver,destination:owner,owner}}}]}},meta:{err:null,fee:5000,preBalances:[post[0],rent+amount,1],postBalances:[post[0]+rent+amount-5000,0,1],preTokenBalances:[{...balance(receiver,sol,owner,amount),accountIndex:1}],postTokenBalances:[],innerInstructions:[]}};
 return {claim,unwrap,scope,maxFeeLamports:'10000'};
}

test('migrated fee evidence reconciles native SOL without authorizing spend; NFT ownership preserved',async()=>{const r=reviewMigratedClaimAndUnwrap(await receipts());assert.equal(r.route,'damm');assert.equal(r.quoteFeeLamports,'100');assert.equal(r.proposedAllocation.airdropLamports,'45');assert.equal(r.proposedAllocation.rewardLamports,'55');assert.equal(r.spendableNativeLamports,'0');assert.equal(r.claimInstructionHasOnChainAmountCap,false)});
test('reject extra transfer, changed NFT owner or mint, NFT balance change, incorrect position, wrong event, excessive quote fee, incorrect unwrap',async()=>{for(const alter of [x=>x.claim.transaction.message.instructions.push({}),x=>x.claim.meta.preTokenBalances[2].owner=x.scope.expected.treasury.toBase58(),x=>x.claim.meta.postTokenBalances[2].mint=x.scope.expected.mint.toBase58(),x=>x.claim.meta.postTokenBalances[2].uiTokenAmount.amount='0',x=>x.scope.expected.position=key(),x=>x.claim.meta.innerInstructions[0].instructions[1].data=b58(Buffer.alloc(128,2)),x=>x.scope.position.feeBPending=bn(99),x=>x.unwrap.meta.postBalances[0]++]){const x=await receipts();alter(x);assert.throws(()=>reviewMigratedClaimAndUnwrap(x))}});
import {recordOfflineReceiptPair} from '../launch-preflight/receipt-journal.mjs';
import {reviewReceiptViaRpc} from '../launch-preflight/receipt-rpc-review.mjs';
import {mkdtemp,rm} from 'node:fs/promises';import {tmpdir} from 'node:os';import {join} from 'node:path';
test('migrated receipt uses same durable global signature index and cannot replay as a new credit',async()=>{const directory=await mkdtemp(join(tmpdir(),'herd-migrated-'));try{
 const input=await receipts();const r=await recordOfflineReceiptPair({directory,input,route:'damm'});assert.equal(r.journalStatus,'offline-evidence-recorded');assert.equal(r.newSpendableLamports,'0');
 assert.equal((await recordOfflineReceiptPair({directory,input,route:'damm'})).journalStatus,'already-recorded');
 const other=await receipts();other.claim.transaction.signatures=[b58(Buffer.alloc(64,3))];
 await assert.rejects(recordOfflineReceiptPair({directory,input:other,route:'damm'}),/UNIQUE constraint failed/);
 await assert.rejects(recordOfflineReceiptPair({directory,input,route:'dbc'}));
 }finally{await rm(directory,{recursive:true,force:true})}});
test('provider-reported finalized migrated receipt passes bounded history checks but stays nonspendable',async()=>{
 const x=await receipts(),claimSignature=x.claim.transaction.signatures[0],unwrapSignature=x.unwrap.transaction.signatures[0],history=[{signature:unwrapSignature,slot:101,err:null,confirmationStatus:'finalized'},{signature:claimSignature,slot:100,err:null,confirmationStatus:'finalized'}];
 const call=async(url,init)=>{const q=JSON.parse(init.body),result=q.method==='getGenesisHash'?'5eykt4UsFv8P8NJdTREpY1vzqKqZKvdpKuc147dw2N9d':q.method==='getSignatureStatuses'?{value:history.slice().reverse()}:q.method==='getTransaction'?(q.params[0]===claimSignature?x.claim:x.unwrap):history;return {ok:true,json:async()=>({jsonrpc:'2.0',id:q.id,result})}};
 const r=await reviewReceiptViaRpc({url:'https://mainnet.helius-rpc.com/?api-key=fixture',claimSignature,unwrapSignature,scope:x.scope,maxFeeLamports:x.maxFeeLamports,transactionsEnabled:false,route:'damm',fetchImpl:call});
 assert.equal(r.status,'provider-reported-finalized-receipts-reconciled');assert.equal(r.spendableNativeLamports,'0');assert.equal(r.scopeEntitlementVerified,false);assert.equal(r.claimInstructionHasOnChainAmountCap,false);
});
