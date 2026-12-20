import {Keypair,Transaction} from '@solana/web3.js';
import {evidence} from './scoped-intent-evidence.mjs';
import {draftScopedIntent} from './scoped-intent.mjs';
export function fixture(){
 const payer=Keypair.generate(),wallet=Keypair.generate().publicKey.toBase58(),intent={...evidence.common,scope:{...evidence.common.scope,execution:payer.publicKey.toBase58()},route:'reward',params:{recipients:[{wallet,lamports:'1000000'}]},blockhash:Keypair.generate().publicKey.toBase58()},d=draftScopedIntent(intent),tx=Transaction.from(Buffer.from(d.unsignedTransactionHex,'hex'));
 tx.sign(payer);
 const activityId='11111111-1111-4111-8111-111111111111',organizationId='22222222-2222-4222-8222-222222222222',votes=intent.approvalUsers.map(userId=>({activityId,userId,selection:'VOTE_SELECTION_APPROVED'}));
 const activity={id:activityId,organizationId,type:'ACTIVITY_TYPE_SIGN_TRANSACTION_V2',fingerprint:'synthetic',status:'ACTIVITY_STATUS_COMPLETED',votes,intent:{signTransactionIntentV2:{signWith:intent.scope.execution,type:'TRANSACTION_TYPE_SOLANA',unsignedTransaction:d.unsignedTransactionHex}},result:{signTransactionResult:{signedTransaction:tx.serialize().toString('hex')}}};
 const pending={...activity,status:'ACTIVITY_STATUS_CONSENSUS_NEEDED',canApprove:true,votes:[votes[0]],result:{}};
 const receipt={slot:42,transaction:[tx.serialize().toString('base64'),'base64'],meta:{err:null,fee:5000,preBalances:[2000000,1000000,1],postBalances:[995000,2000000,1]}};
 return {intent,activityId,organizationId,activity,pending,receipt,signatureStatus:{slot:42,err:null,confirmationStatus:'finalized'},transactionsEnabled:false};
}
