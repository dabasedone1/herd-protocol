// Private research-candidate import. Never an eligibility, payment or signer store.
import {DatabaseSync} from 'node:sqlite';
import {AsyncLocalStorage} from 'node:async_hooks';
import {createHash} from 'node:crypto';
import {readSync,lstatSync,fstatSync,openSync,closeSync,constants,realpathSync} from 'node:fs';
import {dirname,resolve} from 'node:path';
import {TESTNET} from '../analytics.mjs';
import {SIGNER_SCOPE} from './fixed-receipt-reconcile.mjs';
import {readDiscoveryRanking} from './discovery-index.mjs';
import {readDeliveryExclusions} from './delivery-exclusion-index.mjs';
import {observeDevnetWalletBalances} from './wallet-observation.mjs';
import {planAirdrop} from '../airdrop-plan.mjs';

const check=(x,m)=>{if(!x)throw Error(m)};
const nat=x=>Number.isSafeInteger(x)&&x>=0;
const hash=x=>createHash('sha256').update(x).digest('hex');
const ordered=x=>Array.isArray(x)?x.map(ordered):x&&typeof x==='object'?Object.fromEntries(Object.keys(x).sort().map(k=>[k,ordered(x[k])])):x;
const B58='123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';
function canonicalBase58(x,size,min,max){
 if(typeof x!=='string'||x.length<min||x.length>max)return false;
 let n=0n;for(const c of x){const i=B58.indexOf(c);if(i<0)return false;n=n*58n+BigInt(i)}
 let leading=0;while(x[leading]==='1')leading++;
 const bytes=n===0n?0:Math.ceil(n.toString(2).length/8);
 return leading+bytes===size;
}
export function canonicalWallet(x){return canonicalBase58(x,32,32,44)}

const custody=[TESTNET.treasury,TESTNET.mint,TESTNET.dbc,TESTNET.damm,TESTNET.quote,...TESTNET.holders,SIGNER_SCOPE.address,SIGNER_SCOPE.treasury,SIGNER_SCOPE.mint,SIGNER_SCOPE.pool,
 '11111111111111111111111111111111'];
const fixedExcluded=[...new Set(custody)];
const header='priority_rank,wallet,inventory_cohort,evidenced_platforms,activity_as_reported,activity_hours_approx,activity_priority,profit_status,profit_window_days,volume_usd_approx,realized_pnl_usd_approx,profit_platform,source_rank,source_sort,source_displayed_trade_count,source,observed_date_Bali,ranking_score,eligibility_status,additional_evidence_json'.split(',');
const candidateOnly='candidate only; onchain payout eligibility, optout and delivery checks pending';
export const CANDIDATE_LIMITS=Object.freeze({csvBytes:192*1024*1024,activeRows:160000,persistedRows:200000,snapshotBytes:256*1024*1024});
const {csvBytes:MAX_BYTES,activeRows:MAX_ROWS,persistedRows:MAX_PERSISTED}=CANDIDATE_LIMITS;
const trackerSource=x=>typeof x==='string'&&/^https:\/\/www\.solanatracker\.io\/leaderboard\/(pnl|axiom|fomo|pumpfun|gmgn|photon|terminal|bloom)$/.test(x);
const thriveVenue=x=>typeof x==='string'?(/^https:\/\/thrive\.fi\/leaderboards\/(photon|bloom)$/.exec(x)?.[1]??null):null;
const dedgeSource=x=>x==='https://app.dedge.pro/wallets';
const source=x=>trackerSource(x)||thriveVenue(x)!==null||dedgeSource(x);
// The broader research inventory may retain a provider trade-count report
// without profit/volume or an individual last-trade timestamp. This is not
// interchangeable with the older attributed PnL schemas.
const recentThriveVenue=x=>typeof x==='string'?(/^https:\/\/thrive\.fi\/leaderboards\/(photon|bloom|gmgn)$/.exec(x)?.[1]??null):null;
const recentDedgeSort=x=>typeof x==='string'?(/^https:\/\/app\.dedge\.pro\/wallets(?:\/(bots|win-rate))?$/.test(x)?(x.split('/').at(-1)):null):null;
const recentCohort=x=>/^new candidate \d{4}-\d{2}-\d{2}; broad recent trade evidence$/.test(x);
const recentKeys=['platform','source','wallet_link','source_rank','source_sort','source_displayed_trade_count','trade_count_window_days','board_or_report_updated_utc','activity_as_reported','activity_hours_approx','coverage_caveat','observed_date_Bali'];

const numeric=x=>typeof x==='string'&&/^(?:0|[1-9][0-9]*)(?:\.[0-9]+)?$/.test(x)&&Number.isFinite(Number(x));
const positiveInt=x=>/^[1-9][0-9]*$/.test(x)&&nat(Number(x));
const date=x=>/^\d{4}-\d{2}-\d{2}$/.test(x)&&Number.isFinite(Date.parse(x))&&new Date(Date.parse(x)).toISOString().slice(0,10)===x;
const scopes=x=>{check(x?.network==='devnet'&&x.mode==='candidate-only'&&typeof x.campaign==='string'&&/^[A-Za-z0-9_-]{1,100}$/.test(x.campaign),'Devnet candidate-only scope required');return {network:x.network,mode:x.mode,campaign:x.campaign}};
const safeText=x=>x.length>0&&x.length<=512&&!/[\x00-\x1f\x7f]/.test(x);
// Thrive board evidence is provider-attributed aggregate 24h activity, not an
// individual last-trade timestamp. Keep the conservative research age, and
// require the companion 24h window/board timestamp, attribution and count.
const monthNames=['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'];
function validThriveEvidence(e){
 const venue=thriveVenue(e.source),time=e.board_updated_utc;
 if(!venue||typeof time!=='string'||!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/.test(time)||!Number.isFinite(Date.parse(time)))return false;
 const d=new Date(time);if(d.toISOString()!==time.replace('Z','.000Z'))return false;
 const period=e.period_days;if(![1,7].includes(period)||e.selected_period_days!==period)return false;
 const stamp=`${monthNames[d.getUTCMonth()]} ${d.getUTCDate()} ${time.slice(11,16)} UTC; individual last trade time unknown`;
 const reported=period===1?`at least five swaps in 24h board updated ${stamp}`:`at least 20 swaps in selected 7d board, latest included swap globally ${stamp}`;
 const baliDate=new Date(d.getTime()+8*3600000).toISOString().slice(0,10),days=(Date.parse(e.observed_date_Bali)-Date.parse(baliDate))/86400000;
 return e.activity_as_reported===reported&&e.source_displayed_platform===venue&&e.platform===venue+'; provider fee attribution'&&e.metric_window_verified===true&&e.source_sort==='realized'&&date(e.observed_date_Bali)&&days>=0&&days<=7&&typeof e.activity_hours_approx==='number'&&Number.isFinite(e.activity_hours_approx)&&e.activity_hours_approx>=period*24+Math.max(0,days-1)*24&&e.activity_hours_approx<=(period===1?168:720)&&(period===1?typeof e.source_displayed_trade_count==='string'&&positiveInt(e.source_displayed_trade_count):Number.isSafeInteger(e.source_displayed_trade_count))&&Number(e.source_displayed_trade_count)>=(period===1?5:20)&&typeof e.coverage_caveat==='string'&&safeText(e.coverage_caveat)&&e.coverage_caveat.includes('not independently audited');
}
function matchingThrivePrimary(e,{url,asOf,activity,hours,priority,window,sort,trades,sourceRank,platforms,profitPlatform}){
 return e.source===url&&e.observed_date_Bali===asOf&&e.activity_as_reported===activity&&e.activity_hours_approx===Number(hours)&&priority===(e.period_days===1?'within 7d':'7d board; conservative age within 30d')&&window===String(e.period_days)&&sort==='realized'&&positiveInt(trades)&&Number(trades)===Number(e.source_displayed_trade_count)&&Number.isSafeInteger(e.source_rank)&&Number(sourceRank)===e.source_rank&&platforms===e.platform&&profitPlatform===e.platform;
}

// Cached dEdge evidence is explicitly SOL-denominated research, never USD
// profit, verified cost basis, or on-chain recipient eligibility.
const dedgePlatform='pumpfun/pumpswap; dEdge provider coverage';
const dedgeProfit='provider-reported positive realized SOL over 7d; USD equivalent unknown; cost basis not independently audited';
const dedgePriority='within 7d; conservative age estimate';
function validDedgeEvidence(e){
 const match=/^dEdge last trade displayed ([1-9]\d*)([mhd]); cached report updated (\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z); conservative age bound estimates report lag and rounding; ([1-9]\d*) closed trades over 15d$/.exec(e.activity_as_reported);
 if(!match||!date(e.observed_date_Bali)||match[3]!==e.report_updated_utc||!Number.isFinite(Date.parse(match[3])))return false;
 const report=Date.parse(match[3]),baliStart=Date.parse(e.observed_date_Bali)-8*3600000;
 if(new Date(report).toISOString()!==match[3].replace('Z','.000Z')||report>=baliStart+86400000)return false;
 const unit={m:1/60,h:1,d:24}[match[2]],minAge=(Number(match[1])+1)*unit+Math.max(0,baliStart-report)/3600000;
 return e.platform===dedgePlatform&&e.period_days===7&&e.metric_window_verified===true&&e.provider_copy_check==='pass'&&e.source_methodology==='https://app.dedge.pro/developers'&&e.source_sort==='net_sol_15d'&&e.trade_count_window_days===15&&Number.isSafeInteger(e.source_displayed_trade_count)&&e.source_displayed_trade_count>=100&&e.source_displayed_trade_count===Number(match[4])&&Number.isSafeInteger(e.source_rank)&&e.source_rank>0&&Number.isFinite(e.realized_pnl_sol_approx)&&e.realized_pnl_sol_approx>0&&e.realized_pnl_usd_approx===null&&e.volume_usd_approx===null&&Number.isFinite(e.win_rate_pct)&&e.win_rate_pct>=0&&e.win_rate_pct<=100&&Number.isFinite(e.activity_hours_approx)&&e.activity_hours_approx>=minAge&&e.activity_hours_approx<=168&&typeof e.coverage_caveat==='string'&&safeText(e.coverage_caveat)&&e.coverage_caveat.includes('15d net SOL is not realized PnL')&&e.coverage_caveat.includes('independent cost basis not audited')&&e.coverage_caveat.includes('USD profit and volume unknown');
}
function matchingDedgePrimary(e,{url,asOf,activity,hours,priority,profit,window,volume,pnl,sort,trades,sourceRank,platforms,profitPlatform}){
 return e.source===url&&e.observed_date_Bali===asOf&&e.activity_as_reported===activity&&e.activity_hours_approx===Number(hours)&&priority===dedgePriority&&profit===dedgeProfit&&window==='7'&&volume===''&&pnl===''&&sort==='net_sol_15d'&&positiveInt(trades)&&Number(trades)===e.source_displayed_trade_count&&Number(sourceRank)===e.source_rank&&platforms===e.platform&&profitPlatform===e.platform;
}

// Broad-activity research deliberately does not require positive profit.
// Unverified venue/window amounts stay blank and the supplied ordering is
// rank-only (neutral numeric score for storage, never a profitability score).
const broadCohort=x=>/^new candidate \d{4}-\d{2}-\d{2}; broad activity criteria(?:; (?:recovered|fresh) \d{4}-\d{2}-\d{2} public observations)?$/.test(x);
function broadTrackerRow({cohort,url,asOf,platforms,profitPlatform,activity,hours,priority,profit,window,volume,pnl,sourceRank,sort,trades,score},extra){
 if(!trackerSource(url)||!broadCohort(cohort)||score!==''||!date(asOf)||!numeric(hours))return false;
 const m=/^(\d+)([mhd])$/.exec(activity);if(!m)return false;
 const h=Number(hours),calc=Number(m[1])*({m:1/60,h:1,d:24}[m[2]]);
 if(!Number.isFinite(calc)||Math.abs(h-calc)>1e-9||h>2160)return false;
 const unknown=window==='',label=h<=24?'within 24h':h<=168?'within 7d':h<=720?'within 30d':'within 90d';
 if(priority!==label+(unknown?' at observation':''))return false;
 return extra.some(e=>{
  if(e.source!==url||e.observed_date_Bali!==asOf||e.platform!==platforms||profitPlatform!==platforms||e.activity_as_reported!==activity||e.activity_hours_approx!==h||e.source_rank!==sourceRank||e.source_sort!==sort||e.source_displayed_trade_count!==trades)return false;
  if(unknown)return h<=168&&platforms==='solana-general; venue not verified'&&volume===''&&pnl===''&&profit==='unknown; provider displayed amounts with unverified metric window; not independently audited'&&e.metric_window_verified===false&&[1,7,14].includes(e.selected_period_days)&&['solana-general','axiom','fomo','pumpfun','gmgn','photon','terminal','bloom'].includes(e.source_displayed_platform)&&typeof e.source_displayed_volume==='string'&&safeText(e.source_displayed_volume)&&typeof e.source_displayed_realized_pnl==='string'&&safeText(e.source_displayed_realized_pnl)&&typeof e.coverage_caveat==='string'&&e.coverage_caveat.includes('metric window unverified; amounts not used as verified PnL/volume.');
  const n=Number(pnl),signed=/^-?(?:0|[1-9][0-9]*)(?:\.[0-9]+)?$/.test(pnl)&&Number.isFinite(n);
  return url.endsWith('/pnl')&&platforms==='solana-general'&&window==='90'&&e.period_days===90&&numeric(volume)&&signed&&e.volume_usd_approx===Number(volume)&&e.provider_realized_pnl_usd_approx===n&&profit===`provider-reported ${n>0?'positive':n<0?'negative':'zero'} realized PnL; not independently audited`;
 });
}

function recentProviderEvidence(e,w){
 if(!e||typeof e!=='object'||Array.isArray(e)||Object.keys(e).length!==recentKeys.length||!recentKeys.every(k=>Object.hasOwn(e,k)))return false;
 const venue=recentThriveVenue(e.source),sort=recentDedgeSort(e.source),time=e.board_or_report_updated_utc;
 if(!venue&&!sort||typeof time!=='string'||!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\+00:00$/.test(time)||!Number.isFinite(Date.parse(time))||!date(e.observed_date_Bali))return false;
 const d=new Date(time);
 if(d.toISOString()!==time.replace('+00:00','.000Z'))return false;
 const start=Date.parse(e.observed_date_Bali)-8*3600000,period=venue?1:15;
 if(d.getTime()>=start+86400000)return false;
 const minimum=period*24+Math.max(0,start-d.getTime())/3600000;
 if(!Number.isFinite(e.activity_hours_approx)||e.activity_hours_approx<minimum||e.activity_hours_approx>(venue?168:720)||!Number.isSafeInteger(e.source_rank)||e.source_rank<1||!Number.isSafeInteger(e.source_displayed_trade_count)||e.source_displayed_trade_count<(venue?5:20)||e.trade_count_window_days!==period)return false;
 const count=e.source_displayed_trade_count;
 if(venue){
  const stamp=`${monthNames[d.getUTCMonth()]} ${d.getUTCDate()}, ${time.slice(11,16)} UTC`;
  return time.slice(17,19)==='00'&&e.platform===venue+'; provider fee attribution'&&e.source_sort==='provider PnL ranking'&&e.wallet_link==='https://thrive.fi/leaderboards/wallet/solana/'+w&&e.activity_as_reported===`${count} provider-reported swaps in displayed 24h board; board last included swap ${stamp}; individual last trade unknown`&&e.coverage_caveat==='Provider credits trade signers through app fee attribution; board coverage may be shorter than 24h; wallet detail link resolves the full public address. PnL/volume not independently verified and not used.';
 }
 return e.platform==='pumpfun/pumpswap; provider coverage'&&e.source_sort===sort&&e.wallet_link==='https://app.dedge.pro/w/'+w&&e.activity_as_reported===`${count} provider-reported closed trades in 15d report updated ${time.replace('+00:00','Z')}; individual last trade unknown`&&e.coverage_caveat==='Provider 15d closed trade history and cached report date; exact individual last-trade time, USD volume and profitability unverified.';
}
function recentProviderRow({w,cohort,url,asOf,platforms,profitPlatform,activity,hours,priority,profit,window,volume,pnl,sourceRank,sort,trades,score,status},extra){
 if(cohort!==`new candidate ${asOf}; broad recent trade evidence`||!date(asOf)||!numeric(hours)||!positiveInt(sourceRank)||!positiveInt(trades)||profit!=='unknown; not independently audited'||[window,volume,pnl,score].some(x=>x!=='')||status!==candidateOnly)return false;
 const label=recentThriveVenue(url)?'within 7d; conservative provider window bound':'within 30d; conservative provider window bound';
 return priority===label&&extra.some(e=>recentProviderEvidence(e,w)&&e.source===url&&e.observed_date_Bali===asOf&&e.platform===platforms&&e.platform===profitPlatform&&e.activity_as_reported===activity&&e.activity_hours_approx===Number(hours)&&e.source_rank===Number(sourceRank)&&e.source_sort===sort&&e.source_displayed_trade_count===Number(trades));
}

// Provider archive research only: observed time/count/rank are not verified
// on-chain activity, profit, volume or a right to receive an airdrop.
const radarCohort=x=>/^new candidate \d{4}-\d{2}-\d{2}; SolRadar observed activity$/.test(x);
const radarBase='https://www.sol-radar.com/top-solana-traders';
function radarWindow(url){
 if(url===radarBase)return 24;
 if(!url.startsWith(radarBase+'?'))return null;
 const pairs=url.slice(radarBase.length+1).split('&'),seen=new Set();let window=24;
 for(const pair of pairs){
  const m=/^(page|window)=([a-z0-9]+)$/.exec(pair);
  if(!m||seen.has(m[1]))return null;
  seen.add(m[1]);
  if(m[1]==='page'){if(!positiveInt(m[2])||Number(m[2])>1000)return null}
  else {if(!['7d','30d'].includes(m[2]))return null;window=m[2]==='7d'?168:720}
 }
 return window;
}
const radarKeys=['source','source_displayed_trade_count','source_activity_window','source_rank','source_reported_last_active','coverage_caveat'];
const radarLegacyKeys=[...radarKeys,'source_wallet_url','source_displayed_volume','source_sort','source_reported_tokens'];
function validRadarRow({w,cohort,url,asOf,platforms,profitPlatform,activity,hours,priority,profit,window,volume,pnl,sourceRank,sort,trades,score,status},e){
 const period=radarWindow(url),legacy=period===24||period===168,keys=legacy?radarLegacyKeys:radarKeys;
 if(!period||!e||typeof e!=='object'||Array.isArray(e)||Object.keys(e).length!==keys.length||!keys.every(k=>Object.hasOwn(e,k)))return false;
 const m=/^([1-9]\d*|0)([mhd]) ago$/.exec(activity),age=activity==='just now'?0:m?Number(m[1])*({m:1/60,h:1,d:24}[m[2]]):NaN;
 if(!date(asOf)||cohort!==`new candidate ${asOf}; SolRadar observed activity`||platforms!=='Solana; venue not verified'||profit!=='unknown; activity archive does not establish PnL'||[profitPlatform,window,volume,pnl,score].some(x=>x!=='')||status!==candidateOnly||!numeric(hours)||!Number.isFinite(age)||age>period||Math.abs(age-Number(hours))>1e-9&&Math.abs(Math.round(age*10000)/10000-Number(hours))>1e-9||priority!==(age<=24?'within 24h at observation':'within 30d at observation')||!positiveInt(sourceRank)||!positiveInt(trades))return false;
 if(e.source!==url||e.source_rank!==Number(sourceRank)||e.source_displayed_trade_count!==Number(trades)||e.source_reported_last_active!==activity||e.source_activity_window!==({24:'24 hours',168:'7 days',720:'30 days'}[period]))return false;
 if(legacy)return sort==='observed trades / activity'&&e.source_sort==='activity rank'&&typeof e.source_displayed_volume==='string'&&safeText(e.source_displayed_volume)&&nat(e.source_reported_tokens)&&(e.source_wallet_url===''||e.source_wallet_url==='https://www.sol-radar.com/wallet?address='+w)&&e.coverage_caveat==='SolRadar observed trade archive; not complete trade history, not verified profitability or full volume, no individual RPC validation';
 return sort==='observed trade count'&&e.coverage_caveat==='SolRadar observed trade archive; not complete trade history, no verified profitability or volume, no individual RPC validation';
}

// Explicit activity-only provider schemas from newer private research revisions.
// No display-only amounts are admitted as profit, volume, or holding evidence.
// A missing individual age is represented internally by the conservative
// provider window upper bound, not an invented last-trade timestamp.
const activityCohort=x=>/^new candidate \d{4}-\d{2}-\d{2}; (tracker observed trade activity|vybe observed trade activity|SolanaTracker 14D)$/.exec(x)?.[1]??null;
const trackerPnl='https://www.solanatracker.io/leaderboard/pnl',vybeUrl='https://solana-top-traders-api.vybenetwork.com/';
const activityCaveat='Provider indexed wallet trader data; not independent RPC account validation, cost basis, or payout eligibility.';
const tracker14Caveat='provider leaderboard; not complete trade history, no verified profitability or volume, no individual RPC validation';
const exactKeys=(e,keys)=>e&&typeof e==='object'&&!Array.isArray(e)&&Object.keys(e).length===keys.length&&keys.every(k=>Object.hasOwn(e,k));
const positiveDisplayed=x=>x.length<=32&&/^\d+(?:\.\d+)?[KMB]?$/.test(x)&&Number.isFinite(Number(x.replace(/[KMB]$/,'')))&&Number(x.replace(/[KMB]$/,''))>0;
function activityOnlyAge({cohort,asOf,platforms,activity,hours,priority,profit,window,volume,pnl,profitPlatform,sourceRank,sort,trades,url,score,status},e){
 const kind=activityCohort(cohort);
 check(kind&&date(asOf)&&cohort===`new candidate ${asOf}; ${kind}`&&platforms==='Solana; venue not verified'&&[window,volume,pnl,profitPlatform,score].every(x=>x==='')&&status===candidateOnly&&positiveInt(sourceRank)&&positiveDisplayed(trades),'Invalid activity-only candidate research row');
 if(kind==='vybe observed trade activity'){
  check(url===vybeUrl&&profit==='unknown; only provider trade activity recorded'&&sort==='realized PnL; activity only recorded'&&hours===''&&positiveInt(trades)&&exactKeys(e,['window_days','token_mint','source_rank','source_trade_count_30d','source_trade_count_24h','source','observation_date','coverage_caveat'])&&e.window_days===30&&canonicalWallet(e.token_mint)&&e.source_rank===Number(sourceRank)&&e.source_trade_count_30d===Number(trades)&&nat(e.source_trade_count_24h)&&e.source_trade_count_24h<=e.source_trade_count_30d&&e.source===url&&e.observation_date===asOf&&e.coverage_caveat===activityCaveat,'Invalid Vybe activity-only evidence');
  const recent=e.source_trade_count_24h>0;
  check(activity===(recent?'traded within 24h (provider)':'traded within 30d (provider); exact last trade unknown')&&priority===(recent?'within 24h at observation':'within 30d at observation'),'Inconsistent provider activity window');
  return recent?24:720;
 }
 check(url===trackerPnl&&numeric(hours),'Invalid tracker activity-only source or age');
 const newer=kind==='SolanaTracker 14D';
 const m=(newer?/^(\d+)([mhd]) ago$/:/^(\d+)([mhd])$/).exec(activity),age=m?Number(m[1])*({m:1/60,h:1,d:24}[m[2]]):NaN;
 check(Number.isFinite(age)&&age<=336&&(Math.abs(age-Number(hours))<1e-9||Math.abs(Math.round(age*10000)/10000-Number(hours))<1e-9)&&priority===(age<=24?'within 24h at observation':age<=168?'within 7d at observation':'within 30d at observation'),'Inconsistent tracker activity age');
 if(newer){
  const legacyKeys=['source','source_activity_window','source_rank','source_displayed_trade_count','source_reported_last_active','coverage_caveat'];
  // Historical rows omitted sort in their companion; only their original
  // descending primary form is allowed. New asc/desc rows must bind both.
  const sortVerified=exactKeys(e,legacyKeys)?sort==='ROI descending, 14D':exactKeys(e,[...legacyKeys,'source_sort'])&&['ROI ascending, 14D','ROI descending, 14D'].includes(sort)&&e.source_sort===sort;
  check(profit==='unknown; numeric PnL not captured'&&sortVerified&&e.source===url&&e.source_activity_window==='14 days'&&e.source_rank===Number(sourceRank)&&e.source_displayed_trade_count===trades&&e.source_reported_last_active===activity&&e.coverage_caveat===tracker14Caveat,'Invalid tracker 14D activity-only evidence');
 }else check(profit==='unknown; only provider trade activity recorded'&&sort==='trades'&&exactKeys(e,['window_days','source_rank','last_active_as_reported','displayed_trades','source','observation_date','coverage_caveat'])&&e.window_days===14&&e.source_rank===Number(sourceRank)&&e.last_active_as_reported===activity&&e.displayed_trades===trades&&e.source===url&&e.observation_date===asOf&&e.coverage_caveat===activityCaveat,'Invalid tracker trade activity-only evidence');
 return Number(hours);
}

// Reported archive observations are research metadata only. No provider
// signature or asset claim is promoted to finalized devnet evidence.
const archiveCohort=x=>/^new candidate \d{4}-\d{2}-\d{2}; (Shrine decoded swap|SolNook reported creator sale)$/.exec(x)?.[1]??null;
const archiveOnly='candidate only; payout eligibility, optout, delivery, onchain account and behavior checks pending';
const shrineProtocols=new Set(['PUMPSWAP','METEORA','PUMPFUN','METEORA_DBC','PUMPFUN_MAYHEM','BONK','STONKFUN']);
const shrineEvidence='fee payer agrees with tradersInvolved and breakdown.trader; provider decoded swap; not independently verified on-chain';
const solNookUrl='https://huggingface.co/datasets/fengwbd/solana-pumpfun-unbiased-ticks';
const solNookCaveat='provider recorded creator sale, not independently confirmed on-chain; pool total_swaps is not wallet trade count; curated nonrepresentative sample; rapid creator exits may be bots or serial launchers; PnL and recipient eligibility unknown';
const u64Positive=x=>typeof x==='string'&&/^[1-9]\d{0,19}$/.test(x)&&BigInt(x)<2n**64n;
const isoTime=x=>typeof x==='string'&&/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,9})?(?:Z|\+00:00)$/.test(x)&&date(x.slice(0,10))&&Number.isFinite(Date.parse(x));
function archiveAge({cohort,asOf,platforms,activity,hours,priority,profit,window,volume,pnl,profitPlatform,sourceRank,sort,trades,url,score,status},e){
 const kind=archiveCohort(cohort),age=Number(hours);
 check(kind&&date(asOf)&&cohort===`new candidate ${asOf}; ${kind}`&&numeric(hours)&&age<=720&&profit==='unknown; no PnL or cost basis'&&[window,volume,pnl,profitPlatform,sourceRank,trades,score].every(x=>x==='')&&status===archiveOnly,'Invalid provider archive candidate research row');
 const day=Date.parse(asOf)-8*3600000;
 const expectedPriority=age<=24?'within 24h at observation':age<=168?'within 7d at observation':age<=336?'within 14d at observation':'within 30d at observation';
 check(priority===expectedPriority,'Provider archive age priority mismatch');
 if(kind==='Shrine decoded swap'){
  const match=/^https:\/\/replay\.shrine\.trade\/pump\/(\d{4})\/(\d{2})\/(\d{2})\/(\d{2})\.jsonl\.zst$/.exec(url);
  const datePart=match?match.slice(1,4).join('-'):'',hour=match?Number(match[4]):-1;
  const start=Date.parse(datePart)+hour*3600000;
  check(match&&date(datePart)&&hour>=0&&hour<24&&exactKeys(e,['source','signature','slot','timestamp','action','protocol','mint','pool','quoteMint','tokenAmountRaw','quoteAmountRaw','evidence'])&&e.source===url&&canonicalBase58(e.signature,64,64,88)&&nat(e.slot)&&e.slot>0&&nat(e.timestamp)&&e.timestamp*1000>=start&&e.timestamp*1000<start+3600000&&['buy','sell'].includes(e.action)&&shrineProtocols.has(e.protocol)&&platforms===e.protocol+'; Shrine provider reported'&&sort==='latest matched signer/trader swap first'&&canonicalWallet(e.pool)&&canonicalWallet(e.quoteMint)&&u64Positive(e.tokenAmountRaw)&&u64Positive(e.quoteAmountRaw)&&e.evidence===shrineEvidence,'Invalid Shrine archive evidence');
  // BONK rows may explicitly omit the provider asset identifier. Empty
  // means unknown, not a valid mint; only independent devnet screening can
  // supply real chain evidence. Reject every nonempty malformed identifier.
  check(canonicalWallet(e.mint)||(e.protocol==='BONK'&&e.mint===''),'Invalid Shrine reported mint');
  check(isoTime(activity)&&Date.parse(activity)===e.timestamp*1000&&start+7200000>=day&&start+7200000<day+86400000&&Math.abs(age-(start+7200000-e.timestamp*1000)/3600000)<=0.000050001,'Inconsistent Shrine reported time/age');
 }else{
  check(url===solNookUrl&&platforms==='Pump.fun; SolNook provider reported'&&sort==='latest reported creator sale first'&&exactKeys(e,['source','source_dataset','source_revision','archive_date_utc','creator_sale_within_60s','creator_first_sell_ms','token_mint','curve','launch_at_utc','pool_total_swaps','coverage_caveat'])&&e.source===url&&e.source_dataset==='SolNook curated 500-row daily Pump.fun launch samples'&&/^[a-f0-9]{40}$/.test(e.source_revision)&&date(e.archive_date_utc)&&isoTime(e.launch_at_utc)&&[0,86400000].includes(Date.parse(e.archive_date_utc)-Date.parse(e.launch_at_utc.slice(0,10)))&&e.creator_sale_within_60s===true&&nat(e.creator_first_sell_ms)&&e.creator_first_sell_ms<=60000&&canonicalWallet(e.token_mint)&&canonicalWallet(e.curve)&&nat(e.pool_total_swaps)&&e.pool_total_swaps>0&&e.coverage_caveat===solNookCaveat,'Invalid SolNook archive evidence');
  const suffix=' (estimated from launch time + first sell ms)',time=activity.endsWith(suffix)?activity.slice(0,-suffix.length):'';
  const sale=Date.parse(e.launch_at_utc)+e.creator_first_sell_ms,reference=day+12*3600000;
  check(isoTime(time)&&Math.abs(Date.parse(time)-sale)<=1&&reference>=sale&&Math.abs(age-(reference-sale)/3600000)<=0.000500001,'Inconsistent SolNook estimated sale time/age');
 }
 return age;
}
// Strict streaming CSV, with quote and CRLF state carried across decoded
// chunks. Bound fields while building them, not after attacker-sized text.
function* csvRows(chunks){
 let row=[],field='',quoted=false,ended=false,cr=false;
 function add(){check(row.length<header.length,'Invalid CSV field extent');row.push(field);field='';ended=false}
 function append(c){check(c!=='\0'&&field.length<32768,'Invalid CSV field extent');field+=c}
 for(const text of chunks)for(const c of text){
  if(cr){check(c==='\n','Invalid CSV line ending');cr=false;continue}
  if(quoted){if(c==='"'){quoted=false;ended=true}else append(c);continue}
  if(ended&&c==='"'){append(c);quoted=true;ended=false;continue}
  if(c===','||c==='\n'||c==='\r'){add();if(c!==','){cr=c==='\r';yield row;row=[]}continue}
  if(c==='"'){check(field===''&&!ended,'Unexpected CSV quote');quoted=true;continue}
  check(!ended,'Unexpected CSV characters');append(c);
 }
 check(!quoted&&!cr,'Unterminated CSV quote or line ending');if(row.length||field.length||ended){add();yield row}
}
const CHUNK_BYTES=256*1024;
function* decodedBytes(chunks){const decoder=new TextDecoder('utf-8',{fatal:true});for(const bytes of chunks)yield decoder.decode(bytes,{stream:true});yield decoder.decode()}
function parseCandidateRows(chunks){
 const lines=csvRows(decodedBytes(chunks)),first=lines.next().value;
 check(JSON.stringify(first)===JSON.stringify(header),'Unexpected research inventory schema');
 const rows=[],wallets=new Set(),ranks=new Set();let maxRank=0;
 for(const a of lines){
  check(a.length===header.length&&rows.length<MAX_ROWS,'Invalid candidate row count');
  const [rank,w,cohort,platforms,activity,hours,priority,profit,window,volume,pnl,profitPlatform,sourceRank,sort,trades,url,asOf,score,status,evidence]=a;
  check(positiveInt(rank)&&Number(rank)<=MAX_ROWS&&!ranks.has(Number(rank))&&canonicalWallet(w)&&!wallets.has(w),'Noncanonical wallet or duplicate wallet/rank');
  const broad=broadCohort(cohort),recent=recentCohort(cohort),radar=radarCohort(cohort),activityOnly=activityCohort(cohort),archive=archiveCohort(cohort);
  check(archive||activityOnly||radar||recent||broad||['new candidate this collection','previously saved prelaunch candidate'].includes(cohort)&&safeText(platforms)&&(trackerSource(url)?/^\d+[mhd]$/.test(activity):safeText(activity))&&numeric(hours)&&Number(hours)<=2160&&(['within 24h','within 7d','within 30d'].includes(priority)||thriveVenue(url)&&priority==='7d board; conservative age within 30d'||dedgeSource(url)&&priority===dedgePriority)&&safeText(profit)&&(!window||positiveInt(window)&&Number(window)<=90)&&(dedgeSource(url)?volume===''&&pnl==='':numeric(volume)&&numeric(pnl))&&safeText(profitPlatform)&&positiveInt(sourceRank)&&(dedgeSource(url)?sort==='net_sol_15d':['realized','win','roi','volume','trades','tokens'].includes(sort))&&/^\d+(?:\.\d+)?[KMB]?$/.test(trades)&&source(url)&&date(asOf)&&numeric(score)&&status===candidateOnly,'Invalid or non-candidate research row');
  if(broad)check(positiveInt(sourceRank)&&['win','tokens','trades'].includes(sort)&&/^\d+(?:\.\d+)?[KMB]?$/.test(trades)&&status===candidateOnly,'Invalid broad candidate-only research row');
  let extra;try{extra=JSON.parse(evidence)}catch{throw Error("Invalid candidate supplemental JSON")}
  let activityHours=Number(hours);
  if(archive)activityHours=archiveAge({cohort,asOf,platforms,activity,hours,priority,profit,window,volume,pnl,profitPlatform,sourceRank,sort,trades,url,score,status},extra);
  else if(activityOnly)activityHours=activityOnlyAge({cohort,asOf,platforms,activity,hours,priority,profit,window,volume,pnl,profitPlatform,sourceRank,sort,trades,url,score,status},extra);
  else if(radar)check(validRadarRow({w,cohort,url,asOf,platforms,profitPlatform,activity,hours,priority,profit,window,volume,pnl,sourceRank,sort,trades,score,status},extra),'Invalid SolRadar candidate research evidence');
  else {
  check(Array.isArray(extra)&&extra.length<=100&&extra.every(x=>x&&typeof x==='object'&&!Array.isArray(x)&&(Object.hasOwn(x,'board_or_report_updated_utc')?recentProviderEvidence(x,w):source(x.source)&&date(x.observed_date_Bali)&&(!thriveVenue(x.source)||validThriveEvidence(x))&&(!dedgeSource(x.source)||validDedgeEvidence(x)))),'Invalid candidate supplemental evidence');
  if(broad)check(broadTrackerRow({cohort,url,asOf,platforms,profitPlatform,activity,hours,priority,profit,window,volume,pnl,sourceRank,sort,trades,score},extra),'Invalid broad activity evidence');
  if(recent)check(recentProviderRow({w,cohort,url,asOf,platforms,profitPlatform,activity,hours,priority,profit,window,volume,pnl,sourceRank,sort,trades,score,status},extra),'Invalid broad recent trade evidence');
  if(!recent&&thriveVenue(url))check(extra.some(e=>matchingThrivePrimary(e,{url,asOf,activity,hours,priority,window,sort,trades,sourceRank,platforms,profitPlatform})),'Missing matching attributed board evidence');
  if(!recent&&dedgeSource(url))check(extra.some(e=>matchingDedgePrimary(e,{url,asOf,activity,hours,priority,profit,window,volume,pnl,sort,trades,sourceRank,platforms,profitPlatform})),'Missing matching cached SOL research evidence');
  }
  rows.push({wallet:w,rank:Number(rank),score:Number(score),source:url,observedDate:asOf,activityHours,rowDigest:hash(JSON.stringify(a))});
  ranks.add(Number(rank));wallets.add(w);maxRank=Math.max(maxRank,Number(rank));
 }
 check(rows.length>0&&maxRank===rows.length,'Ranks must form a complete contiguous checkpoint');
 return rows;
}
export function parseCandidateInventory(bytes){
 check(Buffer.isBuffer(bytes)&&bytes.length>0&&bytes.length<=MAX_BYTES,'Invalid candidate CSV size');
 function* chunks(){for(let at=0;at<bytes.length;at+=CHUNK_BYTES)yield bytes.subarray(at,at+CHUNK_BYTES)}
 return {digest:hash(bytes),rows:parseCandidateRows(chunks())};
}
function privateParent(path){const parent=dirname(resolve(path)),s=lstatSync(parent);check(s.isDirectory()&&(s.mode&0o077)===0&&realpathSync(parent)===parent,'Private candidate database directory required')}
function open(path){
 privateParent(path);const s=lstatSync(path);check(s.isFile()&&s.nlink===1&&(s.mode&0o077)===0,'Private candidate database required');
 const db=new DatabaseSync(path);db.exec('PRAGMA journal_mode=DELETE; PRAGMA foreign_keys=ON; PRAGMA synchronous=FULL; PRAGMA busy_timeout=5000');return db;
}
function tx(db,write,fn){db.exec(write?'BEGIN IMMEDIATE':'BEGIN');try{const r=fn();db.exec('COMMIT');return r}catch(e){db.exec('ROLLBACK');throw e}}
function use(path,input,fn){const s=scopes(input),db=open(path);try{const row=db.prepare('SELECT * FROM metadata').get();check(row?.version===1&&row.scope_hash===hash(JSON.stringify(s)),'Candidate scope mismatch');return fn(db,row)}finally{db.close()}}
function initialCustodyExclusions(extra){
 check(Array.isArray(extra)&&extra.length<=1000&&extra.every(canonicalWallet)&&new Set(extra).size===extra.length&&extra.every(w=>!fixedExcluded.includes(w)),'Invalid private initial custody exclusions');
 return [...fixedExcluded,...extra];
}
export function initializeCandidateInventory(path,input,{initialCustodyWallets=[]}={}){
 const s=scopes(input),custodyExclusions=initialCustodyExclusions(initialCustodyWallets);privateParent(path);closeSync(openSync(path,'wx',0o600));const db=open(path);
 try{tx(db,true,()=>{
  db.exec(`CREATE TABLE metadata(version INTEGER NOT NULL, scope_hash TEXT NOT NULL, revision INTEGER, exclusion_revision INTEGER NOT NULL);
    CREATE TABLE imports(revision INTEGER PRIMARY KEY,digest TEXT NOT NULL, count INTEGER NOT NULL,latest_date TEXT NOT NULL);
    CREATE TABLE candidates(wallet TEXT PRIMARY KEY, revision INTEGER NOT NULL REFERENCES imports(revision),rank INTEGER NOT NULL,score REAL NOT NULL,source TEXT NOT NULL,observed_date TEXT NOT NULL,activity_hours REAL NOT NULL,row_digest TEXT NOT NULL);
    CREATE UNIQUE INDEX candidate_generation_rank ON candidates(revision,rank);
    CREATE TABLE exclusions(wallet TEXT PRIMARY KEY,reason TEXT NOT NULL);`);
  db.prepare('INSERT INTO metadata VALUES(1,?,NULL,0)').run(hash(JSON.stringify(s)));
  const add=db.prepare('INSERT INTO exclusions VALUES(?,?)');for(const w of custodyExclusions){check(canonicalWallet(w),'Invalid fixed custody key');add.run(w,'custody')}
 })}finally{db.close()}
}
function checkFixedExclusions(db){
 const get=db.prepare('SELECT reason FROM exclusions WHERE wallet=?');
 check(fixedExcluded.every(w=>get.get(w)?.reason==='custody'),'Required custody exclusion missing or altered');
}
const counts=(db,meta)=>{
 checkFixedExclusions(db);
 const live=db.prepare('SELECT COUNT(*) AS n FROM candidates WHERE revision=?').get(meta.revision).n;
 const imported=meta.revision===null?null:db.prepare('SELECT * FROM imports WHERE revision=?').get(meta.revision);
 check(meta.revision===null?live===0:imported?.count===live,'Candidate revision count mismatch');
 const excluded=db.prepare('SELECT COUNT(*) AS n FROM candidates c JOIN exclusions e ON c.wallet=e.wallet WHERE c.revision=?').get(meta.revision).n;
 return {network:'devnet',mode:'candidate-only',revision:meta.revision,digest:imported?.digest??null,exclusionRevision:meta.exclusion_revision,candidates:live,excluded,pendingCandidates:live-excluded,eligibleRecipients:0,transactionsSent:0};
};
export function readCandidateInventory(path,input){return use(path,input,(db,m)=>tx(db,false,()=>counts(db,db.prepare('SELECT * FROM metadata').get())))}
export function readCandidateCheckpoint(csvPath,{expectedDigest,requirePrivateSource=false}={}){
 check(expectedDigest===undefined||typeof expectedDigest==='string'&&/^[a-f0-9]{64}$/.test(expectedDigest),'Invalid expected inventory digest');
 if(requirePrivateSource)privateParent(csvPath);
 // Pin the same descriptor whose bytes are parsed; reject symlink swaps and
 // check the transfer manifest before committing any candidate revision.
 const fd=openSync(csvPath,constants.O_RDONLY|constants.O_NOFOLLOW|constants.O_NONBLOCK);
 let parsed;
 try{
  const f=fstatSync(fd);check(f.isFile()&&f.size>0&&f.size<=MAX_BYTES&&(!requirePrivateSource||((f.mode&0o077)===0&&f.nlink===1)),'Bounded private regular CSV required');
  const digest=createHash('sha256'),buffer=Buffer.alloc(CHUNK_BYTES);
  function* chunks(){let at=0;while(at<f.size){const n=readSync(fd,buffer,0,Math.min(buffer.length,f.size-at),at);check(n>0,'Candidate source shortened during read');at+=n;const part=buffer.subarray(0,n);digest.update(part);yield part}}
  const rows=parseCandidateRows(chunks()),end=fstatSync(fd);check(end.size===f.size&&end.mtimeMs===f.mtimeMs&&end.ctimeMs===f.ctimeMs,'Candidate source changed during read');
  const actual=digest.digest('hex');if(expectedDigest!==undefined)check(actual===expectedDigest,'Candidate checkpoint digest mismatch');
  parsed={digest:actual,rows};
 }finally{closeSync(fd)}
 return parsed;
}
// Compare the independently parsed checkpoint to every active persisted row,
// not merely its recorded import digest or total. All error messages are
// aggregate-only: no candidate address, rank or source is disclosed.
function verifyActiveCandidateRows(db,meta,parsed,revision){
 check(meta.revision===revision,'Candidate checkpoint revision mismatch');
 const {digest,rows}=parsed,latestDate=rows.reduce((d,r)=>r.observedDate>d?r.observedDate:d,'');
 const imp=db.prepare('SELECT * FROM imports WHERE revision=?').get(revision);
 check(imp?.digest===digest&&imp.count===rows.length&&imp.latest_date===latestDate,'Candidate checkpoint metadata mismatch');
 const expected=[...rows].sort((a,b)=>a.rank-b.rank);let i=0;
 for(const x of db.prepare('SELECT * FROM candidates WHERE revision=? ORDER BY rank').iterate(revision)){
  const r=expected[i++];
  check(r&&x.wallet===r.wallet&&x.revision===revision&&x.rank===r.rank&&x.score===r.score&&x.source===r.source&&x.observed_date===r.observedDate&&x.activity_hours===r.activityHours&&x.row_digest===r.rowDigest,'Persisted candidate row differs from independent checkpoint');
 }
 check(i===rows.length,'Persisted candidate count differs from independent checkpoint');
}
const reason=x=>['custody','optout','blocked','reserved'].includes(x);
function expectedExclusions(rev,initial,additional){
 check(nat(rev)&&Array.isArray(additional)&&additional.length<=MAX_PERSISTED&&additional.every(e=>canonicalWallet(e.wallet)&&reason(e.reason)),'Independent exclusion evidence required');
 const expected=new Map(initialCustodyExclusions(initial).map(w=>[w,'custody']));
 for(const e of additional){check(!expected.has(e.wallet),'Independent exclusion evidence duplicated');expected.set(e.wallet,e.reason)}
 check((rev===0)===(additional.length===0)&&rev<=additional.length,'Independent exclusion revision mismatch');
 return expected;
}
// Explicit offline staging audit, against the independently retained private
// CSV and reviewed exclusions; never derive expected data from the staged DB.
// Read-only, bounded, aggregate result. Old inactive research rows are not
// authenticated by this active-generation check and confer no eligibility.
function auditCandidateSnapshot(path,input,{csvPath,revision,expectedDigest,expectedExclusionRevision=0,expectedInitialCustodyWallets=[],expectedAdditionalExclusions=[]}={},includeQueue=false){
 const s=scopes(input);
 check(nat(revision)&&revision>0&&typeof expectedDigest==='string'&&/^[a-f0-9]{64}$/.test(expectedDigest),'Independent saved candidate checkpoint required');
 const parsed=readCandidateCheckpoint(csvPath,{expectedDigest,requirePrivateSource:true});
 const expected=expectedExclusions(expectedExclusionRevision,expectedInitialCustodyWallets,expectedAdditionalExclusions);
 privateParent(path);const f=lstatSync(path);
 check(f.isFile()&&f.nlink===1&&(f.mode&0o077)===0&&f.size>0&&f.size<=CANDIDATE_LIMITS.snapshotBytes,'Private bounded unlinked candidate database required');
 const db=new DatabaseSync(path,{readOnly:true});
 try{
  db.exec('PRAGMA query_only=ON; PRAGMA trusted_schema=OFF; PRAGMA foreign_keys=ON; PRAGMA busy_timeout=5000;');
  return tx(db,false,()=>{
   const schema=db.prepare("SELECT name,type FROM sqlite_schema WHERE name NOT LIKE 'sqlite_%' ORDER BY name").all();
   check(JSON.stringify(schema.map(x=>[x.name,x.type]))===JSON.stringify([['candidate_generation_rank','index'],['candidates','table'],['exclusions','table'],['imports','table'],['metadata','table']]),'Unexpected candidate-only database schema');
   const integrity=db.prepare('PRAGMA integrity_check(1)').get();
   check(integrity?.integrity_check==='ok'&&db.prepare('PRAGMA foreign_key_check').get()===undefined,'Candidate database integrity check failed');
   check(db.prepare('SELECT COUNT(*) AS n FROM metadata').get().n===1,'Candidate metadata count mismatch');
   const m=db.prepare('SELECT * FROM metadata').get();
   check(m.version===1&&m.scope_hash===hash(JSON.stringify(s))&&m.exclusion_revision===expectedExclusionRevision,'Independent candidate scope or exclusion revision mismatch');
   verifyActiveCandidateRows(db,m,parsed,revision);
   let actual=0;
   for(const e of db.prepare('SELECT * FROM exclusions').iterate()){
    check(++actual<=expected.size&&expected.get(e.wallet)===e.reason,'Persisted exclusion differs from independent evidence');
   }
   check(actual===expected.size,'Persisted exclusion count differs from independent evidence');
   check(db.prepare('SELECT COUNT(*) AS n FROM candidates').get().n<=MAX_PERSISTED,'Candidate history capacity exceeded');
   const status={...counts(db,m),status:'matches-independent-active-candidate-checkpoint',activeRowsVerified:parsed.rows.length,exclusionsVerified:actual,remoteImported:false};
   if(!includeQueue)return status;
   // Selection and exclusion checks share this read transaction; a later
   // independent SQL read must not be substituted for this audited queue.
   const rows=db.prepare('SELECT c.wallet,c.rank FROM candidates c LEFT JOIN exclusions e ON c.wallet=e.wallet WHERE c.revision=? AND e.wallet IS NULL ORDER BY c.rank').all(m.revision);
   check(rows.length===status.pendingCandidates,'Audited queue count mismatch');
   const exclusionDigest=hash(JSON.stringify([...expected].sort(([a],[b])=>a<b?-1:a>b?1:0)));
   return {status,rows,exclusionDigest};
  });
 }finally{db.close()}
}
export function auditCandidateInventory(path,input,checkpoint){return auditCandidateSnapshot(path,input,checkpoint)}
// Internal private view, never a feed or eligible recipient list. Require the
// operator's complete expected exclusion manifest rather than inferring it.
// A scoped, byte-bound review can reuse one fully audited generation. On each
// access we rehash both exact private files rather than reparsing a large CSV
// and re-running every SQL row comparison. No cache survives the operation.
const reviewAuditContext=new AsyncLocalStorage();
function pinnedPrivateBytes(path,expected,max,expectedBytes,standalone=false){
 privateParent(path);
 check(typeof expected==='string'&&/^[0-9a-f]{64}$/.test(expected),'Independent private file digest required');
 const noSidecars=()=>{if(standalone)for(const suffix of ['-wal','-shm','-journal'])try{lstatSync(path+suffix);throw Error('Pinned candidate database sidecar exists')}catch(e){if(e.code!=='ENOENT')throw e}};
 noSidecars();const fd=openSync(path,constants.O_RDONLY|constants.O_NOFOLLOW|constants.O_NONBLOCK);
 try{
  const a=fstatSync(fd);check(a.isFile()&&a.nlink===1&&(a.mode&0o077)===0&&a.size>0&&a.size<=max&&(expectedBytes===undefined||a.size===expectedBytes),'Private bounded unlinked audit file required');
  const digest=createHash('sha256'),buffer=Buffer.alloc(CHUNK_BYTES);let offset=0;
  while(offset<a.size){const n=readSync(fd,buffer,0,Math.min(buffer.length,a.size-offset),offset);check(n>0,'Pinned audit file shortened');digest.update(buffer.subarray(0,n));offset+=n}
  const b=fstatSync(fd),current=lstatSync(path);
  check(a.size===b.size&&a.mtimeMs===b.mtimeMs&&a.ctimeMs===b.ctimeMs&&current.dev===b.dev&&current.ino===b.ino&&current.size===b.size&&current.mtimeMs===b.mtimeMs&&current.ctimeMs===b.ctimeMs&&current.nlink===1&&current.isFile()&&(current.mode&0o077)===0&&digest.digest('hex')===expected,'Pinned candidate audit bytes changed');
  noSidecars();
 }finally{closeSync(fd)}
}
const checkpointKey=x=>JSON.stringify(ordered(x));
function assertPinnedReview(ctx){
 pinnedPrivateBytes(ctx.path,ctx.manifest.sha256,CANDIDATE_LIMITS.snapshotBytes,ctx.manifest.bytes,true);
 pinnedPrivateBytes(ctx.checkpoint.csvPath,ctx.checkpoint.expectedDigest,MAX_BYTES);
}
export async function withPinnedCandidateAudit(path,input,checkpoint,manifest,review){
 check(typeof review==='function'&&manifest&&nat(manifest.bytes)&&manifest.bytes>0&&manifest.bytes<=CANDIDATE_LIMITS.snapshotBytes&&nat(manifest.candidates)&&manifest.candidates>0&&manifest.candidates<=MAX_ROWS,'Bounded pinned candidate review required');
 check(checkpoint&&typeof checkpoint.csvPath==='string'&&nat(checkpoint.expectedExclusionRevision)&&Array.isArray(checkpoint.expectedInitialCustodyWallets)&&Array.isArray(checkpoint.expectedAdditionalExclusions),'Explicit independent candidate checkpoint and exclusions required');
 const ctx={path:resolve(path),scope:scopes(input),checkpoint:structuredClone(checkpoint),manifest:structuredClone(manifest),active:true};
 check(ctx.path!==resolve(ctx.checkpoint.csvPath),'Separate private audit sources required');
 assertPinnedReview(ctx);
 // First audit uses the regular read-only SQLite and independent CSV parser.
 // Reuse is based on exact bytes, not stored metadata or caller-supplied rows.
 const audited=auditCandidateSnapshot(ctx.path,ctx.scope,ctx.checkpoint,true);
 check(audited.status.candidates===ctx.manifest.candidates,'Pinned candidate count mismatch');
 assertPinnedReview(ctx);
 ctx.audited=Object.freeze({status:Object.freeze(audited.status),rows:Object.freeze(audited.rows.map(Object.freeze)),exclusionDigest:audited.exclusionDigest});
 try{
  const result=await reviewAuditContext.run(ctx,review);
  assertPinnedReview(ctx);return result;
 }finally{ctx.active=false;ctx.audited=null}
}
export function readAuditedCandidateQueue(path,input,checkpoint){
 check(checkpoint&&typeof checkpoint.csvPath==='string'&&nat(checkpoint.expectedExclusionRevision)&&Array.isArray(checkpoint.expectedInitialCustodyWallets)&&Array.isArray(checkpoint.expectedAdditionalExclusions),'Explicit independent candidate checkpoint and exclusions required');
 const ctx=reviewAuditContext.getStore();
 if(ctx?.active&&resolve(path)===ctx.path&&checkpointKey(scopes(input))===checkpointKey(ctx.scope)&&checkpointKey(checkpoint)===checkpointKey(ctx.checkpoint)){
  assertPinnedReview(ctx);return ctx.audited;
 }
 return auditCandidateSnapshot(path,input,checkpoint,true);
}
export function importCandidateInventory(path,input,{csvPath,revision,expectedDigest,requirePrivateSource=false}){
 check(nat(revision)&&revision>0,'Explicit saved inventory revision required');
 const {digest,rows}=readCandidateCheckpoint(csvPath,{expectedDigest,requirePrivateSource}),latestDate=rows.reduce((d,r)=>r.observedDate>d?r.observedDate:d,'');
 return use(path,input,(db,m)=>tx(db,true,()=>{
  const current=db.prepare('SELECT * FROM metadata').get();
  if(current.revision===revision){const r=counts(db,current);check(r.digest===digest,'Conflicting candidate revision replay');verifyActiveCandidateRows(db,current,{digest,rows},revision);return {...r,status:'unchanged-candidate-inventory',inserted:0}}
  check(current.revision===null||revision>current.revision,'Candidate revision regressed');
  if(current.revision!==null)check(latestDate>=db.prepare('SELECT latest_date FROM imports WHERE revision=?').get(current.revision).latest_date,'Candidate observation date regressed');
  db.prepare('INSERT INTO imports VALUES(?,?,?,?)').run(revision,digest,rows.length,latestDate);
  const add=db.prepare('INSERT INTO candidates VALUES(?,?,?,?,?,?,?,?) ON CONFLICT(wallet) DO UPDATE SET revision=excluded.revision,rank=excluded.rank,score=excluded.score,source=excluded.source,observed_date=excluded.observed_date,activity_hours=excluded.activity_hours,row_digest=excluded.row_digest');
  for(const r of rows)add.run(r.wallet,revision,r.rank,r.score,r.source,r.observedDate,r.activityHours,r.rowDigest);
  check(db.prepare('SELECT COUNT(*) AS n FROM candidates').get().n<=MAX_PERSISTED,'Candidate history capacity exceeded');
  db.prepare('UPDATE metadata SET revision=?').run(revision);
  verifyActiveCandidateRows(db,{...current,revision},{digest,rows},revision);
  return {...counts(db,{...current,revision}),status:'imported-candidates-only',inserted:rows.length};
 }));
}
export function appendCandidateExclusions(path,input,entries){
 check(Array.isArray(entries)&&entries.length<=MAX_ROWS&&entries.every(e=>canonicalWallet(e.wallet)&&['custody','optout','blocked','reserved'].includes(e.reason))&&new Set(entries.map(e=>e.wallet)).size===entries.length,'Invalid candidate exclusion list');
 return use(path,input,(db,m)=>tx(db,true,()=>{
  const add=db.prepare('INSERT OR IGNORE INTO exclusions VALUES(?,?)');let added=0;for(const e of entries)added+=Number(add.run(e.wallet,e.reason).changes);
  if(added)db.prepare('UPDATE metadata SET exclusion_revision=exclusion_revision+1').run();
  check(db.prepare('SELECT COUNT(*) AS n FROM exclusions').get().n<=MAX_PERSISTED,'Candidate exclusion history bound');
  return {...counts(db,db.prepare('SELECT * FROM metadata').get()),added};
 }));
}
export function readCandidatePage(path,input,{limit=100,afterRank=0,revision,exclusionRevision}={}){
 check(nat(afterRank)&&nat(limit)&&limit>=1&&limit<=5000,'Invalid candidate page');
 return use(path,input,(db,m)=>tx(db,false,()=>{
  m=db.prepare('SELECT * FROM metadata').get();const status=counts(db,m);check(m.revision!==null&&(revision===undefined||revision===m.revision)&&(exclusionRevision===undefined||exclusionRevision===m.exclusion_revision)&&(!afterRank||revision!==undefined&&exclusionRevision!==undefined),'Stale candidate page generation');
  const rows=db.prepare('SELECT c.wallet,c.rank,c.score,c.observed_date FROM candidates c LEFT JOIN exclusions e ON c.wallet=e.wallet WHERE c.revision=? AND c.rank>? AND e.wallet IS NULL ORDER BY c.rank LIMIT ?').all(m.revision,afterRank,limit+1);
  return {...status,rows:rows.slice(0,limit),nextRank:rows.length>limit?rows[limit-1].rank:null};
 }));
}
// Research ranking is only a tie/order hint; independently indexed finalized
// devnet trades and delivery exclusions must exist first.
function select(path,input,{discoveryPath,discoveryScope,deliveryPath,deliveryScope,asOf,excludedWallets,limit,cursor=null,candidateCheckpoint,expectedDiscoveryCheckpoint},mode){
 check(discoveryScope?.network==='devnet'&&discoveryScope.mode===mode&&deliveryScope?.network==='devnet'&&deliveryScope.mode===mode&&Array.isArray(excludedWallets)&&excludedWallets.length<=MAX_PERSISTED&&excludedWallets.every(canonicalWallet)&&nat(limit)&&limit>0&&limit<=5000,'Invalid candidate observation sources');
 if(mode==='read-only')check(deliveryScope.mint===TESTNET.mint&&deliveryScope.treasury===TESTNET.treasury,'Wrong devnet delivery scope');
 const excluded=[...new Set([...excludedWallets,...fixedExcluded])].sort();
 const d=readDeliveryExclusions(deliveryPath,deliveryScope),r=readDiscoveryRanking(discoveryPath,discoveryScope,{asOf,excludedWallets:[...new Set([...excluded,...d.excludedWallets])],expectedCheckpoint:expectedDiscoveryCheckpoint});
 const eligibleObservation=new Set(r.queue.map(x=>x.wallet));
 const selectRows=(status,rows,exclusionDigest=null)=>{
  check(status.revision!==null,'Missing candidate import');
  const matches=[];
  for(const row of rows)if(eligibleObservation.has(row.wallet))matches.push([row.rank,row.wallet]);
  const generation=hash(JSON.stringify(ordered([input,discoveryScope,deliveryScope,asOf,excluded,status.revision,status.exclusionRevision,status.digest,exclusionDigest,r.checkpoints,d.revision,...(r.indexCheckpoint?[r.indexCheckpoint.contentDigest]:[]),matches])));
  let offset=0;
  if(cursor!==null){
   check(cursor?.version===1&&cursor.generation===generation&&cursor.asOf===asOf&&cursor.limit===limit&&nat(cursor.offset)&&cursor.offset>0&&cursor.offset<matches.length&&cursor.offset%limit===0&&cursor.previousRank===matches[cursor.offset-1][0],'Stale or invalid candidate observation cursor');
   offset=cursor.offset;
  }
  const selected=matches.slice(offset,offset+limit),end=offset+selected.length;
  const nextCursor=end<matches.length?{version:1,generation,asOf,limit,offset:end,previousRank:selected.at(-1)[0]}:null;
  return {...status,matched:selected.map(x=>x[1]),matchedTotal:matches.length,offset,generation,nextCursor};
 };
 let c;
 if(mode==='read-only'){
  const audited=readAuditedCandidateQueue(path,input,candidateCheckpoint);
  c=selectRows(audited.status,audited.rows,audited.exclusionDigest);
 }else c=use(path,input,(db,m)=>tx(db,false,()=>{
  m=db.prepare('SELECT * FROM metadata').get();
  return selectRows(counts(db,m),db.prepare('SELECT c.wallet,c.rank FROM candidates c LEFT JOIN exclusions e ON c.wallet=e.wallet WHERE c.revision=? AND e.wallet IS NULL ORDER BY c.rank').iterate(m.revision));
 }));
 return {inventory:c,discovery:r,delivery:d};
}
const selectionStamp=x=>JSON.stringify([x.inventory.generation,x.inventory.offset,x.inventory.matched,x.inventory.nextCursor]);
export function readImportedCandidateSelectionDigest(path,input,opts){
 return hash(selectionStamp(select(path,input,opts,'read-only')));
}
// Private observation pagination; cursor detects accidental stale generations,
// never serves as an authorization token or a reservation. No RPC or writes.
export function readImportedCandidateObservationPage(path,input,opts){
 const mode=opts?.discoveryScope?.mode;check(['read-only','fixture-only'].includes(mode),'Devnet observation sources required');
 const {inventory}=select(path,input,opts,mode);
 return {network:'devnet',mode,candidateCheckpointVerified:mode==='read-only',asOf:opts.asOf,inventoryRevision:inventory.revision,matchedTotal:inventory.matchedTotal,offset:inventory.offset,wallets:inventory.matched,nextCursor:inventory.nextCursor,eligibleRecipients:0,transactionsSent:0};
}
// No candidate becomes eligible from a CSV or from these incomplete on-chain
// observations. Screening/opt-out completeness and review remain mandatory.
export async function observeImportedCandidates(path,input,opts){
 opts={...opts,candidateCheckpoint:structuredClone(opts.candidateCheckpoint)};
 const start=select(path,input,opts,'read-only'),{asOf,minimumBalanceLamports,call,clock=Date.now}=opts;
 // Bind the exact selection used for RPC, not a separate preflight read.
 if(opts.expectedSelectionDigest!==undefined)check(typeof opts.expectedSelectionDigest==='string'&&/^[a-f0-9]{64}$/.test(opts.expectedSelectionDigest)&&hash(selectionStamp(start))===opts.expectedSelectionDigest,'Independent selection checkpoint mismatch');
 check(start.discovery.checkpoints.length>0&&start.discovery.checkpoints.every(x=>nat(x.observed_at)&&x.observed_at<=asOf&&asOf-x.observed_at<=300000),'Stale finalized discovery checkpoint');
 const out=await observeDevnetWalletBalances({network:'devnet',mode:'read-only',asOf,priorWatermark:Math.max(...start.discovery.checkpoints.map(x=>x.watermark)),wallets:start.inventory.matched,minimumBalanceLamports,call,clock});
 check(selectionStamp(start)===selectionStamp(select(path,input,opts,'read-only')),'Candidate, discovery or delivery state changed during observation');
 return {...out,candidateCheckpointVerified:true,importedCandidates:start.inventory.candidates,matchedForObservation:start.inventory.matched.length,totalMatchedCandidates:start.inventory.matchedTotal,observationOffset:start.inventory.offset,nextCursor:start.inventory.nextCursor,selectionDigest:hash(selectionStamp(start)),deliveryHistoryComplete:false,eligibleRecipients:0,transactionsSent:0};
}
// Synthetic budget connection only. Read observed delivery exclusions and
// finalized trade fixtures; never mark a candidate sent or grant custody.
export async function previewImportedCandidateFixtures(path,input,opts){
 check(opts.cursor==null,'Budget previews require one prefix; do not sum per-page budgets');
 const start=select(path,input,opts,'fixture-only');
 check(opts.screening instanceof Map&&typeof opts.minBalanceLamports==='bigint'&&opts.minBalanceLamports>=0n,'Fixture-only clearance required');
 const pending=start.inventory.matched.filter(w=>{
  const s=opts.screening.get(w);return s?.screening==='clear'&&s.alreadyHolds===false&&nat(s.observedAt)&&s.observedAt<=opts.asOf&&opts.asOf-s.observedAt<=300000&&typeof s.balanceLamports==='bigint'&&s.balanceLamports>=opts.minBalanceLamports
 });
 const plan=await planAirdrop({pending,decimals:6,availableRaw:opts.availableRaw,walletLamports:opts.walletLamports,estimateReserve:opts.estimateReserve,quoteExactOut:opts.quoteExactOut});
 check(selectionStamp(start)===selectionStamp(select(path,input,opts,'fixture-only')),'Candidate state changed during fixture planning');
 return {...plan,network:'devnet',mode:'fixture-only',previewOnly:true,eligibleRecipients:0,transactionsSent:0};
}
