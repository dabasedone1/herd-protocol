import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,rm,writeFile,readFile,lstat,unlink,symlink} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {readPrivateCursorState,withPrivateCursorWriter} from './private-cursor-store.mjs';
test('private cursor store rejects active reads, inode alias and failed durable transition without replacing the previous snapshot',async t=>{
 const dir=await mkdtemp(join(tmpdir(),'herd-private-cursor-'));t.after(()=>rm(dir,{recursive:true,force:true}));
 const file='cursor.json',path=join(dir,file),run=fn=>withPrivateCursorWriter(dir,file,'fixture',fn);
 await run(async(read,write)=>{await assert.rejects(read(),{code:'ENOENT'});await assert.rejects(readPrivateCursorState(dir,file),/active/);await write({revision:1})});
 assert.deepEqual(await readPrivateCursorState(dir,file),{revision:1});
 const bytes=await readFile(path);
 await assert.rejects(run(async(read,write)=>{assert.deepEqual(await read(),{revision:1});await writeFile(path+'.tmp','injected collision',{mode:0o600,flag:'wx'});await write({revision:2})}),{code:'EEXIST'});
 assert.deepEqual(await readFile(path),bytes);assert((await lstat(path+'.lock')).isFile());
 await assert.rejects(readPrivateCursorState(dir,file),/active/);await assert.rejects(run(async()=>{}),{code:'EEXIST'});
 // Explicit local fixture cleanup, not an automatic recovery policy.
 await unlink(path+'.lock');await unlink(path+'.tmp');
 await symlink(path,join(dir,'alias.json'));await assert.rejects(readPrivateCursorState(dir,'alias.json'));
 assert.deepEqual(await readPrivateCursorState(dir,file),{revision:1});
});
