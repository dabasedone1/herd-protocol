import test from 'node:test';import assert from 'node:assert/strict';
import {inspectDbcBuyEvidence,inspectDammBuyEvidence,inspectDbcSellFixtureLayout,inspectDammSellFixtureLayout} from './dbc-buy-evidence.mjs';
const DBC='dbcij3LWUppWqq96dh6gJWwBifmcGfLSB5D4DuSMaqN',AUTH='FhVo3mqL8PW5pH5U2CN4XE33DokiyZnUwuGpH2hmHLuM',SOL='So11111111111111111111111111111111111111112',TOKEN='TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA',SYSTEM='11111111111111111111111111111111',ATA='ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL',CB='ComputeBudget111111111111111111111111111111';
const DAMM='cpamdpZCGKUy5JxQXB4dcpGPiikHawvSWAd6mEn1sGG',DAMM_AUTH='HLnpSz9h2S4hiLQ43rnSD9XkcUThA7B8hQMKmDaiTLcC';
const s={network:'devnet',mode:'read-only',decimals:6,pool:'A'.repeat(32),config:'B'.repeat(32),baseVault:'C'.repeat(32),quoteVault:'D'.repeat(32),mint:'E'.repeat(32),eventAuthority:'F'.repeat(32),treasury:'G'.repeat(32)};
const wrapped='H'.repeat(32),base='J'.repeat(32),wallet='K'.repeat(32),sponsor='L'.repeat(32),signature='M'.repeat(64);
function encode(bytes){let n=BigInt('0x'+bytes.toString('hex')),out='';while(n){out='123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz'[Number(n%58n)]+out;n/=58n}for(const b of bytes){if(b)break;out='1'+out}return out}
const parsed=(programId,type,info)=>({programId,parsed:{type,info}});
function fixture({buyer=wallet,payer=sponsor,existing=false,sponsored=payer!==buyer&&buyer!==s.treasury,route='dbc',buyerFundsAta=false}={}){
 const dbc=route==='dbc',program=dbc?DBC:DAMM,auth=dbc?AUTH:DAMM_AUTH,funder=buyerFundsAta?buyer:payer;
 const input=100000n,output=20000000n,rent=754475n,fee=10000n,funding=sponsored?104000n:0n;
 const names=[...new Set([payer,buyer,wrapped,base,s.pool,s.baseVault,s.quoteVault,...(dbc?[s.config]:[]),s.mint,SOL,TOKEN,SYSTEM,auth,program,s.eventAuthority,ATA,CB])];
 const accountKeys=names.map(pubkey=>({pubkey,writable:[payer,buyer,wrapped,base,s.pool,s.baseVault,s.quoteVault].includes(pubkey),signer:pubkey===payer||pubkey===buyer}));
 const instructions=[],innerInstructions=[];
 const add=(ix,children)=>{if(children)innerInstructions.push({index:instructions.length,instructions:children});instructions.push(ix)};
 const system=(source,destination,lamports)=>parsed(SYSTEM,'transfer',{source,destination,lamports:Number(lamports)});
 const ata=(account,mint)=>add(parsed(ATA,'createIdempotent',{source:funder,wallet:buyer,mint,account,tokenProgram:TOKEN,systemProgram:SYSTEM}),[
  parsed(TOKEN,'getAccountDataSize',{mint}),parsed(SYSTEM,'createAccount',{source:funder,newAccount:account,lamports:Number(rent),space:165,owner:TOKEN}),parsed(TOKEN,'initializeImmutableOwner',{account}),parsed(TOKEN,'initializeAccount3',{account,mint,owner:buyer})
 ]);
 add({programId:CB,accounts:[],data:'K1FDJ7'});
 if(sponsored)add(system(payer,buyer,funding));
 ata(wrapped,SOL);if(!existing)ata(base,s.mint);
 add(system(buyer,wrapped,input));add(parsed(TOKEN,'syncNative',{account:wrapped}));
 const raw=Buffer.alloc(dbc?25:24);Buffer.from(dbc?'414b3f4ceb5b5b88':'f8c69e91e17587c8','hex').copy(raw);raw.writeBigUInt64LE(input,8);raw.writeBigUInt64LE(output-1n,16);
 const transfer=(source,destination,authority,mint,decimals,qty)=>parsed(TOKEN,'transferChecked',{source,destination,authority,mint,tokenAmount:{amount:String(qty),decimals}});
 const ev=(dbc?[[170,'e445a52e51cb9a1d1b3c15d58aaabb93'],[195,'e445a52e51cb9a1dbd4233a826507599'],[172,'e445a52e51cb9a1dbb77f80dafff403f']]:[[196,'e445a52e51cb9a1dbd4233a826507599']]).map(([n,p])=>{const b=Buffer.alloc(n);Buffer.from(p,'hex').copy(b);return {programId:program,accounts:[s.eventAuthority],data:encode(b)}});
 add({programId:program,accounts:[auth,...(dbc?[s.config]:[]),s.pool,wrapped,base,s.baseVault,s.quoteVault,s.mint,SOL,buyer,TOKEN,TOKEN,program,s.eventAuthority,program],data:encode(raw)},[transfer(wrapped,s.quoteVault,buyer,SOL,9,input),transfer(s.baseVault,base,auth,s.mint,6,output),...ev]);
 add(parsed(TOKEN,'closeAccount',{account:wrapped,owner:buyer,destination:buyer}));
 const preBalances=names.map(k=>k===wrapped||k===base&&!existing?0:10000000);
 const postBalances=[...preBalances];const move=(k,n)=>{postBalances[names.indexOf(k)]+=Number(n)};
 move(payer,-fee-funding);move(funder,-rent-(existing?0n:rent));move(buyer,funding-input+rent);move(s.quoteVault,input);if(!existing)move(base,rent);
 const row=(account,mint,owner,decimals,amount)=>({accountIndex:names.indexOf(account),mint,owner,programId:TOKEN,uiTokenAmount:{decimals,amount:String(amount)}});
 const preTokenBalances=[row(s.baseVault,s.mint,auth,6,50000000n),row(s.quoteVault,SOL,auth,9,500000n)];
 if(existing)preTokenBalances.push(row(base,s.mint,buyer,6,10000000n));
 const postTokenBalances=[row(s.baseVault,s.mint,auth,6,50000000n-output),row(s.quoteVault,SOL,auth,9,500000n+input),row(base,s.mint,buyer,6,(existing?10000000n:0n)+output)];
 const tx={slot:10,blockTime:5,transaction:{signatures:payer===buyer?[signature]:[signature,'N'.repeat(64)],message:{accountKeys,instructions}},meta:{err:null,fee:Number(fee),innerInstructions,preBalances,postBalances,preTokenBalances,postTokenBalances}};
 return {signature,slot:10,time:5000,order:0,status:'unclassified',tx};
}
const inspect=(r=fixture())=>inspectDbcBuyEvidence(r,s);
const swap=(r)=>r.tx.transaction.message.instructions.find(i=>i.programId===DBC);
const children=(r)=>r.tx.meta.innerInstructions.find(g=>r.tx.transaction.message.instructions[g.index].programId===DBC).instructions;
test('sponsored buys reconcile exact token, fee, account funding and native balances; never eligible trader or spendable inventory',()=>{
 const r=inspect();assert.equal(r.kind,'sponsored-buy');assert.equal(r.tokenCredit,'20000000');assert.equal(r.swapInputLamports,'100000');assert.equal(r.sponsorFundingLamports,'104000');assert.equal(r.wrappedAccountFundingLamports,'754475');assert.equal(r.baseAccountFundingLamports,'754475');assert.equal(r.spendableTokenAmount,'0');assert.equal(r.eligibleTraderVerified,false);assert.equal(r.holdingAgeVerified,false);assert.equal(r.transactionsSent,0);
});
test('separates treasury buybacks from buyer observations; existing airdrop balance never counted as purchased',()=>{
 const inv=inspect(fixture({buyer:s.treasury,existing:true}));assert.equal(inv.kind,'treasury-buyback');assert.equal(inv.tokenCredit,'20000000');assert.equal(inv.preTokenAmount,'10000000');assert.equal(inv.postTokenAmount,'30000000');
 const self=inspect(fixture({buyer:wallet,payer:wallet,existing:true}));assert.equal(self.kind,'self-funded-buy');assert.equal(self.eligibleTraderVerified,false);assert.equal(self.sponsorFundingLamports,'0');
});
test('rejects changes to scope, signer, selector, amount, direction or event envelope',()=>{
 const mutations=[
  r=>swap(r).accounts[2]='P'.repeat(32),r=>swap(r).accounts[12]='P'.repeat(32),r=>swap(r).data='1',
  r=>r.tx.transaction.message.accountKeys[1].signer=false,r=>r.tx.transaction.signatures.pop(),
  r=>children(r)[0].parsed.info.tokenAmount.amount='99999',r=>children(r).reverse(),
  r=>children(r)[1].parsed.info.destination=wrapped,r=>children(r)[2].data='1',
  r=>children(r).push(children(r)[2]),r=>r.tx.meta.err={InstructionError:[0,'Failed']}
 ];
 for(const mutate of mutations){const r=fixture();mutate(r);assert.throws(()=>inspect(r))}
 assert.throws(()=>inspectDbcBuyEvidence(fixture(),{...s,network:'mainnet-beta'}),/Devnet/);
 assert.throws(()=>inspectDbcBuyEvidence(fixture(),{...s,treasury:s.baseVault}),/aliased/);
});
test('blocks airdrops, ambiguous additional transactions, unexpected rent or native/holder balance changes',()=>{
 const mutations=[
  r=>r.tx.transaction.message.instructions.push(parsed(TOKEN,'transferChecked',{source:base,destination:wrapped,authority:wallet,mint:s.mint})),
  r=>r.tx.transaction.message.instructions.pop(),r=>r.tx.meta.postBalances[1]++,
  r=>r.tx.meta.postTokenBalances[0].uiTokenAmount.amount='30000001',
  r=>r.tx.meta.postTokenBalances[2].owner=s.treasury,
  r=>r.tx.meta.postTokenBalances.push(r.tx.meta.postTokenBalances[2]),
  r=>r.tx.meta.preTokenBalances.pop(),r=>r.tx.meta.innerInstructions[0].instructions[1].parsed.info.lamports++,
  r=>r.tx.meta.innerInstructions.push(r.tx.meta.innerInstructions[0]),r=>r.time++
 ];
 for(const mutate of mutations){const r=fixture();mutate(r);assert.throws(()=>inspect(r))}
});

import {reviewDbcPoolHistory} from './dbc-pool-history-review.mjs';
import {fixture as claimFixture} from './claim-fixture.mjs';
import {TESTNET} from '../analytics.mjs';
const claimSig='Q'.repeat(64),receiver='R'.repeat(32),baseReceiver='S'.repeat(32),oldSig='T'.repeat(64);
const claimScope={network:'devnet',route:'dbc',program:DBC,config:s.config,pool:s.pool,receiver,baseVault:s.baseVault,quoteVault:s.quoteVault,mint:s.mint,quoteMint:SOL,claimer:sponsor,baseTokenProgram:TOKEN,quoteTokenProgram:TOKEN,eventAuthority:s.eventAuthority,treasury:s.treasury,payer:sponsor};
function makeClaim(){
 const map={config:s.config,pool:s.pool,receiver,baseVault:s.baseVault,quoteVault:s.quoteVault,mint:s.mint,claimer:sponsor,baseProgram:TOKEN,event:s.eventAuthority,unusedBaseReceiver:baseReceiver};
 const raw=claimFixture('dbc'),r=JSON.parse(JSON.stringify(raw.receipt),(_k,v)=>typeof v==='string'&&Object.hasOwn(map,v)?map[v]:v);
 r.signature=claimSig;r.slot=11;r.tx.slot=11;r.tx.blockTime=6;r.tx.transaction.signatures=[claimSig];const msg=r.tx.transaction.message,m=r.tx.meta;
 const old=msg.accountKeys;msg.accountKeys=[old.find(k=>k.pubkey===sponsor),...old.filter((k,i)=>k.pubkey!==sponsor&&old.findIndex(o=>o.pubkey===k.pubkey)===i),{pubkey:s.treasury,signer:false}];
 const names=msg.accountKeys.map(k=>k.pubkey);
 for(const rows of [m.preTokenBalances,m.postTokenBalances])for(const row of rows)row.accountIndex=names.indexOf(old[row.accountIndex].pubkey);
 const ri=names.indexOf(receiver),ti=names.indexOf(s.treasury);m.preBalances=names.map(()=>0);m.postBalances=names.map(()=>0);m.preBalances[0]=10000000;m.postBalances[0]=9995000;m.fee=5000;m.preBalances[ri]=754475;m.postBalances[ti]=6034475;
 m.preTokenBalances.push({accountIndex:ri,mint:SOL,owner:sponsor,uiTokenAmount:{amount:'0'}});
 msg.instructions.push(parsed(TOKEN,'closeAccount',{account:receiver,owner:sponsor,destination:s.treasury}));
 return r;
}
const anchors=[s.pool,s.baseVault,s.quoteVault,s.treasury].map(address=>({address,signature:oldSig,slot:5}));
function mockHistory(receipts,{omitAddress}={}){
 const requests=[];
 const call=async(method,params)=>{
  requests.push(method);
  if(method==='getGenesisHash')return TESTNET.genesis;
  if(method==='getSlot')return 11;
  if(method==='getSignaturesForAddress'){
   const [address,o]=params;assert.equal(o.commitment,'finalized');
   const history=[...receipts].reverse().filter(r=>address!==omitAddress&&r.tx.transaction.message.accountKeys.some(k=>k.pubkey===address)).map(r=>({signature:r.signature,slot:r.slot,err:r.tx.meta.err,confirmationStatus:'finalized'}));
   history.push({signature:oldSig,slot:5,err:null,confirmationStatus:'finalized'});
   return history.slice(o.before?history.findIndex(r=>r.signature===o.before)+1:0,(o.before?history.findIndex(r=>r.signature===o.before)+1:0)+o.limit);
  }
  if(method==='getTransaction')return receipts.find(r=>r.signature===params[0])?.tx??null;
  if(method==='getBlock'){const r=receipts.find(r=>r.slot===params[0]);return {blockTime:r.tx.blockTime,signatures:[r.signature]}}
  throw Error('Unexpected method');
 };
 return {call,requests};
}
const review=(source,extra={})=>reviewDbcPoolHistory({network:'devnet',mode:'read-only',buyScope:s,claimScope,anchors,priorWatermark:5,pageSize:2,maxPages:4,maxReceipts:10,call:source.call,...extra});
test('mixed anchored scan classifies one sponsored buy and one fee claim in block order; no cursor commit or credits',async()=>{
 const source=mockHistory([fixture(),makeClaim()]);const r=await review(source);
 assert.equal(r.status,'observed-not-committed');assert.equal(r.observedReceipts,2);
 assert.deepEqual(r.observations.map(o=>o.kind),['sponsored-buy','fee-claim']);
 assert.equal(r.observations[1].observedFeeLamports,'5280000');assert.equal(r.candidateAnchors.length,4);assert.equal(r.cursorCommitted,false);assert.equal(r.spendableLamports,'0');assert.equal(r.spendableTokenAmount,'0');assert.equal(r.transactionsSent,0);assert.equal(r.eligibleTradersVerified,0);
 assert.equal(source.requests.filter(m=>m==='getTransaction').length,2);
});
test('mixed scan suppresses all proposed cursors/observations on missing cross-index, unknown, failed or late receipt',async()=>{
 const bad=fixture();swap(bad).data='1';const failed=fixture();failed.tx.meta.err={InstructionError:[0,'Failed']};
 const cases=[
  [mockHistory([fixture(),makeClaim()],{omitAddress:s.baseVault}),{},'missing-cross-anchor-evidence'],
  [mockHistory([bad,makeClaim()]),{},'unsupported-or-ambiguous-receipt'],
  [mockHistory([failed,makeClaim()]),{},'failed-receipt-review-required'],
  [mockHistory([fixture(),makeClaim()]),{priorWatermark:10},'late-history-or-replay']
 ];
 for(const [source,extra,reason] of cases){const r=await review(source,extra);assert.equal(r.status,'blocked-unclassified');assert.deepEqual(r.candidateAnchors,[]);assert.deepEqual(r.observations,[]);assert.ok(r.unclassified.some(x=>x.reason===reason));assert.equal(r.transactionsSent,0)}
 const source=mockHistory([]);await assert.rejects(review(source,{network:'mainnet-beta'}),/Devnet/);assert.deepEqual(source.requests,[]);
 await assert.rejects(review(source,{anchors:anchors.slice(1)}),/Mandatory/);
});

test('DAMM exact-in, buyer-funded ATA delivery and sponsored classification reconcile; no eligibility',()=>{
 const r=inspectDammBuyEvidence(fixture({route:'damm',buyerFundsAta:true}),s);
 assert.equal(r.status,'observed-damm-buy-evidence');assert.equal(r.kind,'sponsored-buy');assert.equal(r.tokenCredit,'20000000');assert.equal(r.swapInputLamports,'100000');assert.equal(r.baseAccountFundingLamports,'754475');assert.equal(r.eligibleTraderVerified,false);assert.equal(r.transactionsSent,0);
 const self=inspectDammBuyEvidence(fixture({route:'damm',payer:wallet,existing:true}),s);assert.equal(self.kind,'self-funded-buy');
 assert.throws(()=>inspectDammBuyEvidence(fixture(),s));assert.throws(()=>inspectDbcBuyEvidence(fixture({route:'damm'}),s));
});
test('DAMM rejects malformed selector/event, vault authority, ambiguous payer rent and extra budget instructions',()=>{
 const getSwap=r=>r.tx.transaction.message.instructions.find(i=>i.programId===DAMM);
 const getInner=r=>r.tx.meta.innerInstructions.find(g=>r.tx.transaction.message.instructions[g.index].programId===DAMM).instructions;
 for(const edit of [
  r=>getSwap(r).data='1',r=>getSwap(r).accounts[4]=wrapped,
  r=>getInner(r)[1].parsed.info.authority=AUTH,r=>getInner(r)[2].data='1',
  r=>r.tx.meta.innerInstructions[0].instructions[1].parsed.info.source=sponsor,
  r=>r.tx.transaction.message.instructions[0].data='1',
  r=>r.tx.transaction.message.instructions.push({programId:CB,accounts:[],data:'K1FDJ7'}),
 ]){const r=fixture({route:'damm',buyerFundsAta:true});edit(r);assert.throws(()=>inspectDammBuyEvidence(r,s))}
});

// The reverse-direction exact-input layout is synthetic, not a real sale export.
function sellFixture(route='dbc'){
 const r=fixture({buyer:wallet,payer:wallet,existing:true,route}),isDbc=route==='dbc',program=isDbc?DBC:DAMM,authority=isDbc?AUTH:DAMM_AUTH;
 const m=r.tx.meta,msg=r.tx.transaction.message,names=msg.accountKeys.map(k=>k.pubkey),old=msg.instructions;
 const swapIndex=old.findIndex(ix=>ix.programId===program),ix=old[swapIndex],offset=isDbc?1:0;
 [ix.accounts[2+offset],ix.accounts[3+offset]]=[ix.accounts[3+offset],ix.accounts[2+offset]];
 const raw=Buffer.alloc(isDbc?25:24);Buffer.from(isDbc?'414b3f4ceb5b5b88':'f8c69e91e17587c8','hex').copy(raw);raw.writeBigUInt64LE(5000000n,8);raw.writeBigUInt64LE(90000n,16);ix.data=encode(raw);
 const children=m.innerInstructions.find(g=>g.index===swapIndex).instructions;
 children[0]=parsed(TOKEN,'transferChecked',{source:base,destination:s.baseVault,authority:wallet,mint:s.mint,tokenAmount:{amount:'5000000',decimals:6}});
 children[1]=parsed(TOKEN,'transferChecked',{source:s.quoteVault,destination:wrapped,authority,mint:SOL,tokenAmount:{amount:'100000',decimals:9}});
 msg.instructions=old.filter(ix=>ix.programId!==SYSTEM&&ix.parsed?.type!=='syncNative');
 for(const g of m.innerInstructions)g.index=msg.instructions.indexOf(old[g.index]);
 m.postBalances=[...m.preBalances];m.postBalances[names.indexOf(wallet)]+=90000;m.postBalances[names.indexOf(s.quoteVault)]-=100000;
 for(const row of m.postTokenBalances)row.uiTokenAmount.amount=names[row.accountIndex]===base?'5000000':names[row.accountIndex]===s.baseVault?'55000000':'400000';
 return r;
}
test('reverse exact-input synthetic DBC and DAMM sales debit observed holder tokens and credit exact SOL less fee',()=>{
 for(const route of ['dbc','damm']){
  const inspect=route==='dbc'?inspectDbcSellFixtureLayout:inspectDammSellFixtureLayout;
  const r=inspect(sellFixture(route),s);assert.equal(r.tokenDebit,'5000000');assert.equal(r.swapOutputLamports,'100000');assert.equal(r.actualSellLayoutVerified,false);assert.equal(r.spendableTokenAmount,'0');assert.equal(r.transactionsSent,0);
  assert.throws(()=>(route==='dbc'?inspectDbcBuyEvidence:inspectDammBuyEvidence)(sellFixture(route),s));
  const bad=sellFixture(route);bad.tx.meta.postBalances[0]++;assert.throws(()=>inspect(bad,s),/Native balance/);
  const bad2=sellFixture(route);bad2.tx.meta.innerInstructions.at(-1).instructions[0].parsed.info.tokenAmount.amount='4999999';assert.throws(()=>inspect(bad2,s),/amounts disagree/);
 }
});

test('raw purchase and synthetic reverse sale replay exact holder lots; live observation rejects unverified sale layout',async()=>{
 const {reviewHolderLotHistory}=await import('./holder-lot-review.mjs');
 for(const route of ['dbc','damm']){
  const buy=fixture({buyer:wallet,payer:wallet,existing:true,route}),sale=sellFixture(route);
  sale.signature='Q'.repeat(64);sale.slot=11;sale.time=6000;sale.tx.transaction.signatures=[sale.signature];sale.tx.slot=11;sale.tx.blockTime=6;
  const names=sale.tx.transaction.message.accountKeys.map(k=>k.pubkey);
  for(const [list,vals] of [[sale.tx.meta.preTokenBalances,{[base]:'30000000',[s.baseVault]:'30000000',[s.quoteVault]:'600000'}],[sale.tx.meta.postTokenBalances,{[base]:'25000000',[s.baseVault]:'35000000',[s.quoteVault]:'500000'}]])for(const row of list)row.uiTokenAmount.amount=vals[names[row.accountIndex]];
  const auth=route==='dbc'?AUTH:DAMM_AUTH,opening=[{account:base,owner:wallet,atomicAmount:'10000000'},{account:s.baseVault,owner:auth,atomicAmount:'50000000'}];
  const input={...s,mode:'fixture-only',opening,openingSlot:9,supplyAtomic:'60000000',receipts:[buy,sale],trackedOwners:[wallet],buyScopes:[{...s,route}],asOf:5000+30*60000};
  const r=reviewHolderLotHistory(input),h=r.holders[0];assert.equal(h.observedClosingAtomic,'25000000');assert.equal(h.observedSelfFundedAtomic,'15000000');assert.equal(h.unagedAtomic,'10000000');assert.equal(h.observedWeightTimes100,String(15000000n*125n));assert.equal(h.eligibleWeight,'0');assert.equal(r.transactionsSent,0);
  assert.throws(()=>reviewHolderLotHistory({...input,mode:'read-only'}),/Unclassified holder-affecting/);
 }
});

test('scoped raw discovery collects only self-funded buys; exclusions and unknown history fail closed',async()=>{
 const {scanDevnetTraderWindow,DAY}=await import('./trader-discovery.mjs');
 const asOf=120*DAY,scope={...s,route:'dbc'},a=anchors.slice(0,3);
 function stamp(r,signature,slot,time=asOf){
  r.signature=signature;r.slot=slot;r.time=time;r.tx.slot=slot;r.tx.blockTime=time/1000;r.tx.transaction.signatures[0]=signature;return r;
 }
 const self=stamp(fixture({buyer:wallet,payer:wallet}),'M'.repeat(64),6);
 const sponsorBuy=stamp(fixture(),'N'.repeat(64),7);
 const treasury=stamp(fixture({buyer:s.treasury,payer:s.treasury,existing:true}),'P'.repeat(64),8);
 const expired=stamp(fixture({buyer:wallet,payer:wallet}),'Q'.repeat(64),9,asOf-90*DAY-1000);
 const failed=stamp(fixture({buyer:wallet,payer:wallet}),'R'.repeat(64),10);failed.tx.meta.err={InstructionError:[0,'Failed']};
 const selected=[self,sponsorBuy,treasury,expired,failed];
 const run=(source,extra={})=>scanDevnetTraderWindow({scope,anchors:a,priorWatermark:5,asOf,call:source.call,pageSize:2,maxPages:5,maxReceipts:10,...extra});
 const r=await run(mockHistory(selected));
 assert.equal(r.status,'observed-not-committed');assert.deepEqual(r.observations.map(x=>x.signature),[self.signature]);
 assert.deepEqual(r.ignored,{failed:1,sponsored:1,treasury:1,expired:1});assert.equal(r.eligibleRecipients,0);assert.equal(r.transactionsSent,0);
 const bad=stamp(fixture({buyer:wallet,payer:wallet}),'S'.repeat(64),11);swap(bad).data='1';
 for(const source of [mockHistory([...selected,bad]),mockHistory([self],{omitAddress:s.baseVault})]){
  const rejected=await run(source);assert.equal(rejected.status,'blocked-unclassified');assert.deepEqual(rejected.observations,[]);assert.deepEqual(rejected.candidateAnchors,[]);
 }
 await assert.rejects(run(mockHistory([self]),{anchors:a.slice(1)}),/checkpoints/);
 await assert.rejects(run(mockHistory([self]),{scope:{...scope,network:'mainnet'}}),/devnet/);
 const {mkdtempSync,rmSync}=await import('node:fs'),{join}=await import('node:path'),{tmpdir}=await import('node:os');
 const {initializeDiscoveryIndex,refreshDevnetDiscovery,readDiscoveryRanking,previewDiscoveryFixtureBatch}=await import('./discovery-index.mjs');
 const dir=mkdtempSync(join(tmpdir(),'herd-raw-index-')),path=join(dir,'db'),config={network:'devnet',mode:'read-only',sources:[{id:'pool1',watermark:5,scope,anchors:a}]};
 try{
  initializeDiscoveryIndex(path,config);
  await assert.rejects(refreshDevnetDiscovery(path,config,'pool1',{asOf,call:async(method)=>{if(method==='getGenesisHash')return TESTNET.genesis;throw Error('fixture RPC timeout')}}),/fixture RPC timeout/);
  assert.equal(readDiscoveryRanking(path,config,{asOf}).checkpoints[0].watermark,5);
  const denied=await refreshDevnetDiscovery(path,config,'pool1',{asOf,call:mockHistory([self,bad]).call});
  assert.equal(denied.status,'blocked-unclassified');assert.equal(readDiscoveryRanking(path,config,{asOf}).checkpoints[0].watermark,5);
  const stored=await refreshDevnetDiscovery(path,config,'pool1',{asOf,call:mockHistory(selected).call});
  assert.equal(stored.index.inserted,1);const ranked=readDiscoveryRanking(path,config,{asOf});assert.equal(ranked.queue[0].wallet,wallet);assert.equal(ranked.queue.length,1);assert.equal(ranked.eligibleRecipients,0);assert.equal(ranked.checkpoints[0].watermark,11);
  await assert.rejects(previewDiscoveryFixtureBatch(path,config,{asOf,screening:new Map(),minBalanceLamports:0n}),/Fixture/);
  const {observeRankedDevnetWallets}=await import('./wallet-observation.mjs');
  let calls=0;
  const walletCall=async(method,params)=>{
   calls++;
   const ctx=value=>({context:{slot:11},value});
   if(method==='getGenesisHash')return TESTNET.genesis;
   if(method==='getSlot')return 11;
   if(method==='getBlock')return {blockTime:asOf/1000};
   if(method==='getAccountInfo')return ctx({owner:TOKEN,executable:false,data:{parsed:{type:'mint',info:{decimals:6,isInitialized:true,freezeAuthority:null}}}});
   if(method==='getMultipleAccounts'){assert.deepEqual(params[0],[wallet]);return ctx([{owner:SYSTEM,executable:false,data:['','base64'],space:0,lamports:1000}])}
   if(method==='getTokenAccountsByOwner')return ctx([]);
   throw Error('Unexpected wallet read');
  };
  const opts={asOf,excludedWallets:[],minimumBalanceLamports:1n,clock:()=>asOf,call:walletCall};
  const observed=await observeRankedDevnetWallets(path,config,opts);
  assert.equal(observed.observations[0].status,'no-herdtest-account-observed');assert.equal(observed.eligibleRecipients,0);
  const before=calls,excluded=await observeRankedDevnetWallets(path,config,{...opts,excludedWallets:[wallet]});
  assert.equal(excluded.observations.length,0);assert.equal(calls,before);
  await assert.rejects(observeRankedDevnetWallets(path,config,{...opts,asOf:asOf+300001,clock:()=>asOf+300001}),/stale source/);
  // The monotone delivery exclusion index can block a wallet even if its
  // fresh mocked token account query is empty. A concurrent delivery blocks the result.
  const {initializeDeliveryExclusions,appendObservedDeliveryReceipts,readDeliveryExclusions}=await import('./delivery-exclusion-index.mjs');
  const {observeRankedWithDeliveryHistory}=await import('./wallet-observation.mjs');
  const deliveryPath=join(dir,'delivery'),deliveryScope={network:'devnet',mode:'read-only',campaign:'herdtest',mint:TESTNET.mint,treasury:TESTNET.treasury,payer:TESTNET.treasury,source:'U'.repeat(32)};
  const dest='V'.repeat(32),names=[deliveryScope.treasury,deliveryScope.source,TESTNET.mint,wallet,dest,TOKEN],ds='Y'.repeat(64);
  const row=(account,owner,amount)=>({accountIndex:names.indexOf(account),owner,mint:TESTNET.mint,programId:TOKEN,uiTokenAmount:{decimals:6,amount}});
  const delivery={signature:ds,slot:11,time:asOf,finalized:true,tx:{slot:11,blockTime:asOf/1000,transaction:{signatures:[ds],message:{
   accountKeys:names.map((pubkey,i)=>({pubkey,signer:i===0,writable:[0,1,4].includes(i)})),
   instructions:[parsed(TOKEN,'transferChecked',{source:deliveryScope.source,destination:dest,mint:TESTNET.mint,authority:deliveryScope.treasury,tokenAmount:{decimals:6,amount:'10000000'}})]
  }},meta:{err:null,fee:5000,innerInstructions:[],preBalances:[10000,754475,1,1000,754475,1],postBalances:[5000,754475,1,1000,754475,1],
   preTokenBalances:[row(deliveryScope.source,deliveryScope.treasury,'20000000'),row(dest,wallet,'0')],
   postTokenBalances:[row(deliveryScope.source,deliveryScope.treasury,'10000000'),row(dest,wallet,'10000000')]}}};
  await assert.rejects(observeRankedWithDeliveryHistory(path,config,{...opts,deliveryPath,deliveryScope}),/ENOENT/);
  initializeDeliveryExclusions(deliveryPath,deliveryScope);
  let delivered=false;
  await assert.rejects(observeRankedWithDeliveryHistory(path,config,{...opts,deliveryPath,deliveryScope,call:async(method,params)=>{
   if(!delivered){delivered=true;appendObservedDeliveryReceipts(deliveryPath,deliveryScope,[delivery])}
   return walletCall(method,params);
  }}),/exclusion history changed/);
  const priorCalls=calls,blocked=await observeRankedWithDeliveryHistory(path,config,{...opts,deliveryPath,deliveryScope});
  assert.equal(blocked.observedPriorRecipients,1);assert.equal(blocked.observations.length,0);assert.equal(blocked.eligibleRecipients,0);assert.equal(calls,priorCalls);
  assert.equal(readDeliveryExclusions(deliveryPath,deliveryScope).completeHistoryVerified,false);
  assert.equal(appendObservedDeliveryReceipts(deliveryPath,deliveryScope,[delivery]).replays,1);
  // Simulate a concurrent new checkpoint during the wallet read. The results must be discarded.
  let updated=false;const anchored=stored.candidateAnchors;
  const updateCall=async(method,params)=>{
   if(method==='getGenesisHash')return TESTNET.genesis;
   if(method==='getSlot')return 12;
   if(method==='getSignaturesForAddress'){const a=anchored.find(a=>a.address===params[0]);return [{signature:a.signature,slot:a.slot,confirmationStatus:'finalized',err:failed.signature===a.signature?failed.tx.meta.err:null}]}
   throw Error('Unexpected update read');
  };
  await assert.rejects(observeRankedDevnetWallets(path,config,{...opts,call:async(method,params)=>{
   if(!updated){updated=true;await refreshDevnetDiscovery(path,config,'pool1',{asOf,call:updateCall})}
   return walletCall(method,params);
  }}),/Discovery changed/);
  assert.equal(readDiscoveryRanking(path,config,{asOf}).checkpoints[0].watermark,12);

 }finally{rmSync(dir,{recursive:true,force:true})}
});

test('live discovery validation captures and replays exact read-only queries, indexes and screens a positive synthetic observation',async()=>{
 const {recordDiscoveryValidation,replayDiscoveryValidation,fixedDiscoveryValidationInput}=await import('./validate-live-discovery.mjs');
 const {DAY}=await import('./trader-discovery.mjs');
 const now=120*DAY,scope={...s,route:'dbc'},prior=anchors.slice(0,3);
 const r=fixture({buyer:wallet,payer:wallet});r.slot=11;r.tx.slot=11;r.time=now;r.tx.blockTime=now/1000;
 const input={network:'devnet',mode:'read-only',sources:[{id:'fixture-pool',scope,watermark:5,anchors:prior}],excludedWallets:[]};
 const mock=mockHistory([r]);
 const ctx=value=>({context:{slot:11},value});
 const call=async(method,params)=>{
  if(method==='getAccountInfo'){
   assert.equal(params[0],TESTNET.mint);
   return ctx({owner:TOKEN,executable:false,data:{parsed:{type:'mint',info:{decimals:6,freezeAuthority:null,isInitialized:true}}}});
  }
  if(method==='getMultipleAccounts'){
   assert(params[0].every(w=>w===wallet||TESTNET.holders.includes(w)));
   return ctx(params[0].map(()=>({owner:SYSTEM,executable:false,lamports:100000,data:['','base64'],space:0})));
  }
  if(method==='getTokenAccountsByOwner'){
   const buyer=params[0];if(buyer===wallet)return ctx([]);
   assert(TESTNET.holders.includes(buyer));
   return ctx([{pubkey:'Y'.repeat(32),account:{owner:TOKEN,executable:false,data:{parsed:{type:'account',info:{owner:buyer,mint:TESTNET.mint,state:'initialized',tokenAmount:{decimals:6,amount:'10000000'}}}}}}]);
  }
  return mock.call(method,params);
 };
 const opts={call,clock:()=>now};
 const b=await recordDiscoveryValidation(input,opts);
 assert.equal(b.summary.status,'positive-observation-screened-not-eligible');
 assert.equal(b.summary.uniqueObservedWallets,1);
 assert.equal(b.summary.screenedWallets,1);
 assert.deepEqual(b.summary.screeningStatuses,{'no-herdtest-account-observed':1});
 assert.deepEqual(b.summary.negativeControlStatuses,{'existing-herdtest-account':3});
 assert.equal(b.summary.eligibleRecipients,0);assert.equal(b.summary.transactionsSent,0);
 assert.equal((await replayDiscoveryValidation(JSON.parse(JSON.stringify(b)))).replayedOperatorEvidence,true);
 for(const change of [
  x=>x.reads[0].method='sendTransaction',
  x=>x.reads.at(-1).params[0]++,
  x=>x.reads.pop(),
  x=>x.reads.push(x.reads[0]),
  x=>x.ticks.pop(),
  x=>x.summary.eligibleRecipients=1,
  x=>x.config.network='mainnet-beta'
 ]){
  const altered=structuredClone(b);change(altered);await assert.rejects(replayDiscoveryValidation(altered));
 }
 const denied=await recordDiscoveryValidation({...input,excludedWallets:[wallet]},opts);
 assert.equal(denied.summary.status,'no-positive-observation');
 assert.equal(denied.summary.excludedObservedWallets,1);
 assert.equal(denied.summary.screenedWallets,0);
 assert.equal(denied.reads.some(r=>r.method==='getTokenAccountsByOwner'&&r.params[0]===wallet),false);
 assert.equal(denied.summary.negativeControlWallets,3);
 const bad=structuredClone(r);swap(bad).data='1';
 const blocked=await recordDiscoveryValidation(input,{call:mockHistory([bad]).call,clock:()=>now});
 assert.equal(blocked.summary.status,'blocked-unclassified');
 assert.equal(blocked.summary.uniqueObservedWallets,0);
 assert.equal(blocked.reads.some(r=>r.method==='getTokenAccountsByOwner'),false);
 await assert.rejects(recordDiscoveryValidation(input,{call:async()=> 'mainnet',clock:()=>now}),/genesis/);
 await assert.rejects(recordDiscoveryValidation(input,{call:async(method,params)=>method==='getBlock'?{blockTime:now/1000-301}:mock.call(method,params),clock:()=>now}),/fresh finalized/);
 // A second source has no new trades, but its cursor must advance in the same
 // transaction as the positive source. These are entirely synthetic RPC reads.
 const {deriveDiscoveryTranscriptWitness,deriveDiscoveryTranscriptSequenceWitness,applyDiscoveryValidationTranscript}=await import('./validate-live-discovery.mjs');
 const {initializeDiscoveryIndex,deriveDiscoveryIndexCheckpoint,readDiscoveryRanking}=await import('./discovery-index.mjs');
 const {createHash}=await import('node:crypto'),{mkdtempSync,rmSync}=await import('node:fs'),{join}=await import('node:path'),{tmpdir}=await import('node:os');
 const digest=x=>createHash('sha256').update(JSON.stringify(x)).digest('hex');
 const second={...scope,pool:'P'.repeat(32),baseVault:'Q'.repeat(32),quoteVault:'R'.repeat(32)};
 const both={...input,sources:[...input.sources,{id:'zz-empty-source',scope:second,watermark:5,anchors:[second.pool,second.baseVault,second.quoteVault].map(address=>({address,signature:oldSig,slot:5}))}]};
 const transcript=await recordDiscoveryValidation(both,opts);
 assert.equal(transcript.summary.windows.length,2);
 assert.equal(transcript.summary.uniqueObservedWallets,1);
 const pin=digest(transcript),witness=await deriveDiscoveryTranscriptWitness(transcript,pin);
 const pins={prior:witness.prior,next:witness.next};
 assert.equal(pins.next.windowCount,2);assert.equal(pins.next.tradeCount,1);
 const dir=mkdtempSync(join(tmpdir(),'herd-pinned-disc-')),path=join(dir,'index.sqlite');
 try{
  initializeDiscoveryIndex(path,both);
  const opened=deriveDiscoveryIndexCheckpoint(path,both);assert.deepEqual(opened,pins.prior);
  const altered=structuredClone(transcript);altered.summary.eligibleRecipients=1;
  await assert.rejects(applyDiscoveryValidationTranscript(path,both,altered,pin,pins),/digest mismatch/);
  await assert.rejects(applyDiscoveryValidationTranscript(path,both,altered,digest(altered),pins),/contradictory/);
  await assert.rejects(applyDiscoveryValidationTranscript(path,both,transcript,pin,{...pins,next:{...pins.next,contentDigest:'0'.repeat(64)}}),/checkpoint mismatch/);
  assert.deepEqual(deriveDiscoveryIndexCheckpoint(path,both),opened,'both sources rolled back');
  await assert.rejects(deriveDiscoveryTranscriptWitness(blocked,digest(blocked)),/Incomplete/);
  const result=await applyDiscoveryValidationTranscript(path,both,transcript,pin,pins);
  assert.equal(result.sources,2);assert.equal(result.transactionsSent,0);assert.equal(result.eligibleRecipients,0);
  assert.deepEqual(deriveDiscoveryIndexCheckpoint(path,both),pins.next);
  const ranking=readDiscoveryRanking(path,both,{asOf:now,expectedCheckpoint:pins.next});
  assert.deepEqual(ranking.checkpoints.map(x=>x.watermark),[11,11]);assert.equal(ranking.uniqueWallets,1);
  await assert.rejects(applyDiscoveryValidationTranscript(path,both,transcript,pin,pins),/checkpoint mismatch/);
  assert.deepEqual(deriveDiscoveryIndexCheckpoint(path,both),pins.next);
  const continuation={...both,sources:both.sources.map((source,i)=>({...source,watermark:11,anchors:i?source.anchors:source.anchors.map(a=>({...a,signature:r.signature,slot:11}))}))};
  const nextCall=async(method,params)=>{
   if(method==='getSlot')return 12;
   if(method==='getBlock'&&params[0]===12)return {blockTime:now/1000+1,signatures:[]};
   const result=await call(method,params);if(result?.context)result.context.slot=12;return result;
  };
  const nextTranscript=await recordDiscoveryValidation(continuation,{call:nextCall,clock:()=>now+1000});
  assert.equal(nextTranscript.summary.uniqueObservedWallets,0);
  const nextDigest=digest(nextTranscript);
  const seq=await deriveDiscoveryTranscriptSequenceWitness(both,[{bundle:transcript,expectedDigest:pin},{bundle:nextTranscript,expectedDigest:nextDigest}]);
  assert.deepEqual(seq[0].next,pins.next);assert.deepEqual(seq[1].prior,pins.next);
  assert.equal(seq[1].next.windowCount,4);assert.equal(seq[1].next.tradeCount,1);
  const nextPins={prior:seq[1].prior,next:seq[1].next};
  await applyDiscoveryValidationTranscript(path,both,nextTranscript,nextDigest,nextPins);
  const nextRank=readDiscoveryRanking(path,both,{asOf:now+1000,expectedCheckpoint:nextPins.next});
  assert.deepEqual(nextRank.checkpoints.map(x=>x.watermark),[12,12]);assert.equal(nextRank.uniqueWallets,1);
  await assert.rejects(deriveDiscoveryTranscriptSequenceWitness(both,[{bundle:nextTranscript,expectedDigest:nextDigest}]),/cursor mismatch/);
 }finally{rmSync(dir,{recursive:true,force:true})}
 const def=fixedDiscoveryValidationInput();assert.equal(def.sources[0].scope.pool,TESTNET.damm);
 assert.equal(def.sources[0].scope.mint,TESTNET.mint);assert.equal(def.sources[0].anchors.length,3);
});

test('durable snapshot-aligned holder cursor preserves observed purchase age across restart and debits oldest lots',async t=>{
 const {initializeHolderCursor,refreshHolderCursor,readHolderCursor}=await import('./holder-cursor-journal.mjs');
 const {mkdtemp,rm,readFile,writeFile}=await import('node:fs/promises'),{join}=await import('node:path'),{tmpdir}=await import('node:os');
 const dir=await mkdtemp(join(tmpdir(),'herd-holder-cursor-'));t.after(()=>rm(dir,{recursive:true,force:true}));
 const ctx={network:'devnet',mode:'read-only',campaign:'fixture-holder-cursor'};
 const buy=fixture({buyer:wallet,payer:wallet,existing:true});buy.tx.blockTime=10000;buy.time=10000000;
 const other='X'.repeat(32),otherAccount='Y'.repeat(32),mint=s.mint,scope={...s,route:'dbc'},supplyAtomic='60000000';
 const opening=[
  {account:s.baseVault,owner:AUTH,atomicAmount:'50000000'},
  {account:base,owner:wallet,atomicAmount:'10000000'},
  {account:otherAccount,owner:other,atomicAmount:'0'}
 ];
 const afterBuy=[{...opening[0],atomicAmount:'30000000'},{...opening[1],atomicAmount:'30000000'},opening[2]];
 const afterGift=[afterBuy[0],{...afterBuy[1],atomicAmount:'25000000'},{...opening[2],atomicAmount:'5000000'}];
 const oldSignature='T'.repeat(64),giftSig='V'.repeat(64),names=[wallet,mint,base,otherAccount,TOKEN];
 const rows=accounts=>accounts.filter(a=>names.includes(a.account)).map(a=>({accountIndex:names.indexOf(a.account),owner:a.owner,mint,programId:TOKEN,uiTokenAmount:{decimals:6,amount:a.atomicAmount}}));
 const gift={signature:giftSig,slot:12,time:buy.time+1800000,order:0,status:'unclassified',tx:{slot:12,blockTime:(buy.time+1800000)/1000,transaction:{signatures:[giftSig],message:{accountKeys:names.map((pubkey,i)=>({pubkey,signer:i===0,writable:[0,2,3].includes(i)})),instructions:[parsed(TOKEN,'transferChecked',{source:base,destination:otherAccount,authority:wallet,mint,tokenAmount:{decimals:6,amount:'5000000'}})]}},meta:{err:null,fee:5000,innerInstructions:[],preBalances:[10000000,1,754475,754475,1],postBalances:[9995000,1,754475,754475,1],preTokenBalances:rows(afterBuy),postTokenBalances:rows(afterGift)}}};
 const cfg={...ctx,mint,supplyAtomic,treasury:s.treasury,trackedOwners:[wallet,other],buyScopes:[scope],opening:{slot:5,asOf:buy.time-1000,accounts:opening},anchors:[mint,...opening.map(a=>a.account)].map(address=>({address,signature:oldSignature,slot:5})),limits:{pageSize:2,maxPages:6,maxReceipts:10}};
 const adapter=(slot,at,accounts,receipts=[buy,gift],{missingIndex=false,invalidBlock=false,unfinalized=false}={})=>{
  const calls=[];
  const call=async(method,params)=>{
   calls.push(method);
   if(method==='getGenesisHash')return TESTNET.genesis;
   if(method==='getSlot')return unfinalized?slot-1:12;
   if(method==='getMultipleAccounts')return {context:{slot},value:params[0].map(k=>{
    if(k===mint)return {owner:TOKEN,executable:false,data:{parsed:{type:'mint',info:{isInitialized:true,supply:supplyAtomic,decimals:6,mintAuthority:null,freezeAuthority:null}}}};
    const a=accounts.find(a=>a.account===k);
    return {owner:TOKEN,executable:false,data:{parsed:{type:'account',info:{mint,owner:a.owner,state:'initialized',tokenAmount:{amount:a.atomicAmount,decimals:6}}}}};
   })};
   if(method==='getSignaturesForAddress'){
    const [key,opt]=params;assert.equal(opt.minContextSlot,slot);
    const h=receipts.filter(r=>r.tx.transaction.message.accountKeys.some(k=>k.pubkey===key)&&!(missingIndex&&key===otherAccount&&r.signature===giftSig)).sort((a,b)=>b.slot-a.slot).map(r=>({signature:r.signature,slot:r.slot,confirmationStatus:'finalized',err:r.tx.meta.err}));
    h.push({signature:oldSignature,slot:5,confirmationStatus:'finalized',err:null});
    const from=opt.before?h.findIndex(x=>x.signature===opt.before)+1:0;return h.slice(from,from+opt.limit);
   }
   if(method==='getTransaction')return receipts.find(r=>r.signature===params[0])?.tx;
   if(method==='getBlock'){
    const found=receipts.filter(r=>r.slot===params[0]);if(found.length)return {blockTime:found[0].tx.blockTime,signatures:found.map(r=>r.signature)};
    if(params[0]===slot)return invalidBlock?null:{blockTime:at/1000,signatures:[]};
    throw Error('Unexpected block');
   }
   throw Error('Unexpected method '+method);
  };
  return {call,calls};
 };
 const run=async f=>refreshHolderCursor(dir,{...ctx,call:f.call});
 const file=join(dir,'holder-cursor-readonly.json'),holder=(r,w=wallet)=>r.holders.find(h=>h.wallet===w);
 const init=await initializeHolderCursor(dir,cfg);assert.equal(holder(init).unagedAtomic,'10000000');assert.equal(init.watermark,5);
 const first=adapter(10,buy.time,afterBuy),r1=await run(first);
 assert.equal(r1.watermark,10);assert.equal(r1.newObservedReceipts,1);assert.equal(first.calls.filter(x=>x==='getTransaction').length,1);
 assert.equal(holder(r1).observedSelfFundedAtomic,'20000000');assert.equal(holder(r1).observedWeightTimes100,'0');
 // A fresh slot with no trades matures the same observed purchase; the stored
 // opening balance never gains purchase age, and no wall-clock input is used.
 const mature=await run(adapter(11,buy.time+900000,afterBuy));
 assert.equal(mature.newObservedReceipts,0);assert.equal(holder(mature).observedWeightTimes100,'2000000000');
 assert.equal(holder(await readHolderCursor(dir,ctx)).lots[0].purchaseTime,buy.time);
 assert.equal(holder(mature).eligibleWeight,'0');assert.equal(mature.spendableTokenAmount,'0');
 const before=await readFile(file,'utf8');
 const badTime=await run(adapter(11,buy.time+900000,afterBuy,[buy,gift],{invalidBlock:true}));
 assert.equal(badTime.status,'blocked-review-required');assert.equal(badTime.reason,'missing-finalized-holder-time');assert.equal(await readFile(file,'utf8'),before);
 const missing=await run(adapter(12,gift.time,afterGift,[buy,gift],{missingIndex:true}));
 assert.equal(missing.status,'blocked-review-required');assert.equal(missing.reason,'missing-cross-anchor-evidence');assert.equal(await readFile(file,'utf8'),before);
 const unknown=structuredClone(gift);unknown.tx.meta.postBalances[0]--;
 const unsupported=await run(adapter(12,gift.time,afterGift,[buy,unknown]));
 assert.equal(unsupported.reason,'unsupported-holder-affecting-receipt');assert.equal(await readFile(file,'utf8'),before);
 await assert.rejects(run(adapter(12,gift.time,afterGift,[buy,gift],{unfinalized:true})),/Snapshot slot not finalized/);
 assert.equal(await readFile(file,'utf8'),before);
 // An interrupted read, stale writer lock or temporary file must not publish
 // a new observation checkpoint. Manual fixture cleanup simulates review.
 const timeout=adapter(12,gift.time,afterGift);
 await assert.rejects(refreshHolderCursor(dir,{...ctx,call:async(method,params)=>{
  if(method==='getTransaction')throw Error('fixture RPC timeout');
  return timeout.call(method,params);
 }}),/fixture RPC timeout/);
 assert.equal(await readFile(file,'utf8'),before);
 await writeFile(file+'.lock','',{mode:0o600});
 await assert.rejects(run(adapter(12,gift.time,afterGift)),e=>e.code==='EEXIST');
 assert.equal(await readFile(file,'utf8'),before);
 await rm(file+'.lock');
 await writeFile(file+'.tmp','incomplete',{mode:0o600});
 await assert.rejects(run(adapter(12,gift.time,afterGift)),/Interrupted holder journal write/);
 assert.equal(await readFile(file,'utf8'),before);
 await rm(file+'.tmp');
 await assert.rejects(readHolderCursor(dir,{...ctx,network:'mainnet-beta'}),/Devnet read-only/);
 const r2=await run(adapter(12,gift.time,afterGift));
 assert.equal(r2.watermark,12);assert.equal(r2.observedReceiptCount,2);assert.equal(holder(r2).observedSelfFundedAtomic,'15000000');assert.equal(holder(r2).unagedAtomic,'10000000');assert.equal(holder(r2).observedWeightTimes100,'1875000000');assert.equal(holder(r2,other).unagedAtomic,'5000000');assert.equal(holder(r2,other).observedWeightTimes100,'0');assert.equal(r2.transactionsSent,0);
 const good=await readFile(file,'utf8');const replay=await run(adapter(12,gift.time,afterGift));assert.equal(replay.status,'unchanged');assert.equal(await readFile(file,'utf8'),good);
 const bad=JSON.parse(good);bad.records[0].observations[0].moves[0].atomicAmount='1';await writeFile(file,JSON.stringify(bad));await assert.rejects(readHolderCursor(dir,ctx),/checksum/);
});

// Actual archived self-paid claim and purchase receipts, combined with a
// synthetic complete-window adapter, candidate trade, account snapshots and
// clock. This is NOT an authenticated RPC history or a real active candidate.
test('archived receipt-backed funding joins positive synthetic candidate observations and live-cost read protocol without authorization',{skip:!process.env.HERD_PRIVATE_FIXED_EXPORT},async t=>{
 const {readFileSync,writeFileSync,mkdtempSync,rmSync}=await import('node:fs');
 const {tmpdir}=await import('node:os'),{join}=await import('node:path');
 const {inspectFixedBundle}=await import('./fixed-receipt-reconcile.mjs');
 const {TEST_RECEIPTS}=await import('../analytics.mjs');
 const {fixedSelfPaidClaimScopes}=await import('./fixed-self-paid-claims.mjs');
 const {initializeMixedCursor}=await import('./mixed-cursor-journal.mjs');
 const {initializeHolderCursor}=await import('./holder-cursor-journal.mjs');
 const {refreshAlignedObservations}=await import('./aligned-observation-review.mjs');
 const {initializeCandidateInventory,importCandidateInventory,appendCandidateExclusions}=await import('./candidate-inventory.mjs');
 const {initializeDiscoveryIndex,refreshDevnetDiscovery}=await import('./discovery-index.mjs');
 const {initializeDeliveryExclusions,readDeliveryExclusions}=await import('./delivery-exclusion-index.mjs');
 const {reviewFundedCandidateObservation}=await import('./candidate-delivery-review.mjs');
 const root=mkdtempSync(join(tmpdir(),'herd-positive-'));t.after(()=>rmSync(root,{recursive:true,force:true}));
 const bundle=JSON.parse(readFileSync(process.env.HERD_PRIVATE_FIXED_EXPORT,'utf8'));
 const {txs}=inspectFixedBundle(bundle);
 const claimId=TEST_RECEIPTS.find(([label])=>label==='claim')[1],buyId=TEST_RECEIPTS.find(([label])=>label==='buyback')[1],claim=txs.get(claimId),purchase=txs.get(buyId);
 const scopes=fixedSelfPaidClaimScopes(),[as,ds]=scopes,source=as.baseReceiver;
 const nativeIndex=claim.transaction.message.accountKeys.findIndex(x=>x.pubkey===TESTNET.treasury);
 const nativeAfter=purchase.meta.postBalances[purchase.transaction.message.accountKeys.findIndex(x=>x.pubkey===TESTNET.treasury)];
 const tokenAmount=(tx,field,account)=>tx.meta[field].find(r=>tx.transaction.message.accountKeys[r.accountIndex].pubkey===account).uiTokenAmount.amount;
 const openingSlot=claim.slot-1,pairSlot=purchase.slot,asOf=purchase.blockTime*1000+1000,supplyAtomic='1000000000000000';
 const openAccounts=[
  {account:source,owner:TESTNET.treasury,atomicAmount:tokenAmount(claim,'preTokenBalances',source)},
  {account:as.baseVault,owner:AUTH,atomicAmount:tokenAmount(claim,'preTokenBalances',as.baseVault)},
  // DAMM is not created yet in this historical prefix; zero placeholder
  // account/anchor below is an explicit fixture, not a claimed chain fact.
  {account:ds.baseVault,owner:DAMM_AUTH,atomicAmount:'0'}
 ];
 const closed=openAccounts.map(a=>({...a,atomicAmount:a.account===ds.baseVault?'0':tokenAmount(purchase,'postTokenBalances',a.account)}));
 const config={network:'devnet',mode:'read-only',campaign:'archive-positive-fixture'};
 const mixedDir=join(root,'mixed'),holderDir=join(root,'holder'),cfg={...config,mixedDir,holderDir};
 const addresses=[as.pool,as.baseVault,as.quoteVault,ds.pool,ds.baseVault,ds.quoteVault,as.treasury,ds.position,ds.positionNft,source];
 const anchor=address=>({address,signature:oldSig,slot:openingSlot}),limits={pageSize:3,maxPages:3,maxReceipts:10};
 await initializeMixedCursor(mixedDir,{...config,claimScopes:scopes,opening:{slot:openingSlot,treasuryLamports:String(claim.meta.preBalances[nativeIndex]),inventoryRaw:openAccounts[0].atomicAmount},anchors:addresses.map(anchor),supplyAtomic,limits});
 await initializeHolderCursor(holderDir,{...config,mint:TESTNET.mint,treasury:TESTNET.treasury,trackedOwners:[DAMM_AUTH],buyScopes:scopes.map(q=>({...q,decimals:6})),opening:{slot:openingSlot,asOf:claim.blockTime*1000-1000,accounts:openAccounts},anchors:[TESTNET.mint,...openAccounts.map(a=>a.account)].map(anchor),supplyAtomic,limits});
 const native=(lamports)=>({owner:SYSTEM,executable:false,data:['','base64'],space:0,lamports});
 const mint=()=>({owner:TOKEN,executable:false,data:{parsed:{type:'mint',info:{supply:supplyAtomic,decimals:6,isInitialized:true,mintAuthority:null,freezeAuthority:null}}}});
 const account=a=>({owner:TOKEN,executable:false,data:{parsed:{type:'account',info:{owner:a.owner,mint:TESTNET.mint,state:'initialized',tokenAmount:{decimals:6,amount:a.atomicAmount}}}}});
 const pairReceipts=[{signature:claimId,tx:claim},{signature:buyId,tx:purchase}];
 function history(rows,anchorSlot,finalSlot,{reverseSameSlot=false}={}){
  return async(method,params)=>{
   if(method==='getGenesisHash')return TESTNET.genesis;
   if(method==='getSlot')return finalSlot;
   if(method==='getSignaturesForAddress'){
    const [key,options]=params;assert.equal(options.commitment,'finalized');
    const found=(reverseSameSlot?rows:[...rows].reverse()).filter(r=>r.tx.transaction.message.accountKeys.some(a=>a.pubkey===key)).map(r=>({signature:r.signature,slot:r.tx.slot,err:r.tx.meta.err,confirmationStatus:'finalized'})).sort((a,b)=>b.slot-a.slot);
    found.push({signature:oldSig,slot:anchorSlot,err:null,confirmationStatus:'finalized'});
    return found.slice(options.before?found.findIndex(x=>x.signature===options.before)+1:0).slice(0,options.limit);
   }
   if(method==='getTransaction')return rows.find(r=>r.signature===params[0]).tx;
   if(method==='getBlock'){const at=rows.filter(r=>r.tx.slot===params[0]);assert(at.length);return {blockTime:at[0].tx.blockTime,signatures:at.map(r=>r.signature)}}
   throw Error('Unexpected fixture RPC method');
  };
 }
 const pairHistory=history(pairReceipts,openingSlot,pairSlot);
 const paired=await refreshAlignedObservations({...cfg,expectedSettlements:[],call:async(m,p)=>m==='getMultipleAccounts'?{context:{slot:pairSlot},value:p[0].map(k=>k===TESTNET.treasury?native(nativeAfter):k===TESTNET.mint?mint():account(closed.find(a=>a.account===k)))}:pairHistory(m,p)});
 assert.equal(paired.status,'aligned-observations-not-eligibility',JSON.stringify(paired));assert.equal(paired.matchedReceipts,2);
 // Archived actual claim+buyback payloads, with synthetic openings, snapshot,
 // history adapter and clock, not an independently authenticated live feed.
 const {initializeIndexedDevnetModel,advanceCheckpointBoundDevnetModel,indexedDevnetReaders,deriveIndexedDevnetExpectedCheckpoint,auditIndexedDevnetGeneration,checkpointBoundDevnetReaders}=await import('./indexed-devnet-read-model.mjs');
 const indexedFile=join(root,'indexed.sqlite'),indexedScope={...config,mint:TESTNET.mint,pools:scopes.map(q=>q.pool)};
 const independent=await deriveIndexedDevnetExpectedCheckpoint(indexedScope,cfg);
 initializeIndexedDevnetModel(indexedFile,indexedScope);
 const indexedResult=await advanceCheckpointBoundDevnetModel(indexedFile,indexedScope,cfg,{prior:null,next:independent});assert.equal(indexedResult.checkpointTransitionVerified,true);
 assert.deepEqual(auditIndexedDevnetGeneration(indexedFile,indexedScope,independent),{status:'matches-independent-devnet-checkpoint',...independent});
 const witnessRehearsal=checkpointBoundDevnetReaders(indexedFile,indexedScope,independent);t.after(()=>witnessRehearsal.close());
 assert.deepEqual(witnessRehearsal.readAnalytics(),indexedDevnetReadersForTest());
 function indexedDevnetReadersForTest(){const r=indexedDevnetReaders(indexedFile,indexedScope);try{return r.readAnalytics()}finally{r.close()}}
 assert.equal(witnessRehearsal.readHistory('receipts').rows[0].signature,claimId);
 assert.equal(witnessRehearsal.readHistory('buybacks').rows[0].signature,buyId);

 assert.equal(independent.slot,pairSlot);assert.equal(independent.publicFeedEligible,false);

 const indexed=indexedDevnetReaders(indexedFile,indexedScope);t.after(()=>indexed.close());
 const view=indexed.readAnalytics();
 assert.equal(view.slot,pairSlot);assert.equal(view.treasury.observedClaimedLamports,'7920000');
 assert.equal(view.treasury.observedBuybackInputLamports,'100000');assert.equal(view.historyCounts.buybacks,1);
 assert.equal(view.historyCounts.receipts,1);assert.equal(view.history.receipts[0].signature,claimId);assert.equal(view.history.buybacks[0].signature,buyId);
 assert.equal(view.rawReceiptSourceAuthenticated,false);assert.equal(view.completeHistoryVerified,false);assert.equal(view.publicFeedEligible,false);
 assert.equal(indexedResult.transactionsSent,0);assert.equal((await advanceCheckpointBoundDevnetModel(indexedFile,indexedScope,cfg,{prior:independent,next:independent})).status,'replay');

 const walletId='1'.repeat(31)+'2',inventoryPath=join(root,'candidates.sqlite'),csvPath=join(root,'candidate.csv'),deliveryPath=join(root,'delivery.sqlite'),discoveryPath=join(root,'discovery.sqlite');
 const inventoryScope={network:'devnet',mode:'candidate-only',campaign:'archive-positive-fixture'};
 const deliveryScope={...config,mint:TESTNET.mint,treasury:TESTNET.treasury,payer:TESTNET.treasury,source};
 const header='priority_rank,wallet,inventory_cohort,evidenced_platforms,activity_as_reported,activity_hours_approx,activity_priority,profit_status,profit_window_days,volume_usd_approx,realized_pnl_usd_approx,profit_platform,source_rank,source_sort,source_displayed_trade_count,source,observed_date_Bali,ranking_score,eligibility_status,additional_evidence_json';
 const row=['1',walletId,'new candidate this collection','fomo','1h','1','within 24h','provider-reported positive realized PnL; not independently audited','7','20','1','fomo','1','realized','5','https://www.solanatracker.io/leaderboard/fomo','2026-12-21','1','candidate only; onchain payout eligibility, optout and delivery checks pending','[]'];
 writeFileSync(csvPath,header+'\n'+row.map(x=>'"'+x+'"').join(',')+'\n',{mode:0o600});
 initializeCandidateInventory(inventoryPath,inventoryScope);const imported=importCandidateInventory(inventoryPath,inventoryScope,{csvPath,revision:1});initializeDeliveryExclusions(deliveryPath,deliveryScope);
 const trade=fixture({buyer:walletId,payer:walletId,existing:true});trade.tx.slot=pairSlot+1;trade.tx.blockTime=purchase.blockTime+1;
 const dsScope={...s,route:'dbc'},discoveryScope={network:'devnet',mode:'read-only',sources:[{id:'synthetic',scope:dsScope,watermark:pairSlot,anchors:[s.pool,s.baseVault,s.quoteVault].map(address=>({address,signature:oldSig,slot:pairSlot}))}]};
 initializeDiscoveryIndex(discoveryPath,discoveryScope);
 // Build the expected next commitment on a separate disposable witness
 // database from the synthetic discovery read protocol.
 const {deriveDiscoveryIndexCheckpoint,refreshCheckpointBoundDevnetDiscovery}=await import('./discovery-index.mjs');
 const witnessDiscovery=join(root,'discovery-witness.sqlite');
 initializeDiscoveryIndex(witnessDiscovery,discoveryScope);
 const discoveryPrior=deriveDiscoveryIndexCheckpoint(discoveryPath,discoveryScope);
 const discoveryOptions=()=>({asOf,call:history([trade],pairSlot,pairSlot+1),maxReceipts:3});
 await refreshDevnetDiscovery(witnessDiscovery,discoveryScope,'synthetic',discoveryOptions());
 const discoveryNext=deriveDiscoveryIndexCheckpoint(witnessDiscovery,discoveryScope);
 let staleReads=0;
 await assert.rejects(refreshCheckpointBoundDevnetDiscovery(discoveryPath,discoveryScope,'synthetic',{...discoveryOptions(),call:()=>{staleReads++;throw Error('Unexpected RPC')}},{prior:discoveryNext,next:discoveryNext}),/Independent discovery index checkpoint mismatch/);assert.equal(staleReads,0);
 await assert.rejects(refreshCheckpointBoundDevnetDiscovery(discoveryPath,discoveryScope,'synthetic',discoveryOptions(),{prior:discoveryPrior,next:discoveryPrior}),/Independent discovery index checkpoint mismatch/);
 assert.deepEqual(deriveDiscoveryIndexCheckpoint(discoveryPath,discoveryScope),discoveryPrior);
 const found=await refreshCheckpointBoundDevnetDiscovery(discoveryPath,discoveryScope,'synthetic',discoveryOptions(),{prior:discoveryPrior,next:discoveryNext});
 assert.equal(found.index.checkpointTransitionVerified,true);
 assert.equal(found.index?.inserted,1,JSON.stringify(found));
 const slot=pairSlot+2,requests=[];
 const candidateCheckpoint={csvPath,revision:1,expectedDigest:imported.digest,expectedExclusionRevision:0,expectedInitialCustodyWallets:[],expectedAdditionalExclusions:[]};
 const baseInput={...cfg,asOf,inventoryPath,inventoryScope,candidateCheckpoint,deliveryPath,deliveryScope,discoveryPath,discoveryScope,limit:100,excludedWallets:[],reviewedAcquisitionSignatures:[buyId],minimumBalanceLamports:1n,assumedFeePerWalletLamports:'6400',clock:()=>asOf+1000};
 function observation({mutate,exclude=false}={}){
  return async(method,params)=>{
   requests.push(method);
   if(method==='getGenesisHash')return TESTNET.genesis;
   if(method==='getSlot')return slot;
   if(method==='getBlock')return {blockTime:purchase.blockTime+1,signatures:[]};
   if(method==='getAccountInfo'){assert.equal(params[0],TESTNET.mint);return {context:{slot},value:mint()}}
   if(method==='getTokenAccountsByOwner'){assert.equal(params[0],walletId);return {context:{slot},value:[]}}
   if(method==='getMultipleAccounts'){
    const [keys,options]=params;assert.equal(options.commitment,'finalized');
    const value=keys.length===1?[native(1000000)]:[native(nativeAfter),account(closed[0]),mint()];
    if(keys.length!==1)mutate?.(value);
    return {context:{slot},value};
   }
   if(method==='getMinimumBalanceForRentExemption'){
    assert.equal(params[0],165);
    if(exclude)appendCandidateExclusions(inventoryPath,inventoryScope,[{wallet:walletId,reason:'optout'}]);
    return 754475;
   }
   throw Error('Unexpected write/RPC method');
  };
 }
 // A matching digest/count is insufficient: neither a missing independent
 // checkpoint nor an edited row/extra exclusion can yield a funded preview.
 await assert.rejects(reviewFundedCandidateObservation({...baseInput,candidateCheckpoint:undefined,call:()=>{throw Error('unexpected RPC')}}),/independent candidate checkpoint/);
 const {DatabaseSync}=await import('node:sqlite');
 const corrupt=new DatabaseSync(inventoryPath);t.after(()=>corrupt.close());
 corrupt.exec('UPDATE candidates SET score=999');
 await assert.rejects(reviewFundedCandidateObservation({...baseInput,call:()=>{throw Error('unexpected RPC')}}),/row differs/);
 corrupt.exec('UPDATE candidates SET score=1');
 const r=await reviewFundedCandidateObservation({...baseInput,call:observation()});assert.equal(r.candidateCheckpointVerified,true);
 assert.equal(r.status,'delivery-cost-comparison-not-authorization');assert.equal(r.observedNoAccountCount,1);assert.equal(r.illustrativeWalletCeiling,1);
 assert.equal(r.illustrativeDeliveryReserveLamports,'760875');assert.equal(r.spendableLamports,'0');assert.equal(r.transactionsSent,0);assert.equal(r.paymentAuthorized,false);
 assert.deepEqual(await reviewFundedCandidateObservation({...baseInput,call:observation()}),r);
 // Simulated staged transfer uses actual archived claim/buy receipts with
 // synthetic trade/account observations. Staging never enables payment.
 const {reviewStagedFundedObservation,reviewStagedAlignedFunding}=await import('../ops/staged-candidate-bridge.mjs');
 const {createHash}=await import('node:crypto');
 const stagedBytes=readFileSync(inventoryPath),transfer={manifest:{sha256:createHash('sha256').update(stagedBytes).digest('hex'),bytes:stagedBytes.length,candidates:1},checkpoint:candidateCheckpoint};
 const staged=await reviewStagedFundedObservation({...baseInput,call:observation()},transfer);
 assert.deepEqual(staged,{...r,transferVerified:true,stagedCandidateDigest:imported.digest,remoteImported:false});
 const accounting=await reviewStagedAlignedFunding(baseInput,transfer);
 assert.equal(accounting.transferVerified,true);assert.equal(accounting.spendableLamports,'0');
 assert.equal(accounting.historicalRewardReferenceAllocatedLamports,'4200000');assert.equal(accounting.retainedHistoricalRewardReferenceLamports,'4200000');assert.equal(accounting.historicalRewardReferenceGap,false);
 assert.deepEqual(readFileSync(inventoryPath),stagedBytes);
 const {readAlignedObservationEvidence}=await import('./aligned-observation-review.mjs');
 const {reservedCampaignDigest}=await import('./reserved-campaign-review.mjs');
 const {reviewStagedReservedAlignedFunding,reviewStagedReservedFundedObservation}=await import('../ops/staged-candidate-bridge.mjs');
 const pair=await readAlignedObservationEvidence(cfg);
 const expectedPair={mixedChecksum:pair.mixed.checksum,holderChecksum:pair.holder.checksum,watermark:pair.report.watermark,asOf:pair.report.asOf};
 const expectedDeliveryRevision=readDeliveryExclusions(deliveryPath,deliveryScope).revision;
 const descriptor={scope:{network:'devnet',mode:'read-only',treasury:TESTNET.treasury,mint:TESTNET.mint,source},campaignId:cfg.campaign,openingAt:claim.blockTime*1000,opening:{rewardPrincipalLamports:'0',rewardFeeLamports:'0',airdropDeliveryLamports:'1000000',inventoryRaw:'10000000'},priorReceiptSignatures:[],priorDeliveredWallets:[],rounds:[]};
 const guard=d=>({reservation:{descriptor:d,expectedDigest:reservedCampaignDigest(d),roundDirectories:[]},expectedPair,expectedDeliveryRevision});
 const guarded={...baseInput,reservationReview:guard(descriptor)};
 const bounded=await reviewStagedReservedFundedObservation({...guarded,call:observation()},transfer);
 assert.equal(bounded.reservationCheckpointVerified,true);assert.equal(bounded.illustrativeWalletCeiling,1);assert.equal(bounded.transactionsSent,0);
 assert.equal(bounded.packetCoverage.packetCount,1);assert.equal(bounded.packetCoverage.maxPacketBytes,387);assert.equal(bounded.packetCoverage.deliveryReserveLamports,'760875');assert.equal(bounded.packetCoverage.actualMessageSizeVerified,false);assert.equal(bounded.packetCoverage.recipientMappingCreated,false);
 assert.deepEqual(await reviewStagedReservedFundedObservation({...guarded,call:observation()},transfer),bounded);
 // Close the receipt -> independently retained selection pin -> bounded wallet/rent
 // observations -> packet sizing chain using the replayed disposable journals.
 // The historical anchor and wallet RPC are fixtures, not live evidence.
 const {anchorFactsDigest}=await import('./paired-opening-evidence.mjs');
 const {recordPairedValidation,pairedTranscriptSequenceDigest,derivePairedSequenceObservationPin,recordStagedFundedPairedSequence,replayStagedFundedPairedSequence,pairedTranscriptDigest}=await import('./validate-live-pair.mjs');
 const {deriveStagedCandidateSelectionDigest}=await import('../ops/staged-candidate-bridge.mjs');
 const holderAddresses=[TESTNET.mint,...openAccounts.map(a=>a.account)],anchorAddresses=[...new Set([...addresses,...holderAddresses])],openAt=claim.blockTime*1000-1000;
 const anchorTx={slot:openingSlot,blockTime:openAt/1000,transaction:{signatures:[oldSig],message:{accountKeys:anchorAddresses.map(pubkey=>({pubkey,signer:false,writable:false})),instructions:[]}},meta:{err:null,fee:0,innerInstructions:[],preBalances:anchorAddresses.map(()=>0),postBalances:anchorAddresses.map(()=>0),preTokenBalances:[],postTokenBalances:[]}};
 const proposal={mixed:{...config,claimScopes:scopes,opening:{slot:openingSlot,treasuryLamports:String(claim.meta.preBalances[nativeIndex]),inventoryRaw:openAccounts[0].atomicAmount},anchors:addresses.map(anchor),supplyAtomic,limits},
 holder:{...config,mint:TESTNET.mint,treasury:TESTNET.treasury,trackedOwners:[DAMM_AUTH],buyScopes:scopes.map(q=>({...q,decimals:6})),opening:{slot:openingSlot,asOf:openAt,accounts:openAccounts},anchors:holderAddresses.map(anchor),supplyAtomic,limits},anchorProofs:[{signature:oldSig,slot:openingSlot,time:openAt,digest:anchorFactsDigest(anchorTx),addresses:anchorAddresses}]};
 const firstTranscript=await recordPairedValidation(proposal,{clock:()=>asOf+1000,call:async(m,p)=>{
  if(m==='getTransaction'&&p[0]===oldSig)return structuredClone(anchorTx);
  if(m==='getBlock'&&p[0]===openingSlot)return {blockTime:openAt/1000,signatures:[oldSig]};
  if(m==='getMultipleAccounts')return {context:{slot:pairSlot},value:p[0].map(k=>k===TESTNET.treasury?native(nativeAfter):k===TESTNET.mint?mint():account(closed.find(a=>a.account===k)))};
  return pairHistory(m,p);
 }});
 const windows=[firstTranscript],sequenceDigest=pairedTranscriptSequenceDigest(windows);
 const replayPin=(await derivePairedSequenceObservationPin(proposal,windows,sequenceDigest)).expectedPair;
 const {mixedDir:unusedMixed,holderDir:unusedHolder,clock:unusedClock,...fundedInput}=guarded;
 const expectedDiscoveryCheckpoint=deriveDiscoveryIndexCheckpoint(discoveryPath,discoveryScope);
 const selectionPin=await deriveStagedCandidateSelectionDigest({...fundedInput,expectedDiscoveryCheckpoint},transfer);
 assert.equal(selectionPin.transferVerified,true);assert.equal(selectionPin.importedCandidates,1);
 const pinnedInput={...fundedInput,expectedDiscoveryCheckpoint,expectedSelectionDigest:selectionPin.selectionDigest,reservationReview:{...fundedInput.reservationReview,expectedPair:replayPin}};
 const record=opts=>recordStagedFundedPairedSequence(proposal,windows,sequenceDigest,pinnedInput,transfer,opts);
 const evidence=await record({clock:()=>asOf+1000,call:observation()});
 assert.equal(evidence.summary.selectionCheckpointVerified,true);assert.equal(evidence.summary.discoveryCheckpointVerified,true);assert.equal(evidence.summary.illustrativeWalletCeiling,1);assert.equal(evidence.summary.packetCoverage.maxPacketBytes,387);
 assert.equal(evidence.summary.illustrativeDeliveryReserveLamports,'760875');assert.equal(evidence.summary.paymentAuthorized,false);assert.equal(evidence.summary.eligibleRecipients,0);assert.equal(evidence.summary.transactionsSent,0);
 assert(!JSON.stringify(evidence.summary).includes(walletId));assert(!JSON.stringify(evidence).includes(inventoryPath));
 const evidenceDigest=pairedTranscriptDigest(evidence),replay=(b=evidence,d=evidenceDigest,i=pinnedInput)=>replayStagedFundedPairedSequence(proposal,windows,sequenceDigest,i,transfer,b,d);
 const restored=await replay();assert.equal(restored.replayedFundedObservation,true);assert.equal(restored.illustrativeWalletCeiling,1);assert.equal(restored.rawReceiptSourceAuthenticated,false);
 assert.deepEqual(await replay(),restored);
 await assert.rejects(replay(evidence,'0'.repeat(64)),/digest mismatch/);
 for(const mutate of [x=>x.reads.push(x.reads[0]),x=>x.reads[0].method='sendTransaction',x=>x.ticks.pop(),x=>x.summary.illustrativeWalletCeiling++]){const b=structuredClone(evidence);mutate(b);await assert.rejects(replay(b,pairedTranscriptDigest(b)))}
 let rejectedReads=0;
 await assert.rejects(recordStagedFundedPairedSequence(proposal,windows,sequenceDigest,{...pinnedInput,expectedSelectionDigest:'0'.repeat(64)},transfer,{clock:()=>asOf+1000,call:()=>{rejectedReads++;throw Error('Unexpected RPC')}}),/Independent selection checkpoint mismatch/);assert.equal(rejectedReads,0);
 // The trader ranking itself does not depend on transaction position.
 // Even so, a modified indexed receipt must fail before any wallet reads.
 const discoveryDb=new DatabaseSync(discoveryPath);t.after(()=>discoveryDb.close());
 const position=discoveryDb.prepare('SELECT position FROM trades').get().position;
 discoveryDb.exec('UPDATE trades SET position=position+1');
 await assert.rejects(record({clock:()=>asOf+1000,call:()=>{rejectedReads++;throw Error('Unexpected RPC')}}),/Independent discovery index checkpoint mismatch/);assert.equal(rejectedReads,0);
 discoveryDb.prepare('UPDATE trades SET position=?').run(position);
 assert.deepEqual(await replay(),restored);
 await assert.rejects(record({clock:()=>asOf+1000,call:()=>{throw Error('fixture timeout')}}),/fixture timeout/);
 await assert.rejects(record({clock:()=>asOf+1000,call:observation({mutate:v=>v[0].lamports++})}),/drift/);
 await assert.rejects(replay(evidence,evidenceDigest,{...pinnedInput,assumedFeePerWalletLamports:'6401'}),/transcript or scope/);
 assert.deepEqual(readFileSync(inventoryPath),stagedBytes);

 const narrow={...descriptor,opening:{...descriptor.opening,airdropDeliveryLamports:'700000'}};
 const less=await reviewStagedReservedFundedObservation({...baseInput,reservationReview:guard(narrow),call:observation()},transfer);assert.equal(less.illustrativeWalletCeiling,0);
 await assert.rejects(reviewStagedReservedAlignedFunding({...baseInput,reservationReview:undefined},transfer),/Independent reservation/);
 await assert.rejects(reviewStagedReservedAlignedFunding({...guarded,reservationReview:{...guard(descriptor),expectedDeliveryRevision:'0'.repeat(64)}},transfer),/Delivery exclusion checkpoint mismatch/);
 await assert.rejects(reviewStagedReservedAlignedFunding({...guarded,reservationReview:{...guard(descriptor),expectedPair:{...expectedPair,watermark:expectedPair.watermark+1}}},transfer),/Independent paired checkpoint mismatch/);
 await assert.rejects(reviewStagedReservedAlignedFunding({...baseInput,reservationReview:guard({...descriptor,priorDeliveredWallets:[walletId]})},transfer),/Prior delivered wallet missing/);
 const {reservedSettlementManifestDigest}=await import('./reserved-settlement-review.mjs');
 const {calculateReservedReviewCheckpoint,initializeReservedReviewJournal}=await import('./reserved-settlement-checkpoint.mjs');
 const manifest={scope:descriptor.scope,windowId:'pending',opening:descriptor.opening,priorReceiptSignatures:[],priorDeliveredWallets:[],reservations:[{id:'delivery',maxPacketBytes:439,expectation:{kind:'delivery',signature:TEST_RECEIPTS.find(x=>x[0]==='airdrop')[1],notBefore:expectedPair.asOf,expiresAt:expectedPair.asOf+15000,maxFeeLamports:'7000',maxRentLamports:'755000',recipients:[{wallet:TESTNET.holders[0],destination:'E1jSU6bDYRBmJ9XnyG8rjjXsHKNGWJJDqfVnba8sLfUF'}]}}]};
 const pendingDir=mkdtempSync(join(root,'reserved-')),expectedDigest=reservedSettlementManifestDigest(manifest);
 const checkpoint=calculateReservedReviewCheckpoint({manifest,expectedDigest,observations:[],observedAt:expectedPair.asOf,previousCheckpoint:null});
 initializeReservedReviewJournal(pendingDir,{manifest,expectedDigest,observedAt:expectedPair.asOf,expectedOpeningCheckpoint:checkpoint});
 const pending={...descriptor,rounds:[{manifest,checkpoint}]};
 let pendingCalls=0;
 const blocked=await reviewStagedReservedFundedObservation({...baseInput,reservationReview:{...guard(pending),reservation:{descriptor:pending,expectedDigest:reservedCampaignDigest(pending),roundDirectories:[pendingDir]}},call:()=>{pendingCalls++;throw Error('No RPC expected')}},transfer);
 assert.equal(blocked.unresolvedReservationCount,1);assert.equal(blocked.illustrativeWalletCeiling,0);assert.equal(blocked.reservationCoverageStatus,'unresolved-reservations-retained');assert.equal(pendingCalls,0);
 const blockedInput={...pinnedInput,reservationReview:{...pinnedInput.reservationReview,reservation:{descriptor:pending,expectedDigest:reservedCampaignDigest(pending),roundDirectories:[pendingDir]}}};
 const blockedEvidence=await recordStagedFundedPairedSequence(proposal,windows,sequenceDigest,blockedInput,transfer,{clock:()=>asOf+1000,call:()=>{pendingCalls++;throw Error('No RPC expected')}});
 assert.equal(blockedEvidence.reads.length,0);assert.equal(blockedEvidence.summary.unresolvedReservationCount,1);assert.equal(blockedEvidence.summary.illustrativeWalletCeiling,0);assert.equal(pendingCalls,0);
 assert.equal((await replayStagedFundedPairedSequence(proposal,windows,sequenceDigest,blockedInput,transfer,blockedEvidence,pairedTranscriptDigest(blockedEvidence))).illustrativeWalletCeiling,0);

 assert.deepEqual(readFileSync(inventoryPath),stagedBytes);
 // Concurrent opt-out changes the original stage, not the immutable copy;
 // the wrapper must withhold the result even if downstream reads succeed.
 await assert.rejects(reviewStagedFundedObservation({...baseInput,call:observation({exclude:true})},transfer),/transfer receipt|snapshot/);
 writeFileSync(inventoryPath,stagedBytes);
 assert.deepEqual(await reviewStagedFundedObservation({...baseInput,call:observation()},transfer),staged);
 let stagedReads=0;await assert.rejects(reviewStagedFundedObservation({...baseInput,call:()=>{stagedReads++;throw Error('no calls expected')}},{...transfer,manifest:{...transfer.manifest,sha256:'0'.repeat(64)}}),/transfer receipt/);assert.equal(stagedReads,0);

 for(const mutate of [v=>v[0].lamports++,v=>v[0].data=['abcdef','base64'],v=>v[1].data.parsed.info.delegate=walletId,v=>v[2].data.parsed.info.mintAuthority=walletId,v=>v[2].data.parsed.info.supply='1']){
  await assert.rejects(reviewFundedCandidateObservation({...baseInput,call:observation({mutate})}));
 }
 const expensive=await reviewFundedCandidateObservation({...baseInput,assumedFeePerWalletLamports:'10000000',call:observation()});
 assert.equal(expensive.illustrativeWalletCeiling,0);assert.equal(expensive.illustrativeDeliveryReserveLamports,'0');
 for(const [alter,error] of [
  [(m,p,r)=>m==='getGenesisHash'?'wrong-genesis':r,/genesis mismatch/],
  [(m,p,r)=>m==='getMultipleAccounts'&&p[0].length===3?{...r,context:{slot:slot-1}}:r,/Unaligned funding/],
  [(m,p,r)=>m==='getBlock'?{...r,blockTime:purchase.blockTime-400}:r,/Stale|block time/],
  [(m,p,r)=>m==='getMinimumBalanceForRentExemption'?0:r,/Invalid bounded delivery/]
 ]){
  const adapter=observation();await assert.rejects(reviewFundedCandidateObservation({...baseInput,call:async(m,p)=>alter(m,p,await adapter(m,p))}),error);
 }
 let rentAttempts=0;const timed=observation();
 await assert.rejects(reviewFundedCandidateObservation({...baseInput,call:async(m,p)=>{if(m==='getMinimumBalanceForRentExemption'){rentAttempts++;throw Error('fixture timeout')}return timed(m,p)}}),/fixture timeout/);
 assert.equal(rentAttempts,1);
 await assert.rejects(reviewFundedCandidateObservation({...baseInput,call:observation({exclude:true})}),/exclusion revision mismatch|changed during review/);
 await assert.rejects(reviewFundedCandidateObservation({...baseInput,call:observation()}),/exclusion revision mismatch/);
 const checkpointWithOptout={...candidateCheckpoint,expectedExclusionRevision:1,expectedAdditionalExclusions:[{wallet:walletId,reason:'optout'}]};
 const after=await reviewFundedCandidateObservation({...baseInput,candidateCheckpoint:checkpointWithOptout,call:observation()});assert.equal(after.illustrativeWalletCeiling,0);
 assert.equal(readDeliveryExclusions(deliveryPath,deliveryScope).receiptCount,0);
 // A single review now covers multiple 100-account batches and retains
 // one shared historical funding ceiling; independent page budgets cannot
 // be added. These 105 traders and all current account responses are fixtures.
 const extra=Array.from({length:105},(_,i)=>{const b=Buffer.alloc(32);b[0]=42;b.writeUInt32BE(i+1,28);return encode(b)});
 const records=extra.map((w,i)=>{const x=fixture({buyer:w,payer:w,existing:true});const sig=Buffer.alloc(64);sig[0]=42;sig.writeUInt32BE(i+1,60);x.signature=encode(sig);x.tx.transaction.signatures=[x.signature];x.tx.slot=pairSlot+1;x.tx.blockTime=purchase.blockTime+1;return x});
 const scalePath=join(root,'scaled-discovery.sqlite');initializeDiscoveryIndex(scalePath,discoveryScope);
 const scalePrior=deriveDiscoveryIndexCheckpoint(scalePath,discoveryScope);
 await assert.rejects(refreshDevnetDiscovery(scalePath,discoveryScope,'synthetic',{asOf,call:history(records,pairSlot,pairSlot+1,{reverseSameSlot:true}),pageSize:20,maxReceipts:200}),/same-slot index\/anchor order mismatch/);
 assert.deepEqual(deriveDiscoveryIndexCheckpoint(scalePath,discoveryScope),scalePrior);
 const scaled=await refreshDevnetDiscovery(scalePath,discoveryScope,'synthetic',{asOf,call:history(records,pairSlot,pairSlot+1),pageSize:20,maxReceipts:200});
 assert.equal(scaled.index?.inserted,105,JSON.stringify(scaled));
 writeFileSync(csvPath,header+'\n'+extra.map((w,i)=>[String(i+1),w,...row.slice(2)].map(x=>'"'+x+'"').join(',')).join('\n')+'\n',{mode:0o600});
 const refreshed=importCandidateInventory(inventoryPath,inventoryScope,{csvPath,revision:2});
 const scaleOpts={...baseInput,candidateCheckpoint:{...checkpointWithOptout,revision:2,expectedDigest:refreshed.digest},discoveryPath:scalePath,limit:105,maxReadCalls:120},nativeBatches=[],walletChecks=[];
 const scaleCall=async(m,p)=>{
  if(m==='getMultipleAccounts'&&p[1].encoding==='base64'){nativeBatches.push(p[0].length);return {context:{slot},value:p[0].map(()=>native(1000000))}}
  if(m==='getTokenAccountsByOwner'){walletChecks.push(p[0]);assert(extra.includes(p[0]));return {context:{slot},value:[]}}
  return observation()(m,p);
 };
 const scale=await reviewFundedCandidateObservation({...scaleOpts,call:scaleCall});
 assert.deepEqual(nativeBatches,[100,5]);assert.equal(new Set(walletChecks).size,105);assert.equal(scale.screenedCandidates,105);assert.equal(scale.observedNoAccountCount,105);assert.equal(scale.deferredCandidates,0);
 assert.equal(scale.illustrativeWalletCeiling,4);assert.equal(scale.illustrativeDeliveryReserveLamports,'3043500');assert.equal(scale.transactionsSent,0);assert(!scale.paymentAuthorized);
 const {maxReadCalls:ignoredBudget,...defaultOpts}=scaleOpts;
 const prefix=await reviewFundedCandidateObservation({...defaultOpts,limit:100,call:scaleCall});
 assert.equal(prefix.screenedCandidates,100);assert.equal(prefix.deferredCandidates,5);assert.equal(prefix.illustrativeWalletCeiling,4);assert(prefix.readCalls<=120);
 const {observeImportedCandidates}=await import('./candidate-inventory.mjs');
 const obsOpts={...defaultOpts,limit:100,call:scaleCall};
 const firstPage=await observeImportedCandidates(inventoryPath,inventoryScope,obsOpts);
 assert.equal(firstPage.observations.length,100);assert(firstPage.nextCursor);
 const lastPage=await observeImportedCandidates(inventoryPath,inventoryScope,{...obsOpts,cursor:firstPage.nextCursor});
 assert.equal(lastPage.observations.length,5);assert.equal(lastPage.nextCursor,null);assert.equal(lastPage.observationOffset,100);
 assert.equal(new Set([...firstPage.observations,...lastPage.observations].map(o=>o.wallet)).size,105);
 await assert.rejects(reviewFundedCandidateObservation({...defaultOpts,limit:100,cursor:firstPage.nextCursor,call:async()=>{throw Error('no calls expected')}}),/Bounded/);

 let attempted=0;await assert.rejects(reviewFundedCandidateObservation({...scaleOpts,maxReadCalls:12,call:async(m,p)=>{attempted++;return scaleCall(m,p)}}),/read budget exhausted/);assert.equal(attempted,12);
 const {maxReadCalls,...missingBudget}=scaleOpts;await assert.rejects(reviewFundedCandidateObservation({...missingBudget,call:async()=>{throw Error('No calls expected')}}),/Bounded/);
 assert.equal(readDeliveryExclusions(deliveryPath,deliveryScope).receiptCount,0);
 assert(!requests.some(m=>/send|sign|requestAirdrop/i.test(m)));
});
