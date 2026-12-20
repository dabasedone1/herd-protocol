import {test} from 'node:test';
import assert from 'node:assert/strict';
import {unwrapDraft,verifyUnwrapReceipt,exactUnwrapPolicyInventory,SCOPE,USERS,RENT} from './unwrap-route-scope.mjs';
import {claimDraft,AMOUNT} from './claim-route-scope.mjs';
import {expectedDualPolicy} from './dual-proof.mjs';
const hash='3SKz163Ga1KtDQ1b5xzbQREH72KSHYEsUPpmsVWjDGN6',d=unwrapDraft(hash),fee=5000;
const old=expectedDualPolicy(...USERS,SCOPE.execution,SCOPE.treasury),claim=claimDraft(hash).policy;
test('exact unwrap policy matches reviewed rule and full inventory',()=>{
 assert.equal(d.policySha256,'2037e017f9f13f923f85a2d0957bdc9ef65df290454c2c1a3cbad8111d845e5d');
 assert(exactUnwrapPolicyInventory([old,claim,d.policy]));
 for(const policies of [[old,claim],[old,claim,d.policy,d.policy],[old,claim,{...d.policy,condition:d.policy.condition+' || true'}]])assert(!exactUnwrapPolicyInventory(policies));
});
function meta(){return {err:null,fee,preBalances:[100000000,AMOUNT+RENT,2000000],postBalances:[100000000+AMOUNT+RENT-fee,0,2000000],innerInstructions:[],preTokenBalances:[{accountIndex:1,owner:SCOPE.execution,mint:'So11111111111111111111111111111111111111112',programId:'TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA',uiTokenAmount:{amount:String(AMOUNT),decimals:9}}],postTokenBalances:[]}}
test('claim revenue excludes rent; fees separately tracked',()=>{const r=verifyUnwrapReceipt(meta(),d.tx,fee);assert.equal(r.unwrappedNativeLamports,AMOUNT);assert.equal(r.excludedRentLamports,RENT);assert.equal(r.airdropAllocationLamports+r.rewardAllocationLamports,AMOUNT);assert.equal(r.productionSpendableLamports,0);assert.equal(r.claimAndUnwrapFeesLamports,10000)});
test('reject wrong rent, token amount, destination debit or extra CPI',()=>{for(const fn of [m=>m.preBalances[1]++,m=>m.postBalances[0]++,m=>m.preTokenBalances[0].uiTokenAmount.amount='0',m=>m.innerInstructions.push({index:0}),m=>m.postBalances[1]++]){const m=meta();fn(m);assert.throws(()=>verifyUnwrapReceipt(m,d.tx,fee));}});
