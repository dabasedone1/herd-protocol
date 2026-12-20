// Preserve original analytics runner; independently run bounded read-only discovery.
// No signing keys or transaction submission methods.
import {spawn} from 'node:child_process';
import {fileURLToPath} from 'node:url';
const args=process.argv.includes('--once')?['--once']:[];
const launch=path=>spawn(process.execPath,[fileURLToPath(new URL(path,import.meta.url)),...args],{stdio:'inherit',env:process.env});
if(process.env.HERD_NETWORK!=='devnet'||process.env.HERD_ENABLE_TRANSACTIONS!=='false'){
 console.error('Supervisor refuses non-devnet service or enabled transactions');process.exitCode=2;
}else{
 const analytics=launch('./runner.mjs');
 const discovery=process.env.HERD_MAINNET_RPC_URL?launch('./planner/hosted-discovery-worker.mjs'):null;
 let ending=false;
 const stop=(code)=>{if(ending)return;ending=true;for(const p of [analytics,discovery])if(p&&p.exitCode===null)p.kill('SIGTERM');process.exitCode=code};
 for(const signal of ['SIGTERM','SIGINT'])process.on(signal,()=>stop(0));
 analytics.on('error',()=>stop(2));
 analytics.on('exit',code=>{if(!args.length||code!==0)stop(code??2)});
 if(discovery){discovery.on('error',()=>console.error('Read-only discovery child could not start; analytics remains independent'));discovery.on('exit',code=>{if(!ending&&code!==0)console.error('Read-only discovery child stopped; analytics remains independent; operator review required')})}
}
