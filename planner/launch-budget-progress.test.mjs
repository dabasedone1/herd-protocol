import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,mkdirSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {deriveLaunchBudgetWitness,validateLaunchBudgetWitness,initializeLaunchBudgetProgress,advanceLaunchBudgetProgress,readLaunchBudgetProgress} from './launch-budget-progress.mjs';
const pin=c=>c.repeat(64);
const scope={network:'devnet',mode:'read-only',requireSignedMessages:true};
const scenario=pin('a');
function evidence(next=false){
 const mixed={config:{...scope,kind:'invented-mixed'},checkpoint:{slot:next?3:2},checksum:pin(next?'3':'2'),lineage:[pin('1'),pin('2'),...(next?[pin('3')]:[])],observations:[{slot:2,kind:'invented-one'},...(next?[{slot:3,kind:'invented-two'}]:[])]};
 const holder={config:{...scope,kind:'invented-holder'},checkpoint:{slot:next?3:2},checksum:pin(next?'6':'5'),lineage:[pin('4'),pin('5'),...(next?[pin('6')]:[])],observations:[{slot:2,kind:'invented-holder-one'},...(next?[{slot:3,kind:'invented-holder-two'}]:[])]};
 const pair={mixedChecksum:mixed.checksum,holderChecksum:holder.checksum,watermark:mixed.checkpoint.slot,asOf:next?3000:2000};
 const review={network:'devnet',mode:'read-only',status:'hypothetical-launch-budget-observations-only',scenarioDigest:scenario,throughSlot:pair.watermark,asOf:pair.asOf,observations:mixed.observations.length,mixedChecksum:pair.mixedChecksum,holderChecksum:pair.holderChecksum,signedMessageReviewMode:true,spendableLamports:'0',spendableTokenAmount:'0',eligibleRecipients:0,transactionsSent:0,reservationReleaseAuthorized:false,retryAuthorized:false,publicFeedEligible:false,maximumGrowthShortfallLamports:'5'};
 return {review,mixed,holder,pair,expectedScenarioDigest:scenario};
}
test('opens, advances and replays fixed hypothetical budget witnesses without exposing observations',()=>{
 const first=deriveLaunchBudgetWitness(evidence());
 assert.equal(first.replayed,false);assert.equal(first.witness.previousDigest,null);
 const replay=deriveLaunchBudgetWitness({...evidence(),prior:first.witness,expectedPriorDigest:first.witness.digest});
 assert.equal(replay.replayed,true);assert.deepEqual(replay.witness,first.witness);
 const next=deriveLaunchBudgetWitness({...evidence(true),prior:first.witness,expectedPriorDigest:first.witness.digest});
 assert.equal(next.witness.previousDigest,first.witness.digest);
 assert.equal(next.witness.mixed.receiptCount,2);
 assert.equal(next.witness.holder.lineageHead,pin('6'));
 assert.equal(next.transactionsSent,0);
 assert.equal(JSON.stringify(next).includes('invented-one'),false);
 assert.deepEqual(validateLaunchBudgetWitness(JSON.parse(JSON.stringify(next.witness)),next.witness.digest),next.witness);
 const again=deriveLaunchBudgetWitness({...evidence(true),prior:next.witness,expectedPriorDigest:next.witness.digest});
 assert.equal(again.replayed,true);
 assert.throws(()=>deriveLaunchBudgetWitness({...evidence(),prior:next.witness,expectedPriorDigest:next.witness.digest}),/regressed/);
});
test('rejects receipt rewrites, missing prefixes, alternate lineage, backfill, policy change, same-slot changes and wrong pins',()=>{
 const {witness}=deriveLaunchBudgetWitness(evidence());
 const advance=x=>deriveLaunchBudgetWitness({...x,prior:witness,expectedPriorDigest:witness.digest});
 for(const edit of [
  x=>x.mixed.observations[0].kind='changed',x=>x.holder.observations.shift(),
  x=>x.mixed.lineage[1]=pin('9'),x=>x.holder.lineage[0]=pin('9'),
  x=>x.mixed.observations[1].slot=2,x=>x.holder.config.kind='changed',
  x=>{x.expectedScenarioDigest=pin('b');x.review.scenarioDigest=pin('b')},
  x=>x.review.spendableLamports='1',x=>x.review.transactionsSent=1,
  x=>{x.pair.asOf=1999;x.review.asOf=1999},x=>x.mixed.config.requireSignedMessages=false
 ]){const x=evidence(true);edit(x);assert.throws(()=>advance(x))}
 const same=evidence();same.review.maximumGrowthShortfallLamports='0';
 assert.throws(()=>advance(same),/without advancing/);
 assert.throws(()=>deriveLaunchBudgetWitness({...evidence(true),prior:witness,expectedPriorDigest:pin('9')}));
 const tampered=structuredClone(witness);tampered.reviewDigest=pin('9');
 assert.throws(()=>validateLaunchBudgetWitness(tampered,witness.digest),/checksum/);
});
test('private progress store rejects missing external pins, overlapping directory and mainnet input before writing',async t=>{
 const root=mkdtempSync(join(tmpdir(),'launch-progress-fixture-'));t.after(()=>rmSync(root,{recursive:true,force:true}));
 const mixed=join(root,'mixed'),holder=join(root,'holder'),progress=join(root,'progress');for(const dir of [mixed,holder,progress])mkdirSync(dir,{mode:0o700});
 const input={reviewInput:{network:'devnet',mode:'read-only',expectedDigest:scenario,expectedPair:evidence().pair,mixedDir:mixed,holderDir:holder}};
 await assert.rejects(initializeLaunchBudgetProgress(progress,input),/opening/);
 await assert.rejects(readLaunchBudgetProgress(progress,input),/current/);
 await assert.rejects(advanceLaunchBudgetProgress(progress,input),/current and next/);
 await assert.rejects(initializeLaunchBudgetProgress(mixed,{...input,expectedOpeningDigest:pin('f')}),/separate/);
 await assert.rejects(initializeLaunchBudgetProgress(progress,{...input,reviewInput:{...input.reviewInput,network:'mainnet-beta'}}),/paired launch/);
});
