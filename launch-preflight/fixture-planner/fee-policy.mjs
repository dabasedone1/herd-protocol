// Fixture-only, prospective allocation of collected fee revenue.
// Gross trading fee: 330 bp; platform assumption: 66 bp; net budget: 264 bp.
// This does not change pool fees, authorize a policy, or move any SOL.
const INTERVAL=900000;
const DENOM=264n;
const checked=(ok,msg)=>{if(!ok)throw Error(msg)};
const aligned=value=>Number.isSafeInteger(value)&&value>=0&&value%INTERVAL===0;
const keys=['airdrop','reward','liquidity','reserve'];
const fields=['version','effectiveAt',...keys].sort();
export function normalizeFeePolicy(p){
 checked(p&&typeof p==='object'&&!Array.isArray(p)&&Object.keys(p).sort().join(',')===fields.join(','),'Invalid fee policy fields');
 checked(Number.isSafeInteger(p.version)&&p.version>=1&&aligned(p.effectiveAt),'Invalid fee policy version or activation boundary');
 for(const k of keys)checked(Number.isSafeInteger(p[k])&&p[k]>=0&&p[k]<=264,'Invalid allocation basis points');
 checked(keys.reduce((sum,k)=>sum+p[k],0)===264,'Allocation must sum to 264 basis points');
 const historical=p.reward===140&&p.reserve===4&&p.airdrop+p.liquidity===120;
 checked(historical||isLaunch(p),'Invalid fee allocation');
 return {version:p.version,effectiveAt:p.effectiveAt,airdrop:p.airdrop,reward:p.reward,liquidity:p.liquidity,reserve:p.reserve};
}
export const LAUNCH_BPS=Object.freeze({gross:330,meteora:66,airdrop:120,reward:144});
const isLaunch=p=>p.reward===LAUNCH_BPS.reward&&p.airdrop===LAUNCH_BPS.airdrop&&p.reserve===0&&p.liquidity===0;
export function launchFeePolicy(effectiveAt){
 return normalizeFeePolicy({version:1,effectiveAt,airdrop:LAUNCH_BPS.airdrop,reward:LAUNCH_BPS.reward,liquidity:0,reserve:0});
}
export function baselineFeePolicy(effectiveAt){return normalizeFeePolicy({version:1,effectiveAt,airdrop:120,reward:140,liquidity:0,reserve:4})}
export function validateSchedule(schedule){
 checked(Array.isArray(schedule)&&schedule.length>0,'Missing fee policy history');
 const canonical=schedule.map(normalizeFeePolicy);
 const first=canonical[0];
 if(isLaunch(first)){
  checked(first.version===1&&canonical.length===1,'Launch fee split is fixed');
  return canonical;
 }
 checked(canonical.every(p=>!isLaunch(p)),'Keep historical campaign separate');
 checked(JSON.stringify(first)===JSON.stringify(baselineFeePolicy(first.effectiveAt)),'Missing original fee policy');
 for(let i=1;i<canonical.length;i++)checked(canonical[i].version===canonical[i-1].version+1&&canonical[i].effectiveAt>canonical[i-1].effectiveAt,'Invalid fee policy history');
 return canonical;
}
export function feePolicyAt(schedule,intervalStart){
 checked(aligned(intervalStart),'Invalid interval start');
 const p=validateSchedule(schedule).filter(x=>x.effectiveAt<=intervalStart).at(-1);
 checked(p,'Fee policy is not active');
 return p;
}
// The proposal is journaled along with the round ending at commitBoundary.
// Earliest activation is the NEXT interval start (commitBoundary).
export function scheduleFeePolicy(schedule,proposal,commitBoundary){
 checked(aligned(commitBoundary),'Invalid policy commit boundary');
 const history=validateSchedule(schedule),p=normalizeFeePolicy(proposal),last=history.at(-1);
 checked(!isLaunch(last)&&!isLaunch(p),"Cannot mix launch and historical policies");
 checked(p.version===last.version+1,'Nonconsecutive fee policy version');
 checked(p.effectiveAt>=commitBoundary&&p.effectiveAt>last.effectiveAt,'Retroactive or conflicting fee policy activation');
 return [...history,p];
}
export function splitPolicyFee(fee,policy){
 const p=normalizeFeePolicy(policy);
 checked(typeof fee==='string'&&/^(0|[1-9]\d{0,19})$/.test(fee),'Invalid fee lamports');
 const n=BigInt(fee);checked(n<=18446744073709551615n,'Fee exceeds u64');
 const air=n*BigInt(p.airdrop)/DENOM,reward=n*BigInt(p.reward)/DENOM,liquidity=n*BigInt(p.liquidity)/DENOM;
 // Assign any fractional lamport remainder to rewards, matching the website worker.
 if(isLaunch(p))return {airdrop:String(air),reward:String(n-air),liquidity:'0',reserve:'0'};
 return {airdrop:String(air),reward:String(reward),liquidity:String(liquidity),reserve:String(n-air-reward-liquidity)};
}
