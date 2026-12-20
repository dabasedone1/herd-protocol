// Preserve both read-only children. Emit bounded lifecycle diagnostics without
// environment values or raw errors, and don't conceal a failed worker.
import {spawn} from 'node:child_process';
import {fileURLToPath} from 'node:url';
const args=process.argv.includes('--once')?['--once']:[];
const log=(component,event,extra={})=>console.log(JSON.stringify({component:'supervisor',child:component,event,transactionsSent:0,...extra}));
const launch=(name,path)=>{
 const child=spawn(process.execPath,[fileURLToPath(new URL(path,import.meta.url)),...args],{stdio:'inherit',env:process.env});
 child.on('spawn',()=>log(name,'spawned'));
 child.on('exit',(code,signal)=>log(name,'exited',{code,signal}));
 child.on('error',()=>log(name,'spawn-error'));
 return child;
};
if(process.env.HERD_NETWORK!=='devnet'||process.env.HERD_ENABLE_TRANSACTIONS!=='false'){
 console.error('Supervisor refuses non-devnet service or enabled transactions');process.exitCode=2;
}else{
 log('supervisor','started',{discoveryConfigured:Boolean(process.env.HERD_MAINNET_RPC_URL)});
 const analytics=launch('analytics','./runner.mjs');
 const discovery=process.env.HERD_MAINNET_RPC_URL?launch('discovery','./planner/hosted-discovery-worker.mjs'):null;
 let ending=false;
 const stop=(code,reason)=>{if(ending)return;ending=true;log('supervisor','stopping',{code,reason});for(const p of [analytics,discovery])if(p&&p.exitCode===null&&p.signalCode===null)p.kill('SIGTERM');process.exitCode=code};
 for(const signal of ['SIGTERM','SIGINT'])process.on(signal,()=>stop(0,signal));
 // A legacy analytics failure must stop that worker, not unrelated read-only
 // discovery. Report degraded state explicitly; never enable transactions.
 let analyticsStopped=false,discoveryStopped=!discovery,failed=false;
 function childStopped(name,code){
  if(ending)return;
  if(name==='analytics')analyticsStopped=true;else discoveryStopped=true;
  failed ||= code!==0;
  log(name,'read-only-child-stopped',{code,analyticsStopped,discoveryStopped,degraded:true});
  if(analyticsStopped&&discoveryStopped)stop(args.length&&!failed?0:2,'all-children-stopped');
 }
 analytics.on('error',()=>childStopped('analytics',2));
 analytics.on('exit',(code)=>childStopped('analytics',code??2));
 if(discovery){discovery.on('error',()=>childStopped('discovery',2));discovery.on('exit',code=>childStopped('discovery',code??2))}
}
