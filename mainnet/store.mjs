// Durable engine state in one private SQLite file. Amounts are exact integers
// (lamports, or HERD atomic units with 6 decimals) stored as text.
//
// Every transaction is written to the journal BEFORE it is sent, with what it
// reserved. After a crash the engine looks each journal entry up on chain and
// either applies it or puts the reservation back, so nothing is paid twice.
import {DatabaseSync} from 'node:sqlite';
import {mkdirSync,existsSync,chmodSync} from 'node:fs';
import {dirname} from 'node:path';

const SCHEMA=`
CREATE TABLE IF NOT EXISTS meta(key TEXT PRIMARY KEY, value TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS pots(name TEXT PRIMARY KEY, amount TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS wallets(wallet TEXT PRIMARY KEY, last TEXT NOT NULL, unweighted TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS lots(id INTEGER PRIMARY KEY AUTOINCREMENT, wallet TEXT NOT NULL, time INTEGER NOT NULL, amount TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS credits(wallet TEXT PRIMARY KEY, amount TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS owed(wallet TEXT PRIMARY KEY, amount TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS deliveries(wallet TEXT PRIMARY KEY, amount TEXT NOT NULL, signature TEXT NOT NULL, time INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS journal(signature TEXT PRIMARY KEY, kind TEXT NOT NULL, status TEXT NOT NULL, boundary INTEGER NOT NULL, created INTEGER NOT NULL, last_valid INTEGER NOT NULL, reservation TEXT NOT NULL, result TEXT);
CREATE TABLE IF NOT EXISTS payments(signature TEXT NOT NULL, wallet TEXT NOT NULL, amount TEXT NOT NULL, kind TEXT NOT NULL, PRIMARY KEY(signature, wallet));
CREATE TABLE IF NOT EXISTS rounds(boundary INTEGER PRIMARY KEY, summary TEXT NOT NULL);
`;
// Pots and running totals. All SOL amounts in lamports, HERD in atomic units.
export const POTS=['reward','airdrop','inventory','claimed','paid','buyback','rent','networkFees'];

export class Store{
 constructor(path){
  if(path!==':memory:'){mkdirSync(dirname(path),{recursive:true,mode:0o700});const fresh=!existsSync(path);this.db=new DatabaseSync(path);if(fresh)chmodSync(path,0o600)}
  else this.db=new DatabaseSync(path);
  this.db.exec('PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL; PRAGMA busy_timeout=5000;'+SCHEMA);
  const ins=this.db.prepare('INSERT OR IGNORE INTO pots(name,amount) VALUES(?,?)');
  for(const p of POTS)ins.run(p,'0');
 }
 close(){this.db.close()}
 tx(fn){this.db.exec('BEGIN IMMEDIATE');try{const r=fn();this.db.exec('COMMIT');return r}catch(e){this.db.exec('ROLLBACK');throw e}}

 get(key,fallback=null){const r=this.db.prepare('SELECT value FROM meta WHERE key=?').get(key);return r?JSON.parse(r.value):fallback}
 set(key,value){this.db.prepare('INSERT INTO meta(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value').run(key,JSON.stringify(value))}

 pot(name){return BigInt(this.db.prepare('SELECT amount FROM pots WHERE name=?').get(name).amount)}
 addPot(name,delta){const next=this.pot(name)+BigInt(delta);if(next<0n)throw Error(`Pot ${name} would go negative`);this.db.prepare('UPDATE pots SET amount=? WHERE name=?').run(String(next),name);return next}
 pots(){return Object.fromEntries(this.db.prepare('SELECT name,amount FROM pots').all().map(r=>[r.name,BigInt(r.amount)]))}

 holderState(){
  const wallets=new Map(this.db.prepare('SELECT wallet,last,unweighted FROM wallets').all().map(r=>[r.wallet,{last:BigInt(r.last),unweighted:BigInt(r.unweighted)}]));
  const lots=this.db.prepare('SELECT wallet,time,amount FROM lots ORDER BY id').all().map(r=>({wallet:r.wallet,time:r.time,amount:BigInt(r.amount)}));
  const credits=new Map(this.db.prepare('SELECT wallet,amount FROM credits').all().map(r=>[r.wallet,BigInt(r.amount)]));
  return {wallets,lots,credits};
 }
 saveHolderState({wallets,lots,credits}){
  this.db.exec('DELETE FROM wallets; DELETE FROM lots; DELETE FROM credits;');
  const w=this.db.prepare('INSERT INTO wallets VALUES(?,?,?)'),l=this.db.prepare('INSERT INTO lots(wallet,time,amount) VALUES(?,?,?)'),c=this.db.prepare('INSERT INTO credits VALUES(?,?)');
  for(const [wallet,v] of wallets)w.run(wallet,String(v.last),String(v.unweighted));
  for(const lot of lots)l.run(lot.wallet,lot.time,String(lot.amount));
  for(const [wallet,a] of credits)c.run(wallet,String(a));
 }
 addCredit(wallet,amount){const old=this.db.prepare('SELECT amount FROM credits WHERE wallet=?').get(wallet);this.db.prepare('INSERT INTO credits VALUES(?,?) ON CONFLICT(wallet) DO UPDATE SET amount=excluded.amount').run(wallet,String((old?BigInt(old.amount):0n)+BigInt(amount)))}

 owed(){return new Map(this.db.prepare('SELECT wallet,amount FROM owed').all().map(r=>[r.wallet,BigInt(r.amount)]))}
 addOwed(wallet,delta){
  const old=this.db.prepare('SELECT amount FROM owed WHERE wallet=?').get(wallet);
  const next=(old?BigInt(old.amount):0n)+BigInt(delta);if(next<0n)throw Error('Owed would go negative');
  if(next===0n)this.db.prepare('DELETE FROM owed WHERE wallet=?').run(wallet);
  else this.db.prepare('INSERT INTO owed VALUES(?,?) ON CONFLICT(wallet) DO UPDATE SET amount=excluded.amount').run(wallet,String(next));
 }
 owedTotal(){return [...this.owed().values()].reduce((a,b)=>a+b,0n)}

 delivered(wallet){return Boolean(this.db.prepare('SELECT 1 FROM deliveries WHERE wallet=?').get(wallet))}
 deliveredSet(){return new Set(this.db.prepare('SELECT wallet FROM deliveries').all().map(r=>r.wallet))}
 addDelivery(wallet,amount,signature,time){this.db.prepare('INSERT INTO deliveries VALUES(?,?,?,?)').run(wallet,String(amount),signature,time)}
 addPayment(signature,wallet,amount,kind){this.db.prepare('INSERT INTO payments VALUES(?,?,?,?)').run(signature,wallet,String(amount),kind)}

 journalAdd({signature,kind,boundary,lastValid,reservation}){this.db.prepare("INSERT INTO journal VALUES(?,?,'sent',?,?,?,?,NULL)").run(signature,kind,boundary,Date.now(),lastValid,JSON.stringify(reservation,(k,v)=>typeof v==='bigint'?String(v):v))}
 journalOpen(){return this.db.prepare("SELECT * FROM journal WHERE status='sent' ORDER BY created").all().map(r=>({...r,reservation:JSON.parse(r.reservation)}))}
 journalClose(signature,status,result){this.db.prepare('UPDATE journal SET status=?,result=? WHERE signature=?').run(status,JSON.stringify(result??null,(k,v)=>typeof v==='bigint'?String(v):v),signature)}
 journalRecent(n=20){return this.db.prepare('SELECT signature,kind,status,boundary,created FROM journal ORDER BY created DESC LIMIT ?').all(n)}

 saveRound(boundary,summary){this.db.prepare('INSERT INTO rounds VALUES(?,?) ON CONFLICT(boundary) DO UPDATE SET summary=excluded.summary').run(boundary,JSON.stringify(summary,(k,v)=>typeof v==='bigint'?String(v):v))}
 rounds(n=10){return this.db.prepare('SELECT boundary,summary FROM rounds ORDER BY boundary DESC LIMIT ?').all(n).map(r=>({boundary:r.boundary,...JSON.parse(r.summary)}))}

 // SOL that must still be in the execution wallet: unpaid pots, owed rewards and
 // everything reserved by transactions that are still in flight.
 committedLamports(){
  let inflight=0n;
  for(const j of this.journalOpen())inflight+=BigInt(j.reservation.lamports??0);
  return this.pot('reward')+this.pot('airdrop')+this.owedTotal()+inflight;
 }
 // Every claimed lamport is in exactly one place.
 checkLedger(){
  const p=this.pots();let inflight=0n;
  for(const j of this.journalOpen())inflight+=BigInt(j.reservation.lamports??0);
  const accounted=p.reward+p.airdrop+this.owedTotal()+p.paid+p.buyback+p.rent+inflight;
  if(accounted!==p.claimed)throw Error(`Ledger mismatch: claimed ${p.claimed} but accounted ${accounted}`);
  return true;
 }
}
