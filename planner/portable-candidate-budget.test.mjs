// Fictional guard metadata: no wallet identities, private candidate records,
// actual receipts, remote calls or signatures.
import test from 'node:test';
import assert from 'node:assert/strict';
import {pairedTranscriptSequenceDigest,reviewStagedReservedPairedSequence,recordStagedFundedPairedSequence} from './validate-live-pair.mjs';
const hex=c=>c.repeat(64),pair=n=>({mixedChecksum:hex('1'),holderChecksum:hex('2'),watermark:n,asOf:n*1000});
const proposal={mixed:{network:'devnet',mode:'read-only',campaign:'invented',claimScopes:[],requireSignedMessages:true},holder:{mint:'invented',requireSignedMessages:true}};
const windows=[{schema:1,network:'devnet',synthetic:'not-a-transcript'},{schema:2,network:'devnet',synthetic:'not-a-continuation'}];
const sequence=pairedTranscriptSequenceDigest(windows);
const scenario={proposal:{network:'devnet',mode:'hypothetical-claim-time'},expectedDigest:hex('3'),expectedPairs:[pair(7),pair(8)]};
const launchBudgetSequence={scenario,expectedProgressDigests:[hex('4'),hex('5')]};
const base={network:'devnet',mode:'read-only',campaign:'invented',reservationReview:{expectedPair:pair(8)},launchBudgetSequence};
test('portable candidate review rejects missing and conflicting guard pins before opening any candidate files',async()=>{
 const run=input=>reviewStagedReservedPairedSequence(proposal,windows,sequence,input,{});
 for(const bad of [null,{}, {...launchBudgetSequence,unexpected:true}])await assert.rejects(run({...base,launchBudgetSequence:bad}),/Explicit portable launch budget pins/);
 await assert.rejects(run({...base,launchBudgetProgressStore:{}}),/do not mix store and sequence guards/);
 await assert.rejects(run({...base,reservationReview:{expectedPair:pair(7)}}),/reservation pair pins differ/);
 await assert.rejects(run({...base,launchBudgetSequence:{...launchBudgetSequence,expectedProgressDigests:[]}}),/witness pin required for every window/);
 await assert.rejects(run({...base,launchBudgetSequence:{...launchBudgetSequence,scenario:{...scenario,expectedPairs:[pair(8),pair(7)]}}}),/Regressed or repeated/);
 await assert.rejects(run(base),/Invalid paired evidence bundle/);
});
test('portable funded capture rejects contradictory pins and transcripts without recipient RPC or clocks',async()=>{
 const input={...base,expectedDiscoveryCheckpoint:{network:'devnet',mode:'read-only'},expectedSelectionDigest:hex('6')};
 let calls=0,ticks=0;
 const run=(p,i)=>recordStagedFundedPairedSequence(p,windows,sequence,i,{},{call:async()=>{calls++;throw Error('unexpected read')},clock:()=>{ticks++;return 0}});
 await assert.rejects(run(proposal,{...input,reservationReview:{expectedPair:pair(7)}}),/reservation pair pins differ/);
 await assert.rejects(run(proposal,{...input,launchBudgetSequence:{...launchBudgetSequence,expectedProgressDigests:null}}),/witness pin required for every window/);
 await assert.rejects(run({...proposal,holder:{requireSignedMessages:false}},input),/Strict signed-message/);
 await assert.rejects(run(proposal,input),/Invalid paired evidence bundle/);
 assert.equal(calls,0);assert.equal(ticks,0);
});

test('private archive joins the portable candidate guard only at the exact final devnet pair',async()=>{
 const expectedCheckpoint={network:'devnet',mode:'read-only',campaign:'invented',mint:'invented',slot:8,observedThrough:8000,publicFeedEligible:false,transactionsSent:0};
 const indexedArchive={file:'/not-opened.sqlite',expectedCheckpoint};
 const run=a=>reviewStagedReservedPairedSequence(proposal,windows,sequence,{...base,launchBudgetSequence:{...launchBudgetSequence,indexedArchive:a}},{});
 for(const a of [null,{}, {...indexedArchive,file:''},{...indexedArchive,extra:true}])await assert.rejects(run(a),/Explicit private indexed archive/);
 for(const patch of [{slot:7},{observedThrough:7000},{network:'mainnet-beta'},{mint:'wrong'},{campaign:'other'},{publicFeedEligible:true},{transactionsSent:1}])await assert.rejects(run({...indexedArchive,expectedCheckpoint:{...expectedCheckpoint,...patch}}),/archive scope or final pair mismatch/);
 await assert.rejects(run(indexedArchive),/Invalid paired evidence bundle/);
});
