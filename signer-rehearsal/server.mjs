import {createServer} from 'node:http';
import {assertRehearsalConfig,runDevnetRehearsal} from './devnet-rehearsal.mjs';
assertRehearsalConfig(process.env);
// No POST/sign endpoint. No production key or account. No automatic transaction execution.
let status={component:'herd-signer',status:'rehearsing',network:'devnet',mainnetSigningEnabled:false,productionKeyLoaded:false,transactionsSent:0};
const server=createServer((req,res)=>{
 if(req.method!=='GET'||req.url!=='/health'){res.writeHead(404);res.end();return}
 res.writeHead(status.signatureVerified?200:503,{'content-type':'application/json','cache-control':'no-store'});res.end(JSON.stringify(status));
});
server.listen(Number(process.env.PORT||8080),'::');
try{status=await runDevnetRehearsal();console.log(JSON.stringify(status))}catch{status={...status,status:'rehearsal-failed'};console.error(JSON.stringify(status));server.close(()=>{process.exitCode=1})}
