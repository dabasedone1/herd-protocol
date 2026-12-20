// Boot-time end-to-end synthetic lifecycle self-check. No provider activity,
// nonfixture funds, live policy mutation or transaction submission.
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fixture} from './execution-test-fixture.mjs';
import {reserveExecution,bindExecutionApproval,reconcileExecution} from './execution-journal.mjs';
export function runExecutionLifecycleReadiness(){
 const blocked={component:'herd-execution-lifecycle',status:'fixture-lifecycle-blocked',mainnetSigningEnabled:false,transactionsSent:0};
 let dir;
 try{
  dir=mkdtempSync(join(tmpdir(),'herd-execution-selfcheck-'));
  const args={...fixture(),path:join(dir,'journal.sqlite'),campaign:'fixture-lifecycle',obligation:'fixture-reward',boundary:900000,budget:{airdropLamports:'100000000000',rewardLamports:'120000000000',inventoryAtomic:'10000000',executionBalanceLamports:'220000000000',otherEncumberedLamports:'0'},deliveryReserveLamports:'0'};
  if(reserveExecution(args).status!=='execution-reserved-rehearsal'||bindExecutionApproval(args).status!=='approved-unknown'||reconcileExecution(args).status!=='finalized-rehearsal'||!reconcileExecution(args).duplicatePrevented)return blocked;
  let rejected=false;try{reserveExecution(args)}catch{rejected=true}
  if(!rejected)return blocked;
  return {...blocked,status:'fixture-lifecycle-verified',syntheticOnly:true,duplicateObligationDenied:true,duplicateReceiptPrevented:true,dailyCapLamports:null,productionSpendableLamports:'0'};
 }catch{return blocked}finally{if(dir)rmSync(dir,{recursive:true,force:true})}
}
