// Offline candidate-only transfer. No network client, signer or Railway configuration.
import {lstatSync,realpathSync,existsSync} from 'node:fs';
import {dirname,resolve,sep} from 'node:path';
import {fileURLToPath} from 'node:url';
import {CANDIDATE_LIMITS,initializeCandidateInventory,importCandidateInventory,readCandidateInventory,readCandidateCheckpoint} from '../planner/candidate-inventory.mjs';
const check=(ok,m)=>{if(!ok)throw Error(m)};
const repo=realpathSync(fileURLToPath(new URL('..',import.meta.url)));
function privatePath(raw){
 check(typeof raw==='string'&&raw.length>0,'Missing private path');
 const p=resolve(raw),dir=dirname(p),st=lstatSync(dir);
 check(st.isDirectory()&&(st.mode&0o077)===0&&realpathSync(dir)===dir,'Use a private non-symlink directory');
 check(p!==repo&&!p.startsWith(repo+sep),'Keep private candidate files outside the repository');
 return p;
}
function run(args){
 const flags=new Map(),allowed=new Set(['--db','--csv','--campaign','--revision','--sha256']);
 let initialize=false;
 for(let i=0;i<args.length;i++){
  const flag=args[i];
  if(flag==='--initialize'){check(!initialize,'Duplicate initialization flag');initialize=true;continue}
  check(allowed.has(flag)&&!flags.has(flag)&&i+1<args.length,'Invalid or duplicate option');
  flags.set(flag,args[++i]);
 }
 check(flags.size===allowed.size,'Required: --db --csv --campaign --revision --sha256 [--initialize]');
 const scope={network:'devnet',mode:'candidate-only',campaign:flags.get('--campaign')};
 const revisionText=flags.get('--revision'),revision=Number(revisionText),expectedDigest=flags.get('--sha256');
 check(/^[A-Za-z0-9_-]{1,100}$/.test(scope.campaign)&&/^[1-9][0-9]*$/.test(revisionText)&&Number.isSafeInteger(revision)&&/^[a-f0-9]{64}$/.test(expectedDigest),'Invalid transfer manifest');
 const db=privatePath(flags.get('--db')),csvPath=privatePath(flags.get('--csv'));
 check(db!==csvPath,'Separate database and checkpoint required');
 const f=lstatSync(csvPath);check(f.isFile()&&f.nlink===1&&(f.mode&0o077)===0&&f.size>0&&f.size<=CANDIDATE_LIMITS.csvBytes,'Private bounded checkpoint required');
 if(existsSync(db)){const d=lstatSync(db);check(d.isFile()&&d.nlink===1&&(d.mode&0o077)===0,'Private unlinked database required')}
 if(initialize){
  check(!existsSync(db),'Initialization never overwrites an existing database');
  // Validate manifest and schema before creating a database. Import checks
  // the pinned descriptor again, including digest, inside its own boundary.
  readCandidateCheckpoint(csvPath,{expectedDigest,requirePrivateSource:true});
  initializeCandidateInventory(db,scope);
 }
 const imported=importCandidateInventory(db,scope,{csvPath,revision,expectedDigest,requirePrivateSource:true});
 const verified=readCandidateInventory(db,scope);
 check(verified.revision===revision&&verified.digest===expectedDigest&&verified.eligibleRecipients===0&&verified.transactionsSent===0,'Private database readback mismatch');
 return {...verified,status:imported.status,inserted:imported.inserted,remoteImported:false};
}
try{console.log(JSON.stringify(run(process.argv.slice(2))))}
catch{console.error('Candidate import rejected; check private paths, saved revision, digest, schema and campaign. No payment attempted.');process.exitCode=1}
