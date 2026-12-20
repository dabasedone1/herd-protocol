import {PublicKey} from '@solana/web3.js';
import {CP_AMM_PROGRAM_ID,derivePoolAddress,derivePositionAddress,derivePositionNftAccount,deriveTokenVaultAddress,decodePodAlignedFeeTimeScheduler,getUnClaimLpFee} from '@meteora-ag/cp-amm-sdk';
import {TOKEN_2022_PROGRAM_ID,unpackAccount,unpackMint,getExtensionTypes,ExtensionType} from '@solana/spl-token';
const wsol=new PublicKey('So11111111111111111111111111111111111111112');
const pk=x=>new PublicKey(x),eq=(x,y)=>pk(x).equals(pk(y)),n=x=>{const s=String(x);if(!/^(0|[1-9][0-9]*)$/.test(s))throw Error('Invalid integer');return BigInt(s)};
const must=(x)=>{if(!x)throw Error('Review assertion')};

// Read-only decoded snapshot review. All input data, including migration lineage and
// program ownership, needs separate finalized RPC verification. No claim transaction.
export function reviewMigratedPosition({pool,position,nftAccount,nftMintAccount,expected,maxClaimLamports}){
 const r={status:'damm-position-review-blocked',mainnetReady:false,transactionsSent:0,checks:{},nativeSpendableLamports:'0'};
 try{
  const c=r.checks;
  const a=pk(expected.pool),mint=pk(expected.mint),nft=pk(expected.nftMint),owner=pk(expected.execution),treasury=pk(expected.treasury);
  must(!owner.equals(treasury)&&!owner.equals(PublicKey.default)&&!mint.equals(wsol));
  c.poolIdentity=eq(a,derivePoolAddress(pk(expected.migrationConfig),mint,wsol))&&eq(pool.tokenAMint,mint)&&eq(pool.tokenBMint,wsol)&&eq(pool.tokenAVault,deriveTokenVaultAddress(mint,a))&&eq(pool.tokenBVault,deriveTokenVaultAddress(wsol,a));
  c.positionIdentity=eq(expected.position,derivePositionAddress(nft))&&eq(position.pool,a)&&eq(position.nftMint,nft);
  c.programOwners=eq(expected.poolAccountOwner,CP_AMM_PROGRAM_ID)&&eq(expected.positionAccountOwner,CP_AMM_PROGRAM_ID);
  c.quoteOnly=pool.collectFeeMode===1&&pool.tokenAFlag===0&&pool.tokenBFlag===0&&pool.poolStatus===0;
  const f=pool.poolFees,b=decodePodAlignedFeeTimeScheduler(Buffer.from(f.baseFee.baseFeeInfo.data));
  c.feeStatic330Bps=n(b.cliffFeeNumerator)===33000000n&&b.baseFeeMode===0&&b.numberOfPeriod===0&&n(b.periodFrequency)===0n&&n(b.reductionFactor)===0n&&f.dynamicFee.initialized===0&&f.compoundingFeeBps===0;
  c.protocolShare20Percent=f.protocolFeePercent===20;
  const permanent=n(position.permanentLockedLiquidity);
  c.permanentPosition=permanent>0n&&n(position.unlockedLiquidity)===0n&&n(position.vestedLiquidity)===0n&&n(pool.permanentLockLiquidity)>=permanent&&n(pool.liquidity)>=permanent;
  c.noPositionDelegate=position.delegatePermission===0;
  const na=derivePositionNftAccount(nft);
  c.nftIdentity=eq(expected.nftAccount,na);
  const token=unpackAccount(na,nftAccount,TOKEN_2022_PROGRAM_ID),metadata=unpackMint(nft,nftMintAccount,TOKEN_2022_PROGRAM_ID);
  c.nftCustody=token.owner.equals(owner)&&token.mint.equals(nft)&&token.amount===1n&&token.isInitialized&&!token.isFrozen&&!token.delegate&&!token.closeAuthority&&!token.isNative&&token.delegatedAmount===0n&&getExtensionTypes(token.tlvData).every(t=>t===ExtensionType.ImmutableOwner)&&metadata.supply===1n&&metadata.decimals===0&&!metadata.mintAuthority;
  const quote=getUnClaimLpFee(pool,position);
  const feeA=n(quote.feeTokenA),feeB=n(quote.feeTokenB),cap=n(maxClaimLamports);
  c.quoteFeeOnly=feeA===0n;
  c.observedFeeWithinCap=feeB>0n&&cap>0n&&feeB<=cap;
  r.observedQuoteFeeLamports=feeB.toString();
  r.positionShareNumerator=permanent.toString();r.positionShareDenominator=n(pool.liquidity).toString();
  r.status=Object.values(c).every(Boolean)?'offline-damm-position-check-matches':'damm-position-review-blocked';
 }catch{}
 // ClaimPositionFee has no amount parameter; a balance check is not an on-chain
 // spending cap. Never use this report to grant automated signing.
 return {...r,claimInstructionHasOnChainAmountCap:false,migrationLineageVerified:false,liveAccountOwnersVerified:false};
}
