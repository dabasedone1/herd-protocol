import {PublicKey,Connection} from '@solana/web3.js';
import {DynamicBondingCurveClient,DYNAMIC_BONDING_CURVE_PROGRAM_ID,deriveDbcPoolAddress,deriveDbcTokenVaultAddress,deriveDbcPoolAuthority,deriveDbcEventAuthority} from '@meteora-ag/dynamic-bonding-curve-sdk';
import BN from 'bn.js';
import {reviewDbcConfig} from './review.mjs';

const tokenProgram=new PublicKey('TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA');
const ataProgram=new PublicKey('ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL');
const wsol=new PublicKey('So11111111111111111111111111111111111111112');
const pk=v=>new PublicKey(v);
const eq=(a,b)=>pk(a).equals(pk(b));
const check=(condition,message)=>{if(!condition)throw Error(message)};
const u64=v=>{const s=String(v);check(/^(0|[1-9][0-9]*)$/.test(s),'Invalid integer');const x=BigInt(s);check(x<=18446744073709551615n,'Integer exceeds u64');return x};
const ata=(owner,mint)=>PublicKey.findProgramAddressSync([owner.toBuffer(),tokenProgram.toBuffer(),mint.toBuffer()],ataProgram)[0];
const accountsOf=(execution,mint,config,pool)=>({
 poolAuthority:deriveDbcPoolAuthority(),config,pool,tokenAAccount:ata(execution,mint),
 tokenBAccount:ata(execution,wsol),baseVault:deriveDbcTokenVaultAddress(pool,mint),
 quoteVault:deriveDbcTokenVaultAddress(pool,wsol),baseMint:mint,quoteMint:wsol,
 feeClaimer:execution,tokenBaseProgram:tokenProgram,tokenQuoteProgram:tokenProgram,
 eventAuthority:deriveDbcEventAuthority(),program:DYNAMIC_BONDING_CURVE_PROGRAM_ID
});

// Offline preview only. No signing, account creation, unwrap or broadcast.
// Inputs must be independently verified fresh on-chain prior to any future production use.
export async function previewPartnerClaim({config,pool,expected,maxQuoteLamports}){
 const p=pool?.poolState??pool;
 check(reviewDbcConfig({config,pool,expected}).status==='dbc-read-only-configuration-matches','Configuration mismatch');
 check(config.creatorTradingFeePercentage===0&&config.quoteTokenFlag===0,'Expected partner-only legacy SPL claim');
 const execution=pk(expected.execution),mint=pk(expected.mint),configAddress=pk(expected.config),poolAddress=pk(expected.pool);
 check(!execution.equals(PublicKey.default)&&!mint.equals(wsol),'Invalid wallet or mint');
 check(eq(poolAddress,deriveDbcPoolAddress(wsol,mint,configAddress)),'Pool PDA mismatch');
 const accounts=accountsOf(execution,mint,configAddress,poolAddress);
 check(eq(p.baseVault,accounts.baseVault)&&eq(p.quoteVault,accounts.quoteVault),'Vault PDA mismatch');
 check(u64(p.partnerBaseFee)===0n,'Unexpected base fees');
 const observed=u64(p.partnerQuoteFee),limit=u64(maxQuoteLamports);
 check(observed>0n&&limit>0n,'No positive claim amount');
 const amount=observed<limit?observed:limit;
 const client=new DynamicBondingCurveClient(new Connection('https://api.mainnet-beta.solana.com'),'finalized');
 const ix=await client.program.methods.claimTradingFee(new BN(0),new BN(amount.toString())).accountsStrict(accounts).instruction();
 const names=Object.keys(accounts);
 const bytes=Buffer.alloc(24);Buffer.from([8,236,89,49,152,125,177,81]).copy(bytes);bytes.writeBigUInt64LE(amount,16);
 check(ix.programId.equals(DYNAMIC_BONDING_CURVE_PROGRAM_ID)&&ix.keys.length===14&&ix.data.equals(bytes),'Unexpected instruction encoding');
 const writable=new Set(['pool','tokenAAccount','tokenBAccount','baseVault','quoteVault']);
 for(let i=0;i<names.length;i++){const n=names[i],k=ix.keys[i];check(k.pubkey.equals(accounts[n])&&k.isSigner===(n==='feeClaimer')&&k.isWritable===writable.has(n),'Unexpected instruction account or permissions')}
 return {status:'offline-unsigned-claim-preview',mainnetReady:false,transactionsSent:0,recipientAta:accounts.tokenBAccount.toBase58(),
  maxBaseAtomic:'0',maxQuoteLamports:amount.toString(),quoteAsset:'wrapped SOL',spendableNativeLamports:'0',
  requiresLiveAccountsAndSimulation:true,instruction:{programId:ix.programId.toBase58(),dataHex:ix.data.toString('hex'),accounts:ix.keys.map(k=>({address:k.pubkey.toBase58(),signer:k.isSigner,writable:k.isWritable}))}};
}

// Only use for actual finalized native SOL net receipts, never for previews or WSOL.
export function splitNetNativeFee(netLamports){
 const net=u64(netLamports),airdrop=net*120n/264n;
 return {airdropLamports:airdrop.toString(),rewardLamports:(net-airdrop).toString(),totalLamports:net.toString()};
}
