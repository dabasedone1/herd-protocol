// The HERD market: the Meteora bonding curve (DBC) until graduation, then the
// DAMM v2 pool it migrates into. Builds fee-claim and buyback transactions.
import {PublicKey} from '@solana/web3.js';
import BN from 'bn.js';
import {DynamicBondingCurveClient,deriveDbcPoolAddress} from '@meteora-ag/dynamic-bonding-curve-sdk';
import {CpAmm,getUnClaimLpFee,getTokenProgram} from '@meteora-ag/cp-amm-sdk';

export const WSOL=new PublicKey('So11111111111111111111111111111111111111112');
const U64_MAX=new BN('18446744073709551615');
const check=(ok,message)=>{if(!ok)throw Error(message)};

export class Market{
 constructor(chain,s){
  this.chain=chain;this.s=s;
  this.mint=new PublicKey(s.mint);this.config=new PublicKey(s.dbcConfig);this.execution=new PublicKey(s.execution);
  this.dbcPool=deriveDbcPoolAddress(WSOL,this.mint,this.config);
  this.dbc=new DynamicBondingCurveClient(chain.connection,'confirmed');
  this.amm=new CpAmm(chain.connection);
 }

 // Reads the curve, checks it is the HERD launch, and finds the DAMM v2 pool
 // and the fee claimer's locked position once the curve has graduated.
 async load(){
  const [poolRes,config]=await Promise.all([this.dbc.state.getPool(this.dbcPool),this.dbc.state.getPoolConfig(this.config)]);
  const curve=poolRes?.poolState;
  check(curve&&config,`HERD pool ${this.dbcPool} not found: check HERD_MINT and HERD_DBC_CONFIG`);
  check(String(curve.baseMint)===String(this.mint)&&String(curve.config)===String(this.config),'Pool does not belong to this mint and config');
  check(String(config.feeClaimer)===String(this.execution),`The fee claimer on chain is ${config.feeClaimer}, not the execution wallet ${this.execution}`);
  check(String(config.quoteMint)===String(WSOL)&&config.collectFeeMode===0,'Pool must collect its fees in SOL');
  this.curve=curve;this.curveConfig=config;
  this.graduated=Boolean(curve.isMigrated);
  this.positions=[];this.damm=null;
  if(this.graduated){
   for(const p of await this.amm.getPositionsByUser(this.execution)){
    const pool=p.positionState.pool;
    const state=await this.amm.fetchPoolState(pool);
    if(String(state.tokenAMint)!==String(this.mint)||String(state.tokenBMint)!==String(WSOL))continue;
    this.damm??={pool,state};
    if(String(pool)===String(this.damm.pool))this.positions.push(p);
   }
   check(this.damm,'Curve has graduated but no DAMM v2 position owned by the execution wallet was found');
  }
  return this;
 }

 // Unclaimed SOL fees for the fee claimer, in lamports.
 async unclaimed(){
  const m=await this.dbc.state.getPoolFeeMetrics(this.dbcPool);
  const curve=BigInt(m.current.partnerQuoteFee.toString());
  let pool=0n;
  if(this.damm){
   this.damm.state=await this.amm.fetchPoolState(this.damm.pool);
   for(const p of this.positions){
    p.positionState=await this.amm.fetchPositionState(p.position);
    pool+=BigInt(getUnClaimLpFee(this.damm.state,p.positionState).feeTokenB.toString());
   }
  }
  return {curve,pool,total:curve+pool};
 }

 async claimTransactions(minimum){
  const u=await this.unclaimed(),out=[];
  if(u.curve>0n&&u.curve>=minimum){
   out.push({kind:'claim-curve',estimate:u.curve,tx:await this.dbc.partner.claimPartnerTradingFee({feeClaimer:this.execution,payer:this.execution,pool:this.dbcPool,maxBaseAmount:new BN(0),maxQuoteAmount:U64_MAX,receiver:this.execution})});
  }
  if(this.damm){
   const st=this.damm.state;
   for(const p of this.positions){
    const fee=BigInt(getUnClaimLpFee(st,p.positionState).feeTokenB.toString());
    if(fee===0n||fee<minimum)continue;
    out.push({kind:'claim-pool',estimate:fee,tx:await this.amm.claimPositionFee({owner:this.execution,position:p.position,pool:this.damm.pool,positionNftAccount:p.positionNftAccount,tokenAMint:st.tokenAMint,tokenBMint:st.tokenBMint,tokenAVault:st.tokenAVault,tokenBVault:st.tokenBVault,tokenAProgram:getTokenProgram(st.tokenAFlag),tokenBProgram:getTokenProgram(st.tokenBFlag),feePayer:this.execution})}); // no `receiver`: with one, the SDK wants a temp WSOL account; the owner is the execution wallet anyway
   }
  }
  return {unclaimed:u,transactions:out};
 }

 // Buys HERD with `lamports` of SOL into the execution wallet.
 async buyback(lamports,slippageBps){
  const amountIn=new BN(String(lamports));
  if(!this.graduated){
   const virtualPool=await this.dbc.state.getPool(this.dbcPool); // the SDK quote wants {poolState}
   check(!virtualPool.poolState.isMigrated,'Curve graduated during this round; the buyback waits for the next round');
   const slot=await this.chain.slot();
   const q=this.dbc.pool.swapQuote({virtualPool,config:this.curveConfig,swapBaseForQuote:false,amountIn,slippageBps,hasReferral:false,currentPoint:new BN(slot)});
   const expected=BigInt(q.outputAmount.toString()),minimum=BigInt(q.minimumAmountOut.toString());
   check(minimum>0n,'Buyback quote returned nothing');
   const tx=await this.dbc.pool.swap({owner:this.execution,pool:this.dbcPool,amountIn,minimumAmountOut:new BN(String(minimum)),swapBaseForQuote:false,referralTokenAccount:null,payer:this.execution});
   return {venue:'curve',tx,expected,minimum};
  }
  const st=await this.amm.fetchPoolState(this.damm.pool);
  const {slot,time}=await this.chain.blockTime();
  const q=this.amm.getQuote({inAmount:amountIn,inputTokenMint:WSOL,slippage:slippageBps/100,poolState:st,currentTime:time,currentSlot:slot,tokenADecimal:6,tokenBDecimal:9});
  const expected=BigInt(q.swapOutAmount.toString()),minimum=BigInt(q.minSwapOutAmount.toString());
  check(minimum>0n,'Buyback quote returned nothing');
  const tx=await this.amm.swap({payer:this.execution,pool:this.damm.pool,inputTokenMint:WSOL,outputTokenMint:this.mint,amountIn,minimumAmountOut:new BN(String(minimum)),tokenAMint:st.tokenAMint,tokenBMint:st.tokenBMint,tokenAVault:st.tokenAVault,tokenBVault:st.tokenBVault,tokenAProgram:getTokenProgram(st.tokenAFlag),tokenBProgram:getTokenProgram(st.tokenBFlag),referralTokenAccount:null,poolState:st});
  return {venue:'pool',tx,expected,minimum};
 }
}
