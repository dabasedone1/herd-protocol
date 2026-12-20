import {createServer} from 'node:http';
import {reviewerPreflight} from './reviewer-preflight.mjs';
import {runScopedIntentReadiness} from './scoped-intent-evidence.mjs';
const scopedIntent=runScopedIntentReadiness();
if(scopedIntent.status!=='scoped-intent-evidence-verified')throw Error('intent fixture evidence failed');
let state={component:'herd-reviewer',status:'pending',approvalEnabled:false,mainnetSigningEnabled:false,transactionsSent:0};
const server=createServer((req,res)=>{
 if(req.method!=='GET'||req.url!=='/health'){res.writeHead(404);res.end();return}
 res.writeHead(200,{'content-type':'application/json','cache-control':'no-store'});res.end(JSON.stringify({...state,scopedIntent}));
});
server.listen(Number(process.env.PORT||8080),'::');
let busy=false;
async function check(){
 if(busy)return;busy=true;
 try{state=await reviewerPreflight();console.log(JSON.stringify(state));}finally{busy=false}
}
await check();
setInterval(check,300000).unref();
