import {Turnkey} from '@turnkey/sdk-server';
import {createECDH,timingSafeEqual} from 'node:crypto';
import {PublicKey} from '@solana/web3.js';
import {expectedTestPolicy} from './turnkey-policy-proof.mjs';

const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const isUuid=v=>typeof v==='string'&&uuid.test(v);
const sol=v=>typeof v==='string'&&new PublicKey(v).toBase58()===v;
const check=x=>{if(!x)throw Error('reviewer assertion')};
const makeClient=env=>new Turnkey({apiBaseUrl:'https://api.turnkey.com',defaultOrganizationId:env.TURNKEY_ORGANIZATION_ID,apiPublicKey:env.HERD_REVIEWER_API_PUBLIC_KEY,apiPrivateKey:env.HERD_REVIEWER_API_PRIVATE_KEY}).apiClient();

// Separate credential and read-only verification. No signing, approval,
// policy mutation, or transaction broadcasting endpoint.
export async function reviewerPreflight({env=process.env,clientFactory=makeClient}={}){
 const r={component:'herd-reviewer',status:'reviewer-preflight-blocked',stage:'configuration',authenticated:false,independentIdentityVerified:false,nonRootVerified:false,walletVerified:false,policyInventoryVerified:false,approvalEnabled:false,mainnetSigningEnabled:false,transactionsSent:0};
 try{
  check(env.HERD_NETWORK==='devnet'&&env.HERD_ENABLE_TRANSACTIONS==='false'&&env.HERD_REVIEWER_ENABLE_APPROVALS==='false');
  check(!['TURNKEY_API_PRIVATE_KEY','TURNKEY_API_PUBLIC_KEY','HERD_EXECUTION_PRIVATE_KEY','HERD_SIGNER_PRIVATE_KEY','HERD_TURNKEY_USER_ID'].some(k=>env[k]!==undefined));
  const org=env.TURNKEY_ORGANIZATION_ID,automation=env.HERD_AUTOMATION_USER_ID;
  check(isUuid(org)&&isUuid(automation)&&(!env.HERD_REVIEWER_USER_ID||isUuid(env.HERD_REVIEWER_USER_ID)&&env.HERD_REVIEWER_USER_ID!==automation));
  const pub=env.HERD_REVIEWER_API_PUBLIC_KEY,priv=env.HERD_REVIEWER_API_PRIVATE_KEY;
  check(/^(02|03)[0-9a-f]{64}$/i.test(pub||'')&&/^[0-9a-f]{64}$/i.test(priv||''));
  const pair=createECDH('prime256v1');pair.setPrivateKey(Buffer.from(priv,'hex'));check(timingSafeEqual(pair.getPublicKey(undefined,'compressed'),Buffer.from(pub,'hex')));
  const execution=env.HERD_EXECUTION_WALLET,treasury=env.HERD_TREASURY_WALLET;
  check(sol(execution)&&sol(treasury)&&execution!==treasury);
  const client=clientFactory(env),req={organizationId:org};
  r.stage='identity';const who=await client.getWhoami(req);
  check(who.organizationId===org&&who.username==='HERD Reviewer'&&isUuid(who.userId)&&who.userId!==automation&&(!env.HERD_REVIEWER_USER_ID||who.userId===env.HERD_REVIEWER_USER_ID));
  r.authenticated=true;r.independentIdentityVerified=true;r.reviewerUserId=who.userId;
  r.stage='root-quorum';const {configs}=await client.getOrganizationConfigs(req),q=configs?.quorum;
  check(Array.isArray(q?.userIds)&&q.userIds.length>0&&q.userIds.every(isUuid)&&Number.isInteger(q.threshold)&&q.threshold>0&&q.threshold<=q.userIds.length&&!q.userIds.includes(who.userId)&&!q.userIds.includes(automation));
  r.nonRootVerified=true;
  r.stage='wallet-account';const {accounts}=await client.getWalletAccounts(req);
  check(Array.isArray(accounts)&&accounts.filter(a=>a.organizationId===org&&a.address===execution&&a.addressFormat==='ADDRESS_FORMAT_SOLANA'&&a.curve==='CURVE_ED25519').length===1&&!accounts.some(a=>a.address===treasury));r.walletVerified=true;
  r.stage='policy-inventory';const {policies}=await client.getPolicies(req),expected=expectedTestPolicy(automation,execution,treasury);
  check(Array.isArray(policies)&&policies.length===1&&Object.entries(expected).every(([k,v])=>policies[0][k]===v)&&!policies[0].time);
  r.policyInventoryVerified=true;r.stage='complete';r.status='reviewer-read-only-verified';return r;
 }catch{return r}
}
