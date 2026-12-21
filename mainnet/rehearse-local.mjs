// Full rehearsal on a private local Solana network (solana-test-validator with
// Meteora's real programs cloned from mainnet). Throwaway wallets, pretend SOL.
//
//   1. launch HERD with launch-preflight/launch-mainnet.mjs (exact approved settings, 5 SOL first buy)
//   2. traders buy and sell on the bonding curve, so fees build up
//   3. engine rounds: claim, split 120/144, rank holders, pay rewards, buy back, airdrop
//   4. push the curve to graduation, migrate to DAMM v2, trade there
//   5. engine rounds on DAMM v2: claim the locked position's fees, buy back on the pool
//   6. crash recovery: a signed transaction that never landed is put back, not paid twice
//
// Needs the validator from mainnet/README.md ("Rehearse on your own computer").
import {Connection,Keypair,PublicKey,Transaction,SystemProgram} from '@solana/web3.js';
import {DynamicBondingCurveClient,deriveDbcPoolAddress,deriveDbcPoolAuthority} from '@meteora-ag/dynamic-bonding-curve-sdk';
import BN from 'bn.js';
import {execFileSync} from 'node:child_process';
import {mkdirSync,writeFileSync,readFileSync,rmSync,existsSync} from 'node:fs';
import {join,resolve} from 'node:path';
import assert from 'node:assert/strict';
import {loadSettings} from './settings.mjs';
import {Engine} from './engine.mjs';
import {INTERVAL} from './holders.mjs';

const RPC=process.env.HERD_RPC_URL||'http://127.0.0.1:8899';
const DIR=resolve(process.env.HERD_REHEARSAL_DIR||'./rehearsal');
const WSOL=new PublicKey('So11111111111111111111111111111111111111112');
const connection=new Connection(RPC,'confirmed');
const dbc=new DynamicBondingCurveClient(connection,'confirmed');
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
const sol=n=>(Number(n)/1e9).toFixed(4);
const log=(...a)=>console.log('\n=== '+a.join(' '));

function keypair(name){
 const f=join(DIR,name+'.json');
 if(!existsSync(f)){const k=Keypair.generate();writeFileSync(f,JSON.stringify(Array.from(k.secretKey)),{mode:0o600});return k}
 return Keypair.fromSecretKey(Uint8Array.from(JSON.parse(readFileSync(f,'utf8'))));
}
async function fund(pubkey,amount){
 const sig=await connection.requestAirdrop(pubkey,amount);
 await connection.confirmTransaction(sig,'confirmed');
}
async function sendTx(tx,signers){
 tx.feePayer=signers[0].publicKey;tx.recentBlockhash=(await connection.getLatestBlockhash('confirmed')).blockhash;
 tx.sign(...signers);
 const sig=await connection.sendRawTransaction(tx.serialize(),{skipPreflight:false});
 await connection.confirmTransaction(sig,'confirmed');
 return sig;
}
async function herdOf(owner,mint){
 const r=await connection.getParsedTokenAccountsByOwner(owner,{mint},'confirmed');
 return r.value.reduce((n,a)=>n+BigInt(a.account.data.parsed.info.tokenAmount.amount),0n);
}

async function main(){
 mkdirSync(DIR,{recursive:true,mode:0o700});mkdirSync(join(DIR,'launch-keys'),{recursive:true,mode:0o700});
 rmSync(join(DIR,'engine-state'),{recursive:true,force:true});rmSync(join(DIR,'launch-keys','launch-receipt.json'),{force:true});
 const deployer=keypair('deployer'),execution=keypair('execution'),treasury=keypair('treasury');
 const traders=[1,2,3].map(i=>keypair('trader'+i)),newcomer=keypair('newcomer'),whale=keypair('whale');
 // fresh mint and config each run
 for(const n of ['mint','config'])rmSync(join(DIR,'launch-keys',n+'.json'),{force:true});
 const mintKp=keypair('launch-keys/mint'),configKp=keypair('launch-keys/config');
 const mint=mintKp.publicKey,config=configKp.publicKey,pool=deriveDbcPoolAddress(WSOL,mint,config);

 log('Funding throwaway wallets with pretend SOL');
 await fund(deployer.publicKey,20e9);await fund(execution.publicKey,1e9);
 for(const t of traders)await fund(t.publicKey,30e9);
 await fund(newcomer.publicKey,1e9);await fund(whale.publicKey,500e9);await fund(whale.publicKey,500e9);

 log('Launch with launch-preflight/launch-mainnet.mjs');
 const deployerBefore=BigInt(await connection.getBalance(deployer.publicKey));
 const launchEnv={...process.env,HERD_CLUSTER:'localnet',HERD_RPC_URL:RPC,HERD_DEPLOYER_KEYPAIR:join(DIR,'deployer.json'),HERD_LAUNCH_KEYS_DIR:join(DIR,'launch-keys'),HERD_TEST_DEPLOYER_WALLET:String(deployer.publicKey),HERD_TEST_EXECUTION_WALLET:String(execution.publicKey),HERD_TEST_TREASURY_WALLET:String(treasury.publicKey),HERD_SOL_USD:'150',HERD_LAUNCH_SLIPPAGE_BPS:'100',HERD_METADATA_URI:'https://example.com/herd.json',HERD_SKIP_METADATA_CHECK:'1'};
 const out=execFileSync(process.execPath,['launch-mainnet.mjs','--send','--yes'],{cwd:resolve('../launch-preflight'),env:launchEnv,encoding:'utf8'});
 console.log(out.split('\n').filter(l=>/sent|finalized|live|mint|pool|deployer received/.test(l)).join('\n'));
 assert.match(out,/HERD is live/);
 const receipt=JSON.parse(readFileSync(join(DIR,'launch-keys','launch-receipt.json'),'utf8'));
 assert.equal(receipt.status,'launched');
 const deployerHerd=await herdOf(deployer.publicKey,mint);
 console.log(`Deployer holds ${Number(deployerHerd)/1e6} HERD (${(Number(deployerHerd)/1e13).toFixed(2)}% of supply)`);
 const launchCost=deployerBefore-BigInt(await connection.getBalance(deployer.publicKey));
 console.log(`Launch cost the deployer ${sol(launchCost)} SOL (5 SOL first buy + ${sol(launchCost-5_000_000_000n)} for accounts and fees)`);
 assert.ok(launchCost<5_100_000_000n,'5.1 SOL in the deployer is enough');

 async function buy(kp,lamports){const tx=await dbc.pool.swap({owner:kp.publicKey,pool,amountIn:new BN(String(lamports)),minimumAmountOut:new BN(1),swapBaseForQuote:false,referralTokenAccount:null});return sendTx(tx,[kp])}
 async function sell(kp,atomic){const tx=await dbc.pool.swap({owner:kp.publicKey,pool,amountIn:new BN(String(atomic)),minimumAmountOut:new BN(0),swapBaseForQuote:true,referralTokenAccount:null});return sendTx(tx,[kp])}

 log('Traders buy on the bonding curve');
 await buy(traders[0],3e9);await buy(traders[1],1e9);await buy(traders[2],0.5e9);

 const airdropList=join(DIR,'airdrop-list.txt');writeFileSync(airdropList,String(newcomer.publicKey)+'\n');
 const env={HERD_CLUSTER:'localnet',HERD_RPC_URL:RPC,HERD_MINT:String(mint),HERD_DBC_CONFIG:String(config),HERD_EXECUTION_WALLET:String(execution.publicKey),HERD_TREASURY_WALLET:String(treasury.publicKey),HERD_DEPLOYER_WALLET:String(deployer.publicKey),HERD_SIGNER:'file',HERD_EXECUTION_KEYPAIR:join(DIR,'execution.json'),HERD_STATE_DIR:join(DIR,'engine-state'),HERD_MIN_CLAIM_SOL:'0.001',HERD_REWARD_MIN_SOL:'0.001',HERD_AIRDROP_MIN_SOL:'0.02',HERD_AIRDROP_LIST:airdropList,HERD_FEE_FLOAT_SOL:'0.05',HERD_PRIORITY_MICROLAMPORTS:'1000'};
 const s=loadSettings(env);
 const T0=Math.floor(Date.now()/INTERVAL)*INTERVAL;

 log('Engine dry run (no state written, nothing sent)');
 const execBefore=await connection.getBalance(execution.publicKey);
 {const e=await Engine.open(s,{dry:true});await e.round(T0);e.close()}
 assert.ok(!existsSync(join(DIR,'engine-state','engine.sqlite')),'dry run must not create engine state');
 assert.equal(await connection.getBalance(execution.publicKey),execBefore,'dry run must not move SOL');

 log('Engine round 1 (live): claim, first snapshot');
 const engine=await Engine.open(s,{dry:false});
 const before=BigInt(await connection.getBalance(execution.publicKey));
 const r1=await engine.round(T0);
 const p1=engine.store.pots();
 // 3.30% of 9.5 SOL of buys (5 first buy + 4.5 traders) = 0.3135 SOL; partner 80% = 0.2508 SOL
 console.log('claimed',sol(p1.claimed),'reward pot',sol(p1.reward),'buyback',sol(p1.buyback),'rent',sol(p1.rent),'airdrop pot',sol(p1.airdrop));
 // 9.5 SOL of buys x 3.30% x 80% (Meteora keeps 20% = 0.66%) = 0.2508 SOL, claimed to the lamport
 assert.equal(p1.claimed,250800000n);
 const airdropSide=p1.claimed*120n/264n;
 assert.equal(p1.airdrop+p1.buyback+p1.rent,airdropSide,'120/264 to buyback and airdrop');
 assert.equal(p1.reward+p1.paid+engine.store.owedTotal(),p1.claimed-airdropSide,'144/264 to holder rewards');
 assert.equal(r1.earningHolders,0,'nobody has held 15 minutes yet');
 assert.equal(r1.airdropped,1,'airdrop pot passed 0.02 SOL: bought back and airdropped to the newcomer');
 const got=await herdOf(newcomer.publicKey,mint);console.log('newcomer received',Number(got)/1e6,'HERD');assert.ok(got>0n);

 log('More trading: trader 2 sells half, trader 3 sells all');
 await sell(traders[1],(await herdOf(traders[1].publicKey,mint))/2n);
 await sell(traders[2],await herdOf(traders[2].publicKey,mint));
 await buy(traders[0],1e9);

 log('Engine round 2 (live, 30 minutes later): rewards paid, buyback, airdrop');
 const balances0=await Promise.all(traders.map(t=>connection.getBalance(t.publicKey)));
 const r2=await engine.round(T0+2*INTERVAL);
 console.log(JSON.stringify({earning:r2.earningHolders,ranks:r2.ranks,paid:r2.rewardsPaid,buyback:r2.buyback,airdropped:r2.airdropped,each:r2.airdropEach}));
 const balances1=await Promise.all(traders.map(t=>connection.getBalance(t.publicKey)));
 assert.ok(balances1[0]>balances0[0],'trader 1 got SOL rewards');
 assert.ok(balances1[1]>balances0[1],'trader 2 got SOL rewards');
 assert.equal(balances1[2],balances0[2],'trader 3 sold everything before 15 minutes and gets nothing');
 const deployerBal=await connection.getBalance(deployer.publicKey);
 assert.equal(r2.airdropCandidates??0,0,'the only listed wallet was already airdropped');
 engine.store.checkLedger();

 log('Round 3: the newcomer holds airdropped HERD only, so earns nothing; deployer is excluded');
 const r3=await engine.round(T0+4*INTERVAL);
 assert.ok(!engine.store.owed().has(String(newcomer.publicKey)),'airdropped tokens do not earn');
 assert.ok(!engine.store.owed().has(String(deployer.publicKey)),'deployer excluded');
 assert.equal(await connection.getBalance(deployer.publicKey),deployerBal);

 log('Crash recovery: a signed transaction that never landed is put back');
 {
  const owedBefore=engine.store.owedTotal(),fake='1111111111111111111111111111111111111111111111111111111111111111';
  const wallet=String(traders[0].publicKey);
  engine.store.tx(()=>{engine.store.addOwed(wallet,5000000n);engine.store.addPot('reward',-0n)});
  engine.store.tx(()=>{engine.store.addPot('claimed',5000000n);engine.reserve('rewards',{lamports:5000000n,entries:[{wallet,amount:5000000n}]});engine.store.journalAdd({signature:fake,kind:'rewards',boundary:0,lastValid:0,reservation:{lamports:5000000n,entries:[{wallet,amount:5000000n}]}})});
  engine.store.checkLedger();
  await engine.recover();
  assert.equal(engine.store.owedTotal(),owedBefore+5000000n,'reservation returned to owed');
  assert.equal(engine.store.journalOpen().length,0);
  engine.store.checkLedger();
 }

 log('Graduation: a whale buys the rest of the curve, then migrate to DAMM v2');
 const st=(await dbc.state.getPool(pool)).poolState,cfg=await dbc.state.getPoolConfig(config);
 const need=BigInt(cfg.migrationQuoteThreshold.toString())-BigInt(st.quoteReserve.toString());
 // PartialFill: the program fills exactly up to the end of the curve and leaves the rest of the SOL with the buyer.
 await sendTx(await dbc.pool.swap2({owner:whale.publicKey,pool,swapBaseForQuote:false,referralTokenAccount:null,swapMode:1,amountIn:new BN(String(need*110n/100n)),minimumAmountOut:new BN(1)}),[whale]);
 const done=(await dbc.state.getPool(pool)).poolState;
 assert.ok(BigInt(done.quoteReserve.toString())>=BigInt(cfg.migrationQuoteThreshold.toString()),'curve complete');console.log('curve complete');
 // Meteora's pool-authority account pays the DAMM v2 pool's rent. On mainnet Meteora keeps it funded
 // (about 68.8 SOL on 21/12/2026); a local network starts it at 0, so fund it here.
 await fund(deriveDbcPoolAuthority(),2e9);
 const mig=await dbc.migration.migrateToDammV2({payer:whale.publicKey,pool});
 await sendTx(mig.transaction,[whale,mig.firstPositionNftKeypair,mig.secondPositionNftKeypair]);
 assert.ok((await dbc.state.getPool(pool)).poolState.isMigrated);
 console.log('migrated to DAMM v2');

 log('Round 4 on DAMM v2: claim leftover curve fees, find the locked position');
 const r4=await engine.round(T0+6*INTERVAL);
 assert.match(r4.market,/graduated/);
 console.log(JSON.stringify({market:r4.market,unclaimed:r4.unclaimedFees,claimedTotal:r4.totalClaimed}));

 log('Trading on DAMM v2, then round 5: claim position fees, buy back on the pool');
 const {CpAmm,getTokenProgram}=await import('@meteora-ag/cp-amm-sdk');
 const amm=new CpAmm(connection);
 const damm=engine.market.damm.pool;
 for(const [kp,amt] of [[whale,20e9],[traders[0],2e9]]){
  const ps=await amm.fetchPoolState(damm);
  const tx=await amm.swap({payer:kp.publicKey,pool:damm,inputTokenMint:WSOL,outputTokenMint:mint,amountIn:new BN(String(amt)),minimumAmountOut:new BN(0),tokenAMint:ps.tokenAMint,tokenBMint:ps.tokenBMint,tokenAVault:ps.tokenAVault,tokenBVault:ps.tokenBVault,tokenAProgram:getTokenProgram(ps.tokenAFlag),tokenBProgram:getTokenProgram(ps.tokenBFlag),referralTokenAccount:null,poolState:ps});
  await sendTx(tx,[kp]);
 }
 const second=keypair('newcomer2');await fund(second.publicKey,1e9);writeFileSync(airdropList,String(newcomer.publicKey)+'\n'+String(second.publicKey)+'\n');
 const s2=loadSettings({...env,HERD_AIRDROP_LIST:airdropList});engine.s=s2;
 const claimedBefore=engine.store.pot('claimed');
 const r5=await engine.round(T0+8*INTERVAL);
 console.log(JSON.stringify({claimedThisRound:sol(engine.store.pot('claimed')-claimedBefore),paid:r5.rewardsPaid,buyback:r5.buyback,airdropped:r5.airdropped}));
 assert.ok(engine.store.pot('claimed')>claimedBefore,'DAMM v2 position fees claimed');
 assert.ok(await herdOf(second.publicKey,mint)>0n,'second newcomer airdropped from a DAMM v2 buyback');
 assert.equal(await herdOf(newcomer.publicKey,mint),got,'nobody is airdropped twice');
 engine.store.checkLedger();

 log('Status');
 console.log(JSON.stringify(engine.status(),null,1).slice(0,1500));
 const after=BigInt(await connection.getBalance(execution.publicKey));
 console.log(`Execution wallet: ${sol(before)} -> ${sol(after)} SOL; engine still holds for holders/airdrops: ${sol(engine.store.committedLamports())} SOL`);
 engine.close();
 console.log('\nREHEARSAL PASSED');
}

main().catch(e=>{console.error('REHEARSAL FAILED:',e.message,e.logs??'',process.env.HERD_DEBUG?e.stack:'');process.exitCode=1});
