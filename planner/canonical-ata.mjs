// Offline, read-only SPL Token ATA address comparison. No SDK, keypairs,
// message construction, signing or RPC. Narrow classic-token deployment only.
import {createHash} from 'node:crypto';
const B58='123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';
const TOKEN='TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA';
const ATA='ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL';
const P=2n**255n-19n;
const D=37095705934669439343138083508754565189542113879843219016388785533085940283555n;
const mod=n=>((n%P)+P)%P;
const check=(ok,m)=>{if(!ok)throw Error(m)};
function publicBytes(s){
 check(typeof s==='string'&&s.length>=32&&s.length<=44,'Canonical 32-byte public key required');
 let n=0n;for(const c of s){const i=B58.indexOf(c);check(i>=0,'Invalid public key encoding');n=n*58n+BigInt(i)}
 const b=[];while(n){b.unshift(Number(n&255n));n>>=8n}
 const zeros=s.match(/^1*/)[0].length;
 check(zeros+b.length===32,'Canonical 32-byte public key required');
 return Buffer.concat([Buffer.alloc(zeros),Buffer.from(b)]);
}
function pow(a,n){
 let x=1n;a=mod(a);
 while(n){if(n&1n)x=x*a%P;a=a*a%P;n>>=1n}
 return x;
}
// An Ed25519 compressed point has y in its low 255 bits. A point can be
// decompressed iff x^2=(y^2-1)/(d*y^2+1) has a square root in F_p.
// The Legendre symbol of the quotient equals that of numerator*denominator.
// Ambiguous noncanonical encodings stop review instead of selecting a bump.
export function isCompressedEdwardsPoint(bytes){
 check(Buffer.isBuffer(bytes)&&bytes.length===32,'Expected compressed public bytes');
 let y=0n;for(let i=31;i>=0;i--)y=(y<<8n)+BigInt(i===31?bytes[i]&127:bytes[i]);
 check(y<P,'Noncanonical compressed candidate; ATA review required');
 const y2=y*y%P,u=mod(y2-1n),v=mod(D*y2+1n);
 check(v!==0n,'Exceptional compressed candidate; ATA review required');
 return u===0n||pow(u*v,(P-1n)/2n)===1n;
}
const token=publicBytes(TOKEN),program=publicBytes(ATA),marker=Buffer.from('ProgramDerivedAddress');
export function assertCanonicalTokenAta(wallet,mint,destination){
 const owner=publicBytes(wallet),mintBytes=publicBytes(mint),target=publicBytes(destination);
 for(let bump=255;bump>0;bump--){
  const candidate=createHash('sha256').update(owner).update(token).update(mintBytes).update(Buffer.from([bump])).update(program).update(marker).digest();
  if(!isCompressedEdwardsPoint(candidate)){
   check(target.equals(candidate),'Destination is not the canonical classic-token associated account');
   return;
  }
 }
 throw Error('No canonical associated account candidate');
}
