import {Connection,PublicKey} from '@solana/web3.js';
import {DynamicBondingCurveClient,DYNAMIC_BONDING_CURVE_PROGRAM_ID,PROTOCOL_FEE_PERCENT,FEE_DENOMINATOR} from '@meteora-ag/dynamic-bonding-curve-sdk';
import {pathToFileURL} from 'node:url';
const mainnet='5eykt4UsFv8P8NJdTREpY1vzqKqZKvdpKuc147dw2N9d';
const wsol='So11111111111111111111111111111111111111112';
const checked=(v)=>{if(!v)throw Error('review assertion')};
const pk=v=>new PublicKey(v).toBase58();
const num=v=>BigInt(v.toString());
const equal=(a,b)=>pk(a)===pk(b);
export function reviewDbcConfig({config,pool,expected}){
 const result={status:'dbc-config-review-blocked',checks:{},network:'mainnet-beta',mainnetReady:false,transactionsSent:0};
 try{
  const execution=pk(expected.execution),treasury=pk(expected.treasury);checked(execution!==treasury);
  const c=config,p=pool?.poolState??pool;
  const percent=c.creatorTradingFeePercentage;
  checked(Number.isInteger(percent)&&percent>=0&&percent<=100);
  const b=c.poolFees.baseFee,d=c.poolFees.dynamicFee;
  const checks=result.checks;
  checks.quoteSol=equal(c.quoteMint,wsol);
  checks.static330Bps=num(b.cliffFeeNumerator)===33000000n&&b.baseFeeMode===0&&num(b.firstFactor)===0n&&num(b.secondFactor)===0n&&num(b.thirdFactor)===0n&&d.initialized===0&&FEE_DENOMINATOR===1000000000;
  checks.protocolFee20Percent=PROTOCOL_FEE_PERCENT===20;
  checks.quoteOnlyFees=c.collectFeeMode===0;
  checks.noTransferTax=c.transferFeeBasisPoints===0&&c.tokenType===0;
  checks.partnerClaimAuthority=percent===100||equal(c.feeClaimer,execution);
  checks.creatorClaimAuthority=percent===0||Boolean(p&&equal(p.creator,execution));
  checks.migrationToDammV2=c.migrationOption===1;
  checks.migrationStatic330Bps=c.migrationFeeOption===6&&c.migratedPoolFeeBps===330&&c.migratedDynamicFee===0&&c.migratedPoolBaseFeeMode===0&&c.migratedCollectFeeMode===0;
  checks.poolConfigIdentity=Boolean(p&&equal(p.config,expected.config));
  checks.mintIdentity=Boolean(p&&expected.mint&&equal(p.baseMint,expected.mint));
  checks.unmigrated=Boolean(p&&p.isMigrated===0);
  result.expectedGrossBps=330;result.expectedMeteoraBps=66;result.expectedNetBps=264;result.airdropBps=120;result.rewardBps=144;
  result.creatorTradingFeePercentage=percent;
  result.status=Object.values(checks).every(Boolean)?'dbc-read-only-configuration-matches':'dbc-config-review-blocked';
  // Even matching config is NOT proof of actual entitlement at the migrated position,
  // complete history, collectible fee amounts, reward liabilities or a signing authorization.
  result.migratedPositionAuthorityVerified=false;
 }catch{}
 return result;
}
function makeConnection(url,fetchImpl=fetch){
 const u=new URL(url);
 checked(u.protocol==='https:'&&u.hostname==='mainnet.helius-rpc.com'&&u.pathname==='/'&&!u.username&&!u.password&&!u.port&&!u.hash&&u.searchParams.get('api-key')&&[...u.searchParams.keys()].length===1);
 let calls=0;
 return new Connection(u.href,{commitment:'finalized',disableRetryOnRateLimit:true,fetch:async(input,init)=>{
  checked(String(input)===u.href&&++calls<=5&&init?.method==='POST');
  const req=JSON.parse(init.body);checked(!Array.isArray(req)&&['getGenesisHash','getAccountInfo'].includes(req.method));
  return fetchImpl(input,{...init,redirect:'error',signal:AbortSignal.timeout(15000)});
 }});
}
export async function inspectMainnetDbc({env=process.env,fetchImpl=fetch}={}){
 const blocked={status:'dbc-read-only-preflight-blocked',network:'mainnet-beta',mainnetReady:false,transactionsSent:0};
 try{
  checked(env.HERD_ENABLE_TRANSACTIONS==='false');
  const expected={config:pk(env.HERD_DBC_CONFIG),pool:pk(env.HERD_DBC_POOL),mint:pk(env.HERD_MINT),execution:pk(env.HERD_EXECUTION_WALLET),treasury:pk(env.HERD_TREASURY_WALLET)};
  const connection=makeConnection(env.HERD_MAINNET_RPC_URL,fetchImpl);
  checked(await connection.getGenesisHash()===mainnet);
  const client=new DynamicBondingCurveClient(connection,'finalized');
  const configAccount=await connection.getAccountInfo(new PublicKey(expected.config),'finalized');
  const poolAccount=await connection.getAccountInfo(new PublicKey(expected.pool),'finalized');
  checked(configAccount?.owner.equals(DYNAMIC_BONDING_CURVE_PROGRAM_ID)&&poolAccount?.owner.equals(DYNAMIC_BONDING_CURVE_PROGRAM_ID)&&!configAccount.executable&&!poolAccount.executable);
  const config=client.program.coder.accounts.decode('poolConfig',configAccount.data),pool=client.program.coder.accounts.decode('virtualPool',poolAccount.data);
  return {...reviewDbcConfig({config,pool,expected}),accountOwnerVerified:true,mainnetGenesisVerified:true};
 }catch{return blocked}
}
if(process.argv[1]&&pathToFileURL(process.argv[1]).href===import.meta.url){
 console.log(JSON.stringify(await inspectMainnetDbc()));
}
