// Fictional metadata only. These rejected inputs never reach RPC, journal
// creation or the destination SQLite writer. No private export or signature.
import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync,writeFileSync,readFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {pairedTranscriptSequenceDigest,derivePairedSequenceLaunchBudgetCheckpoints,advancePairedSequenceLaunchBudgetIndex} from './validate-live-pair.mjs';
const digest=c=>c.repeat(64);
const proposal={mixed:{network:'devnet',mode:'read-only',campaign:'synthetic',claimScopes:[],requireSignedMessages:true},holder:{requireSignedMessages:true,mint:'invented'}};
const windows=[{schema:1,network:'devnet',synthetic:'not-a-transcript'},{schema:2,network:'devnet',synthetic:'not-a-continuation'}];
const pin=(n)=>({mixedChecksum:digest('1'),holderChecksum:digest('2'),watermark:n,asOf:n*1000});
const input={proposal:{network:'devnet',mode:'hypothetical-claim-time'},expectedDigest:digest('3'),expectedPairs:[pin(7),pin(8)]};
test('requires strict scope, exact sequence, every independently pinned pair, and monotonic boundary before replay',async()=>{
 const expected=pairedTranscriptSequenceDigest(windows),derive=(p=proposal,w=windows,source=input,h=expected)=>derivePairedSequenceLaunchBudgetCheckpoints(p,w,h,source);
 await assert.rejects(derive(proposal,windows,input,digest('9')),/sequence digest mismatch/);
 await assert.rejects(derive({...proposal,mixed:{...proposal.mixed,requireSignedMessages:false}}),/Strict signed-message/);
 await assert.rejects(derive(proposal,windows,{...input,expectedPairs:[pin(7)]}),/one independently retained pair pin per window/);
 await assert.rejects(derive(proposal,windows,{...input,expectedPairs:[pin(7),pin(7)]}),/Regressed or repeated/);
 await assert.rejects(derive(proposal,windows,{...input,expectedPairs:[pin(7),{...pin(8),asOf:6}]}),/Regressed or repeated/);
 await assert.rejects(derive(proposal,windows,{...input,expectedPairs:[pin(7),{...pin(8),extra:true}]}),/Invalid independent window pair pin/);
 await assert.rejects(derive(proposal,windows,{...input,proposal:{network:'mainnet-beta',mode:'hypothetical-claim-time'}}),/Explicit launch scenario/);
 await assert.rejects(derive(),/Invalid paired evidence bundle/);
});
test('cannot initialize from later window, omit witness pins or accept contradictory transcript; destination bytes remain untouched',async t=>{
 const root=mkdtempSync(join(tmpdir(),'budget-sequence-synthetic-'));t.after(()=>rmSync(root,{recursive:true,force:true}));
 const file=join(root,'unopened.sqlite');writeFileSync(file,'synthetic-destination-marker',{mode:0o600});
 const before=readFileSync(file),expectedSequenceDigest=pairedTranscriptSequenceDigest(windows),base={expectedSequenceDigest,scenario:input,expectedProgressDigests:[digest('4'),digest('5')],prior:{synthetic:'prior'},next:{synthetic:'next'}};
 const write=guard=>advancePairedSequenceLaunchBudgetIndex(file,proposal,windows,guard);
 await assert.rejects(write({...base,prior:null}),/first window only/);
 for(const expectedProgressDigests of [null,[],[digest('4')],[digest('4'),'bad']])await assert.rejects(write({...base,expectedProgressDigests}),/budget witness pin required for every window/);
 await assert.rejects(write({...base,unexpected:true}),/Explicit independent budget/);
 await assert.rejects(write(base),/Invalid paired evidence bundle/);
 assert.deepEqual(readFileSync(file),before);
});
