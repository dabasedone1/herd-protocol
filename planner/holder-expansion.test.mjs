import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync,readFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {TESTNET,TEST_RECEIPTS} from '../analytics.mjs';
import {MANIFEST} from './export-known-devnet-receipts.mjs';
import {inspectFixedBundle} from './fixed-receipt-reconcile.mjs';
import {fixedSelfPaidClaimScopes} from './fixed-self-paid-claims.mjs';
import {replayMintObservations} from './mint-observation-ledger.mjs';
import {initializeHolderCursor,refreshHolderCursor,readHolderCursorEvidence} from './holder-cursor-journal.mjs';
const TOKEN='TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA';
test('archived airdrop: explicit creation index, persistent expansion, restart and replay rejection (synthetic RPC adapter)',{skip:!process.env.HERD_PRIVATE_FIXED_EXPORT},async t=>{
 const root=mkdtempSync(join(tmpdir(),'herd-holder-expansion-'));t.after(()=>rmSync(root,{recursive:true,force:true}));
 const {txs}=inspectFixedBundle(JSON.parse(readFileSync(process.env.HERD_PRIVATE_FIXED_EXPORT,'utf8')));
 const receipts=MANIFEST.filter(r=>r.campaign==='analytics').map(({signature})=>{const tx=txs.get(signature);return {signature,slot:tx.slot,time:tx.blockTime*1000,order:0,tx}}).sort((a,b)=>a.slot-b.slot);
 const id=TEST_RECEIPTS.find(([label])=>label==='airdrop')[1],index=receipts.findIndex(o=>o.signature===id),o=receipts[index];
 assert(index>0);
 const s={network:'devnet',mode:'read-only',campaign:'archive-expansion'},mint=TESTNET.mint,supplyAtomic='1000000000000000';
 const prefix=replayMintObservations({...s,mint,supplyAtomic,genesis:true,opening:[],openingSlot:receipts[0].slot-1,receipts:receipts.slice(0,index)});
 const before=prefix.accounts,slot=o.slot-1,closed=replayMintObservations({...s,mint,supplyAtomic,opening:before,openingSlot:slot,receipts:[o]});
 const added=closed.accounts.filter(a=>!before.some(b=>b.account===a.account));
 assert(added.length>0);
 const expansion=added.map(a=>({account:a.account,owner:a.owner,creationSignature:id,creationSlot:o.slot}));
 const old='T'.repeat(64),anchors=[mint,...before.map(a=>a.account)].map(address=>({address,signature:old,slot}));
 const cfg={...s,mint,supplyAtomic,treasury:TESTNET.treasury,trackedOwners:[...new Set(added.map(a=>a.owner))],buyScopes:fixedSelfPaidClaimScopes().filter(q=>before.some(a=>a.account===q.baseVault)).map(q=>({...q,decimals:6})),opening:{slot,asOf:o.time-1000,accounts:before},anchors,limits:{pageSize:2,maxPages:4,maxReceipts:10}};
 await initializeHolderCursor(root,cfg);
 const initial=await readHolderCursorEvidence(root,s);
 function adapter({missing=false,mismatch=false}={}){
  return async(method,params)=>{
   if(method==='getGenesisHash')return TESTNET.genesis;
   if(method==='getSlot')return o.slot;
   if(method==='getMultipleAccounts')return {context:{slot:o.slot},value:params[0].map(k=>{
    if(k===mint)return {owner:TOKEN,executable:false,data:{parsed:{type:'mint',info:{isInitialized:true,decimals:6,supply:supplyAtomic,mintAuthority:null,freezeAuthority:null}}}};
    const a=closed.accounts.find(x=>x.account===k);assert(a);return {owner:TOKEN,executable:false,data:{parsed:{type:'account',info:{state:'initialized',mint,owner:mismatch&&added.some(b=>b.account===k)?TESTNET.treasury:a.owner,tokenAmount:{decimals:6,amount:a.atomicAmount}}}}};
   })};
   if(method==='getSignaturesForAddress'){const [key,opt]=params,isNew=added.some(a=>a.account===key),rows=[];if(!(missing&&isNew)&&o.tx.transaction.message.accountKeys.some(a=>a.pubkey===key))rows.push({signature:id,slot:o.slot,err:null,confirmationStatus:'finalized'});if(!isNew)rows.push({signature:old,slot,err:null,confirmationStatus:'finalized'});return rows.slice(opt.before?rows.findIndex(x=>x.signature===opt.before)+1:0).slice(0,opt.limit)}
   if(method==='getTransaction'){assert.equal(params[0],id);return structuredClone(o.tx)}
   if(method==='getBlock'){assert.equal(params[0],o.slot);return {blockTime:o.tx.blockTime,signatures:[id]}}
   throw Error('unexpected RPC method');
  };
 }
 const run=(expandedAccounts,flags)=>refreshHolderCursor(root,{...s,expandedAccounts,call:adapter(flags)});
 const unreviewed=await run([]);assert.equal(unreviewed.reason,'new-account-history-scope-required');
 for(const flags of [{missing:true},{mismatch:true}])await assert.rejects(run(expansion,flags));
 assert.equal((await readHolderCursorEvidence(root,s)).checksum,initial.checksum);
 const result=await run(expansion);assert.equal(result.status,'read-only-holder-observations',JSON.stringify(result));assert.equal(result.newObservedReceipts,1);assert.equal(result.eligibleRecipients,0);assert.equal(result.transactionsSent,0);
 const persisted=await readHolderCursorEvidence(root,s);assert.deepEqual(persisted.checkpoint.accounts,closed.accounts);assert.equal(persisted.observations[0].classification.kind,'treasury-delivery');
 for(const a of expansion){assert(persisted.anchors.some(x=>x.address===a.account&&x.signature===id&&x.slot===o.slot));assert(persisted.summary.holders.some(x=>x.wallet===a.owner&&x.unagedAtomic==='10000000'&&x.eligibleWeight==='0'))}
 await assert.rejects(run(expansion),/creation anchor/);
 const again=await run([]);assert.equal(again.status,'unchanged');assert.equal((await readHolderCursorEvidence(root,s)).checksum,persisted.checksum);
});
