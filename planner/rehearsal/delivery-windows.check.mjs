import test from 'node:test';
import assert from 'node:assert/strict';
import {PublicKey} from '@solana/web3.js';
import {inspectDeliveryWindows} from './delivery-windows.mjs';
test('5000 unique delivery-only destinations fit ordered unsigned packets',()=>{
 const keys=Array.from({length:5000},(_,i)=>new PublicKey(i+100));
 const frames=inspectDeliveryWindows(keys);
 let next=0;
 for(const frame of frames){
  assert.equal(frame.start,next);
  assert(frame.bytes<=1232 && frame.end>next);
  next=frame.end;
 }
 assert.equal(next,5000);
 console.log({packets:frames.length,first:frames[0],last:frames.at(-1)});
 assert.throws(()=>inspectDeliveryWindows([...keys,new PublicKey(5101)]));
 assert.throws(()=>inspectDeliveryWindows([keys[0],keys[0]]));
 assert.deepEqual(inspectDeliveryWindows([]),[]);
});

