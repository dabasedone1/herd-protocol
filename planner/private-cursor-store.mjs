// Shared bounded private read-only observation journal storage. No RPC,
// custody or authority. A failed durable write leaves the lock for review.
import {constants} from 'node:fs';
import {open,lstat,realpath,rename,unlink} from 'node:fs/promises';
import {resolve,join} from 'node:path';
const MAX=32*1024*1024;
const check=(ok,m)=>{if(!ok)throw Error(m)};
async function privateDir(dir){
 const p=resolve(dir),s=await lstat(p);
 check(s.isDirectory()&&(s.mode&0o077)===0&&await realpath(p)===p,'Private real cursor directory required');
 return p;
}
async function absent(path){try{await lstat(path);return false}catch(e){if(e.code==='ENOENT')return true;throw e}}
async function idle(dir,file){check(await absent(join(dir,file+'.lock'))&&await absent(join(dir,file+'.tmp')),'Interrupted or active cursor journal write requires review')}
async function syncDir(dir){const fd=await open(dir,constants.O_RDONLY|constants.O_DIRECTORY);try{await fd.sync()}finally{await fd.close()}}
export async function readPrivateCursorState(dir,file,{locked=false}={}){
 dir=await privateDir(dir);
 if(!locked)await idle(dir,file);
 const path=join(dir,file),fd=await open(path,constants.O_RDONLY|constants.O_NOFOLLOW|constants.O_NONBLOCK);
 let value;
 try{
  const s=await fd.stat();check(s.isFile()&&s.nlink===1&&(s.mode&0o077)===0&&s.size>0&&s.size<=MAX,'Private bounded unlinked cursor journal required');
  const b=Buffer.alloc(s.size);let offset=0;
  while(offset<b.length){const {bytesRead}=await fd.read(b,offset,b.length-offset,offset);check(bytesRead>0,'Truncated cursor journal');offset+=bytesRead}
  const end=await fd.stat(),named=await lstat(path);
  check(end.size===s.size&&end.mtimeMs===s.mtimeMs&&end.ctimeMs===s.ctimeMs&&named.ino===s.ino&&named.dev===s.dev&&named.nlink===1,'Cursor journal changed during read');
  value=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(b));
 }finally{await fd.close()}
 if(!locked)await idle(dir,file);
 return value;
}
export async function withPrivateCursorWriter(dir,file,label,fn){
 dir=await privateDir(dir);
 const lock=join(dir,file+'.lock'),tmp=join(dir,file+'.tmp'),fd=await open(lock,'wx',0o600);
 let writing=false,committed=false;
 try{
  check(await absent(tmp),'Interrupted '+label+' journal write requires review');
  await fd.sync();await syncDir(dir);
  const write=async state=>{
   check(!writing,'Cursor journal already written in this operation');
   const data=Buffer.from(JSON.stringify(state));check(data.length>0&&data.length<=MAX,'Cursor journal size limit');
   writing=true;
   const out=await open(tmp,'wx',0o600);
   try{await out.writeFile(data);await out.sync()}finally{await out.close()}
   await rename(tmp,join(dir,file));await syncDir(dir);committed=true;
  };
  return await fn(()=>readPrivateCursorState(dir,file,{locked:true}),write);
 }finally{
  await fd.close();
  // Validation/transport failure before writing leaves the old snapshot;
  // interrupted persistence stays latched; a pre-existing temp independently blocks reads/writes.
  if(committed||!writing){await unlink(lock);await syncDir(dir)}
 }
}
