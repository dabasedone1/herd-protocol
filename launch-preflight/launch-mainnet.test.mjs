import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,writeFileSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {Connection,Keypair,PublicKey,TransactionInstruction} from '@solana/web3.js';
import {DynamicBondingCurveClient,deriveDbcPoolAddress} from '@meteora-ag/dynamic-bonding-curve-sdk';
import BN from 'bn.js';
import {base58Decode,readKeypair,launchSettings,checkMetadata,verifyLaunchTransactions,checkOnChainConfig,FIRST_BUY_LAMPORTS} from './launch-mainnet.mjs';
import {APPROVED} from './prepare-mainnet-launch.mjs';
import {draftLaunch} from './launch-draft.mjs';

const B58='123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';
function b58encode(bytes){let n=BigInt('0x'+Buffer.from(bytes).toString('hex'));let out='';while(n>0n){out=B58[Number(n%58n)]+out;n/=58n}for(const x of bytes){if(x!==0)break;out='1'+out}return out}
const WSOL=new PublicKey('So11111111111111111111111111111111111111112');
const BASE={HERD_RPC_URL:'https://rpc.example.com/?api-key=x',HERD_DEPLOYER_KEYPAIR:'/tmp/deployer.json',HERD_SOL_USD:'150',HERD_LAUNCH_SLIPPAGE_BPS:'100',HERD_METADATA_URI:'https://ipfs.io/ipfs/bafy/herd.json'};

test('base58Decode matches public keys, including leading zero bytes', () => {
 const k=Keypair.generate();
 assert.deepEqual(base58Decode(k.publicKey.toBase58()),k.publicKey.toBytes());
 assert.deepEqual(base58Decode('11111111111111111111111111111111'),new Uint8Array(32));
 assert.throws(()=>base58Decode('0OIl'),/not valid base58/);
});

test('readKeypair reads Solana CLI files and Phantom base58 exports', () => {
 const dir=mkdtempSync(join(tmpdir(),'herd-key-'));
 try{
  const k=Keypair.generate();
  writeFileSync(join(dir,'cli.json'),JSON.stringify(Array.from(k.secretKey)));
  writeFileSync(join(dir,'phantom.txt'),b58encode(k.secretKey)+'\n');
  writeFileSync(join(dir,'short.json'),JSON.stringify([1,2,3]));
  assert.equal(readKeypair(join(dir,'cli.json')).publicKey.toBase58(),k.publicKey.toBase58());
  assert.equal(readKeypair(join(dir,'phantom.txt')).publicKey.toBase58(),k.publicKey.toBase58());
  assert.throws(()=>readKeypair(join(dir,'short.json')),/64-byte/);
 }finally{rmSync(dir,{recursive:true,force:true})}
});

test('launchSettings: mainnet always uses the approved wallets and the 5 SOL first buy', () => {
 const s=launchSettings({...BASE,HERD_TEST_DEPLOYER_WALLET:'x',HERD_TEST_EXECUTION_WALLET:'y',HERD_TEST_FIRST_BUY_LAMPORTS:'1',HERD_SKIP_METADATA_CHECK:'1'});
 assert.equal(s.cluster,'mainnet');
 assert.deepEqual(s.wallets,{deployer:APPROVED.deployer,execution:APPROVED.execution,treasury:APPROVED.treasury});
 assert.equal(s.firstBuy,FIRST_BUY_LAMPORTS);
 assert.equal(s.skipMetadataCheck,false);
 assert.equal(s.priority,200000);
});

test('launchSettings: test clusters accept throwaway wallets', () => {
 const s=launchSettings({...BASE,HERD_CLUSTER:'localnet',HERD_RPC_URL:'http://127.0.0.1:8899',HERD_TEST_DEPLOYER_WALLET:'D',HERD_TEST_FIRST_BUY_LAMPORTS:'1000',HERD_SKIP_METADATA_CHECK:'1'});
 assert.equal(s.wallets.deployer,'D');
 assert.equal(s.firstBuy,1000n);
 assert.equal(s.skipMetadataCheck,true);
});

test('launchSettings refuses unsafe or missing values', () => {
 const bad=[
  [{HERD_RPC_URL:'http://rpc.example.com'},/https/],
  [{HERD_RPC_URL:''},/HERD_RPC_URL/],
  [{HERD_DEPLOYER_KEYPAIR:''},/HERD_DEPLOYER_KEYPAIR/],
  [{HERD_SOL_USD:''},/HERD_SOL_USD/],
  [{HERD_SOL_USD:'-3'},/HERD_SOL_USD/],
  [{HERD_LAUNCH_SLIPPAGE_BPS:''},/SLIPPAGE/],
  [{HERD_LAUNCH_SLIPPAGE_BPS:'101'},/SLIPPAGE/],
  [{HERD_LAUNCH_SLIPPAGE_BPS:'1.5'},/SLIPPAGE/],
  [{HERD_METADATA_URI:'http://example.com/a.json'},/https/],
  [{HERD_METADATA_URI:'https://example.com/'+'a'.repeat(200)},/200/],
  [{HERD_CLUSTER:'testnet'},/HERD_CLUSTER/],
  [{HERD_PRIORITY_MICROLAMPORTS:'9999999'},/PRIORITY/],
 ];
 for(const [change,msg] of bad)assert.throws(()=>launchSettings({...BASE,...change}),msg,JSON.stringify(change));
});

function fakeFetch(status,body){return async()=>({ok:status>=200&&status<300,status,text:async()=>typeof body==='string'?body:JSON.stringify(body)})}

test('checkMetadata accepts HERD metadata and flags non-permanent hosts', async () => {
 const good={name:'HERD',symbol:'HERD',image:'ipfs://bafyimage'};
 const a=await checkMetadata('https://gateway.pinata.cloud/ipfs/bafy',fakeFetch(200,good));
 assert.equal(a.permanentHost,true);
 const b=await checkMetadata('https://example.com/herd.json',fakeFetch(200,good));
 assert.equal(b.permanentHost,false);
 await assert.rejects(checkMetadata('https://x/y',fakeFetch(404,'')),/HTTP 404/);
 await assert.rejects(checkMetadata('https://x/y',fakeFetch(200,'<html>')),/JSON/);
 await assert.rejects(checkMetadata('https://x/y',fakeFetch(200,{...good,symbol:'HRD'})),/HERD/);
 await assert.rejects(checkMetadata('https://x/y',fakeFetch(200,{...good,image:'http://x/i.png'})),/image/);
});

// The real Meteora SDK builds the two launch transactions without touching the network.
async function buildLaunch(){
 const offline=new Connection('https://api.mainnet-beta.solana.com',{fetch:async()=>{throw Error('offline test')}});
 const wsolMint=Buffer.alloc(82);wsolMint[44]=9;wsolMint[45]=1; // an ordinary WSOL mint; every other account absent
 offline.getAccountInfo=async a=>a.equals(WSOL)?{data:wsolMint,owner:new PublicKey('TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA'),executable:false,lamports:1,rentEpoch:0}:null;
 offline.getEpochInfo=async()=>({epoch:0});
 const sdk=new DynamicBondingCurveClient(offline,'confirmed');
 const mint=Keypair.generate().publicKey,config=Keypair.generate().publicKey,payer=new PublicKey(APPROVED.deployer),execution=new PublicKey(APPROVED.execution),treasury=new PublicKey(APPROVED.treasury);
 const d=draftLaunch({solUsd:150,executionWallet:APPROVED.execution,treasuryWallet:APPROVED.treasury});
 const minimumOut=BigInt(d.initialBuyTokenAtomic)*9900n/10000n;
 const built=await sdk.partner.createConfigAndPoolWithFirstBuy({...d.config,config,feeClaimer:execution,leftoverReceiver:treasury,quoteMint:WSOL,payer,preCreatePoolParam:{name:'HERD',symbol:'HERD',uri:BASE.HERD_METADATA_URI,poolCreator:payer,baseMint:mint},firstBuyParam:{buyer:payer,receiver:payer,buyAmount:new BN(String(FIRST_BUY_LAMPORTS)),minimumAmountOut:new BN(String(minimumOut)),referralTokenAccount:null}});
 return {built,d,expect:{execution,treasury,pool:deriveDbcPoolAddress(WSOL,mint,config),firstBuy:FIRST_BUY_LAMPORTS,minimumOut}};
}

test('verifyLaunchTransactions passes the real launch transactions', async () => {
 const {built,expect}=await buildLaunch();
 verifyLaunchTransactions(built,expect);
});

test('verifyLaunchTransactions catches a wrong amount, pool, fee claimer or extra program', async () => {
 const {built,expect}=await buildLaunch();
 assert.throws(()=>verifyLaunchTransactions(built,{...expect,firstBuy:expect.firstBuy+1n}),/First buy/);
 assert.throws(()=>verifyLaunchTransactions(built,{...expect,minimumOut:expect.minimumOut-1n}),/minimum/);
 assert.throws(()=>verifyLaunchTransactions(built,{...expect,pool:Keypair.generate().publicKey}),/pool/);
 assert.throws(()=>verifyLaunchTransactions(built,{...expect,execution:Keypair.generate().publicKey}),/fee claimer/);
 const evil=await buildLaunch();
 evil.built.createPoolWithFirstBuyTx.add(new TransactionInstruction({programId:Keypair.generate().publicKey,keys:[],data:Buffer.alloc(0)}));
 assert.throws(()=>verifyLaunchTransactions(evil.built,evil.expect),/Unexpected program/);
});

function onChainConfig(d,overrides={}){
 return {feeClaimer:new PublicKey(APPROVED.execution),leftoverReceiver:new PublicKey(APPROVED.treasury),quoteMint:WSOL,poolFees:{baseFee:{cliffFeeNumerator:new BN('33000000')}},creatorTradingFeePercentage:0,collectFeeMode:0,partnerPermanentLockedLiquidityPercentage:100,creatorPermanentLockedLiquidityPercentage:0,partnerLiquidityPercentage:0,creatorLiquidityPercentage:0,migrationOption:1,migrationFeeOption:6,migratedPoolFeeBps:330,migratedCollectFeeMode:0,migratedDynamicFee:0,migrationFeePercentage:0,creatorMigrationFeePercentage:0,tokenUpdateAuthority:1,tokenDecimal:6,tokenType:0,preMigrationTokenSupply:new BN('1000000000000000'),postMigrationTokenSupply:new BN('1000000000000000'),migrationQuoteThreshold:d.config.migrationQuoteThreshold,...overrides};
}

test('checkOnChainConfig accepts the agreed config and rejects any change to fees, lock or authorities', async () => {
 const {d,expect}=await buildLaunch();
 const ctx={execution:expect.execution,treasury:expect.treasury,expected:d.config};
 checkOnChainConfig(onChainConfig(d),ctx);
 const changes=[
  {feeClaimer:Keypair.generate().publicKey},{leftoverReceiver:Keypair.generate().publicKey},
  {poolFees:{baseFee:{cliffFeeNumerator:new BN('10000000')}}},{creatorTradingFeePercentage:50},{collectFeeMode:1},
  {partnerPermanentLockedLiquidityPercentage:50},{partnerLiquidityPercentage:50},
  {migrationOption:0},{migrationFeeOption:0},{migratedPoolFeeBps:100},{migrationFeePercentage:5},
  {tokenUpdateAuthority:0},{tokenDecimal:9},{postMigrationTokenSupply:new BN('2000000000000000')},
  {migrationQuoteThreshold:new BN('1')},
 ];
 for(const c of changes)assert.throws(()=>checkOnChainConfig(onChainConfig(d,c),ctx),Error,Object.keys(c)[0]);
 assert.throws(()=>checkOnChainConfig(null,ctx),/not found/);
});
