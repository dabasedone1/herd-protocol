import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {reserveRehearsalAttempt,recordRehearsalSignature} from './signing-attempt-ledger.mjs';
test('durable reservation holds unknown attempts, rejects replays and daily cap even after a signed result',()=>{
 const dir=mkdtempSync(join(tmpdir(),'herd-sign-attempt-'));try{
 const file=join(dir,'guard.sqlite'),x={network:'devnet',mode:'ephemeral-rehearsal',obligationId:'a'.repeat(64),messageSha256:'b'.repeat(64),debitLamports:'6000',maxAttemptLamports:'10000',maxDayLamports:'10000',now:Date.now()};
 assert.equal(reserveRehearsalAttempt(file,x).chargedLamports,'6000');
 assert.throws(()=>reserveRehearsalAttempt(file,x),/already reserved/);
 assert.throws(()=>reserveRehearsalAttempt(file,{...x,obligationId:'c'.repeat(64),messageSha256:'d'.repeat(64)}),/Daily rehearsal cap/);
 assert.throws(()=>recordRehearsalSignature(file,{...x,messageSha256:'c'.repeat(64)}),/Missing/);
 assert.equal(recordRehearsalSignature(file,x).status,'verified-not-broadcast');
 assert.throws(()=>recordRehearsalSignature(file,x),/already resolved/);
 assert.throws(()=>reserveRehearsalAttempt(file,{...x,network:'mainnet-beta'}),/Devnet/);
 assert.throws(()=>reserveRehearsalAttempt(file,{...x,obligationId:'c'.repeat(64),messageSha256:'d'.repeat(64)}),/Daily rehearsal cap/);
 }finally{rmSync(dir,{recursive:true,force:true})}
});
