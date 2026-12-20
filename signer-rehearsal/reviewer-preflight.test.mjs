import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createECDH} from 'node:crypto';
import {Keypair} from '@solana/web3.js';
import {expectedTestPolicy} from './turnkey-policy-proof.mjs';
import {reviewerPreflight} from './reviewer-preflight.mjs';
const org='11111111-1111-4111-8111-111111111111',reviewer='22222222-2222-4222-8222-222222222222',root='33333333-3333-4333-8333-333333333333',automation='44444444-4444-4444-8444-444444444444';
function fixture(){
 const k=createECDH('prime256v1');k.generateKeys();
 const env={HERD_NETWORK:'devnet',HERD_ENABLE_TRANSACTIONS:'false',HERD_REVIEWER_ENABLE_APPROVALS:'false',TURNKEY_ORGANIZATION_ID:org,HERD_AUTOMATION_USER_ID:automation,HERD_REVIEWER_USER_ID:reviewer,HERD_REVIEWER_API_PUBLIC_KEY:k.getPublicKey('hex','compressed'),HERD_REVIEWER_API_PRIVATE_KEY:k.getPrivateKey('hex').padStart(64,'0'),HERD_EXECUTION_WALLET:Keypair.generate().publicKey.toBase58(),HERD_TREASURY_WALLET:Keypair.generate().publicKey.toBase58()};
 const c={getWhoami:async()=>({organizationId:org,userId:reviewer,username:'HERD Reviewer'}),getOrganizationConfigs:async()=>({configs:{quorum:{threshold:1,userIds:[root]}}}),getWalletAccounts:async()=>({accounts:[{organizationId:org,address:env.HERD_EXECUTION_WALLET,addressFormat:'ADDRESS_FORMAT_SOLANA',curve:'CURVE_ED25519'}]}),getPolicies:async()=>({policies:[expectedTestPolicy(automation,env.HERD_EXECUTION_WALLET,env.HERD_TREASURY_WALLET)]})};
 let calls=0;return {env,c,called:()=>calls,run:()=>reviewerPreflight({env,clientFactory:()=>{calls++;return c}})};
}
test('independent read-only identity and exact policy',async()=>{const f=fixture(),r=await f.run();assert.equal(r.status,'reviewer-read-only-verified');assert.equal(r.approvalEnabled,false);assert.equal(r.mainnetSigningEnabled,false);assert.equal(r.transactionsSent,0)});
for(const [key,value] of [['HERD_NETWORK','mainnet'],['HERD_ENABLE_TRANSACTIONS','true'],['HERD_REVIEWER_ENABLE_APPROVALS','true'],['TURNKEY_API_PRIVATE_KEY','copied'],['HERD_REVIEWER_USER_ID',automation]])test('rejects '+key+' before API',async()=>{const f=fixture();f.env[key]=value;assert.equal((await f.run()).stage,'configuration');assert.equal(f.called(),0)});
test('rejects key mismatch',async()=>{const f=fixture();f.env.HERD_REVIEWER_API_PUBLIC_KEY=fixture().env.HERD_REVIEWER_API_PUBLIC_KEY;assert.equal((await f.run()).stage,'configuration');assert.equal(f.called(),0)});
test('rejects shared identity',async()=>{const f=fixture();f.c.getWhoami=async()=>({organizationId:org,userId:automation,username:'HERD Reviewer'});assert.equal((await f.run()).stage,'identity')});
for(const id of [reviewer,automation])test('rejects root membership '+id,async()=>{const f=fixture();f.c.getOrganizationConfigs=async()=>({configs:{quorum:{threshold:1,userIds:[id]}}});assert.equal((await f.run()).stage,'root-quorum')});
test('rejects treasury within signer organization',async()=>{const f=fixture();f.c.getWalletAccounts=async()=>({accounts:[{organizationId:org,address:f.env.HERD_TREASURY_WALLET}]});assert.equal((await f.run()).stage,'wallet-account')});
test('rejects additional allowance',async()=>{const f=fixture(),original=f.c.getPolicies;f.c.getPolicies=async()=>({policies:[...(await original()).policies,{effect:'EFFECT_ALLOW',condition:'true'}]});assert.equal((await f.run()).stage,'policy-inventory')});
test('redacts credential in error',async()=>{const f=fixture();f.c.getWhoami=async()=>{throw Error(f.env.HERD_REVIEWER_API_PRIVATE_KEY)};assert.ok(!JSON.stringify(await f.run()).includes(f.env.HERD_REVIEWER_API_PRIVATE_KEY))});
