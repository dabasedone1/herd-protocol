import {Turnkey} from '@turnkey/sdk-server';
import {createECDH,timingSafeEqual} from 'node:crypto';
import {PublicKey} from '@solana/web3.js';
import {assertRehearsalConfig} from './devnet-rehearsal.mjs';

const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const validKey=(v)=>typeof v==='string'&&uuid.test(v);
const sol=(v)=>typeof v==='string'&&new PublicKey(v).toBase58()===v;
const check=(condition)=>{if(!condition)throw new Error('preflight assertion')};
const makeClient=env=>new Turnkey({apiBaseUrl:'https://api.turnkey.com',defaultOrganizationId:env.TURNKEY_ORGANIZATION_ID,apiPublicKey:env.TURNKEY_API_PUBLIC_KEY,apiPrivateKey:env.TURNKEY_API_PRIVATE_KEY}).apiClient();

// Only read-only identity/config/account/policy queries. Never expose credentials,
// SDK errors, policy expressions, signatures, or a transaction-capable client.
export async function turnkeyPreflight({env=process.env,clientFactory=makeClient}={}){
 const result={component:'herd-signer',status:'turnkey-preflight-blocked',stage:'configuration',authenticated:false,nonRootVerified:false,walletVerified:false,policyInventoryRead:false,policyAuthorizationVerified:false,mainnetSigningEnabled:false,transactionsSent:0};
 try {
  assertRehearsalConfig(env);
  check(env.HERD_NETWORK==='devnet');
  check(validKey(env.TURNKEY_ORGANIZATION_ID)&&/^(02|03)[0-9a-f]{64}$/i.test(env.TURNKEY_API_PUBLIC_KEY||'')&&/^[0-9a-f]{64}$/i.test(env.TURNKEY_API_PRIVATE_KEY||''));
  const pair=createECDH('prime256v1'); pair.setPrivateKey(Buffer.from(env.TURNKEY_API_PRIVATE_KEY,'hex'));
  check(timingSafeEqual(pair.getPublicKey(undefined,'compressed'),Buffer.from(env.TURNKEY_API_PUBLIC_KEY,'hex')));
  check(sol(env.HERD_EXECUTION_WALLET)&&sol(env.HERD_TREASURY_WALLET)&&env.HERD_EXECUTION_WALLET!==env.HERD_TREASURY_WALLET);
  const client=clientFactory(env),organizationId=env.TURNKEY_ORGANIZATION_ID;
  const request={organizationId};
  result.stage='identity';
  const identity=await client.getWhoami(request);
  check(identity.organizationId===organizationId&&validKey(identity.userId)&&identity.username==='HERD Automation');
  result.authenticated=true;
  result.stage='root-quorum';
  const {configs}=await client.getOrganizationConfigs(request);
  const quorum=configs?.quorum;
  check(Array.isArray(quorum?.userIds)&&quorum.userIds.length>0&&quorum.userIds.every(validKey)&&Number.isInteger(quorum.threshold)&&quorum.threshold>0&&quorum.threshold<=quorum.userIds.length&&!quorum.userIds.includes(identity.userId));
  result.nonRootVerified=true;
  result.stage='wallet-account';
  const {accounts}=await client.getWalletAccounts(request);
  check(Array.isArray(accounts)&&accounts.filter(a=>a.organizationId===organizationId&&a.address===env.HERD_EXECUTION_WALLET&&a.addressFormat==='ADDRESS_FORMAT_SOLANA'&&a.curve==='CURVE_ED25519').length===1&&!accounts.some(a=>a.address===env.HERD_TREASURY_WALLET));
  result.walletVerified=true;
  result.stage='policy-inventory';
  const {policies}=await client.getPolicies(request);
  check(Array.isArray(policies)&&policies.every(p=>p.effect==='EFFECT_ALLOW'||p.effect==='EFFECT_DENY'));
  result.policyInventoryRead=true;
  result.allowPolicyCount=policies.filter(p=>p.effect==='EFFECT_ALLOW').length;
  result.denyPolicyCount=policies.filter(p=>p.effect==='EFFECT_DENY').length;
  result.stage='policy-review-required';
  result.status='turnkey-read-only-authenticated';
  return result;
 } catch {return result;}
}
