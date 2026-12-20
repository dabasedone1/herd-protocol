export const RANKS=[[15,100,'Scout'],[30,125,'Gatherer'],[60,150,'Herd Member'],[120,175,'Stampede'],[240,200,'Vanguard'],[480,250,'Sentinel'],[960,300,'Alpha'],[1440,400,'Herd Leader']];
export const splitFees=(fee)=>{const x=BigInt(fee);if(x<0n)throw Error('Negative fee');const air=x*120n/264n,reward=x*140n/264n;return {airdrop:String(air),reward:String(reward),reserve:String(x-air-reward)}};
export function rank(age){return RANKS.filter(r=>age>=r[0]*60000).at(-1)||null}
// Read-only, fixed HERDTEST campaign; NEVER used for mainnet or transaction submission.
export const TESTNET={genesis:'EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG',mint:'DQR6KqSbACF2LfY1oq8SJsJhLUQpCa4Eg26PgL1aHaNc',treasury:'Hr2TuCPNbzf7YUYXLoBwY2t1R6mVz1P7jtVVaLxL5JW9',dbc:'6dYdefVVKJeZ6EnDp1aY7wve5EnZSk7Cr3macCQevJJ1',damm:'EjaDj2myj7EnCdE3nm4kzvPEqEXdRCoKBCExJZzodVxW',quote:'So11111111111111111111111111111111111111112',holders:['5U6FjECDm29v9LWKS1r912EM4eWsqcBWzDzMgqejor7K','Bxjh881DDNg9ew8DssXJ2LJxxT98tee9tFXvGU5Tq7ym','AMXw8TeSu4iMzRoHtWQ4dwp5SFXEVhYRzVh6nxmswdeM']};
export const TEST_RECEIPTS=[
 ['launch','4Yzto53N4Eezj4giPS6Azji54RDMfUsRCj16HDSaF4V5nwEavWXW6E6SNtF9rMQ5AKgiVkp6qDnrk359gT2bDCSs'],
 ['buy','2PFrpoAabJcRjJN9w6mLdz4AMCwZ7yZqWBfEF5skEEdP32fuseiz33TnCMNqn7GigofRArodJZqBwDo5LA5wt9s1'],
 ['claim','3HdBRbdXFC1dGUVE2TxyNYDbPLcpgGttz4epdXWnkpSfSc3LnPLMreZVp72JG3KfEVC5m3nJMzdqCz2UmRhAEYK1'],
 ['buyback','TdiaDwPZzhfnn9rxN7RE6TpLaKmARk6Rf91ModfMWrtCZJAExP44iTAM342CZmHdEXebuxqhZJALBTPHHwAALjV'],
 ['airdrop','4RxFhvbZirpaW4YudXWnBqYQmChcazsMyefisotJQC2MK1sspL4SnqifDdkEr6D4BkWR73N1K3UBQCFZ7AdzSDcy'],
 ['conversion','GFsFYMFE1TUFuzDbut5mfty6LzqcjZD4XtWfZDPyYkjQgJiRxdguc1dz56EKRzgWtde5xnGobiABg2rreR61uMe'],
 ['reward','vTPUXrrd8aN38YNmqV4ta1f41rvrJ9KFEw5yNMdCgwGT2WF8R4dhKdZoYL8aziqrEtsYYq8rWTK6nFeJXVBu4wW'],
 ['graduate','2i3xCHsyzbgj3cdbzSu9ko31tULfiWsd8M8yXZfoxjJ6Gugvq1htk6tCmdMm7ukFFeMte2WxM77xDN3ir4u5YtP2'],
 ['migration','2AHCSZuFoPprZSHz2xTkDKMJUYBXJEqJmD1P1fXTfDkxA3YskWb6behiHTgLW9n6oW8mya3JKfw2hgbH9yr4vUAR'],
 ['buy','61AefjzQez3TkWd8f1ShdNESU4kb1JB1zJPkbrwRYtd7UawtehwCCTh8zETix7LoazyNhjhsb1dsAnm2XHFFyJKk'],
 ['claim','3w2tythzB26f8gThBjpX7aqhSYiF13WhqZraekg2HET7qoZJnhM4GAyBijBB6KosyeXddM7y8zb6Vk6Jz1xZySgN'],
 ['claim','2XpB7StmoUFEKahzmMRpubjB7wrayUXMwmZPeBaMLSJ6EM1MJwLQ6nCsYT491Gxa8DatxMVJo1JgFkjPZdQwLx3b'],
 ['holder-buy','3xyhyCY7148AgCjNhPsUVYM1BpeVj4d5PMpQAMkBNJv9Ts96scosuW1WtdGGDwrfY94wrVyCfqD5nz5cyyehLhSh'],
 ['holder-buy','RfBEJPJhDchvBrFEUBr1PHSzrCdgmTz3dscpYq6SkzMSTg6yTvyPcXbnCi7dGdkRrGS5EtfZntQ1CJzC62WVJgz'],
 ['ranked-reward','SL2mcVQeLjQQvEtPFcrWGWGTWPWYE49oB4yKE5svyUwqk9EmEQHadK5519xPhsaYG4XNKCFzqVdLiDqkHeppzmW']
];
function testAssert(x,m){if(!x)throw Error(m)}
function testInt(n){testAssert((typeof n!=='number'||Number.isSafeInteger(n))&&/^\d+$/.test(String(n)),'Invalid chain integer');return BigInt(n)}
export function classifyTestReceipt(type,sig,t){
 const m=t?.meta,keys=t?.transaction?.message?.accountKeys?.map(x=>typeof x==='string'?x:x.pubkey);testAssert(m&&!m.err&&t.transaction.signatures[0]===sig&&keys?.[0]===TESTNET.treasury&&Number.isSafeInteger(t.slot)&&Number.isSafeInteger(t.blockTime),'Invalid finalized test receipt: '+type);
 const logs=m.logMessages??[],log=x=>logs.some(l=>l.includes('Instruction: '+x)),slot=t.slot,time=t.blockTime*1000;const row={type,signature:sig,slot,time,volume:'0',claimed:'0',airdropped:'0',purchases:[],payments:[]};
 const delta=k=>{let i=keys.indexOf(k);return i<0?0n:testInt(m.postBalances[i])-testInt(m.preBalances[i])};
 const tokenSum=(list,mint,owner)=>(list??[]).filter(x=>x.mint===mint&&(!owner||owner===x.owner)).reduce((a,x)=>a+testInt(x.uiTokenAmount.amount),0n);
 const tokenDelta=(mint,owner)=>tokenSum(m.postTokenBalances,mint,owner)-tokenSum(m.preTokenBalances,mint,owner);
 if(type==='launch')testAssert(log('InitializeVirtualPoolWithSplToken')&&keys.includes(TESTNET.dbc),'Launch mismatch');
 else if(type==='migration')testAssert(log('MigrationDammV2')&&keys.includes(TESTNET.damm),'Migration mismatch');
 else if(type==='claim'){testAssert(log('ClaimTradingFee')||log('ClaimPositionFee'),'Fee claim mismatch');const x=delta(TESTNET.treasury)+testInt(m.fee);testAssert(x>0n,'Invalid fee claim');row.claimed=String(x)}
 else if(type==='airdrop'){const x=tokenDelta(TESTNET.mint,TESTNET.holders[0]);testAssert(x===10000000n&&tokenDelta(TESTNET.mint,TESTNET.treasury)===-x,'Airdrop mismatch');row.airdropped=String(x)}
 else if(type==='reward'||type==='ranked-reward'){testAssert(!log('Swap'),'Reward must not be a swap');row.payments=TESTNET.holders.map(wallet=>({wallet,lamports:String(delta(wallet))})).filter(x=>BigInt(x.lamports)>0n);let sum=row.payments.reduce((a,x)=>a+BigInt(x.lamports),0n);testAssert(sum===-delta(TESTNET.treasury)-testInt(m.fee)&&row.payments.length===(type==='reward'?1:3),'Payout balance mismatch')}
 else{
  testAssert((log('Swap2')||log('Swap'))&&(keys.includes(TESTNET.dbc)||keys.includes(TESTNET.damm)),'Swap receipt mismatch');
  // Net wrapped SOL into pool vault; test buys create and close temporary WSOL accounts.
  const vaultOwner=keys.includes(TESTNET.dbc)?'FhVo3mqL8PW5pH5U2CN4XE33DokiyZnUwuGpH2hmHLuM':'HLnpSz9h2S4hiLQ43rnSD9XkcUThA7B8hQMKmDaiTLcC';
  const quote=tokenDelta(TESTNET.quote,vaultOwner);testAssert(quote>0n,'Expected test buy quote inflow');row.volume=String(quote);
  row.purchases=TESTNET.holders.map(wallet=>({wallet,atomicAmount:String(tokenDelta(TESTNET.mint,wallet))})).filter(x=>BigInt(x.atomicAmount)>0n);
  if(type==='conversion'||type==='holder-buy')testAssert(row.purchases.length===1,'Missing recipient purchase');
 }
 return row;
}
// A transfer from the original treasury to the isolated automation signer is not trading revenue.
export function classifyTestFunding(sig,t){
 const m=t?.meta,msg=t?.transaction?.message,keys=msg?.accountKeys?.map(x=>typeof x==='string'?x:x.pubkey),target='4A1X1i1jh8PKAJg3MKpDMuymXuGQJKTzrWSLPsUEgYst';
 if(!m||m.err||t.transaction.signatures[0]!==sig||keys?.[0]!==TESTNET.treasury||!Number.isSafeInteger(t.slot)||!Number.isSafeInteger(t.blockTime))return null;
 const ix=msg.instructions??[],system=ix.filter(x=>x.programId==='11111111111111111111111111111111');
 if(system.length!==1||ix.some(x=>x.programId!=='11111111111111111111111111111111'&&x.programId!=='ComputeBudget111111111111111111111111111111')||(m.innerInstructions??[]).some(x=>x.instructions?.length))return null;
 const tr=system[0].parsed;if(tr?.type!=='transfer'||tr.info?.source!==TESTNET.treasury||tr.info?.destination!==target||String(tr.info.lamports)!=='500000000')return null;
 const i=keys.indexOf(target);if(i<0||testInt(m.postBalances[i])-testInt(m.preBalances[i])!==500000000n||testInt(m.preBalances[0])-testInt(m.postBalances[0])!==500000000n+testInt(m.fee))return null;
 if((m.preTokenBalances??[]).length||(m.postTokenBalances??[]).length)return null;
 return {type:'isolated-devnet-funding',signature:sig,slot:t.slot,time:t.blockTime*1000,lamports:'500000000',recipient:target};
}
// Exact separately authorized Turnkey devnet proof; not campaign income or a payout.
export const TURNKEY_DEVNET_PROOF='2F9Mae89dbUpRv95T3s7UMNXPcfmn5WhZTnKuRfpizj9ypxMfkBMT6vBJ1UHvhEfevv2JkSkrJsURj57mSG1ruwy';
export const TURNKEY_DEVNET_DUAL_PROOF='2KDzpfJed2dKXZAaCy55GU6tBdjqiQXpkbWaRYDNnsbXMAXmoXoMnDvahKjN3F7XDktKvfC5rCA4pzwLziPi3WRh';
const custodyReceiptAllowlist=new Set([TURNKEY_DEVNET_PROOF,TURNKEY_DEVNET_DUAL_PROOF]);
export function classifyTurnkeyDevnetProof(sig,t){
 try{
  const source='FdAch9AJ35ZkJ1EWRJxiwT5rJ6BpXSV6gp1HFLMeCneQ',m=t?.meta,msg=t?.transaction?.message,keys=msg?.accountKeys,ix=msg?.instructions;
  if(!custodyReceiptAllowlist.has(sig)||t.transaction.signatures.length!==1||t.transaction.signatures[0]!==sig||!m||m.err!==null||!Number.isSafeInteger(t.slot)||!Number.isSafeInteger(t.blockTime))return null;
  if(keys?.length!==3||keys[0].pubkey!==source||keys[0].signer!==true||keys[0].writable!==true||keys[1].pubkey!==TESTNET.treasury||keys[1].signer!==false||keys[1].writable!==true||keys[2].pubkey!=='11111111111111111111111111111111'||keys[2].signer!==false||keys[2].writable!==false)return null;
  if(ix?.length!==1||ix[0].programId!==keys[2].pubkey||ix[0].parsed?.type!=='transfer'||ix[0].parsed.info.source!==source||ix[0].parsed.info.destination!==TESTNET.treasury||testInt(ix[0].parsed.info.lamports)!==1000n||testInt(m.fee)!==5000n)return null;
  if((m.innerInstructions??[]).some(x=>x.instructions?.length)||(m.preTokenBalances??[]).length||(m.postTokenBalances??[]).length||m.preBalances.length!==3||m.postBalances.length!==3)return null;
  if(testInt(m.preBalances[0])-testInt(m.postBalances[0])!==6000n||testInt(m.postBalances[1])-testInt(m.preBalances[1])!==1000n||testInt(m.preBalances[2])!==testInt(m.postBalances[2]))return null;
  return {type:'turnkey-devnet-custody-proof',signature:sig,slot:t.slot,time:t.blockTime*1000,lamports:'1000',recipient:TESTNET.treasury};
 }catch{return null}
}
// This exact isolated devnet pool setup referenced the legacy treasury only
// as a read-only leftover receiver. Its rent and fees were paid by test buyer.
export const TURNKEY_TEST_CONFIG='5waAonfax1Q9euMzMYGJy6NpeAy8fjQBa8cQHBF96zFcn3GRx2AdWKXbyN1UxnhCJQnQjyRqTRBQkcBpvJY6uJK3';
export function classifyIsolatedConfig(sig,t){
 try{
 const payer='GeEZ6MSk4dmbEVPohnUH5j6mgcaWe7iMzZGVdnf52wie',config='APLvVFtamP6MBK3fkL7v5x56L81u3YvqNPJFpZVwGk9q',execution='FdAch9AJ35ZkJ1EWRJxiwT5rJ6BpXSV6gp1HFLMeCneQ',dbc='dbcij3LWUppWqq96dh6gJWwBifmcGfLSB5D4DuSMaqN',event='8Ks12pbrD6PXxfty1hVQiE9sc289zgU1zHkvXhrSdriF',system='11111111111111111111111111111111';
 const m=t?.meta,msg=t?.transaction?.message,keys=msg?.accountKeys,ix=msg?.instructions,expected=[payer,config,system,event,dbc,execution,TESTNET.treasury,TESTNET.quote];
 if(sig!==TURNKEY_TEST_CONFIG||t.slot!==535274882||t.blockTime!==1797801584||t.transaction.signatures.length!==2||t.transaction.signatures[0]!==sig||t.transaction.signatures[1]!=='Qs6GfHxgDrVnddMEJovFvQquhHHwLaYzt2iUYdDNPLBzSQqSNqwBrg8kVWzqPYxmYikoFYgbpnvcRCFtCX81Mu2'||m?.err!==null||m.fee!==10000)return null;
 if(keys?.length!==expected.length||!keys.every((k,i)=>k.pubkey===expected[i]&&k.signer===(i<2)&&k.writable===(i<2))||ix?.length!==1||ix[0].programId!==dbc||JSON.stringify(ix[0].accounts)!==JSON.stringify([config,execution,TESTNET.treasury,TESTNET.quote,payer,system,event,dbc]))return null;
 if(ix[0].data!=='oYxr8HMYPYF8ADMRtP3adjmSAEDs2DXQTbuUdSUZkbnABMeVLeyLJSwLiimgVUAWKCR5GYdiPCsUBitH3CtdMcRfspwt82y9D3CHhpLDNcogCLeP9bZq1Q7ESn7v6WUJJHJfKuTjSHBNoRXDCGeE4w6vUmdCTHpLomsoyW26SBynwfFkx5VvJfaW5abkTjAgrT4uaukeq6P26bxzUpt4RctNfCBhavz2GpJh59z4wrNQDHqigaCk9M1jD1ekbLggDo1cfWSTsVqTm6ybSQ3oxqDbSisjXMvpHWmjh2WJKJRDCuyZbJkxQ7')return null;
 if(m.preBalances.length!==8||m.postBalances.length!==8||m.preTokenBalances.length||m.postTokenBalances.length||!m.preBalances.every((n,i)=>testInt(m.postBalances[i])-testInt(n)===(i===0?-3038200n:i===1?3028200n:0n))||m.preBalances[1]!==0)return null;
 const inner=m.innerInstructions;if(inner?.length!==1||inner[0].index!==0||inner[0].instructions.length!==3)return null;
 const c=inner[0].instructions[0],info=c.parsed?.info;
 if(c.programId!==system||c.parsed?.type!=='createAccount'||info?.source!==payer||info?.newAccount!==config||info?.owner!==dbc||info?.lamports!==3028200||info?.space!==1048||!inner[0].instructions.slice(1).every(x=>x.programId===dbc&&x.accounts?.length===1&&x.accounts[0]===event))return null;
 return {type:'isolated-devnet-config-setup',signature:sig,slot:t.slot,time:t.blockTime*1000,externalPayer:payer,treasuryDeltaLamports:'0',configRentLamports:'3028200'};
 }catch{return null}
}
export async function devnetRpc(method,params,endpoint="https://api.devnet.solana.com"){
 testAssert(new URL(endpoint).protocol==="https:","Devnet RPC requires HTTPS");
 for(let i=0;i<4;i++){
  let r;try{r=await fetch(endpoint,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({jsonrpc:'2.0',id:1,method,params}),signal:AbortSignal.timeout(15000)})}catch{throw Error('Devnet RPC connection failed')};
  if(r.status===429&&i<3){const retry=Number(r.headers.get('retry-after')||0);await new Promise(resolve=>setTimeout(resolve,Math.min(15000,Math.max(2000*2**i,retry*1000))));continue}
  if(!r.ok)throw Error('Devnet RPC HTTP '+r.status);const j=await r.json();if(j.error)throw Error('Devnet RPC rejected '+method);return j.result;
 }
 throw Error('Devnet RPC retry limit');
}
export async function readTestAnalytics(call=devnetRpc,now=Date.now(),previous=null){
 testAssert(await call('getGenesisHash',[])===TESTNET.genesis,'Devnet genesis mismatch');
 const list=await call('getSignaturesForAddress',[TESTNET.treasury,{limit:40,commitment:'finalized'}]);
 const finalized=new Set(list.filter(x=>!x.err&&x.confirmationStatus==='finalized').map(x=>x.signature));
 const known=new Set(TEST_RECEIPTS.map(x=>x[1]));const poolLists=await Promise.all([TESTNET.dbc,TESTNET.damm].map(a=>call('getSignaturesForAddress',[a,{limit:40,commitment:'finalized'}])));const candidates=[...new Set([...list,...poolLists.flat()].filter(x=>!known.has(x.signature)&&x.signature!=='5ZMfngrUikm1LzT7ojxgzvv4KKc45g81PU5ZTDtAnhU4PfpLNyvDauirQDc9MunRHCQNhx1URKzunNavvpu2LAqT').map(x=>x.signature))];
 const funding=[],custodyProofs=[],isolatedSetup=[],unclassified=[];for(const sig of candidates){const t=await call('getTransaction',[sig,{encoding:'jsonParsed',commitment:'finalized',maxSupportedTransactionVersion:0}]);const poolActivity=poolLists.flat().some(x=>x.signature===sig);const proof=classifyTurnkeyDevnetProof(sig,t);const row=classifyTestFunding(sig,t),setup=classifyIsolatedConfig(sig,t);if(setup&&!poolActivity&&finalized.has(sig))isolatedSetup.push(setup);else if(proof&&!poolActivity&&finalized.has(sig)&&!custodyProofs.some(p=>p.signature===sig))custodyProofs.push(proof);else if(row&&funding.length===0&&!poolActivity)funding.push(row);else unclassified.push(sig)}
 const rows=[];for(let i=0;i<TEST_RECEIPTS.length;i+=4){const chunk=TEST_RECEIPTS.slice(i,i+4);const out=await Promise.all(chunk.map(async ([type,sig])=>{testAssert(finalized.has(sig),'Known test transaction missing from finalized page');const cached=previous?.network==='devnet'?previous.activity?.find(r=>r.signature===sig&&r.type===type):null;return cached??classifyTestReceipt(type,sig,await call('getTransaction',[sig,{encoding:'jsonParsed',commitment:'finalized',maxSupportedTransactionVersion:0}]))}));rows.push(...out)}
 const balance=(await call('getBalance',[TESTNET.treasury,{commitment:'finalized'}])).value;
 const holders=await Promise.all(TESTNET.holders.map(async wallet=>{
  const a=await call('getTokenAccountsByOwner',[wallet,{mint:TESTNET.mint},{encoding:'jsonParsed',commitment:'finalized'}]);
  const tokens=a.value.reduce((n,x)=>{const z=x.account.data.parsed.info;testAssert(z.owner===wallet&&z.mint===TESTNET.mint,'Holder account mismatch');return n+testInt(z.tokenAmount.amount)},0n);
  const buy=rows.find(x=>x.purchases.some(y=>y.wallet===wallet));const purchased=BigInt(buy.purchases.find(x=>x.wallet===wallet).atomicAmount);const eligible=tokens<purchased?tokens:purchased;
  const age=Math.max(0,now-buy.time),r=rank(age),paid=rows.flatMap(x=>x.payments).filter(x=>x.wallet===wallet).reduce((n,x)=>n+BigInt(x.lamports),0n);return {wallet,tokenAtomic:String(tokens),purchasedAtomic:String(purchased),eligibleAtomic:String(eligible),boughtAt:buy.time,actualRank:r?.[2]??'Not eligible',actualPower:String(r?eligible*BigInt(r[1]):0n),paidLamports:String(paid)}
 }));
 const sum=(field)=>rows.reduce((n,r)=>n+BigInt(r[field]),0n),claims=sum('claimed'),paid=rows.flatMap(x=>x.payments).reduce((n,x)=>n+BigInt(x.lamports),0n);
 const rewards=BigInt(splitFees('7920000').reward)+BigInt(splitFees('19908931').reward);
 testAssert(claims===27828931n&&paid===14757766n&&paid===rewards,'Historical claim/payout totals do not reconcile');
 const aged=holders.filter(h=>h.wallet===TESTNET.holders[0]&&now-h.boughtAt>=86400000);
 return {network:'devnet',scope:'Known test receipts; unclassified activity excluded',updatedAt:now,transactionsEnabled:false,transactions:rows.length,unclassified,funding,custodyProofs,isolatedSetup,treasuryBalanceLamports:String(balance),volumeLamports:String(sum('volume')),claimedLamports:String(claims),paidLamports:String(paid),rewardAvailableLamports:String(rewards-paid),walletsReached:1,convertedBuyers:1,conversionRate:1,retention24h:aged.length?aged.filter(h=>BigInt(h.eligibleAtomic)>0n).length/aged.length:null,holders:holders.sort((a,b)=>BigInt(a.actualPower)>BigInt(b.actualPower)?-1:BigInt(a.actualPower)<BigInt(b.actualPower)?1:a.wallet.localeCompare(b.wallet)),activity:rows.slice().reverse()};
}
// One deterministic read-only dry-run per UTC 15-minute boundary. Never creates or sends transactions.
export function testRoundTick(previous,snapshot,now=Date.now()){
 const boundary=Math.floor(now/900000)*900000;
 testAssert(snapshot.network==='devnet'&&!snapshot.transactionsEnabled&&snapshot.unclassified.length===0,'Stop: unresolved activity');
 if(previous?.boundary>=boundary)return previous;
 const due=snapshot.holders.map(x=>{const r=rank(boundary-x.boughtAt);return {wallet:x.wallet,weight:r?BigInt(x.eligibleAtomic)*BigInt(r[1]):0n}}).filter(x=>x.weight>0n);
 const total=due.reduce((n,x)=>n+x.weight,0n);
 return {boundary,nextBoundary:boundary+900000,status:'dry-run only',eligible:due.length,totalWeight:String(total),availableLamports:snapshot.rewardAvailableLamports,reason:BigInt(snapshot.rewardAvailableLamports)===0n?'All verified reward funds already distributed':'Requires review and separate signature',transactionsSent:0};
}
