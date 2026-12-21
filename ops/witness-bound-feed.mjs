// Read-only verification gate, separate from transaction custody.
// A distinct trusted witness must return the latest authenticated checkpoint,
// signing the caller's fresh nonce. Never use the treasury/transaction key.
import {createPublicKey,randomBytes,verify} from 'node:crypto';
import {auditIndexedGeneration} from './audit-indexed-generation.mjs';
import {indexedGenerationReaders} from './finalized-generation-store.mjs';
const check=(v,m)=>{if(!v)throw Error(m)};
const digest=x=>typeof x==='string'&&/^[a-f0-9]{64}$/.test(x);
const int=Number.isSafeInteger;
const fields=['network','mint','pool','slot','updatedAt','walletCount','sourceCheckpoint','digest','issuedAt','expiresAt','nonce'];
export function checkpointMessage(c){return Buffer.from(JSON.stringify(['HERD-READ-MODEL-WITNESS-V1',...fields.map(k=>c[k])]),'utf8')}
function checkedKey(pem){
 check(typeof pem==='string'&&pem.length<=1024&&pem.startsWith('-----BEGIN PUBLIC KEY-----'),'Witness public key required');
 const key=createPublicKey(pem);check(key.asymmetricKeyType==='ed25519','Ed25519 witness public key required');return key;
}
function verifyCheckpoint(raw,scope,nonce,key,now){
 check(raw&&typeof raw==='object'&&!Array.isArray(raw),'Witness response required');
 const c=Object.fromEntries(fields.map(k=>[k,raw[k]]));
 check(c.network===scope.network&&c.mint===scope.mint&&c.pool===scope.pool&&c.nonce===nonce,'Witness scope or challenge mismatch');
 check(int(c.slot)&&c.slot>0&&int(c.updatedAt)&&c.updatedAt>0&&int(c.walletCount)&&c.walletCount>=0&&c.walletCount<=100000&&digest(c.sourceCheckpoint)&&digest(c.digest),'Witness checkpoint malformed');
 check(int(c.issuedAt)&&int(c.expiresAt)&&c.issuedAt<=now+5000&&c.issuedAt>=now-30000&&c.expiresAt>now&&c.expiresAt>c.issuedAt&&c.expiresAt-c.issuedAt<=30000&&c.updatedAt<=c.issuedAt&&now-c.updatedAt<=1200000,'Witness stale or invalid validity interval');
 check(typeof raw.signature==='string'&&/^[A-Za-z0-9+/]{86}==$/.test(raw.signature),'Witness signature malformed');
 const signature=Buffer.from(raw.signature,'base64');
 check(signature.length===64&&signature.toString('base64')===raw.signature&&verify(null,checkpointMessage(c),key,signature),'Witness signature invalid');
 return c;
}
export function witnessBoundReaders(file,scope,{readCheckpoint,publicKeyPem,now=Date.now}={}){
 check(typeof readCheckpoint==='function','Independent checkpoint source required');
 const key=checkedKey(publicKeyPem),readers=indexedGenerationReaders(file,scope);
 let cached=null,high=null,closed=false,pending=0;const active=new Set();
 async function read(address){
  check(!closed,'Witness feed closed');const nonce=randomBytes(32).toString('hex');
  // Bound outstanding I/O even when the injected provider ignores abort.
  check(pending<128,'Witness overloaded');pending++;const controller=new AbortController();active.add(controller);
  let timer;let raw;
  const request=Promise.resolve().then(()=>readCheckpoint({nonce,...scope,signal:controller.signal})).finally(()=>{pending--;active.delete(controller)});
  try{raw=await Promise.race([request,new Promise((_,reject)=>{timer=setTimeout(()=>{controller.abort();reject(Error('Witness timed out'))},3000)})])}finally{clearTimeout(timer)}
  check(!closed,'Witness feed closed');
  const c=verifyCheckpoint(raw,scope,nonce,key,now());
  if(high){
   check(c.slot>=high.slot&&c.updatedAt>=high.updatedAt,'Witness checkpoint regressed');
   if(c.slot===high.slot||c.updatedAt===high.updatedAt)check(c.slot===high.slot&&c.updatedAt===high.updatedAt&&c.digest===high.digest,'Witness equivocation');
  }
  if(!cached||cached.digest!==c.digest||cached.slot!==c.slot||cached.updatedAt!==c.updatedAt||cached.sourceCheckpoint!==c.sourceCheckpoint||cached.walletCount!==c.walletCount){
   cached=auditIndexedGeneration(file,scope,c,{captureProof:true});
  }
  high=c;
  const row=address===undefined?readers.readAnalytics():readers.readWallet(address);
  return cached.verifyRow(row,address);
 }
 return {readAnalytics:()=>read(),readWallet:address=>read(address),close(){closed=true;for(const controller of active)controller.abort();cached=null;readers.close()}};
}
