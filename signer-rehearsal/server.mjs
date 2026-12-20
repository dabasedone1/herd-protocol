import {createServer} from 'node:http';
import {assertRehearsalConfig,runDevnetRehearsal} from './devnet-rehearsal.mjs';
import {turnkeyPreflight} from './turnkey-preflight.mjs';
assertRehearsalConfig(process.env);
// No POST/sign endpoint or transaction execution. Turnkey is read-only.
let preflight={status:'pending',mainnetSigningEnabled:false,transactionsSent:0};
let status={component:'herd-signer',status:'rehearsing',network:'devnet',mainnetSigningEnabled:false,productionKeyLoaded:false,transactionsSent:0};
const server=createServer((req,res)=>{
 if(req.method!=='GET'||req.url!=='/health'){res.writeHead(404);res.end();return}
 res.writeHead(status.signatureVerified?200:503,{'content-type':'application/json','cache-control':'no-store'});res.end(JSON.stringify({...status,turnkeyPreflight:preflight}));
});
server.listen(Number(process.env.PORT||8080),'::');
try{status=await runDevnetRehearsal();console.log(JSON.stringify(status))}catch{status={...status,status:'rehearsal-failed'};console.error(JSON.stringify(status));server.close(()=>{process.exitCode=1})}

// Run once at boot; report sanitized stage and never enable signing.
if(status.signatureVerified){preflight=await Promise.race([turnkeyPreflight(),new Promise(resolve=>{const t=setTimeout(()=>resolve({component:'herd-signer',status:'turnkey-preflight-timeout',mainnetSigningEnabled:false,transactionsSent:0}),30000);t.unref()})]);console.log(JSON.stringify(preflight));}
