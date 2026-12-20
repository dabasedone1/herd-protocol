import {runDevnetRehearsal} from './devnet-rehearsal.mjs';
try{console.log(JSON.stringify(await runDevnetRehearsal()))}catch{console.error('Devnet sign-only rehearsal failed; no broadcast performed');process.exitCode=1}
