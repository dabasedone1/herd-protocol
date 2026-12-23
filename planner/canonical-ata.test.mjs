import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {assertCanonicalTokenAta,isCompressedEdwardsPoint} from './canonical-ata.mjs';
import {inspectFixedBundle} from './fixed-receipt-reconcile.mjs';
import {verifyParsedSignedMessage} from './signed-message-audit.mjs';
const TOKEN='TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA';
test('compressed point predicate checks basepoint, identity, noncanonical encodings and a separate modular inverse/square-root reference',()=>{
 const P=2n**255n-19n,mod=x=>((x%P)+P)%P;
 const pow=(a,b)=>{let z=1n;for(const c of b.toString(2)){z=z*z%P;if(c==='1')z=z*mod(a)%P}return z};
 const d=mod(-121665n*pow(121666n,P-2n)),sqrtMinus1=pow(2n,(P-1n)/4n);
 const le=x=>BigInt('0x'+Buffer.from(x).reverse().toString('hex'));
 const ref=b=>{const y=le(b)&((1n<<255n)-1n),y2=y*y%P,x2=mod((y2-1n)*pow(d*y2+1n,P-2n));let x=pow(x2,(P+3n)/8n);if(x*x%P!==x2)x=x*sqrtMinus1%P;return x*x%P===x2};
 assert.equal(isCompressedEdwardsPoint(Buffer.from('58'+'66'.repeat(31),'hex')),true);
 assert.equal(isCompressedEdwardsPoint(Buffer.from('01'+'00'.repeat(31),'hex')),true);
 assert.throws(()=>isCompressedEdwardsPoint(Buffer.alloc(32,255)),/Noncanonical/);
 assert.throws(()=>isCompressedEdwardsPoint(Buffer.alloc(31)));
 let off=0,on=0;
 for(let i=0;i<128;i++){
  const b=createHash('sha256').update('HERD offline public curve fixture '+i).digest(),expected=ref(b);
  assert.equal(isCompressedEdwardsPoint(b),expected);if(expected)on++;else off++;
 }
 assert(on>0&&off>0);
});
test('canonical ATA comparison of all classic token ATA creates in the retained signed historical export',{skip:!process.env.HERD_PRIVATE_FIXED_EXPORT},()=>{
 const {txs,digest}=inspectFixedBundle(JSON.parse(readFileSync(process.env.HERD_PRIVATE_FIXED_EXPORT,'utf8')));
 assert.equal(digest,'dcf6bc94b32a11a83b8612d06711feed1813f08446f181db20c6f76d129fed41');
 let count=0;
 for(const tx of txs.values()){
  verifyParsedSignedMessage(tx);
  for(const ix of tx.transaction.message.instructions){
   const a=ix.parsed?.info;
   if(ix.program!=='spl-associated-token-account'||a?.tokenProgram!==TOKEN)continue;
   assertCanonicalTokenAta(a.wallet,a.mint,a.account);count++;
   for(const args of [[a.wallet,a.mint,'1'.repeat(32)],[a.mint,a.wallet,a.account],[a.wallet,a.mint,'z'.repeat(44)],[a.wallet,a.mint,'0'.repeat(32)]])assert.throws(()=>assertCanonicalTokenAta(...args));
  }
 }
 assert.equal(count,26);
});
