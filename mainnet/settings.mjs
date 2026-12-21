// Engine settings, all from environment variables. See mainnet/README.md.
import {PublicKey} from '@solana/web3.js';
import {existsSync,readFileSync} from 'node:fs';
import {homedir} from 'node:os';
import {join,resolve} from 'node:path';

// The approved launch wallets (same as launch-preflight/prepare-mainnet-launch.mjs).
export const APPROVED=Object.freeze({deployer:'6ixpHZ1PZLD58VPpCGEm6apnHUe5CpdYp8E9mPGRt7jg',execution:'FdAch9AJ35ZkJ1EWRJxiwT5rJ6BpXSV6gp1HFLMeCneQ',treasury:'Hr2TuCPNbzf7YUYXLoBwY2t1R6mVz1P7jtVVaLxL5JW9'});
const LAMPORTS=1_000_000_000;
const check=(ok,message)=>{if(!ok)throw Error(message)};
const home=p=>resolve(p.replace(/^~(?=\/)/,homedir()));

export function isAddress(x){try{return new PublicKey(x).toBase58()===x}catch{return false}}
function address(name,value){check(value&&isAddress(value),`${name} must be a Solana address`);return value}
function sol(env,name,fallback,min=0){
 const raw=env[name]??String(fallback),n=Number(raw);
 check(Number.isFinite(n)&&n>=min,`${name} must be a number of SOL >= ${min}`);
 return BigInt(Math.round(n*LAMPORTS));
}
function int(env,name,fallback,min,max){
 const n=Number(env[name]??fallback);
 check(Number.isInteger(n)&&n>=min&&n<=max,`${name} must be a whole number from ${min} to ${max}`);
 return n;
}
// A list of wallets from a comma list and/or a file (JSON array or one per line).
export function walletList(text){
 if(!text?.trim())return [];
 const t=text.trim();
 const items=t.startsWith('[')?JSON.parse(t):t.split(/[\s,]+/);
 return items.map(String).map(x=>x.trim()).filter(x=>x&&!x.startsWith('#'));
}
function readList(path){return path?walletList(readFileSync(home(path),'utf8')):[]}

export function loadSettings(env=process.env){
 const cluster=env.HERD_CLUSTER||'mainnet';
 check(['mainnet','devnet','localnet'].includes(cluster),'HERD_CLUSTER must be mainnet, devnet or localnet');
 const mainnet=cluster==='mainnet';
 check(env.HERD_RPC_URL&&/^https?:\/\//.test(env.HERD_RPC_URL),'Set HERD_RPC_URL (a mainnet Helius URL works well; it must allow getProgramAccounts)');
 check(!mainnet||env.HERD_RPC_URL.startsWith('https://'),'Mainnet RPC URL must use https');
 const execution=address('HERD_EXECUTION_WALLET',env.HERD_EXECUTION_WALLET||APPROVED.execution);
 const treasury=address('HERD_TREASURY_WALLET',env.HERD_TREASURY_WALLET||APPROVED.treasury);
 const deployer=address('HERD_DEPLOYER_WALLET',env.HERD_DEPLOYER_WALLET||APPROVED.deployer);
 if(mainnet)check(execution===APPROVED.execution,'On mainnet the execution wallet is the approved fee claimer '+APPROVED.execution);
 const mint=address('HERD_MINT',env.HERD_MINT),dbcConfig=address('HERD_DBC_CONFIG',env.HERD_DBC_CONFIG);

 const signer=env.HERD_SIGNER||'file';
 check(['file','turnkey'].includes(signer),'HERD_SIGNER must be file or turnkey');
 let executionKeypair=null,turnkey=null;
 if(signer==='file'){check(env.HERD_EXECUTION_KEYPAIR,'Set HERD_EXECUTION_KEYPAIR to the execution wallet key file (or use HERD_SIGNER=turnkey)');executionKeypair=env.HERD_EXECUTION_KEYPAIR}
 else{
  for(const k of ['TURNKEY_ORGANIZATION_ID','TURNKEY_API_PUBLIC_KEY','TURNKEY_API_PRIVATE_KEY'])check(env[k],`Set ${k} for HERD_SIGNER=turnkey`);
  turnkey={organizationId:env.TURNKEY_ORGANIZATION_ID,publicKey:env.TURNKEY_API_PUBLIC_KEY,privateKey:env.TURNKEY_API_PRIVATE_KEY,baseUrl:env.TURNKEY_API_BASE_URL||'https://api.turnkey.com'};
 }

 const stateDir=home(env.HERD_STATE_DIR||(env.RAILWAY_VOLUME_MOUNT_PATH?join(env.RAILWAY_VOLUME_MOUNT_PATH,'herd-engine'):'./state'));
 const discoveryDefault=env.RAILWAY_VOLUME_MOUNT_PATH?join(env.RAILWAY_VOLUME_MOUNT_PATH,'mainnet-discovery','observations.sqlite'):null;
 const discoveryDb=env.HERD_DISCOVERY_DB?home(env.HERD_DISCOVERY_DB):(discoveryDefault&&existsSync(discoveryDefault)?discoveryDefault:null);

 // Never rewarded and never airdropped: the engine's own wallets plus any you add.
 const excluded=new Set([execution,treasury,...walletList(env.HERD_EXCLUDE),...readList(env.HERD_EXCLUDE_FILE)]);
 if(env.HERD_REWARD_DEPLOYER!=='1')excluded.add(deployer);
 for(const w of excluded)check(isAddress(w),`Excluded wallet ${w} is not a Solana address`);

 const rewardMin=sol(env,'HERD_REWARD_MIN_SOL',0.001,0.00089088);
 return {
  cluster,mainnet,rpcUrl:env.HERD_RPC_URL,mint,dbcConfig,execution,treasury,deployer,
  signer,executionKeypair,turnkey,stateDir,discoveryDb,excluded,
  airdropList:readList(env.HERD_AIRDROP_LIST),
  launchTime:env.HERD_LAUNCH_TIME?int(env,'HERD_LAUNCH_TIME',0,0,Number.MAX_SAFE_INTEGER):null,
  minClaim:sol(env,'HERD_MIN_CLAIM_SOL',0.01),
  rewardMin,
  airdropMin:sol(env,'HERD_AIRDROP_MIN_SOL',0.05),
  airdropWallets:int(env,'HERD_AIRDROP_WALLETS_PER_ROUND',10,1,50),
  buybackSlippageBps:int(env,'HERD_BUYBACK_SLIPPAGE_BPS',300,1,1000),
  feeFloat:sol(env,'HERD_FEE_FLOAT_SOL',0.05,0.01),
  maxRoundOutflow:sol(env,'HERD_MAX_ROUND_OUTFLOW_SOL',25,0.01),
  priorityMicroLamports:int(env,'HERD_PRIORITY_MICROLAMPORTS',100000,0,5_000_000),
  rewardBatch:int(env,'HERD_REWARD_BATCH',18,1,20),
  airdropBatch:int(env,'HERD_AIRDROP_BATCH',6,1,8),
 };
}
