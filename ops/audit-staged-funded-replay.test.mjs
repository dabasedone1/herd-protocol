// No real wallet evidence, signer, transaction or RPC. Strict private input
// validation must fail without exposing any descriptor text or external path.
import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync,writeFileSync,chmodSync,linkSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join,resolve} from 'node:path';
import {createHash} from 'node:crypto';
import {spawnSync} from 'node:child_process';
import {auditStagedFundedReplay} from './audit-staged-funded-replay.mjs';
const hash=x=>createHash('sha256').update(x).digest('hex');
test('offline review requires a separately pinned, private, strict descriptor and redacts rejected CLI input',async t=>{
 const root=mkdtempSync(join(tmpdir(),'funded-audit-fixture-'));t.after(()=>rmSync(root,{recursive:true,force:true}));
 const descriptor=join(root,'review.json'),privateMarker='synthetic-private-marker-do-not-print';
 const payload=JSON.stringify({network:'mainnet-beta',marker:privateMarker}),digest=hash(payload);
 writeFileSync(descriptor,payload,{mode:0o600});
 await assert.rejects(auditStagedFundedReplay({descriptor,expectedDescriptorDigest:'0'.repeat(64)}),/digest mismatch/);
 await assert.rejects(auditStagedFundedReplay({descriptor,expectedDescriptorDigest:digest}),/Strict private/);
 chmodSync(descriptor,0o644);
 await assert.rejects(auditStagedFundedReplay({descriptor,expectedDescriptorDigest:digest}),/Private regular/);
 chmodSync(descriptor,0o600);linkSync(descriptor,join(root,'linked'));
 await assert.rejects(auditStagedFundedReplay({descriptor,expectedDescriptorDigest:digest}),/Private regular/);
 const r=spawnSync(process.execPath,[resolve('ops/audit-staged-funded-replay.mjs'),descriptor,digest],{encoding:'utf8'});
 assert.equal(r.status,1);assert.equal(r.stdout,'');assert.equal(r.stderr,'Private funded replay rejected. No transaction attempted.\n');
 assert(!r.stderr.includes(privateMarker));assert(!r.stderr.includes(descriptor));
});
