// Offline approval preview only. Never sign, send, broadcast, persist keys, or
// fetch credentials. The zero blockhash intentionally prevents live execution.
import {Connection,PublicKey,Transaction} from '@solana/web3.js';
import {DynamicBondingCurveClient,deriveDbcPoolAddress,DYNAMIC_BONDING_CURVE_PROGRAM_ID} from '@meteora-ag/dynamic-bonding-curve-sdk';
import BN from 'bn.js';
import {createHash} from 'node:crypto';
import {draftLaunch} from './launch-draft.mjs';
import {pathToFileURL} from 'node:url';
export const APPROVED=Object.freeze({deployer:'6ixpHZ1PZLD58VPpCGEm6apnHUe5CpdYp8E9mPGRt7jg',execution:'FdAch9AJ35ZkJ1EWRJxiwT5rJ6BpXSV6gp1HFLMeCneQ',treasury:'Hr2TuCPNbzf7YUYXLoBwY2t1R6mVz1P7jtVVaLxL5JW9'});
const WSOL=new PublicKey('So11111111111111111111111111111111111111112'),TOKEN=new PublicKey('TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA');
const BLOCKHASH=PublicKey.default.toBase58(),check=(x,m)=>{if(!x)throw Error(m)},pk=x=>{check(typeof x==='string'&&String(new PublicKey(x))===x&&x!==BLOCKHASH,'invalid public key');return new PublicKey(x)};
const sha=x=>createHash('sha256').update(x).digest('hex');
function offlineConnection(){
 const c=new Connection('https://api.mainnet-beta.solana.com',{fetch:async()=>{throw Error('Offline preview forbids RPC')}});
 const mint=Buffer.alloc(82);mint[44]=9;mint[45]=1;
 // Assumes an ordinary legacy WSOL mint and absent ATAs only for preview.
 // Fresh finalized account verification and simulation are required for live use.
 c.getAccountInfo=async address=>address.equals(WSOL)?{data:mint,owner:TOKEN,executable:false,lamports:1,rentEpoch:0}:null;
 c.getEpochInfo=async()=>({epoch:0});
 return c;
}
export async function prepareLaunchPreview({mint,config,metadataUri,solUsd,slippageBps,transactionsEnabled}){
 check(transactionsEnabled===false,'Disabled transactions required');
 const payer=pk(APPROVED.deployer),execution=pk(APPROVED.execution),treasury=pk(APPROVED.treasury),baseMint=pk(mint),configKey=pk(config);
 const devnetAddresses=new Set(['5z9sLQn77dKb9rcHXNBAMLBQoXGkfsxskjrg8Jv3822j','APLvVFtamP6MBK3fkL7v5x56L81u3YvqNPJFpZVwGk9q','BU35kGNR7oU9pWYpaHVprVHnqerWpm6vBxsfu9eTcMjY','DQR6KqSbACF2LfY1oq8SJsJhLUQpCa4Eg26PgL1aHaNc']);
 check(!devnetAddresses.has(mint)&&!devnetAddresses.has(config),'devnet scope reuse forbidden');
 check(new Set([payer,execution,treasury,baseMint,configKey,WSOL].map(String)).size===6,'aliased launch addresses');
 check(Number.isInteger(slippageBps)&&slippageBps>=0&&slippageBps<=100,'Explicit 0–1% preview slippage required');
 const uri=new URL(metadataUri);check(uri.protocol==='https:'&&!uri.username&&!uri.password&&!uri.hash&&Buffer.byteLength(metadataUri)<=200,'Public HTTPS metadata URI required');
 const d=draftLaunch({solUsd,executionWallet:String(execution),treasuryWallet:String(treasury)});
 const min=BigInt(d.initialBuyTokenAtomic)*BigInt(10000-slippageBps)/10000n;
 check(min>0n,'no minimum buy output');
 const sdk=new DynamicBondingCurveClient(offlineConnection(),'finalized');
 const {createConfigTx,createPoolWithFirstBuyTx}=await sdk.partner.createConfigAndPoolWithFirstBuy({...d.config,config:configKey,feeClaimer:execution,leftoverReceiver:treasury,quoteMint:WSOL,payer,preCreatePoolParam:{name:'HERD',symbol:'HERD',uri:metadataUri,poolCreator:payer,baseMint},firstBuyParam:{buyer:payer,receiver:payer,buyAmount:new BN('5000000000'),minimumAmountOut:new BN(String(min)),referralTokenAccount:null}});
 const pool=deriveDbcPoolAddress(WSOL,baseMint,configKey);
 function summarize(t,signer,kind){
  const tx=new Transaction({feePayer:payer,recentBlockhash:BLOCKHASH}).add(...t.instructions.map(i=>({programId:new PublicKey(i.programId.toBase58()),keys:i.keys.map(k=>({pubkey:new PublicKey(k.pubkey.toBase58()),isSigner:k.isSigner,isWritable:k.isWritable})),data:Buffer.from(i.data)})));
  const m=tx.compileMessage(),signers=m.accountKeys.slice(0,m.header.numRequiredSignatures).map(String);
  check(signers.length===2&&signers[0]===String(payer)&&signers.includes(String(signer)),'unexpected transaction signers');
  const bytes=tx.serialize({requireAllSignatures:false,verifySignatures:false});
  check(bytes.length<=1232,'transaction exceeds packet limit');
  const instructions=tx.instructions.map(i=>({program:String(i.programId),discriminator:i.data.subarray(0,8).toString('hex'),accounts:i.keys.map(k=>String(k.pubkey))}));
  return {kind,signers,wireBytes:bytes.length,messageSha256:sha(m.serialize()),instructions};
 }
 const tx1=summarize(createConfigTx,configKey,'create-config'),tx2=summarize(createPoolWithFirstBuyTx,baseMint,'create-pool-and-first-buy');
 check(tx1.instructions.length===1&&tx1.instructions[0].program===String(DYNAMIC_BONDING_CURVE_PROGRAM_ID)&&tx1.instructions[0].accounts.includes(String(execution))&&tx1.instructions[0].accounts.includes(String(treasury)),'configuration authority mismatch');
 const buys=createPoolWithFirstBuyTx.instructions.filter(i=>String(i.programId)===String(DYNAMIC_BONDING_CURVE_PROGRAM_ID)&&i.data.subarray(0,8).toString('hex')==='f8c69e91e17587c8');
 check(buys.length===1&&buys[0].data.readBigUInt64LE(8)===5000000000n&&buys[0].data.readBigUInt64LE(16)===min&&buys[0].keys.some(k=>String(k.pubkey)===String(pool)),'initial swap mismatch');
 return {status:'offline-launch-approval-preview',name:'HERD',symbol:'HERD',...APPROVED,mint,config,pool:String(pool),metadataUri,metadataVerified:false,solUsdPreview:solUsd,priceFreshnessVerified:false,startingMarketCapSol:d.initialMarketCapSol,migrationUsdTarget:d.migrationMarketCapUsdTarget,migrationMarketCapSol:d.migrationMarketCapSol,migrationQuoteThresholdLamports:d.migrationQuoteThresholdLamports,tokenSupply:d.totalSupply,grossFeeBps:330,meteoraBps:66,airdropBps:120,rewardsBps:144,permanentLiquidityLockPercent:100,initialBuyLamports:d.initialBuyLamports,expectedOutputAtomic:d.initialBuyTokenAtomic,minimumOutputAtomic:String(min),slippageBps,transactions:[tx1,tx2],assumedAbsentAtas:true,liveFundingVerified:false,liveSimulationVerified:false,requiresFreshBlockhash:true,signingAuthorized:false,mainnetReady:false,transactionsSent:0};
}
if(process.argv[1]&&pathToFileURL(process.argv[1]).href===import.meta.url){
 try{console.log(JSON.stringify(await prepareLaunchPreview({mint:process.env.HERD_MAINNET_MINT,config:process.env.HERD_MAINNET_DBC_CONFIG,metadataUri:process.env.HERD_METADATA_URI,solUsd:Number(process.env.HERD_SOL_USD_PREVIEW),slippageBps:process.env.HERD_LAUNCH_SLIPPAGE_BPS?.trim()?Number(process.env.HERD_LAUNCH_SLIPPAGE_BPS):NaN,transactionsEnabled:process.env.HERD_ENABLE_TRANSACTIONS==='false'?false:true}),null,2))}catch{console.error('Launch preview blocked; valid public addresses, metadata URI, price, and explicit slippage required. No transaction sent.');process.exitCode=1}
}
