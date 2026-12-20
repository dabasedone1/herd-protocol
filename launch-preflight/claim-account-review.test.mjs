import {test} from 'node:test';
import assert from 'node:assert/strict';
import {Keypair,PublicKey} from '@solana/web3.js';
import {deriveDbcPoolAddress,deriveDbcTokenVaultAddress,deriveDbcPoolAuthority} from '@meteora-ag/dynamic-bonding-curve-sdk';
import {reviewClaimAccounts} from './claim-account-review.mjs';
const legacy=new PublicKey('TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA'),wsol=new PublicKey('So11111111111111111111111111111111111111112'),associated=new PublicKey('ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL');
function fixture(){
 const k=()=>Keypair.generate().publicKey,expected={execution:k(),treasury:k(),mint:k(),config:k()};
 expected.pool=deriveDbcPoolAddress(wsol,expected.mint,expected.config);
 const config={quoteMint:wsol,feeClaimer:expected.execution,creatorTradingFeePercentage:0,quoteTokenFlag:0,poolFees:{baseFee:{cliffFeeNumerator:33000000n,baseFeeMode:0,firstFactor:0,secondFactor:0,thirdFactor:0},dynamicFee:{initialized:0}},collectFeeMode:0,transferFeeBasisPoints:0,tokenType:0,migrationOption:1,migrationFeeOption:6,migratedPoolFeeBps:330,migratedDynamicFee:0,migratedPoolBaseFeeMode:0,migratedCollectFeeMode:0};
 const pool={config:expected.config,baseMint:expected.mint,creator:expected.treasury,isMigrated:0,baseVault:deriveDbcTokenVaultAddress(expected.pool,expected.mint),quoteVault:deriveDbcTokenVaultAddress(expected.pool,wsol),partnerBaseFee:0n,partnerQuoteFee:5000n};
 const ata=m=>PublicKey.findProgramAddressSync([expected.execution.toBuffer(),legacy.toBuffer(),m.toBuffer()],associated)[0];
 const token=(m,o,a)=>{const d=Buffer.alloc(165);m.toBuffer().copy(d,0);o.toBuffer().copy(d,32);d.writeBigUInt64LE(a,64);d[108]=1;if(m.equals(wsol)){d.writeUInt32LE(1,109);d.writeBigUInt64LE(2039280n,113)}return {owner:legacy,executable:false,data:d,lamports:Number(a)+2039280}};
 const quote=ata(wsol).toBase58(),base=ata(expected.mint).toBase58(),accounts={[quote]:token(wsol,expected.execution,0n),[base]:token(expected.mint,expected.execution,0n),[pool.quoteVault.toBase58()]:token(wsol,deriveDbcPoolAuthority(),10000n),[pool.baseVault.toBase58()]:token(expected.mint,deriveDbcPoolAuthority(),20000n)};
 return {config,pool,expected,maxQuoteLamports:'1000',accounts,quote,base};
}
test('canonical accounts accepted but wrapped SOL remains nonspendable',async()=>{const x=fixture(),r=await reviewClaimAccounts(x);assert.equal(r.status,'offline-claim-accounts-match');assert.equal(r.spendableNativeLamports,'0');assert.equal(r.transactionsSent,0)});
test('reject missing, substituted, frozen, delegated, close-authority, unsynchronized or underfunded accounts',async()=>{for(const mutate of [x=>delete x.accounts[x.quote],x=>x.accounts[x.base].owner=x.expected.treasury,x=>x.accounts[x.quote].data[108]=2,x=>x.accounts[x.quote].data.writeUInt32LE(1,72),x=>x.accounts[x.quote].data.writeUInt32LE(1,129),x=>x.accounts[x.quote].lamports++,x=>x.accounts[x.pool.quoteVault.toBase58()].data.writeBigUInt64LE(1n,64),x=>x.expected.treasury.toBuffer().copy(x.accounts[x.quote].data,32)]){const x=fixture();mutate(x);await assert.rejects(reviewClaimAccounts(x))}});
