import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {scanLiveFeeReceipts,liveFeeEvents,verifyLiveFeePair} from './live-fee-intake.mjs';
import {updateShadowLedger} from './production-settlement-ledger.mjs';
import {SCOPE} from './claim-route-scope.mjs';
import {CLAIM_SIGNATURE} from './unwrap-route-scope.mjs';
import {UNWRAP_SIGNATURE} from './buyback-route-scope.mjs';
const historical={claim:CLAIM_SIGNATURE,unwrap:UNWRAP_SIGNATURE,net:'6600000',externalFees:'10000'};
test('historic receipt discovered again is idempotent and fresh fee credits preserve exact allocations',t=>{
 const dir=mkdtempSync(join(tmpdir(),'herd-intake-'));t.after(()=>rmSync(dir,{recursive:true,force:true}));const path=join(dir,'ledger.db');
 const apply=events=>updateShadowLedger({path,scope:SCOPE,events,transactionsEnabled:false});
 const h=liveFeeEvents({pairs:[historical]});assert.equal(h[0].id,'historical-fees');
 apply(h);const next={claim:'newclaim',unwrap:'newunwrap',net:'2640000',externalFees:'10000'};
 const result=apply(liveFeeEvents({pairs:[historical,next]}));
 assert.equal(result.appended,1);assert.equal(result.replayed,1);assert.equal(result.creditCount,2);assert.equal(result.airdropBalanceLamports,'4200000');assert.equal(result.rewardBalanceLamports,'5040000');assert.equal(result.productionSpendableLamports,'0');
 assert.equal(apply(liveFeeEvents({pairs:[historical,next]})).appended,0);
 assert.throws(()=>apply(liveFeeEvents({pairs:[{...next,net:'1'}]})),/conflicting/);
 assert.throws(()=>apply(liveFeeEvents({pairs:[{...next,claim:'third'}]})),/duplicate/);
});
test('wrong genesis rejects before querying any account',async()=>{await assert.rejects(scanLiveFeeReceipts({getGenesisHash:async()=> 'wrong',getMultipleAccountsInfo:async()=>{throw Error('unexpected RPC')}}),/wrong network/)});
test('unfinalized, reversed, failed or duplicate receipts are blocked before parsing',()=>{
 const a={err:null,confirmationStatus:'finalized',signature:'a',slot:1},b={...a,signature:'b',slot:2};
 for(const v of [{...b,confirmationStatus:'confirmed'},{...b,err:{}},{...b,signature:'a'},{...b,slot:1}])assert.throws(()=>verifyLiveFeePair({blockTime:1},{blockTime:2},a,v),/receipt order\/finality/);
 assert.throws(()=>verifyLiveFeePair({blockTime:3},{blockTime:2},a,b),/receipt order\/finality/);
});
test('missing raw signed receipt cannot be promoted by an RPC status alone',()=>assert.throws(()=>verifyLiveFeePair({blockTime:1},{blockTime:2},{err:null,confirmationStatus:'finalized',signature:'a',slot:1},{err:null,confirmationStatus:'finalized',signature:'b',slot:2}),/receipt provenance/));
