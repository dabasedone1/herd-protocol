// Historical fixed HERDTEST receipt identity reviewed from the deployed analytics
// classifier. This is observation-only, not custody authentication or funding.
import {TESTNET} from '../analytics.mjs';
export const FIXED_CUSTODY_SIGNATURE='2F9Mae89dbUpRv95T3s7UMNXPcfmn5WhZTnKuRfpizj9ypxMfkBMT6vBJ1UHvhEfevv2JkSkrJsURj57mSG1ruwy';
const SOURCE='FdAch9AJ35ZkJ1EWRJxiwT5rJ6BpXSV6gp1HFLMeCneQ',SYSTEM='11111111111111111111111111111111';
const check=(ok,m)=>{if(!ok)throw Error(m)};
const nat=x=>Number.isSafeInteger(x)&&x>=0;
const exact=x=>{
 check(nat(x)||typeof x==='string'&&/^(0|[1-9][0-9]{0,19})$/.test(x),'Invalid native chain amount');
 const n=BigInt(x);check(n<2n**64n,'Native chain amount overflow');return n;
};
const scopeOk=s=>s?.network==='devnet'&&s.mode==='read-only'&&s.mint===TESTNET.mint&&s.treasury===TESTNET.treasury;
const soleTreasuryIndex=xs=>Array.isArray(xs)&&xs.length===1&&xs[0]===TESTNET.treasury;
const empty=xs=>Array.isArray(xs)&&xs.length===0;

export function inspectFixedCustodyProof(receipt,scope){
 check(scopeOk(scope)&&receipt?.signature===FIXED_CUSTODY_SIGNATURE&&receipt.status==='unclassified'&&soleTreasuryIndex(receipt.addresses),'Unreviewed custody receipt or index scope');
 const t=receipt.tx,m=t?.meta,msg=t?.transaction?.message,k=msg?.accountKeys,i=msg?.instructions;
 check(nat(receipt.slot)&&receipt.slot===t?.slot&&nat(t.blockTime)&&nat(t.blockTime*1000)&&receipt.time===t.blockTime*1000&&nat(receipt.order)&&t.transaction.signatures?.length===1&&t.transaction.signatures[0]===receipt.signature&&m?.err===null,'Invalid finalized custody receipt');
 const expected=[[SOURCE,true,true],[TESTNET.treasury,false,true],[SYSTEM,false,false]];
 check(k?.length===3&&expected.every(([pubkey,signer,writable],n)=>k[n]?.pubkey===pubkey&&k[n].signer===signer&&k[n].writable===writable),'Changed custody receipt account flags');
 const ix=i?.[0],info=ix?.parsed?.info;
 check(i?.length===1&&ix.programId===SYSTEM&&ix.parsed?.type==='transfer'&&info?.source===SOURCE&&info.destination===TESTNET.treasury&&exact(info.lamports)===1000n&&exact(m.fee)===5000n,'Changed custody transfer or fee');
 check((m.innerInstructions===null||empty(m.innerInstructions))&&empty(m.preTokenBalances)&&empty(m.postTokenBalances)&&m.preBalances?.length===3&&m.postBalances?.length===3,'Unexpected custody token or inner instruction evidence');
 if(m.loadedAddresses!==undefined)check(empty(m.loadedAddresses?.writable)&&empty(m.loadedAddresses?.readonly),'Unexpected loaded custody accounts');
 const a=m.preBalances.map(exact),b=m.postBalances.map(exact);
 check(a[0]-b[0]===6000n&&b[1]-a[1]===1000n&&a[2]===b[2],'Custody native balance mismatch');
 return {kind:'fixed-external-custody-proof',signature:receipt.signature,slot:receipt.slot,time:receipt.time,treasury:TESTNET.treasury,externalSource:SOURCE,observedExternalCreditLamports:'1000',transactionFeeLamports:'5000',treasuryFeeLamports:'0',spendableLamports:'0',spendableTokenAmount:'0',rawReceiptSourceAuthenticated:false,transactionsSent:0};
}

// Durable record replay independently checks the exact id, membership, scope,
// external source and accounting; the raw receipt is still required at ingest.
export function checkFixedCustodyObservation(o,scope,dt,di){
 check(scopeOk(scope)&&o.kind==='fixed-external-custody-proof'&&o.signature===FIXED_CUSTODY_SIGNATURE&&o.treasury===TESTNET.treasury&&o.externalSource===SOURCE&&soleTreasuryIndex(o.receiptAddresses)&&o.observedExternalCreditLamports==='1000'&&o.transactionFeeLamports==='5000'&&o.treasuryFeeLamports==='0'&&o.rawReceiptSourceAuthenticated===false&&o.spendableLamports==='0'&&o.spendableTokenAmount==='0'&&dt===1000n&&di===0n,'Fixed custody observation accounting mismatch');
}
