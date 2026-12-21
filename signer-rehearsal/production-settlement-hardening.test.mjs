import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync,linkSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {DatabaseSync} from 'node:sqlite';
import {updateShadowLedger} from './production-settlement-ledger.mjs';
const scope={network:'devnet',mint:'test-mint',execution:'test-execution',treasury:'test-treasury',config:'test-config',dbcPool:'test-pool'};
const e=(id,kind,data)=>({id,kind,data});
function fixture(t){
 const dir=mkdtempSync(join(tmpdir(),'herd-ledger-test-')); t.after(()=>rmSync(dir,{recursive:true,force:true}));
 const path=join(dir,'ledger');
 return {path,dir,run:(events=[],over={})=>updateShadowLedger({path,scope,transactionsEnabled:false,events,...over})};
}
const start=e('round','round',{boundary:900000});
const credit=e('credit','credit',{net:'6600000',externalFees:'10000',claim:'claim',unwrap:'unwrap'});
const buy=(id)=>e(id,'reserve',{boundary:900000,route:'buyback',native:'500000',deliveryReserve:'500000',token:'0',recipients:[]});
const bought=(id,quantity)=>e(id+'-receipt','settle',{obligation:id,signature:id+'-sig',native:'500000',token:quantity});
const delivery=(id,parent,token,recipient)=>e(id,'reserve',{boundary:900000,route:'delivery',parent,native:'100000',deliveryReserve:'0',token,recipients:[recipient]});
test('delivery cannot consume another buyback lot even when aggregate inventory suffices',t=>{
 const {run}=fixture(t);run([start,credit,buy('a'),bought('a','10'),buy('b'),bought('b','100')]);
 assert.throws(()=>run([delivery('bad','a','11','wallet1')]),/delivery not backed/);
 const x=run([delivery('one','a','10','wallet1')]);assert.equal(x.tokenAvailableAtomic,'100');
 assert.throws(()=>run([delivery('bad2','a','1','wallet2')]),/delivery not backed/);
 assert.equal(run([delivery('two','b','100','wallet2')]).tokenAvailableAtomic,'0');
});
test('malformed and extra event fields fail atomically even on replay',t=>{
 const {run}=fixture(t);run([start,credit]);
 assert.throws(()=>run([buy('a'),{...bought('a','5'),extra:true}]),/unexpected ledger event fields/);
 assert.equal(run().eventCount,2);
 assert.throws(()=>run([{...credit,data:{...credit.data,confirmed:true}}]),/unexpected ledger event fields/);
});
test('persisted identifier mismatch latches reconciliation failure',t=>{
 const {run,path}=fixture(t);run([start,credit]);
 const db=new DatabaseSync(path);db.prepare('UPDATE events SET id=? WHERE id=?').run('wrong','credit');db.close();
 assert.throws(()=>run(),/stored event identifier mismatch/);
});
test('hardlinked ledger is rejected rather than opened',t=>{
 const {run,path,dir}=fixture(t);run([start,credit]);linkSync(path,join(dir,'alias'));
 assert.throws(()=>run(),/private journal required/);
});
test('historical compatible flow conserves balances and detects duplicate receipt after restart',t=>{
 const {run}=fixture(t);const all=[start,credit,buy('a'),bought('a','10'),delivery('delivery','a','10','wallet1'),e('settled','settle',{obligation:'delivery',signature:'delivery-sig',native:'100000',token:'10'})];
 const r=run(all);assert.equal(r.airdropBalanceLamports,'2400000');assert.equal(r.rewardBalanceLamports,'3600000');assert.equal(r.tokenInventoryAtomic,'0');assert.equal(r.transactionsSent,0);assert.equal(r.productionSpendableLamports,'0');
 assert.equal(run(all).replayed,all.length);assert.throws(()=>run([{...credit,id:'other-credit'}]),/duplicate fee receipt/);
 assert.throws(()=>run([],{transactionsEnabled:true}));assert.throws(()=>run([],{scope:{...scope,network:'mainnet-beta'}}));
});
test('exact historical rehearsal amounts still reconcile after hardening',t=>{
 const {run}=fixture(t);
 const all=[start,credit,
 e('buy','reserve',{boundary:900000,route:'buyback',native:'2220525',deliveryReserve:'759475',token:'0',recipients:[]}),
 e('bought','settle',{obligation:'buy',signature:'buy-sig',native:'2220525',token:'2909886870916'}),
 e('deliver','reserve',{boundary:900000,route:'delivery',parent:'buy',native:'759475',deliveryReserve:'0',token:'10000000',recipients:['a']}),
 e('delivered','settle',{obligation:'deliver',signature:'air-sig',native:'759475',token:'10000000'}),
 e('reward','reserve',{boundary:900000,route:'reward',native:'3600000',deliveryReserve:'0',token:'0',recipients:['b']}),
 e('paid','settle',{obligation:'reward',signature:'reward-sig',native:'3600000',token:'0'})];
 const r=run(all);assert.equal(r.airdropBalanceLamports,'20000');assert.equal(r.rewardBalanceLamports,'0');assert.equal(r.tokenInventoryAtomic,'2909876870916');assert.equal(r.receiptCount,5);assert.equal(r.unknownObligations,0);assert.equal(run(all).replayed,all.length);
});
