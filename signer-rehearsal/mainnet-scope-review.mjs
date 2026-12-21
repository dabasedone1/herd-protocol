// Public configuration and finalized account validation only. No fund movement,
// transaction draft, approval, policy installation, or production enablement.
import {createHash} from 'node:crypto';
import {combineScopeEvidence} from './combined-scope-evidence.mjs';
import {corroboratePrelaunchScope} from './finalized-scope-witness.mjs';
import {Connection,PublicKey} from '@solana/web3.js';
import {DynamicBondingCurveClient,DYNAMIC_BONDING_CURVE_PROGRAM_ID,deriveDbcPoolAddress,deriveDbcTokenVaultAddress,PROTOCOL_FEE_PERCENT} from '@meteora-ag/dynamic-bonding-curve-sdk';
import {SCOPE,GENESIS} from './claim-route-scope.mjs';
const MAINNET='5eykt4UsFv8P8NJdTREpY1vzqKqZKvdpKuc147dw2N9d',WSOL='So11111111111111111111111111111111111111112',TOKEN='TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA';
const check=(x,m)=>{if(!x)throw Error(m)},pk=x=>new PublicKey(x),nat=x=>Number.isSafeInteger(x)&&x>=0;
const pub=x=>{check(typeof x==='string'&&String(pk(x))===x&&!pk(x).equals(PublicKey.default),'invalid public address');return x};
export function validatePublicScope(s){
 check(s?.network==='devnet'||s?.network==='mainnet-beta','invalid network');
 const scope={network:s.network,execution:pub(s.execution),treasury:pub(s.treasury),mint:pub(s.mint),config:pub(s.config),dbcPool:pub(s.dbcPool)};
 check(scope.execution===SCOPE.execution&&scope.treasury===SCOPE.treasury,'unapproved custody addresses');
 check(new Set([scope.execution,scope.treasury,scope.mint,scope.config,scope.dbcPool,WSOL,TOKEN,String(DYNAMIC_BONDING_CURVE_PROGRAM_ID)]).size===8,'scope alias');
 check(String(deriveDbcPoolAddress(pk(WSOL),pk(scope.mint),pk(scope.config)))===scope.dbcPool,'pool PDA mismatch');
 if(scope.network==='mainnet-beta')check(![scope.mint,scope.config,scope.dbcPool].some(x=>[SCOPE.mint,SCOPE.config,SCOPE.dbcPool].includes(x)),'devnet address cannot bind mainnet');
 return scope;
}
export function reviewScopeConfig(scope,input){
 const s=validatePublicScope(scope),c=input.config,p=input.pool?.poolState??input.pool,b=c?.poolFees?.baseFee;
 const checks={
  poolConfigIdentity:String(p?.config)===s.config&&String(p?.baseMint)===s.mint,
  vaultIdentity:String(p?.baseVault)===String(deriveDbcTokenVaultAddress(pk(s.dbcPool),pk(s.mint)))&&String(p?.quoteVault)===String(deriveDbcTokenVaultAddress(pk(s.dbcPool),pk(WSOL))),
  quoteOnly:String(c?.quoteMint)===WSOL&&c?.quoteTokenFlag===0&&c?.collectFeeMode===0,
  legacyToken:c?.tokenType===0&&c?.transferFeeBasisPoints===0,
  feeAuthority:String(c?.feeClaimer)===s.execution&&c?.creatorTradingFeePercentage===0,
  treasuryReceiver:String(c?.leftoverReceiver)===s.treasury,
  staticFee330Bps:String(b?.cliffFeeNumerator)==='33000000'&&b?.baseFeeMode===0&&String(b?.firstFactor)==='0'&&String(b?.secondFactor)==='0'&&String(b?.thirdFactor)==='0'&&c?.poolFees?.dynamicFee?.initialized===0&&PROTOCOL_FEE_PERCENT===20,
  permanentLock100:c?.partnerPermanentLockedLiquidityPercentage===100&&c?.partnerLiquidityPercentage===0&&c?.creatorPermanentLockedLiquidityPercentage===0&&c?.creatorLiquidityPercentage===0,
  migrationProfile:c?.migrationOption===1&&c?.migrationFeeOption===6&&c?.migratedPoolFeeBps===330&&c?.migratedDynamicFee===0&&c?.migratedPoolBaseFeeMode===0&&c?.migratedCollectFeeMode===0,
  unmigrated:p?.isMigrated===0&&BigInt(String(c?.migrationQuoteThreshold??0))>0n,
  mintSupplyAndDecimals:input.mintSupply==='1000000000000000'&&input.mintDecimals===6&&input.mintInitialized===true
 };
 return {status:Object.values(checks).every(Boolean)?'scope-configuration-verified':'scope-configuration-mismatch',checks,mainnetReady:false,signingAuthorized:false,transactionsSent:0};
}
export async function inspectPublicScope(conn,scope){
 const s=validatePublicScope(scope);
 check(await conn.getGenesisHash()===(s.network==='devnet'?GENESIS:MAINNET),'genesis mismatch');
 const r=await conn.getMultipleAccountsInfoAndContext([pk(s.config),pk(s.dbcPool),pk(s.mint)],'finalized'),[ca,pa,ma]=r.value;
 check(nat(r.context?.slot)&&ca?.owner.equals(DYNAMIC_BONDING_CURVE_PROGRAM_ID)&&pa?.owner.equals(DYNAMIC_BONDING_CURVE_PROGRAM_ID)&&String(ma?.owner)===TOKEN&&!ca.executable&&!pa.executable&&!ma.executable&&ma.data.length===82,'invalid finalized account owners');
 const sdk=new DynamicBondingCurveClient(conn,'finalized');
 const config=sdk.program.coder.accounts.decode('poolConfig',ca.data),pool=sdk.program.coder.accounts.decode('virtualPool',pa.data);
 return {...reviewScopeConfig(s,{config,pool,mintSupply:String(ma.data.readBigUInt64LE(36)),mintDecimals:ma.data[44],mintInitialized:ma.data[45]===1}),network:s.network,accountDigests:Object.fromEntries([['config',ca],['pool',pa],['mint',ma]].map(([key,account])=>[key,createHash('sha256').update(account.data).digest('hex')])),finalizedSlot:r.context.slot,mainnetGenesisVerified:s.network==='mainnet-beta',independentProviderVerified:false,migratedPositionAuthorityVerified:false,launchPriceAndInitialPurchaseVerified:false};
}
const fields=['HERD_MAINNET_MINT','HERD_MAINNET_DBC_CONFIG','HERD_MAINNET_DBC_POOL'];
export async function runMainnetScopeGate(env=process.env,{makeConnection=(url)=>new Connection(url,{commitment:'finalized',disableRetryOnRateLimit:true})}={}){
 const base={component:'herd-mainnet-scope-gate',network:'mainnet-beta',mainnetReady:false,signingAuthorized:false,transactionsSent:0,productionSpendableLamports:'0'};
 if(env.HERD_ENABLE_TRANSACTIONS!=='false')return {...base,status:'scope-gate-disabled-unsafe-mode'};
 const missing=fields.filter(k=>!env[k]);
 if(missing.length)return {...base,status:'mainnet-scope-unbound',missing};
 try{
  const scope=validatePublicScope({network:'mainnet-beta',execution:env.HERD_EXECUTION_WALLET,treasury:env.HERD_TREASURY_WALLET,mint:env.HERD_MAINNET_MINT,config:env.HERD_MAINNET_DBC_CONFIG,dbcPool:env.HERD_MAINNET_DBC_POOL});
  // One public endpoint for read-only scope checks; no signer API access.
  const report=await inspectPublicScope(makeConnection('https://api.mainnet-beta.solana.com'),scope);
  const witness=await combineScopeEvidence({report,scope,env,corroborate:corroboratePrelaunchScope});
  return {...base,...report,witness,component:base.component,blockers:['independent_provider_required','initial_launch_receipt_review_required','migrated_position_review_required','production_policy_review_required','production_execution_disabled']};
 }catch{return {...base,status:'mainnet-scope-verification-blocked'}}
}
export async function reviewDevnetScopeGate(){
 try{return {component:'herd-devnet-scope-gate',...(await inspectPublicScope(new Connection('https://api.devnet.solana.com',{commitment:'finalized',disableRetryOnRateLimit:true}),SCOPE))}}
 catch{return {component:'herd-devnet-scope-gate',status:'scope-gate-blocked',mainnetReady:false,transactionsSent:0}}
}
