import {test} from 'node:test';
import assert from 'node:assert/strict';
import {generateKeyPairSync,sign} from 'node:crypto';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {issueCustodyChallenge,verifyCustodyChallenge} from './custody-proof.mjs';
const alphabet='123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';
function addr(key){const b=key.export({format:'der',type:'spki'}).subarray(-32);let n=BigInt('0x'+b.toString('hex')),s='';while(n){s=alphabet[Number(n%58n)]+s;n/=58n}for(const x of b){if(x!==0)break;s='1'+s}return s}
test('fresh role-scoped proof verifies once without spending authority; mismatch, tampering, expiry, replay refused',()=>{
 const d=mkdtempSync(join(tmpdir(),'herd-proof-'));try{
 const a=generateKeyPairSync('ed25519'),b=generateKeyPairSync('ed25519'),env={HERD_EXECUTION_WALLET:addr(a.publicKey),HERD_TREASURY_WALLET:addr(b.publicKey)},path=join(d,'proof.sqlite'),now=Date.now();
 const c=issueCustodyChallenge(path,{env,role:'execution',now});const proof={env,role:'execution',nonce:c.nonce,signatureBase64:sign(null,Buffer.from(c.message),a.privateKey).toString('base64'),now:now+1};
 assert.throws(()=>verifyCustodyChallenge(path,{...proof,role:'treasury'}),/mismatched/);
 assert.throws(()=>verifyCustodyChallenge(path,{...proof,signatureBase64:sign(null,Buffer.from(c.message+'!'),a.privateKey).toString('base64')}),/Invalid wallet signature/);
 assert.throws(()=>verifyCustodyChallenge(path,{...proof,now:c.expires}),/expired/);
 const r=verifyCustodyChallenge(path,proof);assert.equal(r.status,'wallet-control-proven-at-time');assert.equal(r.spendingAuthorized,false);assert.equal(r.transactionsSent,0);
 assert.throws(()=>verifyCustodyChallenge(path,proof),/used/);
 }finally{rmSync(d,{recursive:true,force:true})}
});
