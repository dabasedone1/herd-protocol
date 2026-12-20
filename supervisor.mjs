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
 analytics.on('error',()=>stop(2,'analytics-spawn-error'));
 analytics.on('exit',(code,signal)=>{if(!args.length||code!==0)stop(code===0?2:code??2,signal?'analytics-signal':'analytics-exit')});
 if(discovery){discovery.on('error',()=>console.error('Read-only discovery child could not start; analytics remains independent'));discovery.on('exit',code=>{if(!ending&&code!==0)console.error('Read-only discovery child stopped; analytics remains independent; operator review required')})}
}
