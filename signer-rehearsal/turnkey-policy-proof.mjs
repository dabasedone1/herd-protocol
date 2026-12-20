import {Turnkey} from '@turnkey/sdk-server';
import {PublicKey,Transaction,SystemProgram,Keypair} from '@solana/web3.js';
import {assertRehearsalConfig,devnetReadOnlyRpc} from './devnet-rehearsal.mjs';
const GENESIS='EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG';
const check=x=>{if(!x)throw Error('proof assertion')};
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export function expectedTestPolicy(user,sender,recipient){
 check(uuid.test(user)&&new PublicKey(sender).toBase58()===sender&&new PublicKey(recipient).toBase58()===recipient&&sender!==recipient);
 return {effect:'EFFECT_ALLOW',consensus:`approvers.any(user, user.id == '${user}')`,condition:`activity.kind == 'SIGN_TRANSACTION' && wallet_account.address == '${sender}' && solana.tx.instructions.count() == 1 && solana.tx.instructions[0].program_key == '11111111111111111111111111111111' && solana.tx.instructions[0].accounts.count() == 2 && solana.tx.instructions[0].accounts[0].account_key == '${sender}' && solana.tx.instructions[0].accounts[1].account_key == '${recipient}' && solana.tx.instructions[0].instruction_data_hex == '02000000e803000000000000'`};
}
const makeClient=env=>new Turnkey({apiBaseUrl:'https://api.turnkey.com',defaultOrganizationId:env.TURNKEY_ORGANIZATION_ID,apiPublicKey:env.TURNKEY_API_PUBLIC_KEY,apiPrivateKey:env.TURNKEY_API_PRIVATE_KEY,activityPoller:{numRetries:1,intervalMs:500}}).apiClient();
// One fixed, explicitly opt-in sign-only proof: no signing endpoint, no broadcast
// method, no caller-supplied transaction, no mainnet RPC, no returned signature.
export async function policyProof({env=process.env,preflight,clientFactory=makeClient,call=devnetReadOnlyRpc()}={}){
 const out={component:'herd-signer',status:'turnkey-policy-proof-blocked',stage:'configuration',policyMatched:false,signatureVerified:false,alteredAmountDenied:false,alteredDestinationDenied:false,mainnetSigningEnabled:false,transactionsSent:0};
 try{
  assertRehearsalConfig(env);check(env.HERD_NETWORK==='devnet'&&env.HERD_TURNKEY_POLICY_PROOF==='true');
  check(preflight?.status==='turnkey-read-only-authenticated'&&preflight.authenticated&&preflight.nonRootVerified&&preflight.walletVerified&&preflight.policyInventoryRead);
  const sender=env.HERD_EXECUTION_WALLET,recipient=env.HERD_TREASURY_WALLET,user=env.HERD_TURNKEY_USER_ID,organizationId=env.TURNKEY_ORGANIZATION_ID;
  const expected=expectedTestPolicy(user,sender,recipient),client=clientFactory(env);
  out.stage='policy-match';
  const who=await client.getWhoami({organizationId});check(who.userId===user&&who.organizationId===organizationId);
  const {policies}=await client.getPolicies({organizationId});
  check(Array.isArray(policies)&&policies.length===1&&Object.entries(expected).every(([k,v])=>policies[0][k]===v)&&!policies[0].time);
  out.policyMatched=true;
  out.stage='devnet-blockhash';
  check(await call('getGenesisHash')===GENESIS);
  const fresh=await call('getLatestBlockhash',[{commitment:'finalized'}]);
  const hash=fresh?.value?.blockhash;check(new PublicKey(hash).toBase58()===hash&&Number.isSafeInteger(fresh?.context?.slot));
  const payer=new PublicKey(sender);
  const makeTx=(dest,lamports)=>new Transaction({feePayer:payer,recentBlockhash:hash}).add(SystemProgram.transfer({fromPubkey:payer,toPubkey:new PublicKey(dest),lamports}));
  const request=tx=>client.signTransaction({organizationId,signWith:sender,type:'TRANSACTION_TYPE_SOLANA',unsignedTransaction:tx.serialize({requireAllSignatures:false,verifySignatures:false}).toString('hex')});
  const allowed=makeTx(recipient,1000);
  check(allowed.instructions[0].data.toString('hex')==='02000000e803000000000000');
  out.stage='allowed-signature';
  const res=await request(allowed);
  check(res?.activity?.status==='ACTIVITY_STATUS_COMPLETED'&&typeof res.signedTransaction==='string'&&/^(?:[0-9a-f]{2})+$/i.test(res.signedTransaction));
  const signed=Transaction.from(Buffer.from(res.signedTransaction,'hex'));
  check(signed.serializeMessage().equals(allowed.serializeMessage())&&signed.signatures.length===1&&signed.signatures[0].publicKey.equals(payer)&&signed.verifySignatures());
  out.signatureVerified=true;
  // A signed disallowed transaction is never broadcast, but is a safety failure.
  // Only explicit policy denial is counted, not network errors or timeouts.
  async function denied(tx){
   try{const r=await request(tx);return r?.activity?.status==='ACTIVITY_STATUS_REJECTED'&&!r.signedTransaction}
   catch(e){return e?.name==='TurnkeyRequestError'&&e.code===7&&/policy|not authorized|permission denied/i.test(e.message||'')}
  }
  out.stage='amount-denial';out.alteredAmountDenied=await denied(makeTx(recipient,1001));check(out.alteredAmountDenied);
  out.stage='destination-denial';const other=Keypair.generate().publicKey.toBase58();out.alteredDestinationDenied=await denied(makeTx(other,1000));check(out.alteredDestinationDenied);
  out.stage='complete';out.status='turnkey-policy-proof-passed';
  return out;
 }catch{return out}
}
