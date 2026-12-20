// Fixed worker structured-log review. No calls/settings changes or transactions.
// The input must be the bounded complete query result, not selected good rows.
const I=900000;
const nat=n=>Number.isSafeInteger(n)&&n>=0;
const check=(ok,m)=>{if(!ok)throw Error(m)};
const base={network:'devnet',mode:'read-only',logSourceAuthenticated:false,completeHistoryVerified:false,eligibleRecipients:0,transactionsSent:0,spendableLamports:'0'};
const component=a=>typeof a.component==='string'?a.component:null;
export function reviewDevnetRuntimeWindow({network,mode,from,to,now,hasMore,rows}){
 check(network==='devnet'&&mode==='read-only'&&nat(from)&&nat(to)&&nat(now)&&from<to&&to<=now&&to-from<=24*3600000&&Array.isArray(rows)&&rows.length<=5000,'Invalid bounded devnet log window');
 check(hasMore?.older===false&&hasMore?.newer===false,'Incomplete log window; do not count selected successes');
 const events=[];
 for(const row of rows){
  const {observedAt,attributes:a,message}=row??{};
  check(nat(observedAt)&&observedAt>=from&&observedAt<=to&&a&&typeof a==='object'&&!Array.isArray(a)&&typeof message==='string','Invalid structured runtime row');
  // An independent discovery process is not the devnet analytics worker.
  if(component(a)){
   // Component-labelled rows cannot hide a nonzero send flag behind a
   // discovery/supervisor label, including a nonzero flag before recovery.
   if(Object.hasOwn(a,'transactionsSent')&&a.transactionsSent!==0)events.push({kind:'fault',observedAt,reason:'unsafe-component-report',reportedTransactions:true});
   else if(component(a)==='supervisor'&&((a.child==='analytics'&&['exited','spawn-error','read-only-child-stopped'].includes(a.event))||(a.event==='read-only-child-stopped'&&a.analyticsStopped===true)||(a.event==='stopping'&&['analytics-exit','analytics-signal','analytics-spawn-error','all-children-stopped'].includes(a.reason))))events.push({kind:'fault',observedAt,reason:'analytics-exited'});
   continue;
  }
  if(message.startsWith('Read-only tick failed:')||message==='Runner configuration rejected'){events.push({kind:'fault',observedAt,reason:'worker-read-failed'});continue}
  if(!Object.hasOwn(a,'status'))continue;
  if(a.status==='already processed'&&a.transactionsSent===0)continue;
  const successful=a.status==='dry-run only'&&a.transactionsSent===0&&a.receipts===15&&Array.isArray(a.unclassified)&&a.unclassified.length===0&&nat(a.boundary)&&a.boundary%I===0&&observedAt>=a.boundary&&observedAt<a.boundary+I;
  if(successful)events.push({kind:'success',observedAt,round:{status:a.status,boundary:a.boundary,transactionsSent:0,receipts:15,unclassified:[],observedAt}});
  else events.push({kind:'fault',observedAt,reason:a.status==='blocked'?'unclassified-or-blocked':'unsafe-or-invalid-round',unclassified:Array.isArray(a.unclassified)?a.unclassified.length:0,reportedTransactions:a.transactionsSent!==0});
 }
 // A fault at the same timestamp wins over a success. Never count duplicate
 // successful/restarted rounds twice or bridge a missing quarter.
 events.sort((a,b)=>a.observedAt-b.observedAt||(a.kind==='fault'?1:0)-(b.kind==='fault'?1:0));
 let suffix=[],failures=0,lastFault=null,unclassifiedReports=0,reportedUnsafeTransactions=false;
 for(const e of events){
  if(e.kind==='fault'){
   failures++;lastFault={observedAt:e.observedAt,reason:e.reason};unclassifiedReports+=e.unclassified??0;reportedUnsafeTransactions ||= e.reportedTransactions===true;suffix=[];continue;
  }
  const last=suffix.at(-1);
  if(last?.boundary===e.round.boundary)continue;
  if(last&&e.round.boundary!==last.boundary+I)suffix=[];
  suffix.push(e.round);
 }
 const latest=suffix.at(-1)?.boundary??null,current=Math.floor(now/I)*I;
 const currentRound=latest===current||(latest===current-I&&now-current<60000);
 const queryFresh=now-to<=60000;
 const status=reportedUnsafeTransactions?'blocked-unsafe-round-report':!queryFresh?'blocked-log-window-stale':suffix.length<4?'blocked-insufficient-consecutive-rounds':!currentRound?'blocked-railway-stale':'current-consecutive-reported-rounds';
 return {...base,status,windowFrom:from,windowTo:to,consecutiveCleanRounds:suffix.length,latestCleanBoundary:latest,lastFault,reportedFaultEvents:failures,unclassifiedReportEntries:unclassifiedReports,reportedUnsafeTransactions,rounds:suffix};
}
