// Strict historical fee-claim audit of the original test campaign only.
import {inspectSelfPaidClaim} from './self-paid-claim.mjs';
import {inspectFixedBundle} from './fixed-receipt-reconcile.mjs';
import {TESTNET,TEST_RECEIPTS,classifyTestReceipt} from '../analytics.mjs';
const TOKEN='TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA';
const base={network:'devnet',mode:'read-only',mint:TESTNET.mint,quoteMint:TESTNET.quote,baseTokenProgram:TOKEN,quoteTokenProgram:TOKEN,treasury:TESTNET.treasury,payer:TESTNET.treasury,claimer:TESTNET.treasury,baseReceiver:'544aigGfkYjeFqhdYY83bwfUNuTGjwxKCwQXFDtDYcw4',receiver:'4jmzvbtJWEricqjzeW1M7vD7zT85dN6PavFjfmtkw3LJ'};
const dbc={...base,route:'dbc',program:'dbcij3LWUppWqq96dh6gJWwBifmcGfLSB5D4DuSMaqN',pool:TESTNET.dbc,config:'4AaEZSrNYzWtWXpBtTXTyzmHfxTBWq7zNqSkES8PidwW',baseVault:'FCgF2Jx8bXoL4LRxYqWXCAjAVPGpYvFL45HxxbC1e5vB',quoteVault:'DpwDPPqTJr5gM5C5g8wkfpiArDWdSGE2bRbtnxgHTMG',eventAuthority:'8Ks12pbrD6PXxfty1hVQiE9sc289zgU1zHkvXhrSdriF'};
const damm={...base,route:'damm',program:'cpamdpZCGKUy5JxQXB4dcpGPiikHawvSWAd6mEn1sGG',pool:TESTNET.damm,baseVault:'2oLiX9hva18JABmQjeHg9nisHpS3yfDgN22D2224Bfvv',quoteVault:'3MZxEK4uMivhMRzPaxa4wYto91Sqh6wVQpgn3H2UF9uy',eventAuthority:'3rmHSu74h1ZcmAisVcWerTCiRDQbUrBKmcwptYGjHfet',position:'8JuqVvPXH6JiqTioRpTak7jcZ9erDJPxLXg4ykKNAXw9',positionNft:'Bdi1LfBfS86tuC1oCUDcECpKQv8MbGQcC1t2No1jMAst',positionNftMint:'BsYctrWzEhiL75f2mEuzM2hEtDb4eXL2a654cf1cM8au'};
// Public pinned devnet scope; a fresh copy prevents mutation of the historical audit.
export const fixedSelfPaidClaimScopes=()=>structuredClone([dbc,damm]);
const check=(ok,m)=>{if(!ok)throw Error(m)};
const sum=(rows,k)=>rows.reduce((total,r)=>total+BigInt(r[k]),0n).toString();
export function auditFixedSelfPaidClaims(bundle){
 const {txs,digest}=inspectFixedBundle(bundle);
 check(digest==='dcf6bc94b32a11a83b8612d06711feed1813f08446f181db20c6f76d129fed41','Unexpected fixed export digest');
 const rows=TEST_RECEIPTS.filter(([label])=>label==='claim').map(([,signature],i)=>{
  const tx=txs.get(signature),scope=i===1?damm:dbc;
  const row=inspectSelfPaidClaim({signature,tx,slot:tx.slot,status:'unclassified'},scope);
  check(row.observedFeeLamports===classifyTestReceipt('claim',signature,tx).claimed,'Claim discrepancy with fixed analytics');
  return row;
 });
 check(rows.length===3&&new Set(rows.map(r=>r.signature)).size===3&&rows.every((r,i)=>!i||r.slot>rows[i-1].slot),'Fixed claim manifest mismatch');
 return {network:'devnet',status:'operator-export-consistency-only',digest,receiptCount:rows.length,dbcClaims:2,dammClaims:1,grossClaimedLamports:sum(rows,'observedFeeLamports'),claimTransactionFeeLamports:sum(rows,'transactionFeeLamports'),netTreasuryIncreaseLamports:sum(rows,'observedNetTreasuryIncreaseLamports'),spendableLamports:'0',completeHistoryVerified:false,rawReceiptSourceAuthenticated:false,programEntitlementVerified:false,transactionsSent:0,observations:rows};
}
