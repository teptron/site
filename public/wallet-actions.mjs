// The wallet's own operations: a transaction the operator prepares, the wallet signs and
// the operator sends (deposit, mint, unmint, … and the claim of rewards).
import {operationOutcome} from './api.mjs';
import {formatUnits as amount,short} from './format.mjs';
import {estimateOf} from './review.mjs';

const TXID=/^[a-f0-9]{64}$/;
const MISMATCH='The prepared operation does not match your request.';
const OUTCOME_WORDS={solid:'confirmed',failed:'failed',expired:'expired'};

/// A preparation asked again under the id of an operation that is done (solid, or
/// expired) is answered with the operation's record and `"transaction": null`: nothing
/// is to be signed or handed in. It is taken only whole, as the Python client takes it
/// (Client._settled): this id, inside the answer and the record; this wallet; this kind;
/// a transaction id; final. Null for an answer that carries a transaction, which goes
/// the signing way; an answer without the field at all is not this one.
export function settledAnswer(prepared,{id,owner,kind}) {
  if (!prepared||!Object.hasOwn(prepared,'transaction')||prepared.transaction!==null) return null;
  const op=prepared.operation;
  if (prepared.operation_id!==id||op?.id!==id||op.owner!==owner||op.kind!==kind||
    typeof op.txid!=='string'||!TXID.test(op.txid)) throw new Error(MISMATCH);
  const outcome=operationOutcome(op);
  if (!outcome.final) throw new Error('The operator gave no transaction for an operation that is not finished. Nothing was signed.');
  return {operation:op,outcome};
}

/// What the claim answer must say, whichever of the two it is: the owner's own claim of
/// exactly what was asked, from the rewards contract the page knows of.
function checkClaim(claim,{owner,asked,contract}) {
  if (typeof contract!=='string'||!contract||claim?.holder!==owner||claim.amount_sun!==asked||claim.rewards!==contract)
    throw new Error(MISMATCH);
}

export function createWalletActions({state,api,ledger,working,requireWallet,getEpoch,scope,newIntent,requestId,refresh,toast,titles,details,notes,fresh=async()=>{},here=()=>true}) {
  // Who asked, in which session, of which network and pool: an answer is taken only
  // for them. A newer sign-in, by the same wallet too, makes an older answer stale; so does
  // leaving the form it was asked from (`here`).
  const session=()=>({owner:state.owner,epoch:getEpoch(),scope:scope()});
  const current=asked=>{
    if (state.owner!==asked.owner||getEpoch()!==asked.epoch||scope()!==asked.scope)
      throw new Error('The account or network changed while the operation was being prepared. Nothing was signed.');
    if (!here()) throw new Error('The form was left while the operation was being prepared. Nothing was signed.');
  };
  // A done operation is recorded as it ended, in one write, and said as it ended.
  const settled=async({id,kind,summary,asked,answer})=>{
    const {operation,outcome}=answer;
    ledger.save({id,owner:asked.owner,kind,summary,stage:'observed',status:outcome.status,final:true,
      operationId:id,txid:operation.txid,createdAt:Date.now()});
    const word=OUTCOME_WORDS[outcome.status]||outcome.status;
    toast('This operation was already finished: '+word+'. Nothing is to be signed.',outcome.status==='solid'?'success':'danger');
    await refresh(true);
  };
  return {
    // `asks`: the action, or what makes it of the pool's state — which is then read first, and
    // the action made of what it is now.
    prepareWallet:asks=>working('Preparing the operation…',async()=>{
      await requireWallet();
      const asked=session();
      if (typeof asks==='function') { await fresh();current(asked); }
      const action=typeof asks==='function'?asks():asks,id=requestId(action.type);
      // What is shown is of the pool the action was reckoned from, whatever is read while it is prepared.
      const shown={details:details(action),estimate:estimateOf(action,state.dashboard)};
      const prepared=await api.rpc('prepare_wallet',{action},{id});
      current(asked);
      const done=settledAnswer(prepared,{id,owner:asked.owner,kind:action.type});
      if (done) return settled({id,kind:action.type,summary:titles[action.type],asked,answer:done});
      if (prepared?.operation_id!==id||prepared.operation?.owner!==asked.owner||!prepared.transaction?.txID) throw new Error(MISMATCH);
      const intent=newIntent(action.type,titles[action.type],id);
      ledger.update(intent.id,{operationId:prepared.operation_id,txid:prepared.transaction.txID});
      state.confirm={kind:'wallet',title:titles[action.type],prepared,intentId:intent.id,note:notes?.(action),action,...shown};
    }),
    // A claim of rewards: the operator prepares the transaction of the rewards contract for
    // the amount asked; the wallet signs it as any other of its transactions and pays its fee.
    prepareRewardClaim:asked=>working('Preparing the claim…',async()=>{
      await requireWallet();
      const id=requestId('claim-rewards'),who=session(),contract=state.tep?.rewards?.contract;
      const prepared=await api.rpc('prepare_reward_claim',{amount_sun:asked},{id});
      current(who);
      checkClaim(prepared?.claim,{owner:who.owner,asked,contract});
      const done=settledAnswer(prepared,{id,owner:who.owner,kind:'claim_rewards'});
      if (!done&&(prepared.operation_id!==id||prepared.operation?.owner!==who.owner||!prepared.transaction?.txID)) throw new Error(MISMATCH);
      state.forms.claim={amount:''};state.accountForm=null;
      if (done) return settled({id,kind:'claim_rewards',summary:'Rewards claim',asked:who,answer:done});
      const claim=prepared.claim;
      const intent=newIntent('claim_rewards','Rewards claim',id);
      ledger.update(intent.id,{operationId:prepared.operation_id,txid:prepared.transaction.txID});
      state.confirm={kind:'wallet',title:'Rewards claim',prepared,intentId:intent.id,
        details:[['I claim',amount(claim.amount_sun,6,6)+' TRX'],['To','Your address '+short(state.owner,10)],['From','Rewards contract '+short(claim.rewards,10)]],
        note:'The transaction is to be signed and sent within a minute. Its network fee is paid by your wallet.'};
    })
  };
}
