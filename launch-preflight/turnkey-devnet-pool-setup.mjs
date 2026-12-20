// Isolated devnet-only pool for testing the existing Turnkey execution wallet.
// Uses the prior funded devnet-only local payer; never reads a Turnkey key.
// All transaction signatures are recorded before submission. No mainnet path.
import fs from 'node:fs';
import {Connection,Keypair,PublicKey,Transaction,TransactionInstruction} from '@solana/web3.js';
import {NATIVE_MINT,getAssociatedTokenAddressSync,createAssociatedTokenAccountIdempotentInstruction} from '@solana/spl-token';
import {DynamicBondingCurveClient,buildCurveWithMarketCap,validateConfigParameters,deriveDbcPoolAddress,DYNAMIC_BONDING_CURVE_PROGRAM_ID} from '@meteora-ag/dynamic-bonding-curve-sdk';
import BN from 'bn.js';
import bs58 from 'bs58';
import {reviewDbcConfig} from './review.mjs';
const check=(ok,m)=>{if(!ok)throw Error(m)};
const root='/tmp/herd-devnet-isolated',dir=root+'/turnkey-pool-v1',rpc='https://api.devnet.solana.com';
const executor=new PublicKey('FdAch9AJ35ZkJ1EWRJxiwT5rJ6BpXSV6gp1HFLMeCneQ'),treasury=new PublicKey('Hr2TuCPNbzf7YUYXLoBwY2t1R6mVz1P7jtVVaLxL5JW9');
check(process.env.HERD_RUN_TURNKEY_DEVNET_POOL_SETUP==='true','Explicit funded devnet setup required');
fs.mkdirSync(dir,{mode:0o700,recursive:true});
const lock=fs.openSync(dir+'/run.lock','wx',0o600);
const read=(file)=>JSON.parse(fs.readFileSync(file,'utf8'));
const save=(name,v)=>fs.writeFileSync(dir+'/'+name+'.json',JSON.stringify(v),{mode:0o600,flag:'wx'});
const has=name=>fs.existsSync(dir+'/'+name+'.json');
function testKey(name){if(!has(name))save(name,Array.from(Keypair.generate().secretKey));return Keypair.fromSecretKey(Uint8Array.from(read(dir+'/'+name+'.json')))}
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
const conn=new Connection(rpc,{commitment:'finalized',disableRetryOnRateLimit:true});
const receipt=async(sig)=>{for(let i=0;i<30;i++){const r=await conn.getTransaction(sig,{commitment:'finalized',maxSupportedTransactionVersion:0});if(r){check(r.meta?.err===null,'Finalized test transaction failed');return r}await sleep(1500)}throw Error('Finality unknown; do not retry')};
try{
 check(await conn.getGenesisHash()==='EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG','Wrong genesis');
 const payer=Keypair.fromSecretKey(Uint8Array.from(read(root+'/funder.json')));
 check(payer.publicKey.toBase58()==='GeEZ6MSk4dmbEVPohnUH5j6mgcaWe7iMzZGVdnf52wie','Wrong test payer');
 const config=testKey('config'),mint=testKey('mint'),recipient=testKey('recipient').publicKey;
 const pool=deriveDbcPoolAddress(NATIVE_MINT,mint.publicKey,config.publicKey),owner=payer.publicKey,c=new DynamicBondingCurveClient(conn,'finalized');
 const expected={config:config.publicKey.toBase58(),pool:pool.toBase58(),mint:mint.publicKey.toBase58(),execution:executor.toBase58(),treasury:treasury.toBase58()};
 if(!has('starting-balance'))save('starting-balance',{lamports:await conn.getBalance(owner,'finalized')});
 const starting=read(dir+'/starting-balance.json').lamports;
 check(starting>=1_500_000_000,'Insufficient isolated funding');
 const floor=Math.max(1_000_000_000,starting-400_000_000);
 const step=async(name,build,extra=[],maximumDebit=50_000_000)=>{
  if(has('tx-'+name)){const prior=read(dir+'/tx-'+name+'.json');const r=await receipt(prior.signature);console.log(name,'RECONCILED',prior.signature);return r}
  check(await conn.getBalance(owner,'finalized')>=floor+maximumDebit,'Test spend reserve floor');
  const built=await build(),tx=new Transaction().add(...built.instructions.map(x=>new TransactionInstruction({programId:new PublicKey(x.programId.toBase58()),keys:x.keys.map(k=>({pubkey:new PublicKey(k.pubkey.toBase58()),isSigner:k.isSigner,isWritable:k.isWritable})),data:Buffer.from(x.data)})));
  tx.feePayer=owner;tx.recentBlockhash=(await conn.getLatestBlockhash('confirmed')).blockhash;tx.sign(payer,...extra);
  const wire=tx.serialize(),signature=bs58.encode(tx.signature);
  const response=await fetch(rpc,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({jsonrpc:'2.0',id:1,method:'simulateTransaction',params:[wire.toString('base64'),{encoding:'base64',sigVerify:true,commitment:'confirmed',accounts:{encoding:'base64',addresses:[owner.toBase58()]}}]}),signal:AbortSignal.timeout(15000)});
  const j=await response.json(),v=j.result?.value;check(v?.err===null&&v.accounts?.[0]?.lamports>=floor,'Simulation or test reserve failed');
  const fee=(await conn.getFeeForMessage(tx.compileMessage(),'confirmed')).value;check(Number.isSafeInteger(fee)&&fee>0&&fee<=50000,'Fee cap');
  const current=await conn.getBalance(owner,'confirmed');check(current-v.accounts[0].lamports+fee<=maximumDebit,'Test per-step debit exceeds allowance');
  save('tx-'+name,{signature});check(await conn.sendRawTransaction(wire,{skipPreflight:false,preflightCommitment:'confirmed',maxRetries:0})===signature,'Signature mismatch');
  const r=await receipt(signature);check(r.meta.preBalances[0]-r.meta.postBalances[0]<=maximumDebit,'Finalized debit exceeds test allowance');console.log(name,'FINALIZED',signature);return r;
 };
 const curve=buildCurveWithMarketCap({initialMarketCap:0.3,migrationMarketCap:1,token:{tokenType:0,tokenBaseDecimal:6,tokenQuoteDecimal:9,tokenAuthorityOption:1,totalTokenSupply:1_000_000_000,leftover:0},fee:{baseFeeParams:{baseFeeMode:0,feeSchedulerParam:{startingFeeBps:330,endingFeeBps:330,numberOfPeriod:0,totalDuration:0}},dynamicFeeEnabled:false,collectFeeMode:0,creatorTradingFeePercentage:0,poolCreationFee:0,enableFirstSwapWithMinFee:false},migration:{migrationOption:1,migrationFeeOption:6,migrationFee:{feePercentage:0,creatorFeePercentage:0},migratedPoolFee:{collectFeeMode:0,dynamicFee:0,poolFeeBps:330,baseFeeMode:0}},liquidityDistribution:{partnerPermanentLockedLiquidityPercentage:100,partnerLiquidityPercentage:0,creatorPermanentLockedLiquidityPercentage:0,creatorLiquidityPercentage:0},lockedVesting:{totalLockedVestingAmount:0,numberOfVestingPeriod:0,cliffUnlockAmount:0,totalVestingDuration:0,cliffDurationFromMigrationTime:0},activationType:0});
 validateConfigParameters({...curve,leftoverReceiver:treasury},{feeClaimer:executor});
 await step('config',()=>c.partner.createConfig({...curve,config:config.publicKey,feeClaimer:executor,leftoverReceiver:treasury,quoteMint:NATIVE_MINT,payer:owner}),[config]);
 await step('pool',()=>c.creator.createPool({name:'HERD TURNKEY DEVNET TEST ONLY',symbol:'HERDTEST',uri:'',payer:owner,poolCreator:owner,config:config.publicKey,baseMint:mint.publicKey}),[mint]);
 const base=getAssociatedTokenAddressSync(mint.publicKey,executor),wrapped=getAssociatedTokenAddressSync(NATIVE_MINT,executor);
 await step('claim-atas',()=>new Transaction().add(createAssociatedTokenAccountIdempotentInstruction(owner,base,executor,mint.publicKey),createAssociatedTokenAccountIdempotentInstruction(owner,wrapped,executor,NATIVE_MINT)));
 const cfg=await c.state.getPoolConfig(config.publicKey),v=await c.state.getPool(pool);
 check(reviewDbcConfig({config:cfg,pool:v,expected}).status==='dbc-read-only-configuration-matches'&&cfg.partnerPermanentLockedLiquidityPercentage===100&&cfg.feeClaimer.equals(executor),'Invalid test scope');
 const buy=await step('buyer-swap',async()=>{const virtualPool=await c.state.getPool(pool),amountIn=new BN(250_000_000),q=c.pool.swapQuote({virtualPool,config:cfg,swapBaseForQuote:false,amountIn,slippageBps:100,hasReferral:false,currentPoint:new BN(await conn.getSlot('confirmed'))});check(q.minimumAmountOut.gt(new BN(0)),'No quote');return c.pool.swap({owner,payer:owner,pool,amountIn,minimumAmountOut:q.minimumAmountOut,swapBaseForQuote:false,referralTokenAccount:null})},[],260_000_000);
 const [configAccount,poolAccount]=await Promise.all([conn.getAccountInfo(config.publicKey,'finalized'),conn.getAccountInfo(pool,'finalized')]);
 check(configAccount?.owner.equals(DYNAMIC_BONDING_CURVE_PROGRAM_ID)&&poolAccount?.owner.equals(DYNAMIC_BONDING_CURVE_PROGRAM_ID),'Bad pool owners');
 const decoded=c.program.coder.accounts.decode('virtualPool',poolAccount.data),state=decoded.poolState??decoded;
 check(state.partnerBaseFee.toString()==='0'&&state.partnerQuoteFee.toString()==='6600000','Unexpected claim balance');
 const report={status:'turnkey-devnet-pool-funded',network:'devnet',...expected,buyer:owner.toBase58(),recipient:recipient.toBase58(),buyerSignature:read(dir+'/tx-buyer-swap.json').signature,buyerSlot:buy.slot,buyerBlockTime:buy.blockTime,partnerFeeLamports:state.partnerQuoteFee.toString(),baseAta:base.toBase58(),wrappedAta:wrapped.toBase58(),startingTestBalanceLamports:starting,remainingTestBalanceLamports:await conn.getBalance(owner,'finalized'),mainnetReady:false};
 if(!has('public-scope'))save('public-scope',report);console.log(JSON.stringify(report));
}catch(e){console.error('Devnet setup stopped:',e.message);process.exitCode=1}
finally{fs.closeSync(lock);fs.unlinkSync(dir+'/run.lock')}
