// HERD launch: creates the Meteora DBC config, then the pool together with the
// owner's first buy, using exactly the parameters in LAUNCH-APPROVAL.md
// (draftLaunch in launch-draft.mjs and APPROVED in prepare-mainnet-launch.mjs).
//
// Dry run by default: it builds, signs locally and simulates, and sends nothing.
// With --send it asks you to type LAUNCH HERD, then sends the two transactions.
// Safe to re-run: a config that already exists is checked and reused, and a
// pool that already exists stops the script.
//
// Run on your own computer. The deployer key file never leaves it.
import {Connection,Keypair,PublicKey,ComputeBudgetProgram} from '@solana/web3.js';
import {DynamicBondingCurveClient,deriveDbcPoolAddress,getQuoteFromInputAmount,DYNAMIC_BONDING_CURVE_PROGRAM_ID} from '@meteora-ag/dynamic-bonding-curve-sdk';
import BN from 'bn.js';
import {readFileSync,writeFileSync,renameSync,existsSync} from 'node:fs';
import {homedir} from 'node:os';
import {join,resolve} from 'node:path';
import {createInterface} from 'node:readline/promises';
import {pathToFileURL} from 'node:url';
import {draftLaunch} from './launch-draft.mjs';
import {APPROVED} from './prepare-mainnet-launch.mjs';

export const GENESIS=Object.freeze({mainnet:'5eykt4UsFv8P8NJdTREpY1vzqKqZKvdpKuc147dw2N9d',devnet:'EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG'});
export const FIRST_BUY_LAMPORTS=5_000_000_000n;
const WSOL=new PublicKey('So11111111111111111111111111111111111111112');
const SWAP='f8c69e91e17587c8';
const ALLOWED_PROGRAMS=new Set([String(DYNAMIC_BONDING_CURVE_PROGRAM_ID),'11111111111111111111111111111111','TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA','ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL','ComputeBudget111111111111111111111111111111']);
const ACCOUNT_RESERVE_LAMPORTS=100_000_000n; // rent for config, pool, vaults, metadata and fees, with margin
const check=(ok,message)=>{if(!ok)throw Error(message)};
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
const sol=n=>(Number(n)/1e9).toFixed(4)+' SOL';

const B58='123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';
export function base58Decode(text){
 let n=0n;for(const c of text){const i=B58.indexOf(c);check(i>=0,'Key file is not valid base58');n=n*58n+BigInt(i)}
 const bytes=[];while(n>0n){bytes.unshift(Number(n%256n));n/=256n}
 for(const c of text){if(c!=='1')break;bytes.unshift(0)}
 return Uint8Array.from(bytes);
}
// Accepts a Solana CLI key file (JSON array of 64 numbers) or a file holding the
// base58 private key that Phantom and Solflare export.
export function readKeypair(path){
 const raw=readFileSync(resolve(path.replace(/^~(?=\/)/,homedir())),'utf8').trim();
 const bytes=raw.startsWith('[')?Uint8Array.from(JSON.parse(raw)):base58Decode(raw);
 check(bytes.length===64,'A key file must hold a 64-byte Solana secret key');
 return Keypair.fromSecretKey(bytes);
}

export function launchSettings(env=process.env){
 const cluster=env.HERD_CLUSTER||'mainnet';
 check(['mainnet','devnet','localnet'].includes(cluster),'HERD_CLUSTER must be mainnet, devnet or localnet');
 const mainnet=cluster==='mainnet';
 check(env.HERD_RPC_URL&&/^https?:\/\//.test(env.HERD_RPC_URL),'Set HERD_RPC_URL to your RPC endpoint (for mainnet, your Helius URL)');
 check(mainnet?env.HERD_RPC_URL.startsWith('https://'):true,'A mainnet RPC URL must use https');
 check(env.HERD_DEPLOYER_KEYPAIR,'Set HERD_DEPLOYER_KEYPAIR to the path of the deployer wallet key file');
 const solUsd=Number(env.HERD_SOL_USD);
 check(Number.isFinite(solUsd)&&solUsd>0,'Set HERD_SOL_USD to the SOL price in US dollars you checked just now (it fixes the $33,000 graduation target in SOL)');
 const slippageBps=Number(env.HERD_LAUNCH_SLIPPAGE_BPS);
 check(env.HERD_LAUNCH_SLIPPAGE_BPS?.trim()&&Number.isInteger(slippageBps)&&slippageBps>=0&&slippageBps<=100,'Set HERD_LAUNCH_SLIPPAGE_BPS to a whole number from 0 to 100 (100 = 1%)');
 const uri=env.HERD_METADATA_URI;check(uri,'Set HERD_METADATA_URI to the public https link of the token metadata JSON');
 const u=new URL(uri);check(u.protocol==='https:'&&!u.username&&!u.password&&!u.hash&&Buffer.byteLength(uri)<=200,'HERD_METADATA_URI must be a public https link of at most 200 characters');
 const priority=Number(env.HERD_PRIORITY_MICROLAMPORTS??200000);
 check(Number.isInteger(priority)&&priority>=0&&priority<=5_000_000,'HERD_PRIORITY_MICROLAMPORTS must be 0 to 5000000');
 let wallets={deployer:APPROVED.deployer,execution:APPROVED.execution,treasury:APPROVED.treasury},firstBuy=FIRST_BUY_LAMPORTS;
 if(!mainnet){
  // Test clusters only: rehearse with throwaway wallets and a smaller first buy.
  if(env.HERD_TEST_DEPLOYER_WALLET)wallets.deployer=env.HERD_TEST_DEPLOYER_WALLET;
  if(env.HERD_TEST_EXECUTION_WALLET)wallets.execution=env.HERD_TEST_EXECUTION_WALLET;
  if(env.HERD_TEST_TREASURY_WALLET)wallets.treasury=env.HERD_TEST_TREASURY_WALLET;
  if(env.HERD_TEST_FIRST_BUY_LAMPORTS)firstBuy=BigInt(env.HERD_TEST_FIRST_BUY_LAMPORTS);
 }
 check(firstBuy>0n,'First buy must be positive');
 return {cluster,mainnet,rpcUrl:env.HERD_RPC_URL,deployerKeypair:env.HERD_DEPLOYER_KEYPAIR,keysDir:resolve((env.HERD_LAUNCH_KEYS_DIR||join(homedir(),'.herd-launch-keys')).replace(/^~(?=\/)/,homedir())),solUsd,slippageBps,metadataUri:uri,priority,wallets,firstBuy,skipMetadataCheck:!mainnet&&env.HERD_SKIP_METADATA_CHECK==='1'};
}

// The token is created with immutable metadata: name, ticker and image link can
// never change after launch, so the file behind the link is checked first.
export async function checkMetadata(uri,fetchImpl=fetch){
 const r=await fetchImpl(uri,{redirect:'follow',signal:AbortSignal.timeout(15000)});
 check(r.ok,`Metadata link answered HTTP ${r.status}; it must load before launch`);
 const text=await r.text();check(text.length<=1_000_000,'Metadata file is larger than 1 MB');
 let json;try{json=JSON.parse(text)}catch{throw Error('Metadata link does not return JSON')}
 check(json.name==='HERD'&&json.symbol==='HERD','Metadata name and symbol must both be HERD');
 check(typeof json.image==='string'&&/^(https:|ipfs:|ar:)\/\//.test(json.image),'Metadata image must be an https, ipfs or ar link');
 const permanent=/ipfs|arweave|irys|ar-io|nftstorage|pinata|ar:\/\//i.test(uri);
 return {name:json.name,symbol:json.symbol,image:json.image,permanentHost:permanent};
}

function makeRpc(url){
 let id=0;
 return async(method,params=[])=>{
  for(let attempt=0;;attempt++){
   const r=await fetch(url,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({jsonrpc:'2.0',id:++id,method,params}),signal:AbortSignal.timeout(30000)});
   if(r.status===429&&attempt<5){await sleep(1000*2**attempt);continue}
   check(r.ok,`RPC ${method} answered HTTP ${r.status}`);
   const body=await r.json();if(body.error)throw Error(`RPC ${method}: ${body.error.message}`);
   return body.result;
  }
 };
}

function txPrograms(tx){return tx.instructions.map(i=>String(i.programId))}
// The same checks as the approved offline preview, on the real transactions.
export function verifyLaunchTransactions({createConfigTx,createPoolWithFirstBuyTx},{execution,treasury,pool,firstBuy,minimumOut}){
 const dbc=String(DYNAMIC_BONDING_CURVE_PROGRAM_ID);
 check(createConfigTx.instructions.length===1&&String(createConfigTx.instructions[0].programId)===dbc,'Config transaction must hold exactly one Meteora DBC instruction');
 const cfgKeys=createConfigTx.instructions[0].keys.map(k=>String(k.pubkey));
 check(cfgKeys.includes(String(execution))&&cfgKeys.includes(String(treasury)),'Config must name the approved fee claimer and leftover receiver');
 for(const p of [...txPrograms(createConfigTx),...txPrograms(createPoolWithFirstBuyTx)])check(ALLOWED_PROGRAMS.has(p),'Unexpected program in launch transaction: '+p);
 const swaps=createPoolWithFirstBuyTx.instructions.filter(i=>String(i.programId)===dbc&&Buffer.from(i.data).subarray(0,8).toString('hex')===SWAP);
 check(swaps.length===1,'Pool transaction must hold exactly one first-buy swap');
 const data=Buffer.from(swaps[0].data);
 check(data.readBigUInt64LE(8)===firstBuy&&data.readBigUInt64LE(16)===minimumOut&&swaps[0].keys.some(k=>String(k.pubkey)===String(pool)),'First buy amount, minimum output or pool does not match');
}

function signedWire(tx,feePayer,blockhash,signers,priority){
 if(priority>0&&!tx.instructions.some(i=>String(i.programId)==='ComputeBudget111111111111111111111111111111'))tx.instructions.unshift(ComputeBudgetProgram.setComputeUnitPrice({microLamports:priority}));
 tx.feePayer=feePayer;tx.recentBlockhash=blockhash;tx.sign(...signers);
 const wire=tx.serialize();check(wire.length<=1232,'Transaction too large');
 return wire.toString('base64');
}

async function simulate(rpc,wire,label){
 const sim=await rpc('simulateTransaction',[wire,{encoding:'base64',sigVerify:true,commitment:'confirmed',replaceRecentBlockhash:false}]);
 if(sim.value.err){console.error((sim.value.logs||[]).slice(-12).join('\n'));throw Error(`${label} simulation failed: ${JSON.stringify(sim.value.err)}`)}
 return sim.value.unitsConsumed;
}

// Sends once, rebroadcasts the same signed bytes until it lands or its
// blockhash expires, then waits for finalization. Never re-signs on its own.
async function sendAndFinalize(rpc,wire,signature,lastValidBlockHeight,label){
 await rpc('sendTransaction',[wire,{encoding:'base64',skipPreflight:false,preflightCommitment:'confirmed',maxRetries:0}]);
 console.log(`${label}: sent ${signature}`);
 for(;;){
  const st=(await rpc('getSignatureStatuses',[[signature],{searchTransactionHistory:true}])).value[0];
  if(st?.err)throw Error(`${label} failed on chain: ${JSON.stringify(st.err)}`);
  if(st?.confirmationStatus==='finalized'){console.log(`${label}: finalized`);return}
  if(!st){
   const height=await rpc('getBlockHeight',[{commitment:'confirmed'}]);
   if(height>lastValidBlockHeight){
    const again=(await rpc('getSignatureStatuses',[[signature],{searchTransactionHistory:true}])).value[0];
    if(!again)throw Error(`${label} expired without landing. Nothing changed on chain; run the script again.`);
    continue;
   }
   await rpc('sendTransaction',[wire,{encoding:'base64',skipPreflight:true,maxRetries:0}]).catch(()=>{});
  }
  await sleep(2000);
 }
}

function writeReceipt(dir,receipt){
 const file=join(dir,'launch-receipt.json'),tmp=file+'.tmp';
 writeFileSync(tmp,JSON.stringify(receipt,null,2),{mode:0o600});renameSync(tmp,file);
 return file;
}

// Fields of the on-chain config that carry the agreed fees, lock and authorities.
export function checkOnChainConfig(state,{execution,treasury,expected}){
 check(state,'Config account not found on chain');
 check(String(state.feeClaimer)===String(execution)&&String(state.leftoverReceiver)===String(treasury)&&String(state.quoteMint)===String(WSOL),'On-chain config authorities do not match');
 check(String(state.poolFees.baseFee.cliffFeeNumerator)==='33000000'&&state.creatorTradingFeePercentage===0&&state.collectFeeMode===0,'On-chain trading fee does not match 3.30% to the partner');
 check(state.partnerPermanentLockedLiquidityPercentage===100&&state.creatorPermanentLockedLiquidityPercentage===0&&state.partnerLiquidityPercentage===0&&state.creatorLiquidityPercentage===0,'On-chain liquidity lock does not match 100% permanent');
 check(state.migrationOption===1&&state.migrationFeeOption===6&&state.migratedPoolFeeBps===330&&state.migratedCollectFeeMode===0&&state.migratedDynamicFee===0&&state.migrationFeePercentage===0&&state.creatorMigrationFeePercentage===0,'On-chain migration settings do not match DAMM v2 at 3.30% with fees in SOL');
 check(state.tokenUpdateAuthority===1&&state.tokenDecimal===6&&state.tokenType===0&&String(state.preMigrationTokenSupply)==='1000000000000000'&&String(state.postMigrationTokenSupply)==='1000000000000000','On-chain token settings do not match');
 check(String(state.migrationQuoteThreshold)===String(expected.migrationQuoteThreshold),'On-chain graduation threshold differs from this run (check HERD_SOL_USD matches the one used when the config was created)');
}

export async function launch({argv=process.argv.slice(2),env=process.env,ask}={}){
 const send=argv.includes('--send'),yes=argv.includes('--yes');
 const s=launchSettings(env);
 check(!(yes&&s.mainnet),'--yes is only for test clusters; on mainnet you type the confirmation');
 const deployer=readKeypair(s.deployerKeypair);
 check(deployer.publicKey.toBase58()===s.wallets.deployer,`Deployer key file is for ${deployer.publicKey.toBase58()}, not the approved deployer ${s.wallets.deployer}`);
 check(existsSync(join(s.keysDir,'mint.json'))&&existsSync(join(s.keysDir,'config.json')),`No launch keys in ${s.keysDir}. Run: node local-launch-keys.mjs --i-am-on-my-own-device`);
 const mintKp=readKeypair(join(s.keysDir,'mint.json')),configKp=readKeypair(join(s.keysDir,'config.json'));
 const execution=new PublicKey(s.wallets.execution),treasury=new PublicKey(s.wallets.treasury),payer=deployer.publicKey;
 const pool=deriveDbcPoolAddress(WSOL,mintKp.publicKey,configKp.publicKey);
 check(new Set([payer,execution,treasury,mintKp.publicKey,configKp.publicKey,WSOL].map(String)).size===6,'Launch addresses must all be different');

 const rpc=makeRpc(s.rpcUrl),connection=new Connection(s.rpcUrl,'confirmed');
 const genesis=await rpc('getGenesisHash');
 if(s.cluster!=='localnet')check(genesis===GENESIS[s.cluster],`RPC is not ${s.cluster} (genesis ${genesis})`);
 console.log(`Cluster: ${s.cluster}  RPC genesis ${genesis}`);

 if(!s.skipMetadataCheck){
  const meta=await checkMetadata(s.metadataUri);
  console.log(`Metadata: ${meta.name} / ${meta.symbol}, image ${meta.image}`);
  if(!meta.permanentHost)console.log('WARNING: the metadata link is not on IPFS or Arweave. The token can never point to a new link, so if this host goes down the token loses its name and image in wallets.');
 }

 const d=draftLaunch({solUsd:s.solUsd,executionWallet:String(execution),treasuryWallet:String(treasury)});
 let expectedOut=BigInt(d.initialBuyTokenAtomic);
 if(s.firstBuy!==FIRST_BUY_LAMPORTS){
  const q=getQuoteFromInputAmount({config:d.config,swapBaseForQuote:false,amountIn:new BN(String(s.firstBuy)),slippageBps:0,hasReferral:false,currentPoint:new BN(0)});
  expectedOut=BigInt(q.outputAmount.toString());
 }
 const minimumOut=expectedOut*BigInt(10000-s.slippageBps)/10000n;check(minimumOut>0n,'No minimum output');

 const [configInfo,mintInfo,poolInfo,balance]=await Promise.all([connection.getAccountInfo(configKp.publicKey),connection.getAccountInfo(mintKp.publicKey),connection.getAccountInfo(pool),connection.getBalance(payer,'confirmed')]);
 const sdk=new DynamicBondingCurveClient(connection,'confirmed');
 if(poolInfo){
  const state=(await sdk.state.getPool(pool))?.poolState;
  let launchedAt=null;try{launchedAt=JSON.parse(readFileSync(join(s.keysDir,'launch-receipt.json'),'utf8')).launchedAt??null}catch{}
  console.log(`Already launched: pool ${pool} exists (mint ${state?.baseMint}). Nothing to do.\n\nFor the rewards engine (mainnet/), set:\n  HERD_MINT=${mintKp.publicKey}\n  HERD_DBC_CONFIG=${configKp.publicKey}`+(launchedAt?`\n  HERD_LAUNCH_TIME=${Date.parse(launchedAt)}`:''));
  return {status:'already-launched',pool:String(pool),mint:String(mintKp.publicKey),config:String(configKp.publicKey)};
 }
 check(!mintInfo,`Mint ${mintKp.publicKey} already exists but its pool does not. Stop and check this by hand.`);
 const needed=s.firstBuy+ACCOUNT_RESERVE_LAMPORTS;
 console.log(`Deployer ${payer}: ${sol(balance)} (needs about ${sol(needed)})`);
 check(BigInt(balance)>=needed,`Deployer needs at least ${sol(needed)}: ${sol(s.firstBuy)} first buy plus about ${sol(ACCOUNT_RESERVE_LAMPORTS)} for accounts and fees`);

 const plan={cluster:s.cluster,name:'HERD',symbol:'HERD',mint:String(mintKp.publicKey),config:String(configKp.publicKey),pool:String(pool),deployer:String(payer),feeClaimer:String(execution),leftoverReceiver:String(treasury),metadataUri:s.metadataUri,tradingFee:'3.30% (Meteora 0.66%, fee claimer 2.64% = 1.20% buyback/airdrop + 1.44% holder rewards)',startingMarketCapSol:d.initialMarketCapSol,graduationUsd:33000,graduationMarketCapSol:Number(d.migrationMarketCapSol.toFixed(3)),solUsdUsed:s.solUsd,liquidityLock:'100% permanent, to the fee claimer',firstBuy:sol(s.firstBuy),expectedTokens:(Number(expectedOut)/1e6).toLocaleString('en-US'),minimumTokens:(Number(minimumOut)/1e6).toLocaleString('en-US'),slippageBps:s.slippageBps,configAlreadyOnChain:Boolean(configInfo)};
 console.log(JSON.stringify(plan,null,2));

 const built=await sdk.partner.createConfigAndPoolWithFirstBuy({...d.config,config:configKp.publicKey,feeClaimer:execution,leftoverReceiver:treasury,quoteMint:WSOL,payer,preCreatePoolParam:{name:'HERD',symbol:'HERD',uri:s.metadataUri,poolCreator:payer,baseMint:mintKp.publicKey},firstBuyParam:{buyer:payer,receiver:payer,buyAmount:new BN(String(s.firstBuy)),minimumAmountOut:new BN(String(minimumOut)),referralTokenAccount:null}});
 verifyLaunchTransactions(built,{execution,treasury,pool,firstBuy:s.firstBuy,minimumOut});

 if(configInfo){
  check(String(configInfo.owner)===String(DYNAMIC_BONDING_CURVE_PROGRAM_ID),'Config address exists but is not a Meteora DBC config');
  checkOnChainConfig(await sdk.state.getPoolConfig(configKp.publicKey),{execution,treasury,expected:d.config});
  console.log('Config already on chain and matches the approved settings; it will be reused.');
 }else{
  const {blockhash}=await connection.getLatestBlockhash('confirmed');
  const wire=signedWire(built.createConfigTx,payer,blockhash,[deployer,configKp],s.priority);
  await simulate(rpc,wire,'Config transaction');
  console.log('Config transaction: simulation passed.');
 }
 if(!send){
  console.log(configInfo?'Dry run only. The pool transaction is simulated when you run with --send.':'Dry run only. The pool transaction can only be simulated once the config exists, so it is checked right before sending. Run again with --send to launch.');
  return {status:'dry-run',...plan};
 }

 const question=`Type LAUNCH HERD to create ${s.mainnet?'the real token on mainnet':'the token on '+s.cluster} and spend ${sol(s.firstBuy)} on the first buy: `;
 let answer='LAUNCH HERD';
 if(!yes){
  if(ask)answer=await ask(question);
  else{check(process.stdin.isTTY,'Run this in an interactive terminal');const rl=createInterface({input:process.stdin,output:process.stdout});answer=await rl.question(question);rl.close()}
 }
 check(answer.trim()==='LAUNCH HERD','Not confirmed. Nothing sent.');

 const receipt={...plan,status:'started',startedAt:new Date().toISOString()};
 let file=writeReceipt(s.keysDir,receipt);
 if(!configInfo){
  const {blockhash,lastValidBlockHeight}=await connection.getLatestBlockhash('confirmed');
  const tx=built.createConfigTx;tx.signatures=[];
  const wire=signedWire(tx,payer,blockhash,[deployer,configKp],s.priority);
  await simulate(rpc,wire,'Config transaction');
  receipt.configSignature=encodeSig(tx.signature);file=writeReceipt(s.keysDir,receipt);
  await sendAndFinalize(rpc,wire,receipt.configSignature,lastValidBlockHeight,'Config transaction');
  checkOnChainConfig(await sdk.state.getPoolConfig(configKp.publicKey),{execution,treasury,expected:d.config});
  receipt.status='config-created';file=writeReceipt(s.keysDir,receipt);
 }
 {
  const {blockhash,lastValidBlockHeight}=await connection.getLatestBlockhash('confirmed');
  const tx=built.createPoolWithFirstBuyTx;tx.signatures=[];
  const wire=signedWire(tx,payer,blockhash,[deployer,mintKp],s.priority);
  await simulate(rpc,wire,'Pool and first buy transaction');
  receipt.poolSignature=encodeSig(tx.signature);file=writeReceipt(s.keysDir,receipt);
  await sendAndFinalize(rpc,wire,receipt.poolSignature,lastValidBlockHeight,'Pool and first buy transaction');
 }
 const state=(await sdk.state.getPool(pool))?.poolState;
 check(state&&String(state.baseMint)===String(mintKp.publicKey)&&String(state.config)===String(configKp.publicKey),'Pool on chain does not match');
 const held=await connection.getParsedTokenAccountsByOwner(payer,{mint:mintKp.publicKey},'finalized');
 const tokens=held.value.reduce((n,a)=>n+BigInt(a.account.data.parsed.info.tokenAmount.amount),0n);
 receipt.status='launched';receipt.launchedAt=new Date().toISOString();receipt.deployerTokens=(Number(tokens)/1e6).toLocaleString('en-US');
 file=writeReceipt(s.keysDir,receipt);
 console.log(`\nHERD is live.\n  mint   ${mintKp.publicKey}\n  config ${configKp.publicKey}\n  pool   ${pool}\n  deployer received ${receipt.deployerTokens} HERD\nReceipt saved to ${file}\n\nFor the rewards engine (mainnet/), set:\n  HERD_MINT=${mintKp.publicKey}\n  HERD_DBC_CONFIG=${configKp.publicKey}\n  HERD_LAUNCH_TIME=${Date.now()}`);
 return {status:'launched',...plan,configSignature:receipt.configSignature,poolSignature:receipt.poolSignature,deployerTokens:String(tokens)};
}

function encodeSig(bytes){
 const b=Buffer.from(bytes);let n=BigInt('0x'+b.toString('hex'));let out='';
 while(n>0n){out=B58[Number(n%58n)]+out;n/=58n}
 for(const x of b){if(x!==0)break;out='1'+out}
 return out;
}

if(process.argv[1]&&pathToFileURL(process.argv[1]).href===import.meta.url){
 launch().catch(e=>{console.error('Launch stopped: '+e.message);process.exitCode=1});
}
