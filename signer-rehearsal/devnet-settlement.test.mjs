import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {Keypair,Transaction} from '@solana/web3.js';
import {settleDevnet} from './devnet-settlement.mjs';
import {expectedTestPolicy} from './turnkey-policy-proof.mjs';
import bs58 from 'bs58';
function fixture(t){
 const dir=mkdtempSync(join(tmpdir(),'herd-settlement-'));t.after(()=>rmSync(dir,{recursive:true,force:true}));
 const payer=Keypair.generate(),sender=payer.publicKey.toBase58(),recipient=Keypair.generate().publicKey.toBase58(),user='11111111-1111-4111-8111-111111111111',org='22222222-2222-4222-8222-222222222222',hash=Keypair.generate().publicKey.toBase58();
 const env={HERD_NETWORK:'devnet',HERD_ENABLE_TRANSACTIONS:'false',HERD_SIGNER_MODE:'devnet-ephemeral-rehearsal',HERD_TURNKEY_POLICY_PROOF:'false',HERD_DEVNET_SETTLEMENT:'true',HERD_TURNKEY_USER_ID:user,TURNKEY_ORGANIZATION_ID:org,HERD_EXECUTION_WALLET:sender,HERD_TREASURY_WALLET:recipient,RAILWAY_VOLUME_MOUNT_PATH:dir,RAILWAY_VOLUME_ID:'test-volume'};
 const preflight={status:'turnkey-read-only-authenticated',authenticated:true,nonRootVerified:true,walletVerified:true,policyInventoryRead:true};
 const trace=[];let sig,signs=0;
 const client={getWhoami:async()=>({organizationId:org,userId:user}),getPolicies:async()=>({policies:[expectedTestPolicy(user,sender,recipient)]}),signTransaction:async req=>{signs++;const tx=Transaction.from(Buffer.from(req.unsignedTransaction,'hex'));tx.sign(payer);sig=bs58.encode(tx.signature);return {activity:{status:'ACTIVITY_STATUS_COMPLETED'},signedTransaction:tx.serialize().toString('hex')}}};
 const responses={getGenesisHash:'EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG',getBalance:{value:1e9},getMinimumBalanceForRentExemption:890880,getLatestBlockhash:{context:{slot:1},value:{blockhash:hash}},getFeeForMessage:{context:{slot:1},value:5000},simulateTransaction:{value:{err:null}},isBlockhashValid:{value:true},getSignatureStatuses:{value:[{confirmationStatus:'finalized',err:null}]}};
 const call=async(method,params)=>{trace.push(method);if(method==='sendTransaction'){const tx=Transaction.from(Buffer.from(params[0],'base64'));assert.equal(tx.verifySignatures(),true);return sig}if(method==='getTransaction')return {transaction:{signatures:[sig],message:{accountKeys:[sender,recipient,'11111111111111111111111111111111']}},meta:{err:null,fee:5000,preBalances:[1e9,0,0],postBalances:[1e9-6000,1000,0]}};return responses[method]};
 const config={env,preflight,clientFactory:()=>client,call,pause:async()=>{},volumePath:dir};
 return {env,responses,client,trace,signs:()=>signs,config,run:()=>settleDevnet(config)};
}
test('finalized exact payout and restart reconciliation without second broadcast',async t=>{const x=fixture(t),r=await x.run();assert.equal(r.status,'devnet-settlement-finalized');assert.equal(r.transactionsSent,1);assert.equal(r.payoutLamports,1000);assert.equal(r.feeLamports,5000);const second=await x.run();assert.equal(second.status,'devnet-settlement-finalized');assert.equal(second.duplicatePrevented,true);assert.equal(x.signs(),1);assert.equal(x.trace.filter(m=>m==='sendTransaction').length,1)});
test('mainnet genesis rejected before any signature',async t=>{const x=fixture(t);x.responses.getGenesisHash='mainnet';assert.equal((await x.run()).stage,'devnet-genesis');assert.equal(x.signs(),0)});
test('missing volume and insufficient balance reject',async t=>{const x=fixture(t);x.env.RAILWAY_VOLUME_ID='';assert.equal((await x.run()).stage,'configuration');x.env.RAILWAY_VOLUME_ID='test';x.responses.getBalance={value:100};assert.equal((await x.run()).stage,'funding');assert.equal(x.signs(),0)});
test('ambiguous broadcast never retried',async t=>{const x=fixture(t),original=x.config.call;x.config.call=async(m,p)=>{if(m==='sendTransaction'){await original(m,p);throw Error('timeout')}return original(m,p)};const first=await x.run();assert.equal(first.broadcastAttempted,true);assert.equal(first.finalized,false);const second=await x.run();assert.equal(second.duplicatePrevented,true);assert.equal(x.signs(),1);assert.equal(x.trace.filter(m=>m==='sendTransaction').length,1)});
test('simulation failure is never broadcast or re-signed',async t=>{const x=fixture(t);x.responses.simulateTransaction={value:{err:'failure'}};assert.equal((await x.run()).stage,'simulation');assert.equal((await x.run()).status,'devnet-settlement-reserved-no-retry');assert.equal(x.signs(),1);assert.ok(!x.trace.includes('sendTransaction'))});
