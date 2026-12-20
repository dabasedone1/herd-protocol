// Run only in a trusted interactive terminal on the launch owner's computer.
// This generates two NEW Solana account keys; not the deployer wallet.
// Private files never print and must never be uploaded or committed.
import {Keypair} from '@solana/web3.js';
import {deriveDbcPoolAddress} from '@meteora-ag/dynamic-bonding-curve-sdk';
import {PublicKey} from '@solana/web3.js';
import {mkdirSync,writeFileSync} from 'node:fs';
import {homedir} from 'node:os';
import {join} from 'node:path';
if(process.argv.length!==3||process.argv[2]!=='--i-am-on-my-own-device'||!process.stdin.isTTY||process.env.CI||process.env.RAILWAY_ENVIRONMENT_ID||process.env.RAILWAY_PROJECT_ID){
 console.error('Refusing: run only on your own trusted computer in an interactive terminal.');
 process.exit(1);
}
process.umask(0o077);
const directory=join(homedir(),'.herd-launch-keys');
try {
 mkdirSync(directory,{mode:0o700});
 const config=Keypair.generate(),mint=Keypair.generate();
 writeFileSync(join(directory,'config.json'),JSON.stringify(Array.from(config.secretKey)),{mode:0o600,flag:'wx'});
 writeFileSync(join(directory,'mint.json'),JSON.stringify(Array.from(mint.secretKey)),{mode:0o600,flag:'wx'});
 console.log(JSON.stringify({mint:mint.publicKey.toBase58(),config:config.publicKey.toBase58(),pool:deriveDbcPoolAddress(new PublicKey('So11111111111111111111111111111111111111112'),mint.publicKey,config.publicKey).toBase58()},null,2));
 console.log('Share only the public addresses above. Keep the two private key files in your home directory; back them up securely offline.');
} catch {
 console.error('Stopped: could not safely create NEW local files. Existing files were not overwritten. Inspect the local directory privately.');
 process.exitCode=1;
}
