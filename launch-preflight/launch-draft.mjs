import {buildCurveWithMarketCap,validateConfigParameters,getQuoteFromInputAmount,PROTOCOL_FEE_PERCENT} from '@meteora-ag/dynamic-bonding-curve-sdk';
import {PublicKey} from '@solana/web3.js';
import BN from 'bn.js';
import {pathToFileURL} from 'node:url';
const check=(condition,message)=>{if(!condition)throw Error(message)};
const nat=n=>typeof n==='number'&&Number.isFinite(n)&&n>0;
const atomic=n=>BigInt(n.toString());
// Pure calculation only. No provider, keypair, network call, signing or broadcast.
export function draftLaunch({solUsd,executionWallet,treasuryWallet}){
 check(nat(solUsd),'A fresh, independently confirmed SOL/USD price is required at launch');
 const execution=new PublicKey(executionWallet),treasury=new PublicKey(treasuryWallet);
 check(!execution.equals(treasury)&&!execution.equals(PublicKey.default)&&!treasury.equals(PublicKey.default),'Separate non-default public wallets required');
 const migrationMarketCap=33000/solUsd;
 check(migrationMarketCap>30,'Graduation must exceed starting market cap');
 const input={initialMarketCap:30,migrationMarketCap,
 token:{tokenType:0,tokenBaseDecimal:6,tokenQuoteDecimal:9,tokenAuthorityOption:1,totalTokenSupply:1_000_000_000,leftover:0},
 fee:{baseFeeParams:{baseFeeMode:0,feeSchedulerParam:{startingFeeBps:330,endingFeeBps:330,numberOfPeriod:0,totalDuration:0}},dynamicFeeEnabled:false,collectFeeMode:0,creatorTradingFeePercentage:0,poolCreationFee:0,enableFirstSwapWithMinFee:false},
 migration:{migrationOption:1,migrationFeeOption:6,migrationFee:{feePercentage:0,creatorFeePercentage:0},migratedPoolFee:{collectFeeMode:0,dynamicFee:0,poolFeeBps:330,baseFeeMode:0}},
 liquidityDistribution:{partnerPermanentLockedLiquidityPercentage:100,partnerLiquidityPercentage:0,creatorPermanentLockedLiquidityPercentage:0,creatorLiquidityPercentage:0},
 lockedVesting:{totalLockedVestingAmount:0,numberOfVestingPeriod:0,cliffUnlockAmount:0,totalVestingDuration:0,cliffDurationFromMigrationTime:0},activationType:0};
 const config=buildCurveWithMarketCap(input);
 validateConfigParameters({...config,leftoverReceiver:treasury},{feeClaimer:execution});
 check(atomic(config.tokenSupply.preMigrationTokenSupply)===1000000000000000n&&atomic(config.tokenSupply.postMigrationTokenSupply)===1000000000000000n,'Supply mismatch');
 check(atomic(config.poolFees.baseFee.cliffFeeNumerator)===33000000n&&config.migratedPoolFee.poolFeeBps===330&&config.partnerPermanentLockedLiquidityPercentage===100&&config.creatorTradingFeePercentage===0,'Fee or lock mismatch');
 check(PROTOCOL_FEE_PERCENT===20,'Protocol fee differs');
 const q=getQuoteFromInputAmount({config,swapBaseForQuote:false,amountIn:new BN('5000000000'),slippageBps:0,hasReferral:false,currentPoint:new BN(0)});
 check(atomic(q.amountLeft)===0n&&atomic(q.includedFeeInputAmount)===5000000000n&&atomic(q.tradingFee)+atomic(q.protocolFee)===165000000n&&atomic(q.protocolFee)===33000000n,'5 SOL quote not fully executable at agreed fee');
 check(atomic(q.excludedFeeInputAmount)<atomic(config.migrationQuoteThreshold),'Initial buy would trigger migration; manual review required');
 return {status:'unsigned-local-draft-validated',mainnetReady:false,transactionsSent:0,solUsdInput:solUsd,priceFreshnessVerified:false,migrationMarketCapSol:migrationMarketCap,migrationMarketCapUsdTarget:33000,initialMarketCapSol:30,totalSupply:1_000_000_000,initialBuyLamports:'5000000000',initialBuyTokenAtomic:q.outputAmount.toString(),initialBuyTradingFeeLamports:'165000000',initialBuyProtocolFeeLamports:'33000000',initialBuyProjectFeeLamports:'132000000',migrationQuoteThresholdLamports:config.migrationQuoteThreshold.toString(),partnerPermanentLockedLiquidityPercentage:100,projectFeeClaimAuthority:execution.toBase58(),leftoverReceiver:treasury.toBase58(),migrationPositionOwnershipVerified:false,config};
}
if(process.argv[1]&&pathToFileURL(process.argv[1]).href===import.meta.url){
 try{const {config,...summary}=draftLaunch({solUsd:Number(process.env.HERD_SOL_USD_PREVIEW),executionWallet:process.env.HERD_EXECUTION_WALLET,treasuryWallet:process.env.HERD_TREASURY_WALLET});console.log(JSON.stringify(summary));}
 catch{console.error('Launch draft blocked: require valid public addresses and an explicit SOL/USD preview price. No transaction created.');process.exitCode=1}
}
