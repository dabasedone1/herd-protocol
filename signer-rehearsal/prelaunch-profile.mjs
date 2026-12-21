// Offline mainnet launch profile only. No RPC, credentials, key generation,
// transaction construction, signing, deployment or broadcast.
export const PROFILE=Object.freeze({
 network:'mainnet-beta',symbol:'HERD',name:'HERD',supply:1000000000,decimals:6,
 initialMarketCapSol:30,initialPurchaseSol:5,liquidityLockPercent:100,
 totalFeeBps:330,airdropBps:120,rewardBps:144,protocolBps:66,rewardIntervalSeconds:900
});
const check=(b,m)=>{if(!b)throw Error(m)};
const decimal=n=>n?.toString(10);
export function previewLaunchProfile({migrationMarketCapSol,transactionsEnabled,sdk}={}){
 const base={mode:'offline-preview',profile:PROFILE,mainnetReady:false,signingAuthorized:false,transactionsSent:0,productionSpendableLamports:'0'};
 if(transactionsEnabled!==false)return {...base,status:'unsafe-mode'};
 if(migrationMarketCapSol==null)return {...base,status:'migration-market-cap-unconfirmed'};
 try{
  check(typeof migrationMarketCapSol==='number'&&Number.isFinite(migrationMarketCapSol)&&migrationMarketCapSol>PROFILE.initialMarketCapSol&&migrationMarketCapSol<=1e6,'invalid migration market cap');
  const D=sdk;
  check(D.PROTOCOL_FEE_PERCENT===20&&PROFILE.totalFeeBps*D.PROTOCOL_FEE_PERCENT/100===PROFILE.protocolBps&&PROFILE.airdropBps+PROFILE.rewardBps+PROFILE.protocolBps===PROFILE.totalFeeBps,'fee arithmetic');
  const c=D.buildCurveWithMarketCap({
   initialMarketCap:PROFILE.initialMarketCapSol,migrationMarketCap:migrationMarketCapSol,
   token:{tokenType:D.TokenType.SPLToken,tokenBaseDecimal:PROFILE.decimals,tokenQuoteDecimal:9,tokenAuthorityOption:D.TokenAuthorityOption.Immutable,totalTokenSupply:PROFILE.supply,leftover:0},
   fee:{baseFeeParams:{baseFeeMode:D.BaseFeeMode.FeeSchedulerLinear,feeSchedulerParam:{startingFeeBps:330,endingFeeBps:330,numberOfPeriod:0,totalDuration:0}},dynamicFeeEnabled:false,collectFeeMode:D.CollectFeeMode.QuoteToken,creatorTradingFeePercentage:0,poolCreationFee:0,enableFirstSwapWithMinFee:false},
   migration:{migrationOption:D.MigrationOption.MET_DAMM_V2,migrationFeeOption:D.MigrationFeeOption.Customizable,migrationFee:{feePercentage:0,creatorFeePercentage:0},migratedPoolFee:{collectFeeMode:D.MigratedCollectFeeMode.QuoteToken,dynamicFee:D.DammV2DynamicFeeMode.Disabled,poolFeeBps:330}},
   liquidityDistribution:{partnerLiquidityPercentage:0,partnerPermanentLockedLiquidityPercentage:100,creatorLiquidityPercentage:0,creatorPermanentLockedLiquidityPercentage:0},
   lockedVesting:{totalLockedVestingAmount:0,numberOfVestingPeriod:0,cliffUnlockAmount:0,totalVestingDuration:0,cliffDurationFromMigrationTime:0},activationType:D.ActivationType.Timestamp
  });
  const b=c.poolFees.baseFee;
  check(decimal(b.cliffFeeNumerator)==='33000000'&&b.baseFeeMode===D.BaseFeeMode.FeeSchedulerLinear&&decimal(b.firstFactor)==='0'&&decimal(b.secondFactor)==='0'&&decimal(b.thirdFactor)==='0'&&c.poolFees.dynamicFee===null&&c.collectFeeMode===D.CollectFeeMode.QuoteToken&&c.creatorTradingFeePercentage===0,'fee mismatch');
  check(c.partnerPermanentLockedLiquidityPercentage===100&&c.partnerLiquidityPercentage===0&&c.creatorLiquidityPercentage===0&&c.creatorPermanentLockedLiquidityPercentage===0,'liquidity mismatch');
  check(c.tokenType===D.TokenType.SPLToken&&c.tokenUpdateAuthority===D.TokenAuthorityOption.Immutable&&c.tokenDecimal===6&&decimal(c.tokenSupply.preMigrationTokenSupply)==='1000000000000000'&&decimal(c.tokenSupply.postMigrationTokenSupply)==='1000000000000000','token mismatch');
  check(c.migrationOption===D.MigrationOption.MET_DAMM_V2&&c.migrationFeeOption===D.MigrationFeeOption.Customizable&&c.migratedPoolFee.poolFeeBps===330&&c.migratedPoolFee.dynamicFee===D.DammV2DynamicFeeMode.Disabled&&c.migratedPoolFee.collectFeeMode===D.MigratedCollectFeeMode.QuoteToken&&c.migrationFee.feePercentage===0,'migration mismatch');
  const expected=D.getSqrtPriceFromMarketCap(PROFILE.initialMarketCapSol,PROFILE.supply,PROFILE.decimals,9);
  const delta=BigInt(decimal(c.sqrtStartPrice))-BigInt(decimal(expected));
  // SDK rounding introduces a small difference in sqrt-price. Bound it to 1e-8 relative.
  check((delta<0n?-delta:delta)*100000000n<=BigInt(decimal(expected)),'starting market cap mismatch');
  const threshold=BigInt(decimal(c.migrationQuoteThreshold));
  check(threshold>BigInt(PROFILE.initialPurchaseSol)*1000000000n,'initial purchase could graduate pool');
  return {...base,status:'offline-curve-preview-verified',migrationMarketCapSol,migrationQuoteThresholdLamports:threshold.toString(),sqrtStartPrice:decimal(c.sqrtStartPrice),fullSdkCurve:c};
 }catch{return {...base,status:'curve-preview-blocked'}}
}
