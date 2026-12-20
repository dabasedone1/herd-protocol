// Public-only configuration. This is not an ownership or signer attestation.
const alphabet='123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';
export function isSolanaAddress(s){
 if(typeof s!=='string'||s.length<32||s.length>44)return false;
 let n=0n;for(const c of s){const i=alphabet.indexOf(c);if(i<0)return false;n=n*58n+BigInt(i)}
 let bytes=0;while(n>0n){bytes++;n>>=8n}
 return bytes+(s.match(/^1*/)?.[0].length||0)===32&&s!=='11111111111111111111111111111111';
}
export function custodyConfig(env){
 const execution=env.HERD_EXECUTION_WALLET,treasury=env.HERD_TREASURY_WALLET;
 if(!execution&&!treasury)return {status:'public-wallets-not-configured',exclusions:[],ownershipVerified:false,signingEnabled:false};
 if(!isSolanaAddress(execution)||!isSolanaAddress(treasury)||execution===treasury)throw Error('Two distinct public custody addresses required');
 return {status:'public-wallets-configured-not-verified',ownershipVerified:false,signingEnabled:false,exclusions:[
 {wallet:execution,reason:'operator-exclusion',reference:'custody-execution',observedAt:0},
 {wallet:treasury,reason:'treasury',reference:'custody-treasury',observedAt:0}]};
}
