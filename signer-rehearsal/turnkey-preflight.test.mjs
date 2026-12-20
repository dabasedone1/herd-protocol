import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createECDH} from 'node:crypto';
import {Keypair} from '@solana/web3.js';
import {turnkeyPreflight} from './turnkey-preflight.mjs';
const org='11111111-1111-4111-8111-111111111111',user='22222222-2222-4222-8222-222222222222',root='33333333-3333-4333-8333-333333333333';
function fixture(){
 const k=createECDH('prime256v1');k.generateKeys();
 const env={HERD_NETWORK:'devnet',HERD_SIGNER_MODE:'devnet-ephemeral-rehearsal',HERD_ENABLE_TRANSACTIONS:'false',TURNKEY_ORGANIZATION_ID:org,TURNKEY_API_PUBLIC_KEY:k.getPublicKey('hex','compressed'),TURNKEY_API_PRIVATE_KEY:k.getPrivateKey('hex').padStart(64,'0'),HERD_EXECUTION_WALLET:Keypair.generate().publicKey.toBase58(),HERD_TREASURY_WALLET:Keypair.generate().publicKey.toBase58()};
 const client={getWhoami:async()=>({organizationId:org,userId:user,username:'HERD Automation'}),getOrganizationConfigs:async()=>({configs:{quorum:{threshold:1,userIds:[root]}}}),getWalletAccounts:async()=>({accounts:[{organizationId:org,address:env.HERD_EXECUTION_WALLET,addressFormat:'ADDRESS_FORMAT_SOLANA',curve:'CURVE_ED25519'}]}),getPolicies:async()=>({policies:[]})};
 return {env,client,run:()=>turnkeyPreflight({env,clientFactory:()=>client})};
}
test('identity, nonroot, wallet and policy metadata only; never enables signing',async()=>{const f=fixture(),r=await f.run();assert.equal(r.status,'turnkey-read-only-authenticated');assert.equal(r.walletVerified,true);assert.equal(r.policyAuthorizationVerified,false);assert.equal(r.transactionsSent,0);assert.equal(r.mainnetSigningEnabled,false)});
test('rejects enabled execution before API access',async()=>{const f=fixture();f.env.HERD_ENABLE_TRANSACTIONS='true';assert.equal((await f.run()).stage,'configuration')});
test('rejects mismatched credential before API access',async()=>{const f=fixture();f.env.TURNKEY_API_PUBLIC_KEY=fixture().env.TURNKEY_API_PUBLIC_KEY;assert.equal((await f.run()).stage,'configuration')});
test('rejects root service user',async()=>{const f=fixture();f.client.getOrganizationConfigs=async()=>({configs:{quorum:{threshold:1,userIds:[user]}}});const r=await f.run();assert.equal(r.stage,'root-quorum');assert.equal(r.nonRootVerified,false)});
test('rejects missing wallet',async()=>{const f=fixture();f.client.getWalletAccounts=async()=>({accounts:[]});assert.equal((await f.run()).stage,'wallet-account')});
test('redacts error response even if containing sensitive data',async()=>{const f=fixture();f.client.getWhoami=async()=>{throw Error(f.env.TURNKEY_API_PRIVATE_KEY)};const r=await f.run();assert.equal(r.stage,'identity');assert.ok(!JSON.stringify(r).includes(f.env.TURNKEY_API_PRIVATE_KEY))});
