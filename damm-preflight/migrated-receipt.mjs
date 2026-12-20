import {PublicKey} from '@solana/web3.js';
import {CP_AMM_PROGRAM_ID,derivePoolAuthority,deriveTokenVaultAddress,derivePositionAddress,derivePositionNftAccount,CpAmmIdl} from '@meteora-ag/cp-amm-sdk';
import {TOKEN_PROGRAM_ID,NATIVE_MINT,getAssociatedTokenAddressSync} from '@solana/spl-token';
import {reviewMigratedPosition} from './migrated-review.mjs';
import {reconcileScopedReceipts} from '../launch-preflight/receipt-review.mjs';
const p=x=>new PublicKey(x);
const check=(x,m)=>{if(!x)throw Error(m)};
// Descriptor for receipt comparison only, no transaction or signing path.
export function migratedReceiptScope(scope){
 const r=reviewMigratedPosition(scope);
 check(r.status==='offline-damm-position-check-matches','Migrated position review mismatch');
 const e=scope.expected,execution=p(e.execution),mint=p(e.mint),pool=p(e.pool),nft=p(e.nftMint);
 const event=PublicKey.findProgramAddressSync([Buffer.from('__event_authority')],CP_AMM_PROGRAM_ID)[0];
 const addresses=[derivePoolAuthority(),pool,derivePositionAddress(nft),getAssociatedTokenAddressSync(mint,execution),getAssociatedTokenAddressSync(NATIVE_MINT,execution),deriveTokenVaultAddress(mint,pool),deriveTokenVaultAddress(NATIVE_MINT,pool),mint,NATIVE_MINT,derivePositionNftAccount(nft),execution,TOKEN_PROGRAM_ID,TOKEN_PROGRAM_ID,event,CP_AMM_PROGRAM_ID].map(x=>x.toBase58());
 const ix=CpAmmIdl.instructions.find(x=>x.name==='claim_position_fee');
 check(ix?.accounts?.length===15&&ix.args.length===0&&Buffer.from(ix.discriminator).toString('hex')==='b4269a118521a2d3','Unexpected pinned DAMM claim IDL');
 const writable=new Set([2,3,4,5,6]),signer=10;
 for(let i=0;i<15;i++)check(Boolean(ix.accounts[i].writable)===writable.has(i)&&Boolean(ix.accounts[i].signer)===(i===signer),'DAMM claim permissions differ');
 return {instruction:{programId:CP_AMM_PROGRAM_ID.toBase58(),dataHex:Buffer.from(ix.discriminator).toString('hex'),accounts:addresses.map((address,i)=>({address,signer:i===signer,writable:writable.has(i)}))},recipientAta:addresses[4],maxQuoteLamports:r.observedQuoteFeeLamports,claimInstructionHasOnChainAmountCap:false,mainnetReady:false,transactionsSent:0};
}
export function reviewMigratedClaimAndUnwrap({claim,unwrap,scope,maxFeeLamports}){
 const preview=migratedReceiptScope(scope),nft={account:p(scope.expected.nftAccount).toBase58(),mint:p(scope.expected.nftMint).toBase58()};
 return {...reconcileScopedReceipts({claim,unwrap,preview,execution:scope.expected.execution,maxFeeLamports,nft}),migrationLineageVerified:false,scopeEntitlementVerified:false};
}
