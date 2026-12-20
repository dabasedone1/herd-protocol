import {test} from 'node:test';
import assert from 'node:assert/strict';
import {buybackDraft,verifyBuybackReceipt,exactBuybackPolicyInventory,SCOPE,USERS,INPUT,MINIMUM,DELIVERY_RESERVE} from './buyback-route-scope.mjs';
import {claimDraft,BASE,WRAPPED,VAULT} from './claim-route-scope.mjs';
import {unwrapDraft} from './unwrap-route-scope.mjs';
import {expectedDualPolicy} from './dual-proof.mjs';
const h='3SKz163Ga1KtDQ1b5xzbQREH72KSHYEsUPpmsVWjDGN6',d=buybackDraft(h),fee=5000,old=expectedDualPolicy(...USERS,SCOPE.execution,SCOPE.treasury);
const keys=d.tx.compileMessage().accountKeys.map(String),idx=x=>keys.indexOf(x),AUTH=d.tx.instructions[3].keys[0].pubkey.toBase58(),baseVault=d.tx.instructions[3].keys[5].pubkey.toBase58();
test('exact approved buyback policy and inventory',()=>{assert.equal(d.policySha256,'853f5adc6bb0ccead29c998b760595576732a7a3a3172866ffa7ced3d227b0ba');const p=[old,claimDraft(h).policy,unwrapDraft(h).policy,d.policy];assert(exactBuybackPolicyInventory(p));assert(!exactBuybackPolicyInventory(p.slice(1)));assert(!exactBuybackPolicyInventory([...p,old]));assert(!exactBuybackPolicyInventory([...p.slice(0,3),{...d.policy,condition:'true'}]));});
function meta(){
 const before=keys.map(()=>100000000);before[idx(WRAPPED)]=0;const after=[...before];after[0]-=INPUT+fee;after[idx(VAULT)]+=INPUT;
 const token=(k,mint,owner,amount,decimals)=>({accountIndex:idx(k),mint,owner,programId:'TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA',uiTokenAmount:{amount:String(amount),decimals}});
 const ws='So11111111111111111111111111111111111111112',out=BigInt(MINIMUM),inventory=10000000000000n;
 return {err:null,fee,preBalances:before,postBalances:after,preTokenBalances:[token(BASE,SCOPE.mint,SCOPE.execution,0,6),token(baseVault,SCOPE.mint,AUTH,inventory,6),token(VAULT,ws,AUTH,10000000,9)],postTokenBalances:[token(BASE,SCOPE.mint,SCOPE.execution,out,6),token(baseVault,SCOPE.mint,AUTH,inventory-out,6),token(VAULT,ws,AUTH,10000000+INPUT,9)]}
}
test('exact output and fee debit preserve delivery and reward allocations',()=>{const v=verifyBuybackReceipt(meta(),d.tx,fee);assert.equal(v.boughtTokenAtomic,MINIMUM);assert.equal(v.deliveryReserveLamports,DELIVERY_RESERVE);assert.equal(v.airdropRemainingLamports,779475);assert.equal(v.uncommittedAfterDeliveryReserveLamports,20000);assert.equal(v.rewardAllocationProtectedLamports,3600000);});
test('reject slippage, unexpected debit, rent residue or vault mismatch',()=>{for(const f of [m=>m.postBalances[0]--,m=>m.postBalances[idx(WRAPPED)]=1,m=>m.postTokenBalances[0].uiTokenAmount.amount='1',m=>m.postTokenBalances[2].uiTokenAmount.amount='1']){const m=meta();f(m);assert.throws(()=>verifyBuybackReceipt(m,d.tx,fee));}});
