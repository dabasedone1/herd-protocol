// HERD rewards engine. One round every 15 minutes (UTC quarter hours):
//   1. claim the fee claimer's SOL trading fees (bonding curve, then DAMM v2 after graduation)
//   2. split each claim with the approved launch policy: 120/264 buyback+airdrop, 144/264 holder rewards
//   3. snapshot every HERD holder and share the reward pot by amount x hold-time rank
//   4. pay holders whose rewards reached HERD_REWARD_MIN_SOL, in SOL
//   5. when the airdrop pot is big enough: buy HERD and airdrop it to new wallets
//
//   node engine.mjs                 dry run of one round: reads chain, prints the plan, sends nothing
//   node engine.mjs --live          one live round
//   node engine.mjs --live --loop   live, forever, one round per quarter hour
//   node engine.mjs --status        what the engine holds and owes
//   node engine.mjs --live --resume clear a safety stop after you have fixed its cause
import {PublicKey,SystemProgram,Transaction} from '@solana/web3.js';
import {getAssociatedTokenAddressSync,createAssociatedTokenAccountIdempotentInstruction,createTransferCheckedInstruction} from '@solana/spl-token';
import {DatabaseSync} from 'node:sqlite';
import {existsSync,rmSync,mkdtempSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {pathToFileURL} from 'node:url';
import {launchFeePolicy,splitPolicyFee} from '../launch-preflight/fixture-planner/fee-policy.mjs';
import {reviewPrelaunchQueue,appendPositiveExclusions} from '../planner/prelaunch-queue.mjs';
import {loadSettings,isAddress} from './settings.mjs';
import {Store} from './store.mjs';
import {Chain,makeSigner} from './chain.mjs';
import {Market} from './pool.mjs';
import {assertMainnetLiveClosed} from './release-guard.mjs';
import {INTERVAL,aggregateHolders,updateLots,weightsAt,allocate,rankSummary} from './holders.mjs';

export const POLICY=launchFeePolicy(0); // airdrop 120, reward 144 of 264 bp
export const AIRDROP_ATOMIC=10_000_000n;
const FEE_RESERVE=5_000_000n; // 0.005 SOL: a one-time token account (0.002) plus a few network fees
const SYSTEM='11111111111111111111111111111111';
const fmt=n=>(Number(n)/1e9).toFixed(6)+' SOL';
const herd=n=>(Number(n)/1e6).toLocaleString('en-US',{maximumFractionDigits:2})+' HERD';
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
export const quarter=t=>Math.floor(t/INTERVAL)*INTERVAL;

export class Engine{
 constructor(s,{store,chain,market,signer=null,dry=true,log=defaultLog}){
  assertMainnetLiveClosed(s,!dry);
  Object.assign(this,{s,store,chain,market,signer,dry,log});
  this.exec=new PublicKey(s.execution);this.mint=new PublicKey(s.mint);
 }

 static async open(s,{dry=true,log=defaultLog}={}){
  assertMainnetLiveClosed(s,!dry);
  const real=join(s.stateDir,'engine.sqlite');
  let path=real,tmp=null;
  if(dry){
   // A dry run works on a throwaway copy, so it can never change real state.
   tmp=mkdtempSync(join(tmpdir(),'herd-dry-'));path=join(tmp,'engine.sqlite');
   if(existsSync(real)){const db=new DatabaseSync(real);db.exec(`VACUUM INTO '${path.replace(/'/g,"''")}'`);db.close()}
  }
  const store=new Store(path),chain=new Chain(s);
  const engine=new Engine(s,{store,chain,market:new Market(chain,s),signer:dry?null:await makeSigner(s),dry,log});
  engine.tmp=tmp;
  return engine;
 }
 close(){this.store.close();if(this.tmp)rmSync(this.tmp,{recursive:true,force:true})}

 checkScope(){
  const scope={cluster:this.s.cluster,mint:this.s.mint,dbcConfig:this.s.dbcConfig,execution:this.s.execution};
  const saved=this.store.get('scope');
  if(!saved){this.store.set('scope',scope);return}
  if(JSON.stringify(saved)!==JSON.stringify(scope))throw Error(`This state file belongs to ${JSON.stringify(saved)}. Use a different HERD_STATE_DIR for a different token or wallet.`);
 }

 // ---- sending, journal, recovery -------------------------------------------

 // reservation: {lamports, herd?, entries?} taken out of the pots when signed.
 async send(kind,tx,reservation,label){
  assertMainnetLiveClosed(this.s,!this.dry);
  if(this.dry){
   try{await this.chain.budget(tx,this.exec,label);this.log(`[dry run] ${label}: simulation passed`)}
   catch(e){this.log(`[dry run] ${label}: would fail now: ${e.message}`,e.logs?{logs:e.logs}:undefined)}
   return {status:'simulated'};
  }
  await this.chain.budget(tx,this.exec,label);
  const res=await this.chain.execute(tx,this.signer,label,(signature,lastValid)=>{
   this.store.tx(()=>{this.reserve(kind,reservation);this.store.journalAdd({signature,kind,boundary:this.boundary,lastValid,reservation})});
  });
  await this.settle({signature:res.signature,kind,reservation:JSON.parse(JSON.stringify(reservation,(k,v)=>typeof v==='bigint'?String(v):v))},res);
  this.log(`${label}: ${res.status} ${res.signature}`+(res.error?` (${res.error})`:''));
  return res;
 }

 reserve(kind,r){
  if(kind==='rewards')for(const e of r.entries)this.store.addOwed(e.wallet,-BigInt(e.amount));
  if(kind==='buyback')this.store.addPot('airdrop',-BigInt(r.lamports));
  if(kind==='airdrop'){this.store.addPot('airdrop',-BigInt(r.lamports));this.store.addPot('inventory',-BigInt(r.herd))}
 }
 unreserve(kind,r){
  if(kind==='rewards')for(const e of r.entries)this.store.addOwed(e.wallet,BigInt(e.amount));
  if(kind==='buyback')this.store.addPot('airdrop',BigInt(r.lamports));
  if(kind==='airdrop'){this.store.addPot('airdrop',BigInt(r.lamports));this.store.addPot('inventory',BigInt(r.herd))}
 }

 async settle(j,outcome){
  const r=j.reservation;
  if(!['confirmed','failed','expired'].includes(outcome?.status))throw Error('Unresolved settlement; retain reservation and halt round');
  if(outcome.status!=='confirmed'){
   this.store.tx(()=>{this.unreserve(j.kind,r);this.store.journalClose(j.signature,outcome.status,{error:outcome.error??null})});
   return;
  }
  const fx=await this.chain.effects(j.signature,this.s.execution,this.s.mint);
  const outflow=-(fx.solDelta+fx.fee); // SOL that left the wallet, not counting the network fee
  let deliveries=[];
  this.store.tx(()=>{
   this.store.addPot('networkFees',fx.fee);
   if(j.kind==='setup'){
    this.store.addPot('networkFees',outflow>0n?outflow:0n);
    this.store.journalClose(j.signature,'confirmed',{cost:outflow});
   }else if(j.kind.startsWith('claim')){
    const received=fx.solDelta+fx.fee>0n?fx.solDelta+fx.fee:0n;
    const split=splitPolicyFee(String(received),POLICY);
    this.store.addPot('claimed',received);this.store.addPot('airdrop',BigInt(split.airdrop));this.store.addPot('reward',BigInt(split.reward));
    this.store.journalClose(j.signature,'confirmed',{received,airdrop:split.airdrop,reward:split.reward});
   }else if(j.kind==='rewards'){
    for(const e of r.entries)this.store.addPayment(j.signature,e.wallet,e.amount,'reward');
    this.store.addPot('paid',BigInt(r.lamports));
    this.store.journalClose(j.signature,'confirmed',{paid:r.lamports,wallets:r.entries.length});
   }else{
    // buyback: SOL in, HERD out. airdrop: rent for new token accounts in, HERD out.
    const reserved=BigInt(r.lamports),spent=outflow<0n?0n:outflow;
    const pot=j.kind==='buyback'?'buyback':'rent';
    if(spent<=reserved){this.store.addPot(pot,spent);this.store.addPot('airdrop',reserved-spent)}
    else{this.store.addPot(pot,reserved);this.store.addPot('networkFees',spent-reserved)}
    if(j.kind==='buyback'){
     this.store.addPot('inventory',fx.tokenDelta>0n?fx.tokenDelta:0n);
     this.store.journalClose(j.signature,'confirmed',{spent,bought:fx.tokenDelta});
    }else{
     const sent=-fx.tokenDelta,expected=BigInt(r.herd);
     if(sent!==expected){this.store.addPot('inventory',expected-sent);this.log(`Airdrop moved ${sent} not ${expected}; difference kept in inventory`)}
     const now=Date.now();
     for(const e of r.entries){this.store.addDelivery(e.wallet,e.amount,j.signature,now);this.store.addCredit(e.wallet,e.amount);this.store.addPayment(j.signature,e.wallet,e.amount,'airdrop')}
     deliveries=r.entries.map(e=>e.wallet);
     this.store.journalClose(j.signature,'confirmed',{rent:spent,wallets:r.entries.length,herd:r.herd});
    }
   }
  });
  if(deliveries.length&&this.s.discoveryDb){
   try{appendPositiveExclusions(this.s.discoveryDb,deliveries.map(wallet=>({wallet,reason:'prior-delivery',reference:'herd-airdrop-'+j.signature.slice(0,40),observedAt:Date.now()})))}
   catch(e){this.log('Could not record deliveries in the discovery database: '+e.message)}
  }
 }

 // After a crash: look up every transaction that was signed but not settled.
 async recover(){
  for(const j of this.store.journalOpen()){
   this.log(`Checking unsettled ${j.kind} transaction ${j.signature}`);
   const outcome=await this.chain.outcome(j.signature,j.last_valid);
   await this.settle(j,outcome);
   this.log(`  -> ${outcome.status}`);
  }
 }

 // ---- one round ---------------------------------------------------------------

 async round(now=Date.now()){
  assertMainnetLiveClosed(this.s,!this.dry);
  const b=quarter(now);this.boundary=b;
  const summary={boundary:new Date(b).toISOString(),dryRun:this.dry};
  await this.chain.checkCluster();
  this.checkScope();
  if(!this.dry)await this.recover();
  const halted=this.store.get('halted');
  if(halted){this.log(`STOPPED for safety: ${halted}. Fix the cause, then run once with --live --resume.`);return {...summary,halted}}
  if(!this.dry&&this.store.get('boundary')>=b){this.log(`Round ${summary.boundary} already done.`);return {...summary,skipped:true}}

  await this.market.load();
  summary.market=this.market.graduated?'graduated (DAMM v2)':'bonding curve';
  this.log(`Round ${summary.boundary} on ${this.s.cluster}, market: ${summary.market}`);
  // Network fees come from spare SOL in the execution wallet, never from holders' money.
  // With too little spare, sending anything would eat into what is owed, so wait for a top-up.
  const spare=await this.chain.balance(this.exec)-this.store.committedLamports();
  const canSend=spare>=FEE_RESERVE;
  if(!canSend){summary.waitingForFeeFloat=true;this.log(`The execution wallet has ${fmt(spare>0n?spare:0n)} spare for network fees. Send at least ${fmt(this.s.feeFloat)} to ${this.s.execution}. No claims or payments until then.`)}
  if(canSend)await this.ensureTokenAccount();

  // 1. Claim fees.
  const {unclaimed,transactions}=await this.market.claimTransactions(this.s.minClaim);
  summary.unclaimedFees=fmt(unclaimed.total);
  this.log(`Unclaimed fees: ${fmt(unclaimed.total)} (claim when at least ${fmt(this.s.minClaim)})`);
  for(const c of canSend?transactions:[]){
   const res=await this.send(c.kind,c.tx,{lamports:0n},`Claim ${fmt(c.estimate)} (${c.kind==='claim-curve'?'bonding curve':'DAMM v2'})`);
   if(this.dry&&res.status==='simulated'){
    const split=splitPolicyFee(String(c.estimate),POLICY);
    this.store.tx(()=>{this.store.addPot('claimed',c.estimate);this.store.addPot('airdrop',BigInt(split.airdrop));this.store.addPot('reward',BigInt(split.reward))});
   }
  }

  // 2. Holders and reward shares.
  const snapshot=aggregateHolders(await this.chain.tokenHolders(this.mint),this.s.excluded);
  const firstSnapshot=!this.store.get('snapshotCount');
  const lotTime=firstSnapshot&&this.s.launchTime?quarter(this.s.launchTime):b;
  const next=updateLots(this.store.holderState(),snapshot,lotTime);
  const weights=weightsAt(next.lots,b,this.s.excluded);
  const pot=this.store.pot('reward');
  const {shares,assigned}=allocate(pot,weights);
  this.store.tx(()=>{
   this.store.saveHolderState(next);
   for(const [w,n] of shares)this.store.addOwed(w,n);
   if(assigned>0n)this.store.addPot('reward',-assigned);
   this.store.set('snapshotCount',(this.store.get('snapshotCount')??0)+1);
  });
  summary.holders=snapshot.size;summary.earningHolders=weights.size;summary.ranks=rankSummary(next.lots,b);summary.rewardsShared=fmt(assigned);
  this.log(`Holders: ${snapshot.size} (earning this round: ${weights.size}). Shared ${fmt(assigned)} of rewards.`);

  // 3. Safety: the wallet must hold everything the engine owes, plus a float for network fees.
  const balance=await this.chain.balance(this.exec),committed=this.store.committedLamports();
  summary.walletBalance=fmt(balance);summary.owedAndPots=fmt(committed);
  let canSpend=true;
  if(!this.dry&&balance<committed){
   const reason=`execution wallet holds ${fmt(balance)} but the engine owes ${fmt(committed)}`;
   this.store.set('halted',reason);this.log('STOPPED for safety: '+reason);
   this.store.set('boundary',b);this.store.saveRound(b,{...summary,halted:reason});
   return {...summary,halted:reason};
  }
  if(balance<committed+this.s.feeFloat){
   canSpend=false;
   this.log(`Not paying this round: keep at least ${fmt(this.s.feeFloat)} extra in ${this.s.execution} for network fees (now ${fmt(balance-committed>0n?balance-committed:0n)} spare).`);
  }

  let budget=this.s.maxRoundOutflow;
  if(canSpend){
   budget=await this.payRewards(budget,summary);
   await this.buybackAndAirdrop(budget,snapshot,summary);
  }

  if(!this.dry)this.store.checkLedger();
  const p=this.store.pots();
  Object.assign(summary,{rewardPot:fmt(p.reward),owed:fmt(this.store.owedTotal()),airdropPot:fmt(p.airdrop),inventory:herd(p.inventory),totalClaimed:fmt(p.claimed),totalPaid:fmt(p.paid)});
  this.store.tx(()=>{if(!this.dry)this.store.set('boundary',b);this.store.saveRound(b,summary)});
  this.log('Round done.',summary);
  return summary;
 }

 // The fee claims and buybacks need the execution wallet's HERD token account.
 // Creating it once here (rent paid from the fee float, not from the pots) keeps
 // every later claim exact: the SOL that arrives is exactly the fee claimed.
 async ensureTokenAccount(){
  const ata=getAssociatedTokenAddressSync(this.mint,this.exec);
  if(await this.chain.connection.getAccountInfo(ata,'confirmed'))return;
  const tx=new Transaction().add(createAssociatedTokenAccountIdempotentInstruction(this.exec,ata,this.exec,this.mint));
  if(this.dry){this.log('[dry run] would create the execution wallet HERD token account (one time, about 0.002 SOL from the fee float)');return}
  await this.send('setup',tx,{lamports:0n},'Create the execution wallet HERD token account (one time)');
 }

 async payRewards(budget,summary){
  const due=[...this.store.owed()].filter(([w,a])=>a>=this.s.rewardMin&&!this.s.excluded.has(w)).sort((a,b)=>a[1]>b[1]?-1:a[1]<b[1]?1:a[0].localeCompare(b[0]));
  const picked=[];
  for(const [wallet,amount] of due){if(amount>budget)continue;budget-=amount;picked.push({wallet,amount})}
  summary.rewardPayments=picked.length;summary.rewardsPaid=fmt(picked.reduce((a,e)=>a+e.amount,0n));
  if(!picked.length){this.log(`No holder has reached ${fmt(this.s.rewardMin)} of rewards yet.`);return budget}
  this.log(`Paying ${picked.length} holders ${summary.rewardsPaid}.`);
  for(let i=0;i<picked.length;i+=this.s.rewardBatch){
   const batch=picked.slice(i,i+this.s.rewardBatch);
   const tx=new Transaction().add(...batch.map(e=>SystemProgram.transfer({fromPubkey:this.exec,toPubkey:new PublicKey(e.wallet),lamports:e.amount})));
   const lamports=batch.reduce((a,e)=>a+e.amount,0n);
   const res=await this.send('rewards',tx,{lamports,entries:batch},`Rewards to ${batch.length} holders (${fmt(lamports)})`);
   if(res.status!=='confirmed'&&res.status!=='simulated')break;
  }
  return budget;
 }

 // New wallets to airdrop to: your own list and/or the discovery worker's
 // candidates. Never a current holder, an excluded wallet, or a wallet that
 // already got an airdrop. Only funded ordinary wallets.
 async candidates(n,snapshot){
  const seen=new Set(),pool=[];
  let fromDiscovery=[];
  if(this.s.discoveryDb){
   try{fromDiscovery=reviewPrelaunchQueue(this.s.discoveryDb,{asOf:Date.now(),limit:500}).candidates.map(c=>c.wallet)}
   catch(e){this.log('Discovery candidates unavailable: '+e.message)}
  }
  const delivered=this.store.deliveredSet();
  for(const w of [...this.s.airdropList,...fromDiscovery]){
   if(seen.has(w))continue;seen.add(w);
   if(!isAddress(w)||this.s.excluded.has(w)||delivered.has(w)||snapshot.has(w))continue;
   if(!PublicKey.isOnCurve(new PublicKey(w).toBytes()))continue;
   pool.push(w);
  }
  const out=[];
  for(let i=0;i<pool.length&&out.length<n;i+=100){
   const chunk=pool.slice(i,i+100),infos=await this.chain.accounts(chunk);
   chunk.forEach((w,k)=>{const a=infos[k];if(out.length<n&&a&&a.owner===SYSTEM&&a.lamports>0)out.push(w)});
  }
  return out;
 }

 async buybackAndAirdrop(budget,snapshot,summary){
  let inventory=this.store.pot('inventory');
  const potNow=this.store.pot('airdrop');
  if(inventory===0n&&potNow<this.s.airdropMin){this.log(`Airdrop pot ${fmt(potNow)} (buyback and airdrop start at ${fmt(this.s.airdropMin)}).`);return}
  let wallets=await this.candidates(this.s.airdropWallets,snapshot);
  summary.airdropCandidates=wallets.length;
  if(!wallets.length){this.log('No airdrop candidates (set HERD_AIRDROP_LIST or run the discovery worker). The airdrop pot carries over.');return}
  const rentEach=await this.chain.rentExempt(165),rentReserve=rentEach*BigInt(wallets.length);
  if(inventory===0n){
   let spend=this.store.pot('airdrop')-rentReserve;
   if(spend>budget-rentReserve)spend=budget-rentReserve;
   if(spend<=0n){this.log('Airdrop pot too small to cover token account rent for the candidates.');return}
   const q=await this.market.buyback(spend,this.s.buybackSlippageBps);
   this.log(`Buyback: ${fmt(spend)} for about ${herd(q.expected)} (at least ${herd(q.minimum)}) on the ${q.venue==='curve'?'bonding curve':'DAMM v2 pool'}.`);
   const res=await this.send('buyback',q.tx,{lamports:spend},`Buyback ${fmt(spend)}`);
   summary.buyback=fmt(spend);
   if(this.dry){const covered=Number(q.minimum/AIRDROP_ATOMIC<BigInt(wallets.length)?q.minimum/AIRDROP_ATOMIC:BigInt(wallets.length));this.log(`[dry run] preview: up to ${covered} recipients of exactly 10 HERD; unused inventory stays reserved for later delivery.`);return}
   if(res.status!=='confirmed')return;
   inventory=this.store.pot('inventory');budget-=spend;
  }
  const covered=inventory/AIRDROP_ATOMIC;
  wallets=wallets.slice(0,Number(covered<BigInt(wallets.length)?covered:BigInt(wallets.length)));
  const each=AIRDROP_ATOMIC;
  if(!wallets.length){this.log('Inventory too small for one 10 HERD delivery.');return}
  const source=getAssociatedTokenAddressSync(this.mint,this.exec);
  let sent=0;
  for(let i=0;i<wallets.length;i+=this.s.airdropBatch){
   const batch=wallets.slice(i,i+this.s.airdropBatch);
   const lamports=rentEach*BigInt(batch.length);
   if(this.store.pot('airdrop')<lamports||budget<lamports){this.log('Airdrop pot cannot cover token account rent for the next batch.');break}
   const tx=new Transaction();
   for(const w of batch){
    const owner=new PublicKey(w),ata=getAssociatedTokenAddressSync(this.mint,owner);
    tx.add(createAssociatedTokenAccountIdempotentInstruction(this.exec,ata,owner,this.mint),createTransferCheckedInstruction(source,this.mint,ata,this.exec,each,6));
   }
   const res=await this.send('airdrop',tx,{lamports,herd:each*BigInt(batch.length),entries:batch.map(wallet=>({wallet,amount:each}))},`Airdrop ${herd(each)} each to ${batch.length} wallets`);
   if(res.status!=='confirmed'&&res.status!=='simulated')break;
   sent+=batch.length;budget-=lamports;
  }
  summary.airdropped=sent;summary.airdropEach=herd(each);
 }

 status(){
  const p=this.store.pots(),owed=this.store.owed();
  return {
   scope:this.store.get('scope'),lastRound:this.store.get('boundary')?new Date(this.store.get('boundary')).toISOString():null,halted:this.store.get('halted'),
   totalClaimed:fmt(p.claimed),rewardPotWaiting:fmt(p.reward),owedToHolders:fmt(this.store.owedTotal()),walletsOwed:owed.size,totalPaidToHolders:fmt(p.paid),
   airdropPot:fmt(p.airdrop),spentOnBuybacks:fmt(p.buyback),spentOnTokenAccountRent:fmt(p.rent),herdWaitingToAirdrop:herd(p.inventory),walletsAirdropped:this.store.deliveredSet().size,networkFeesPaid:fmt(p.networkFees),
   unsettledTransactions:this.store.journalOpen().map(j=>({kind:j.kind,signature:j.signature})),recentRounds:this.store.rounds(5),
  };
 }
}

function defaultLog(msg,data){console.log(`[${new Date().toISOString()}] ${msg}`+(data?' '+JSON.stringify(data,(k,v)=>typeof v==='bigint'?String(v):v):''))}

async function main(argv=process.argv.slice(2)){
 const live=argv.includes('--live'),loop=argv.includes('--loop');
 assertMainnetLiveClosed({cluster:process.env.HERD_CLUSTER||'mainnet'},live);
 const s=loadSettings();
 if(argv.includes('--status')){
  if(!existsSync(join(s.stateDir,'engine.sqlite'))){console.log('No engine state yet in '+s.stateDir);return}
  const store=new Store(join(s.stateDir,'engine.sqlite'));console.log(JSON.stringify(new Engine(s,{store,chain:null,market:null}).status(),null,2));store.close();return;
 }
 if(loop&&!live)throw Error('--loop needs --live');
 const engine=await Engine.open(s,{dry:!live});
 if(argv.includes('--resume')){engine.store.set('halted',null);engine.log('Safety stop cleared.')}
 let stopping=false;
 for(const sig of ['SIGINT','SIGTERM'])process.on(sig,()=>{stopping=true;engine.log('Stopping after the current step...')});
 try{
  if(!live)engine.log('DRY RUN: nothing will be sent. Add --live to run for real.');
  do{
   try{await engine.round()}catch(e){engine.log('Round failed: '+e.message);if(!loop)throw e}
   if(!loop)break;
   const wait=quarter(Date.now())+INTERVAL+20000-Date.now();
   engine.log(`Next round in ${Math.round(wait/1000)} s.`);
   for(let t=0;t<wait&&!stopping;t+=1000)await sleep(1000);
  }while(!stopping);
 }finally{engine.close()}
}

if(process.argv[1]&&pathToFileURL(process.argv[1]).href===import.meta.url){
 main().catch(e=>{console.error('Engine stopped: '+e.message);process.exitCode=1});
}

