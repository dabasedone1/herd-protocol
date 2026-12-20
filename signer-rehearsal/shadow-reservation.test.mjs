import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {evidence} from './scoped-intent-evidence.mjs';
import {draftScopedIntent} from './scoped-intent.mjs';
import {reserveShadowIntent} from './shadow-reservation.mjs';
function fixture(t){const dir=mkdtempSync(join(tmpdir(),'herd-shadow-'));t.after(()=>rmSync(dir,{recursive:true,force:true}));const now=900000*1000;return {path:join(dir,'shadow.sqlite'),scope:evidence.common.scope,now,boundary:now,approvalUsers:evidence.common.approvalUsers,transactionsEnabled:false,limits:{maxNativePerIntent:'300000000',maxNativePerRound:'350000000',maxNativePerDay:'500000000',maxTokenPerIntent:'10000000',maxTokenPerDay:'20000000',maxFee:'10000'}}}
function input(f,route,over={}){const e=evidence.fixtures[route],x={...f,route,params:e.params,blockhash:e.blockhash,quotedFeeLamports:'5000',...over};const d=draftScopedIntent({...x,maxFeeLamports:x.limits.maxFee,maxDebitLamports:x.limits.maxNativePerIntent,maxTokenDebitAtomic:x.limits.maxTokenPerIntent});return {...x,unsignedTransactionHex:d.unsignedTransactionHex}}
test('all seven funded wire fixtures can be shadow reserved, not authorized',t=>{const f=fixture(t);for(const route of Object.keys(evidence.fixtures)){const x=reserveShadowIntent(input(f,route));assert.equal(x.status,'shadow-intent-reserved');assert.equal(x.signingAuthorized,false);assert.equal(x.transactionsSent,0)}});
test('duplicate message and obligation blocked across restart',t=>{const f=fixture(t),x=input(f,'reward');reserveShadowIntent(x);assert.throws(()=>reserveShadowIntent(x),/Duplicate/);assert.throws(()=>reserveShadowIntent(input(f,'reward',{blockhash:evidence.fixtures.unwrap.blockhash})),/Duplicate/)});
test('airdrop recipient cannot be reserved again in later round',t=>{const f=fixture(t);reserveShadowIntent(input(f,'airdrop'));assert.throws(()=>reserveShadowIntent(input(f,'airdrop',{now:f.now+900000,boundary:f.boundary+900000,blockhash:evidence.fixtures.unwrap.blockhash})),/Recipient already/)});
test('aggregate cap rejects otherwise valid route',t=>{const f=fixture(t);f.limits={...f.limits,maxNativePerIntent:'22000000',maxNativePerRound:'22000000',maxNativePerDay:'25000000'};reserveShadowIntent(input(f,'damm-buyback'));assert.throws(()=>reserveShadowIntent(input(f,'reward')),/aggregate limit/)});
test('changed cap and unresolved prior day fail closed',t=>{const f=fixture(t);reserveShadowIntent(input(f,'reward'));assert.throws(()=>reserveShadowIntent(input(f,'airdrop',{limits:{...f.limits,maxNativePerDay:'600000000'}})),/limits changed/);const now=f.now+86400000;assert.throws(()=>reserveShadowIntent(input(f,'airdrop',{now,boundary:now})),/Prior-day unknown/)});
test('mainnet rejected and altered bytes rejected',t=>{const f=fixture(t),x=input(f,'unwrap');assert.throws(()=>reserveShadowIntent({...x,scope:{...x.scope,network:'mainnet-beta'}}),/devnet/);assert.throws(()=>reserveShadowIntent({...x,unsignedTransactionHex:x.unsignedTransactionHex.slice(0,-2)+'ff'}))});
