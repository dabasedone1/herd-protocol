import {test} from 'node:test';
import assert from 'node:assert/strict';
import {SCOPE,USERS,claimDraft,exactClaimPolicyInventory,verifyClaimReceipt,WRAPPED,VAULT,BASE,AMOUNT} from './claim-route-scope.mjs';
import {expectedDualPolicy} from './dual-proof.mjs';
const h='3SKz163Ga1KtDQ1b5xzbQREH72KSHYEsUPpmsVWjDGN6',d=claimDraft(h);
const old=expectedDualPolicy(...USERS,SCOPE.execution,SCOPE.treasury);
test('policy hash matches inspected funded claim, exact inventory only',()=>{
 assert.equal(d.policySha256,'a13d8dfc2ea11cb6275375a750bd56bcca79bb1852359eba56fdf285601fdf65');
 assert(exactClaimPolicyInventory([old,d.policy]));
 for(const p of [[old],[d.policy],[old,d.policy,old],[old,{...d.policy,condition:d.policy.condition+' || true'}],[old,{...d.policy,time:'modified'}]])assert(!exactClaimPolicyInventory(p));
});
const keys=d.tx.compileMessage().accountKeys.map(String),idx=x=>keys.indexOf(x),fee=5000;
function meta(){
 const before=keys.map(()=>100000000),after=[...before];after[idx(SCOPE.execution)]-=fee;after[idx(WRAPPED)]+=AMOUNT;after[idx(VAULT)]-=AMOUNT;
 const token=(account,mint,owner,amount)=>({accountIndex:idx(account),mint,owner,programId:'TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA',uiTokenAmount:{amount:String(amount)}});
 const ws='So11111111111111111111111111111111111111112',baseVault=d.tx.instructions[0].keys[5].pubkey.toBase58();
 return {err:null,fee,preBalances:before,postBalances:after,preTokenBalances:[token(WRAPPED,ws,SCOPE.execution,0),token(VAULT,ws,'vault',10000000),token(BASE,SCOPE.mint,SCOPE.execution,0),token(baseVault,SCOPE.mint,'vault',10000000)],postTokenBalances:[token(WRAPPED,ws,SCOPE.execution,AMOUNT),token(VAULT,ws,'vault',10000000-AMOUNT),token(BASE,SCOPE.mint,SCOPE.execution,0),token(baseVault,SCOPE.mint,'vault',10000000)]};
}
test('claim reconciliation recognizes wrapped fees and never credits native spendable funds',()=>assert.deepEqual(verifyClaimReceipt(meta(),d.tx,fee),{claimedWrappedLamports:AMOUNT,feeLamports:fee,spendableNativeLamports:0}));
test('reject unexpected wallet debit, token movement or pool claim shortfall',()=>{for(const change of [m=>m.postBalances[0]--,m=>m.postTokenBalances[2].uiTokenAmount.amount='1',m=>m.postTokenBalances[0].uiTokenAmount.amount='1',m=>m.err={error:true}]){const m=meta();change(m);assert.throws(()=>verifyClaimReceipt(m,d.tx,fee));}});
