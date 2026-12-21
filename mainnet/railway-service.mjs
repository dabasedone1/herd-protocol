// One Railway service for HERD: the read-only discovery worker (airdrop
// candidates) and, once switched on, the live rewards engine. They share the
// service's volume, so the engine reads discovery's candidate queue at
// $RAILWAY_VOLUME_MOUNT_PATH/mainnet-discovery/observations.sqlite.
//
// Start command: node mainnet/railway-service.mjs
// - Discovery starts when HERD_MAINNET_RPC_URL is set (a mainnet Helius URL).
// - The engine starts only when HERD_ENGINE_LIVE=1. Set that after the launch,
//   once HERD_MINT, HERD_DBC_CONFIG, HERD_LAUNCH_TIME, HERD_RPC_URL and the
//   signer variables are in place. Until then the service waits and says why.
// - If the engine exits, the service exits with its code, so Railway's
//   "on failure" restart brings it back from its saved state.
// - If discovery stops (three failed samples), the engine keeps running on the
//   candidates already collected. Redeploy after checking the logs.
import {spawn} from 'node:child_process';
import {fileURLToPath} from 'node:url';

const here = (p) => fileURLToPath(new URL(p, import.meta.url));
const log = (event, extra = {}) => console.log(JSON.stringify({component: 'herd-service', event, ...extra}));
const children = new Map();
let stopping = false;

function stop(code) {
  if (stopping) return;
  stopping = true;
  process.exitCode = code;
  for (const child of children.values()) child.kill('SIGTERM');
  if (!children.size) process.exit(code);
}

function start(name, script, args, env) {
  const child = spawn(process.execPath, [here(script), ...args], {stdio: 'inherit', env});
  children.set(name, child);
  log('started', {child: name});
  child.on('error', () => log('spawn-error', {child: name}));
  child.on('exit', (code, signal) => {
    children.delete(name);
    log('exited', {child: name, code, signal});
    if (stopping) {
      if (!children.size) process.exit(process.exitCode ?? 0);
      return;
    }
    if (name === 'engine') stop(code ?? 1);
    else if (!children.size) stop(code ?? 1);
    else log('degraded', {reason: 'discovery stopped; the engine keeps running on the candidates already collected'});
  });
}

for (const signal of ['SIGTERM', 'SIGINT']) process.on(signal, () => stop(0));

const env = process.env;
if (env.HERD_MAINNET_RPC_URL) {
  // The discovery worker only ever reads mainnet. It refuses to start unless
  // these two guard flags are set, so they are given to it alone.
  start('discovery', '../planner/hosted-discovery-worker.mjs', [], {...env, HERD_NETWORK: 'devnet', HERD_ENABLE_TRANSACTIONS: 'false'});
} else {
  log('discovery-waiting', {reason: 'Set HERD_MAINNET_RPC_URL (a mainnet Helius URL) to collect airdrop candidates'});
}

if (env.HERD_ENGINE_LIVE === '1') {
  start('engine', './engine.mjs', ['--live', '--loop'], env);
} else {
  log('engine-waiting', {reason: 'After the launch, set HERD_MINT, HERD_DBC_CONFIG, HERD_LAUNCH_TIME, HERD_RPC_URL and the signer, then HERD_ENGINE_LIVE=1'});
}

// Stay up while waiting, so variables can be added without a crash loop.
if (!children.size) setInterval(() => {}, 1 << 30);
