// Synthetic independently constructed row fixture, NOT reconciled holder or
// candidate evidence. The separate archive integration uses actual receipt
// payloads and synthetic observations through the real paired projection.
import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {createHash} from 'node:crypto';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {initializeIndexedDevnetModel} from '../planner/indexed-devnet-read-model.mjs';
import {startPrivateDevnetArchive} from './private-devnet-archive.mjs';
const alphabet='123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';
function key(i,size=32){
 const bytes=Buffer.alloc(size,9);bytes.writeUInt32BE(i,size-4);
 let n=BigInt('0x'+bytes.toString('hex')),out='';
 while(n){out=alphabet[Number(n%58n)]+out;n/=58n}
 return out;
}
const sha=x=>createHash('sha256').update(x).digest('hex');
const canon=x=>Array.isArray(x)?x.map(canon):x&&typeof x==='object'?Object.fromEntries(Object.keys(x).sort().map(k=>[k,canon(x[k])])):x;
const body=x=>JSON.stringify(canon(x));
test('private archival transport audits and serves 40,497 synthetic canonical wallets and bounded pages without adopting a rewritten row',async t=>{
 const dir=mkdtempSync(join(tmpdir(),'herd-private-archive-scale-'));t.after(()=>rmSync(dir,{recursive:true,force:true}));
 const file=join(dir,'index.sqlite'),scope={network:'devnet',mode:'read-only',campaign:'synthetic-archive-load',mint:key(50000),pools:[key(50001),key(50002)].sort()};
 const count=40497,viewDigest=sha('synthetic view'),slot=500,observedThrough=100000,meta={version:1,...scope,slot,observedThrough,viewDigest,mixed:{index:1,opening:sha('mixed opening'),head:sha('mixed head')},holder:{index:1,opening:sha('holder opening'),head:sha('holder head')}};
 const stamp={schemaVersion:1,network:'devnet',mode:'private-paired-observation',commitment:'finalized',campaign:scope.campaign,mint:scope.mint,pools:scope.pools,slot,observedThrough,updatedAt:null,viewDigest,publicFeedEligible:false,rawReceiptSourceAuthenticated:false,completeHistoryVerified:false,transactionsEnabled:false,transactionsSent:0};
 const histories=['receipts','buybacks','airdrops','payouts','ledger','custodyCredits','observedBuys','observedPaymentBatches'],n=105,historyCounts=Object.fromEntries(histories.map(k=>[k,k==='ledger'?n:0]));
 const ledgerRows=Array.from({length:n},(_,i)=>{const signature=key(i,64);return {signature,slot:slot-i,time:observedThrough-i,kind:'fee',lamports:'1',transactionUrl:'https://explorer.solana.com/tx/'+signature+'?cluster=devnet'}});
 const analytics={...stamp,historyCounts,history:Object.fromEntries(histories.map(k=>[k,k==='ledger'?ledgerRows.slice(0,100):[]])),metrics:{walletsReached:null,activity:ledgerRows.slice(0,100),observedPaymentBatches:[]},treasury:{claimedLamports:null}};
 // Retain the expected commitment over fixture source objects before opening
 // the database. No query of database rows supplies the expected checksum.
 const metadataBody=body(meta),analyticsBody=body(analytics),wallets=Array.from({length:count},(_,i)=>key(i)).sort();
 const represented=Object.fromEntries(['payouts','airdrops','observedBuys','observedLots'].map(k=>[k,k==='observedLots'?null:0]));
 const walletRows=wallets.map(address=>{
  const b=body({...stamp,address,records:{balance:null,observedClosingBalance:'0.000000',observedPaidLamports:'0'},historyCounts:represented});
  return ['wallet',address,b,sha(body([viewDigest,address,b]))];
 });
 const historyRows=Array.from({length:n},(_,i)=>{
  const b=body(ledgerRows[i]);
  return ['history','','ledger',i,b,sha(body([viewDigest,'','ledger',i,b]))];
 });
 const h=createHash('sha256').update('herd-private-devnet-indexed-checkpoint-v1\n');
 for(const row of [['metadata',metadataBody],['analytics',analyticsBody],...walletRows,...historyRows])h.update(JSON.stringify(row)+'\n');
 const expected={version:1,...scope,slot,observedThrough,viewDigest,sourceCheckpoint:sha(metadataBody),contentDigest:h.digest('hex'),walletCount:count,historyCount:n,publicFeedEligible:false,transactionsSent:0};
 initializeIndexedDevnetModel(file,scope);
 const db=new DatabaseSync(file);t.after(()=>db.close());
 db.exec('BEGIN IMMEDIATE');
 db.prepare('INSERT INTO generation VALUES(1,?,?,?,?,?)').run(slot,metadataBody,sha(metadataBody),analyticsBody,sha(analyticsBody));
 const wi=db.prepare('INSERT INTO wallet VALUES(?,?,?)'),hi=db.prepare('INSERT INTO history VALUES(?,?,?,?,?)');
 for(const row of walletRows)wi.run(...row.slice(1));for(const row of historyRows)hi.run(...row.slice(1));db.exec('COMMIT');
 const token='synthetic-private-archive-bearer-fixture';
 const server=await startPrivateDevnetArchive({file,scope,expected,token});t.after(()=>server.close());
 const request=(path,params='')=>fetch(server.url+'/private/devnet/v1/archive/'+path+'?viewDigest='+viewDigest+params,{headers:{authorization:'Bearer '+token}});
 assert.equal((await request('analytics')).status,200);
 let r=await request('history','&kind=ledger&limit=100');assert.equal(r.status,200);
 let page=(await r.json()).data;assert.equal(page.total,n);assert.equal(page.rows.length,100);assert.equal(page.nextOffset,100);
 r=await request('history','&kind=ledger&limit=100&offset=100');page=(await r.json()).data;assert.equal(page.rows.length,5);assert.equal(page.nextOffset,null);
 const selected=Array.from({length:64},(_,i)=>wallets[Math.floor(i*(count-1)/63)]);
 const responses=await Promise.all(selected.map(a=>request('wallet','&address='+a)));
 assert(responses.every(x=>x.status===200));const records=await Promise.all(responses.map(x=>x.json()));
 assert(records.every((x,i)=>x.data.address===selected[i]&&x.archive.live===false&&x.archive.contentDigest===expected.contentDigest));
 assert.equal((await request('wallet','&address='+key(99999))).status,404);
 const victim=walletRows[0],mutated=JSON.parse(victim[2]);mutated.records.observedPaidLamports='99';const changed=body(mutated);
 db.prepare('UPDATE wallet SET body=?,checksum=? WHERE address=?').run(changed,sha(body([viewDigest,victim[1],changed])),victim[1]);
 assert.equal((await request('wallet','&address='+victim[1])).status,503);
 // A restarted reader cannot derive a new accepted checkpoint from the DB.
 await assert.rejects(startPrivateDevnetArchive({file,scope,expected,token}),/Independent indexed content mismatch/);
 await server.close();await server.close();
 // Deliberately construct another synthetic source commitment with an invalid
 // explorer link; valid storage integrity must not make a cross-network link
 // acceptable at the transport boundary.
 db.prepare('UPDATE wallet SET body=?,checksum=? WHERE address=?').run(victim[2],victim[3],victim[1]);
 const wrongLink=body({...ledgerRows[0],transactionUrl:'https://explorer.solana.com/tx/'+ledgerRows[0].signature});
 const wrongRow=['history','','ledger',0,wrongLink,sha(body([viewDigest,'','ledger',0,wrongLink]))];
 db.prepare('UPDATE history SET body=?,checksum=? WHERE owner=? AND kind=? AND ordinal=?').run(wrongRow[4],wrongRow[5],'','ledger',0);
 const badHash=createHash('sha256').update('herd-private-devnet-indexed-checkpoint-v1\n');
 for(const row of [['metadata',metadataBody],['analytics',analyticsBody],...walletRows,wrongRow,...historyRows.slice(1)])badHash.update(JSON.stringify(row)+'\n');
 const badServer=await startPrivateDevnetArchive({file,scope,expected:{...expected,contentDigest:badHash.digest('hex')},token});t.after(()=>badServer.close());
 const badResponse=await fetch(badServer.url+'/private/devnet/v1/archive/history?viewDigest='+viewDigest+'&kind=ledger&limit=1',{headers:{authorization:'Bearer '+token}});
 assert.equal(badResponse.status,503);await badServer.close();
});
