import test from 'node:test';
import assert from 'node:assert/strict';
import {Transaction,Keypair,SystemProgram} from '@solana/web3.js';
import {draftScopedIntent,compareScopedUnsignedTransaction} from './scoped-intent.mjs';
// Public finalized devnet message bytes only: no signatures, private keys or API credentials.
import {evidence,runScopedIntentReadiness} from './scoped-intent-evidence.mjs';
const {common,fixtures}=evidence;
const draft=(route,extra={})=>draftScopedIntent({...common,route,params:fixtures[route].params,blockhash:fixtures[route].blockhash,...extra});
for(const [route,fixture] of Object.entries(fixtures)){
 test('funded devnet '+route+' exact unsigned message match',()=>{
  const d=draft(route),t=Transaction.from(Buffer.from(d.unsignedTransactionHex,'hex'));
  assert.equal(t.serializeMessage().toString('hex'),fixture.messageHex);
  assert.equal(compareScopedUnsignedTransaction(d,d.unsignedTransactionHex).status,'exact-unsigned-match');
  assert.equal(d.signingAuthorized,false);assert.equal(d.mainnetReady,false);assert.equal(d.transactionsSent,0);
  assert.match(d.policy.condition,/solana.tx.version == 'LEGACY'/);
  assert.match(d.policy.consensus,/ && /);
 });
}
test('reject mutation of wire amount, destination, privilege or blockhash',()=>{
 const route='reward',d=draft(route),m=t=>t.serialize({requireAllSignatures:false,verifySignatures:false}).toString('hex');
 const a=Transaction.from(Buffer.from(d.unsignedTransactionHex,'hex'));a.instructions[0].data.writeBigUInt64LE(3600001n,4);assert.throws(()=>compareScopedUnsignedTransaction(d,m(a)));
 const b=Transaction.from(Buffer.from(d.unsignedTransactionHex,'hex'));b.instructions[0].keys[1].pubkey=Keypair.generate().publicKey;assert.throws(()=>compareScopedUnsignedTransaction(d,m(b)));
 const c=Transaction.from(Buffer.from(d.unsignedTransactionHex,'hex'));c.instructions[0].keys[1].isSigner=true;assert.throws(()=>compareScopedUnsignedTransaction(d,m(c)));
 const h=Transaction.from(Buffer.from(d.unsignedTransactionHex,'hex'));h.recentBlockhash=Keypair.generate().publicKey.toBase58();assert.throws(()=>compareScopedUnsignedTransaction(d,m(h)));
});
test('reject unrelated pool, excluded recipient, duplicate, extra params and spending overflow',()=>{
 assert.throws(()=>draft('dbc-claim',{scope:{...common.scope,dbcPool:common.scope.execution}}));
 assert.throws(()=>draft('damm-claim',{scope:{...common.scope,dammPool:common.scope.dbcPool}}));
 assert.throws(()=>draft('reward',{params:{recipients:[{wallet:common.scope.treasury,lamports:'1000'}]}}));
 assert.throws(()=>draft('reward',{params:{recipients:[fixtures.reward.params.recipients[0],fixtures.reward.params.recipients[0]]}}));
 assert.throws(()=>draft('unwrap',{params:{destination:common.scope.treasury}}));
 assert.throws(()=>draft('reward',{maxDebitLamports:'3604999'}));assert.throws(()=>draft('airdrop',{maxTokenDebitAtomic:'9999999'}));
 assert.throws(()=>draft('dbc-buyback',{maxDebitLamports:'1000000'}));
 assert.throws(()=>draft('damm-claim',{params:{maxQuoteLamports:'1000'}})); // DAMM has no amount cap.
});
test('reject activation, one approver or same approver',()=>{
 assert.throws(()=>draft('reward',{transactionsEnabled:true}));assert.throws(()=>draft('reward',{approvalUsers:[common.approvalUsers[0]]}));
 assert.throws(()=>draft('reward',{approvalUsers:[common.approvalUsers[0],common.approvalUsers[0]]}));
});

test('boot-time evidence check remains non-signing',()=>{const r=runScopedIntentReadiness();assert.equal(r.verifiedRoutes,7);assert.equal(r.status,'scoped-intent-evidence-verified');assert.equal(r.mainnetSigningEnabled,false)});
