import test from 'node:test';
import assert from 'node:assert/strict';
import {measureDeliveryFixture} from './unsigned-delivery-sizing.mjs';
test('reconstructed zero-signature delivery fixtures measure every supported size, up to ten exact 10 HERD destinations',()=>{
 for(let n=1;n<=10;n++){
  const r=measureDeliveryFixture(n);assert.deepEqual(r,{network:'devnet',mode:'fixture-only',recipientCount:n,packetBytes:296+91*n,signatureCount:1,transactionsSent:0});
 }
 for(const n of [0,11,5000,1.5,NaN,'1'])assert.throws(()=>measureDeliveryFixture(n));
});
