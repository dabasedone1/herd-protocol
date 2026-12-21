// Explicit read-only production entrypoint. No settlement or signing capability.
import {witnessBoundReaders} from './witness-bound-feed.mjs';
import {createPublicFeed} from './public-feed-server.mjs';
export function startIndexedFeed({env=process.env,readCheckpoint}={}){
 if(env.HERD_NETWORK!=='mainnet-beta')throw Error('Indexed public feed requires mainnet-beta');
 const file=env.HERD_PUBLIC_READ_MODEL_DB;
 if(typeof file!=='string'||!file.startsWith('/'))throw Error('Absolute private indexed database path required');
 const port=Number(env.HERD_PUBLIC_FEED_PORT||env.PORT||8080);
 if(!Number.isInteger(port)||port<1||port>65535)throw Error('Invalid port');
 const scope={network:env.HERD_NETWORK,mint:env.HERD_PUBLIC_MINT,pool:env.HERD_PUBLIC_POOL};
 const readers=witnessBoundReaders(file,scope,{readCheckpoint,publicKeyPem:env.HERD_PUBLIC_CHECKPOINT_VERIFY_KEY});
 try{
  const server=createPublicFeed({token:env.HERD_PUBLIC_FEED_TOKEN,mint:scope.mint,pool:scope.pool,...readers});
  server.once('close',readers.close);server.once('error',readers.close);
  server.listen(port,'0.0.0.0');return server;
 }catch(e){readers.close();throw e}
}
