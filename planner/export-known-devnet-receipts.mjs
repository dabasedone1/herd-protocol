// Fixed devnet campaigns: export public finalized RPC evidence only.
import {pathToFileURL} from 'node:url';
export const GENESIS='EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG';
export const MANIFEST=Object.freeze([
  {
    "campaign": "analytics",
    "label": "ranked-reward",
    "signature": "SL2mcVQeLjQQvEtPFcrWGWGTWPWYE49oB4yKE5svyUwqk9EmEQHadK5519xPhsaYG4XNKCFzqVdLiDqkHeppzmW",
    "slot": 534880692,
    "blockTime": 1797707117
  },
  {
    "campaign": "analytics",
    "label": "holder-buy",
    "signature": "RfBEJPJhDchvBrFEUBr1PHSzrCdgmTz3dscpYq6SkzMSTg6yTvyPcXbnCi7dGdkRrGS5EtfZntQ1CJzC62WVJgz",
    "slot": 534880640,
    "blockTime": 1797707104
  },
  {
    "campaign": "analytics",
    "label": "holder-buy",
    "signature": "3xyhyCY7148AgCjNhPsUVYM1BpeVj4d5PMpQAMkBNJv9Ts96scosuW1WtdGGDwrfY94wrVyCfqD5nz5cyyehLhSh",
    "slot": 534880615,
    "blockTime": 1797707098
  },
  {
    "campaign": "analytics",
    "label": "claim",
    "signature": "2XpB7StmoUFEKahzmMRpubjB7wrayUXMwmZPeBaMLSJ6EM1MJwLQ6nCsYT491Gxa8DatxMVJo1JgFkjPZdQwLx3b",
    "slot": 534879272,
    "blockTime": 1797706776
  },
  {
    "campaign": "analytics",
    "label": "claim",
    "signature": "3w2tythzB26f8gThBjpX7aqhSYiF13WhqZraekg2HET7qoZJnhM4GAyBijBB6KosyeXddM7y8zb6Vk6Jz1xZySgN",
    "slot": 534879246,
    "blockTime": 1797706769
  },
  {
    "campaign": "analytics",
    "label": "buy",
    "signature": "61AefjzQez3TkWd8f1ShdNESU4kb1JB1zJPkbrwRYtd7UawtehwCCTh8zETix7LoazyNhjhsb1dsAnm2XHFFyJKk",
    "slot": 534877700,
    "blockTime": 1797706401
  },
  {
    "campaign": "analytics",
    "label": "migration",
    "signature": "2AHCSZuFoPprZSHz2xTkDKMJUYBXJEqJmD1P1fXTfDkxA3YskWb6behiHTgLW9n6oW8mya3JKfw2hgbH9yr4vUAR",
    "slot": 534877667,
    "blockTime": 1797706393
  },
  {
    "campaign": "analytics",
    "label": "graduate",
    "signature": "2i3xCHsyzbgj3cdbzSu9ko31tULfiWsd8M8yXZfoxjJ6Gugvq1htk6tCmdMm7ukFFeMte2WxM77xDN3ir4u5YtP2",
    "slot": 534877639,
    "blockTime": 1797706386
  },
  {
    "campaign": "analytics",
    "label": "reward",
    "signature": "vTPUXrrd8aN38YNmqV4ta1f41rvrJ9KFEw5yNMdCgwGT2WF8R4dhKdZoYL8aziqrEtsYYq8rWTK6nFeJXVBu4wW",
    "slot": 534877308,
    "blockTime": 1797706307
  },
  {
    "campaign": "analytics",
    "label": "conversion",
    "signature": "GFsFYMFE1TUFuzDbut5mfty6LzqcjZD4XtWfZDPyYkjQgJiRxdguc1dz56EKRzgWtde5xnGobiABg2rreR61uMe",
    "slot": 534877247,
    "blockTime": 1797706292
  },
  {
    "campaign": "analytics",
    "label": "airdrop",
    "signature": "4RxFhvbZirpaW4YudXWnBqYQmChcazsMyefisotJQC2MK1sspL4SnqifDdkEr6D4BkWR73N1K3UBQCFZ7AdzSDcy",
    "slot": 534877195,
    "blockTime": 1797706280
  },
  {
    "campaign": "analytics",
    "label": "buyback",
    "signature": "TdiaDwPZzhfnn9rxN7RE6TpLaKmARk6Rf91ModfMWrtCZJAExP44iTAM342CZmHdEXebuxqhZJALBTPHHwAALjV",
    "slot": 534877119,
    "blockTime": 1797706262
  },
  {
    "campaign": "analytics",
    "label": "claim",
    "signature": "3HdBRbdXFC1dGUVE2TxyNYDbPLcpgGttz4epdXWnkpSfSc3LnPLMreZVp72JG3KfEVC5m3nJMzdqCz2UmRhAEYK1",
    "slot": 534876820,
    "blockTime": 1797706191
  },
  {
    "campaign": "analytics",
    "label": "buy",
    "signature": "2PFrpoAabJcRjJN9w6mLdz4AMCwZ7yZqWBfEF5skEEdP32fuseiz33TnCMNqn7GigofRArodJZqBwDo5LA5wt9s1",
    "slot": 534875562,
    "blockTime": 1797705890
  },
  {
    "campaign": "analytics",
    "label": "launch",
    "signature": "4Yzto53N4Eezj4giPS6Azji54RDMfUsRCj16HDSaF4V5nwEavWXW6E6SNtF9rMQ5AKgiVkp6qDnrk359gT2bDCSs",
    "slot": 534865308,
    "blockTime": 1797703436
  },
  {
    "campaign": "signer",
    "label": "funding",
    "signature": "34WqtajjvGRKLtD1P5eGjtcLYBuU86z6CycRcrCysrqiTv4z95Qemkk6iYiUhsgKbpavzMsY7mawCG8nxi3QaFGF",
    "slot": 534899132,
    "blockTime": 1797711537
  },
  {
    "campaign": "signer",
    "label": "create",
    "signature": "5kRe2F7XBAykVsFQ97BJazrCFAq9LkfezFa2ZRTFdyVG3VZ74Dp4r8YgexfUZ7h9bsRtvmqbHjjDaQkw2fajNKTK",
    "blockTime": 1797711562
  },
  {
    "campaign": "signer",
    "label": "buy-a",
    "signature": "4NBhsV67oKGCvocmpLRh7BsLJ6AQYkPCok4NuKmBe77UYK8MfQNw9DXSVbZZqvwPAj4cJVHw2s8pfDH1rF5jEiK4",
    "blockTime": 1797711698
  },
  {
    "campaign": "signer",
    "label": "buy-b",
    "signature": "46BkeMAJokyg1G7HuHhdJ2efMhDF2RjGNxFKDkHkB9aaDQMMh6jC36tfZjaRBgxZuaULyobFgsFYaitEteXHJpKh",
    "blockTime": 1797711718
  },
  {
    "campaign": "signer",
    "label": "claim-1",
    "signature": "4iRFrp3pHjZ32WLXsvyZf3QDPL5i8HTeNYZykjnrEHGDrcSZfsT8ts3ek3g4N3UdW7NQ6TWfFNJiJhgBJ1UyLMdy",
    "blockTime": 1797711738
  },
  {
    "campaign": "signer",
    "label": "buyback",
    "signature": "3mQMNLt71yDBbby4dPF4wvaAvdPFoEKuJDZBAv3ntF289Hp2BrxLZhU54EjxvLGBRFBCNKufRey8RMFxAwuG37sQ",
    "blockTime": 1797711758
  },
  {
    "campaign": "signer",
    "label": "airdrop",
    "signature": "3wi79aTRfrBmCRw1t4aoM2nWxtoEZo6zF5xH8rHU8kXJ8pwgsM7SheWQNYEWakCm82vaf7rZuJw48L4ZCXTS21zm",
    "blockTime": 1797711776
  },
  {
    "campaign": "signer",
    "label": "conversion",
    "signature": "HKWAQdYRaWnUkPViZV3759muqYdSdfsseAoh8nsGEQXL1q9rQofKGb2jZA7aK8vMn1E4Jzkp6Ztj9vUbJADj6vg",
    "blockTime": 1797711796
  },
  {
    "campaign": "signer",
    "label": "claim-2",
    "signature": "43XHaArEwG28ZBcBgPB2evgvXaDVbwEmPoKBkCinQ6YYGWqiEQXaXVBMLYrTgne5HiDFvXRLUvwot2McW2ycsPvj",
    "blockTime": 1797711814
  },
  {
    "campaign": "signer",
    "label": "reward",
    "signature": "ncookyoCPxNatkGMNEpJ7noSLfZAdxZHa2MGD1nmAa4UzJokZNSdRcBCgdSaBBRSr7Gvxd4WuwPfaVq8KqCRd3L",
    "blockTime": 1797728206
  }
].map(Object.freeze));
const assert=(ok,message)=>{if(!ok)throw new Error(message)};
export async function exportKnownReceipts(call){
 const read=async(method,params)=>{
  const raw=await call(method,params);
  assert(typeof raw==='string','Expected raw JSON-RPC response');
  const parsed=JSON.parse(raw);
  assert(parsed?.jsonrpc==='2.0'&&!parsed.error&&Object.hasOwn(parsed,'result'),'RPC read rejected: '+method);
  return {raw,result:parsed.result};
 };
 const genesis=await read('getGenesisHash',[]);
 assert(genesis.result===GENESIS,'Incorrect network: expected devnet');
 const statuses=await read('getSignatureStatuses',[MANIFEST.map(x=>x.signature),{searchTransactionHistory:true}]);
 assert(statuses.result?.value?.length===MANIFEST.length,'Incomplete status response');
 const receipts=[];
 for(const [i,row] of MANIFEST.entries()){
  const status=statuses.result.value[i];
  assert(status?.confirmationStatus==='finalized'&&status.err===null&&Number.isSafeInteger(status.slot),'Missing successful finalized status: '+row.label);
  const tx=await read('getTransaction',[row.signature,{encoding:'jsonParsed',commitment:'finalized',maxSupportedTransactionVersion:0}]);
  const t=tx.result;
  assert(t?.meta?.err===null&&t.slot===status.slot&&(row.slot===undefined||t.slot===row.slot)&&t.blockTime===row.blockTime&&t.transaction?.signatures?.[0]===row.signature,'Receipt mismatch: '+row.label);
  receipts.push({...row,raw:tx.raw});
 }
 return {schema:1,network:'devnet',scope:'fixed known receipts only; not complete account history',genesis:genesis.raw,statuses:statuses.raw,receipts,transactionsSent:0};
}
async function main(){
 const url=new URL(process.env.HERD_DEVNET_RPC_URL||'https://api.devnet.solana.com');
 assert(url.protocol==='https:'&&!url.username&&!url.password,'HTTPS RPC required');
 let id=0;
 const call=async(method,params)=>{
  const requestId=++id;
  await new Promise(r=>setTimeout(r,350));
  const response=await fetch(url,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({jsonrpc:'2.0',id:requestId,method,params}),redirect:'error',signal:AbortSignal.timeout(20000)});
  assert(response.ok,'RPC HTTP error');
  const raw=await response.text();
  assert(JSON.parse(raw).id===requestId,'RPC response id mismatch');
  return raw;
 };
 const result=await exportKnownReceipts(call);
 process.stdout.write(JSON.stringify(result,null,2)+'\n');
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
 main().catch(()=>{console.error('Devnet export failed: no complete verified receipt bundle produced. Check RPC availability or history support.');process.exitCode=1;});
}
