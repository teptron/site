// What was signed, handed to the operator, and what became of it.
//
// Nothing exists before the signed action. The intent's row is written when what was
// signed leaves; from then on it is one of three things, and the page never guesses which:
//   taken    the operator recorded it — this very thing: its id, its owner, its
//            transaction: the row says what the operator said of it;
//   refused  the operator is KNOWN not to have taken it: the row is forgotten and the
//            reason is said in the window it was signed from;
//   unknown  anything else: the row stays under its id and is settled later by what the
//            operator says of that id. Nothing is signed or sent a second time.
// "Known not to have taken" is never concluded from an error's wording or from a clock of
// the page. The call's handling must be over (api.mjs handlingEnded), and then the operator
// is asked what stands under the id: of a wallet's transaction in so many words
// (get_wallet_submission), of an order or a withdrawal by its name in the portfolio, of a
// renewal by its name at its rental (get_renewal).
// Every such question is asked under the session the hand-in was made under, named in the
// request itself: under another wallet's the operator would truthfully say "nothing".
// An answer that is not whole, or is about something else, proves nothing: unknown.
import {ApiError,friendlyError,handlingEnded,operationOutcome,operationRecord,operationWaits,sessionPair,walletIntent} from './api.mjs';
import {renewalRecord,renewalStanding,renewalTaken} from './renewal.mjs';
export {walletIntent};

const broken=()=>new ApiError('Invalid operator response',{code:'invalid_response',unknown:true});
const record=value=>!!value&&typeof value==='object'&&!Array.isArray(value);
const word=value=>typeof value==='string'&&value.length>0;
const keys=(value,names)=>Object.keys(value).sort().join(',')===[...names].sort().join(',');
/// The record of a wallet transaction the operator took: this id, this owner, this
/// transaction, saying a state an operation can be in, without contradicting itself.
function walletRecord(op,{id,owner,txid}) {
  return operationRecord(op)&&op.id===id&&op.owner===owner&&word(txid)&&op.txid===txid;
}
/// What a call that hands something in answers when it took it, for each kind.
function takenAnswer(kind,result,{owner,operationId,orderId,intentId,txid,lease}) {
  if (!record(result)) return false;
  if (kind==='renewal') return word(lease)&&renewalRecord(result,{lease,id:intentId});
  if (kind==='wallet') return walletRecord(result,{id:operationId,owner,txid});
  if (kind==='deposit-withdraw') return operationRecord(result)&&result.id===intentId&&(!Object.hasOwn(result,'owner')||result.owner===owner);
  // An order, placed or cancelled: named by its specification.
  return word(orderId)&&(result.spec?.id===orderId||result.id===orderId)&&word(result.status);
}

/// What the operator says became of the wallet transaction `txid` handed in under `id`,
/// asked under `session`: {state:'taken',operation} | {state:'open'} | {state:'closed'}.
/// Anything else — more or less than that, another id, another transaction — is no answer.
export async function walletSubmission(api,{id,owner,txid,session}) {
  const answer=await api.rpc('get_wallet_submission',{operation_id:id},{session});
  if (!record(answer)||answer.operation_id!==id) throw broken();
  if (answer.state==='open'||answer.state==='closed') {
    if (!keys(answer,['operation_id','state'])) throw broken();
    return {state:answer.state};
  }
  if (answer.state!=='taken'||!keys(answer,['operation_id','state','operation'])||!walletRecord(answer.operation,{id,owner,txid})) throw broken();
  return {state:'taken',operation:answer.operation};
}
/// What stands at the operator under the id of a call whose handling is over:
/// the operation or the order it left, or null where it left none.
/// Throws where the operator did not say (then nothing is known).
async function standing({api,kind,owner,operationId,orderId,intentId,txid,lease,session}) {
  if (kind==='renewal') return renewalStanding(api,{lease,id:intentId,session});
  if (kind==='wallet') {
    const said=await walletSubmission(api,{id:operationId,owner,txid,session});
    // Open: not taken, and this page sends it no more.
    return said.state==='taken'?said.operation:null;
  }
  const wanted=kind==='order'?orderId:intentId;
  if (!word(wanted)) throw broken();
  const named=kind==='order'?{orders:[wanted],operations:[]}:{orders:[],operations:[wanted]};
  const answer=await api.rpc('get_portfolio',{named},{session});
  // Only a whole answer about this owner — every list there, every row of them a record
  // with its id — says "none".
  const lists=kind==='order'?['orders','named_orders']:['operations','named_operations'];
  if (!record(answer)||answer.owner!==owner||!lists.every(key=>Array.isArray(answer[key])&&answer[key].every(row=>record(row)&&word(row.id)))) throw broken();
  const found=lists.flatMap(key=>answer[key]).filter(row=>row.id===wanted);
  if (!found.length) return null;
  // There: it must be a record that says its state — an operation's, a state an operation has.
  if (!found.every(row=>kind==='order'?word(row.status):operationRecord(row))) throw broken();
  return found[0];
}
/// What stands of the cancel asked under `id`, asked under `session`:
/// {state:'none'} | {state:'admitted',done}. Anything else is no answer.
async function cancelSubmission(api,{id,orderId,session}) {
  const answer=await api.rpc('get_cancel_submission',{request_id:id},{session});
  if (!record(answer)||answer.request_id!==id) throw broken();
  if (answer.state==='none'&&keys(answer,['request_id','state'])) return {state:'none'};
  if (answer.state!=='admitted'||!keys(answer,['request_id','state','order_id','done'])||answer.order_id!==orderId||typeof answer.done!=='boolean') throw broken();
  return {state:'admitted',done:answer.done};
}
/// What the operator says became of an action handed in with its signed proof — `method`
/// and `params` as they were signed, under the request `id` — asked under `session`:
/// {state:'taken'} | {state:'open'} | {state:'closed'}. `nonce` is the signed proof's own:
/// the operator names the nonce of the action it speaks of, and only an answer about that
/// very action is one. Anything else — more or less than that, another id, another nonce,
/// another word — is no answer: it throws.
export async function actionSubmission(api,{method,id,params,nonce,session}) {
  if (!word(method)||!word(id)||!record(params)||!/^action\/[a-f0-9]{64}$/.test(nonce||'')) throw broken();
  const answer=await api.rpc('get_action_submission',{method,request_id:id,params},{session});
  if (!record(answer)||!keys(answer,['request_id','state','nonce'])||answer.request_id!==id||answer.nonce!==nonce
    ||!['taken','open','closed'].includes(answer.state)) throw broken();
  return {state:answer.state};
}
/// The row of an intent the operator took, by what it answered. An operation the operator
/// itself does not know the outcome of yet keeps its intent waiting, here as everywhere.
function taken(ledger,{kind,intentId,txid},result) {
  if (kind==='renewal') return renewalTaken(ledger,intentId,result);
  if (['wallet','deposit-withdraw'].includes(kind)) {
    if (operationWaits(result)) return ledger.update(intentId,{stage:'unknown',status:'unknown',txid:result.txid||txid});
    return ledger.update(intentId,{stage:'observed',...operationOutcome(result),txid:result.txid||txid});
  }
  ledger.update(intentId,{stage:'observed',status:result.solid?'solid':result.status,txid:result.txid||txid});
}
/// Hands in what was signed, once: `send()` is the one call that carries it (the page's
/// own, made as a change under `session`). `kind`: 'wallet' | 'order' | 'deposit-withdraw'
/// | 'cancel-order' | 'renewal' (of the rental `lease`). `session`: the pair the hand-in is made under; what became of it is
/// asked under that pair only. Returns {outcome:'taken',result} | {outcome:'refused',error}
/// | {outcome:'unknown',error}; the ledger row is as the outcome says when it returns.
export async function handIn({api,ledger,kind,intentId,owner,session,send,operationId,orderId,txid,lease}) {
  const under=sessionPair(session?.owner,session?.tag);
  const about={owner,operationId,orderId,intentId,txid,lease};
  ledger.update(intentId,{stage:'submitting',status:'unknown'});
  const unknown=error=>{ ledger.update(intentId,{stage:'unknown',status:'unknown'});return {outcome:'unknown',error}; };
  let result;
  try {
    result=await send();
    // An answer that is not this very thing taken says nothing of what was done.
    if (!takenAnswer(kind,result,about)) return unknown(broken());
  } catch(error) {
    if (!handlingEnded(error)) return unknown(error);
    // Asked only under the session it was handed in under, and of its owner.
    if (!under||under.owner!==owner) return unknown(error);
    if (kind==='cancel-order') {
      // A cancel is admitted (bound to its order, kept as not done) before the book is
      // asked, and an error after that is finished by the operator itself. Refused is
      // only one never admitted; one admitted is followed by what the order becomes.
      let cancel;
      try { cancel=await cancelSubmission(api,{id:intentId,orderId,session:under}); }
      catch { return unknown(error); }
      if (cancel.state==='admitted') return unknown(error);
    } else {
      let stands;
      try { stands=await standing({api,kind,...about,session:under}); }
      catch { return unknown(error); }
      // Recorded all the same (an error after the record was written): it was taken.
      if (stands) { taken(ledger,{kind,intentId,txid},stands);return {outcome:'taken',result:stands,recovered:true}; }
    }
    ledger.drop(intentId);
    return {outcome:'refused',error};
  }
  taken(ledger,{kind,intentId,txid},result);
  return {outcome:'taken',result};
}
/// The actions an administrator signs by a proof, by the kind of their row: the method
/// each is handed in by, and whether the operator makes a job of it that is then followed
/// by its own reading. (A request for test TRX is signed the same way and settled by the
/// faucet's own path, faucet.mjs; a cancel by get_cancel_submission.)
const PROVEN_ACTIONS=Object.freeze({
  operator_vote:{method:'request_operator_vote',job:true},
  operator_claim_stake:{method:'request_operator_claim_stake',job:true},
  operator_exclusion:{method:'request_operator_exclusion',job:true},
  operator_release:{method:'request_operator_release',job:false},
  operator_setting:{method:'set_operator_setting',job:false}});
/// The row of an action the operator is known to have taken, before anything is read of
/// what it made of it: a job stands as the operator leaves it at admission (`prepared`),
/// to be followed by its own reading; a setting, or a request to release rentals, is done.
function admitted(ledger,row) {
  return ledger.update(row.id,{operationId:row.operationId||row.id,stage:'observed',status:PROVEN_ACTIONS[row.kind]?.job?'prepared':'solid',admitted:true});
}
/// The row `id` as it is now, if it is the row of this very action: this owner's, of the
/// kind handed in by `method`, and keeping what was signed for it — this method, this id,
/// this `nonce`. Null otherwise: a row under the same id that is another's, of another
/// signing, or keeps nothing signed is not this action's — nothing of
/// this action is written into it and nothing is told from it. The one check of it, for
/// every writing and every telling here and in the pages (operator-vote.mjs).
export function actionRow(ledger,{id,owner,method,nonce}) {
  const row=ledger.all().find(one=>one.id===id),kept=row?.actionRequest;
  if (!row||row.owner!==owner||PROVEN_ACTIONS[row.kind]?.method!==method) return null;
  if (!kept||kept.method!==method||kept.id!==id||typeof nonce!=='string'||kept.authorization?.nonce!==nonce) return null;
  return row;
}
/// That row, if it still waits for the admission: sent and not known to be taken. An
/// answer about the admission is written, or the row forgotten, only while this holds:
/// answers cross (the hand-in's own, the refresh's reading, another tab's), and one that
/// comes after the outcome is known changes nothing of it.
function waitingRow(ledger,about) {
  const row=actionRow(ledger,about);
  return row&&row.admitted!==true&&['submitting','unknown'].includes(row.stage)?row:null;
}
/// Hands in an action signed by a proof, once: `send()` is the one call that carries it
/// (made as a change under `session`, with the proof). `accept(answer)` returns the
/// answer where it is this very action taken, and throws where it is not. What became of
/// a call that failed is asked of the operator by what was signed (`actionSubmission`,
/// the proof's nonce) under that session only — whatever the failure was, an answer that
/// never came too. Returns, the ledger row being as the outcome says:
///   {outcome:'taken',result}          the operator's own answer; the caller writes the row;
///   {outcome:'taken',recovered:true}  it says the admission is recorded: the row is the
///                                     operator's from now on (`admitted`);
///   {outcome:'refused',error}         the call was answered with a refusal and no admission
///                                     is recorded: the row is forgotten;
///   {outcome:'gone',error}            no answer came, no admission is recorded and none can
///                                     be any more (closed): the row is forgotten;
///   {outcome:'unknown',error}         anything else: the row waits under its id.
/// What is learnt here after the hand-in is written only while the row still waits for
/// its admission (`waitingRow`). Where it was learnt to be taken meanwhile by another
/// reading, that stands and is what is returned — never the opposite of it.
export async function handInAction({api,ledger,intentId,owner,session,method,params,authorization,send,accept}) {
  const under=sessionPair(session?.owner,session?.tag);
  const about={id:intentId,owner,method,nonce:authorization?.nonce};
  ledger.update(intentId,{operationId:intentId,stage:'submitting',status:'submission_unknown'});
  const waits=()=>waitingRow(ledger,about);
  const takenMeanwhile=()=>actionRow(ledger,about)?.admitted===true;
  const unknown=error=>{
    if (waits()) ledger.update(intentId,{stage:'unknown',status:'submission_unknown'});
    else if (takenMeanwhile()) return {outcome:'taken',recovered:true};
    return {outcome:'unknown',error};
  };
  let failure;
  try {
    const answer=await send();
    try { return {outcome:'taken',result:accept(answer)}; } catch { failure=broken(); }
  } catch(error) { failure=error; }
  if (!under||under.owner!==owner) return unknown(failure);
  let said;
  try { said=await actionSubmission(api,{method,id:intentId,params,nonce:authorization?.nonce,session:under}); }
  catch { return unknown(failure); }
  const row=waits();
  if (!row) return takenMeanwhile()?{outcome:'taken',recovered:true}
    // No row of this action any more (gone, or another's under its id): nothing is
    // written, and only what was not taken is said.
    :said.state==='taken'?{outcome:'unknown',error:failure}:handlingEnded(failure)?{outcome:'refused',error:failure}
    :said.state==='closed'?{outcome:'gone',error:failure}:{outcome:'unknown',error:failure};
  if (said.state==='taken') { admitted(ledger,row);return {outcome:'taken',recovered:true}; }
  // Not taken, and this page sends it no more: after a refusal open is as good as closed.
  if (handlingEnded(failure)) { ledger.drop(intentId);return {outcome:'refused',error:failure}; }
  if (said.state==='closed') { ledger.drop(intentId);return {outcome:'gone',error:failure}; }
  return unknown(failure);
}
/// What was signed for a waiting row of an administrator's action, as the page kept it
/// with the row (action-auth.mjs): this owner's, under this id. Null where the row does
/// not say.
function signedAction(row,owner) {
  const known=PROVEN_ACTIONS[row?.kind],signed=row?.actionRequest,proof=signed?.authorization;
  if (!known||!signed||signed.method!==known.method||signed.id!==row.id||proof?.owner!==owner||!record(signed.params)) return null;
  return {method:signed.method,id:row.id,params:signed.params,nonce:proof.nonce};
}
/// Settles the administrator's actions of `owner` that still wait for an outcome (an
/// answer lost, a page closed while sending) by what the operator says of each signed
/// action, asked under `session` — a session of that owner, or nothing is asked: taken —
/// the row is the operator's from now on; closed — forgotten and returned (its id and
/// name), for the page to say so; open, or no answer — left as it is. A row that names
/// nothing signed is not asked about. At most `most` at once, in turns.
export async function settleActionIntents({api,ledger,owner,session},most=5) {
  const under=sessionPair(session?.owner,session?.tag);
  if (!under||under.owner!==owner) return [];
  const all=ledger.unresolved(owner).filter(row=>row.admitted!==true).map(row=>({row,signed:signedAction(row,owner)})).filter(one=>one.signed)
    .sort((a,b)=>(Number(a.row.createdAt)||0)-(Number(b.row.createdAt)||0)||(a.row.id<b.row.id?-1:a.row.id>b.row.id?1:0));
  const notTaken=[];
  if (!all.length) return notTaken;
  const turns=ledger.turns||(ledger.turns={}),turn='actions.'+ledger.key+'.'+owner;
  const start=(turns[turn]||0)%all.length,share=Math.min(most,all.length);
  turns[turn]=start+share;
  await Promise.all(Array.from({length:share},(_,i)=>all[(start+i)%all.length]).map(async({row,signed})=>{
    let said;
    try { said=await actionSubmission(api,{...signed,session:under}); } catch { return; }
    // Only the row as it is now, while it still waits for this very admission.
    const now=waitingRow(ledger,{id:row.id,owner,method:signed.method,nonce:signed.nonce});
    if (!now) return;
    if (said.state==='taken') admitted(ledger,now);
    else if (said.state==='closed'&&ledger.drop(now.id)) notTaken.push({id:now.id,summary:now.summary});
  }));
  return notTaken;
}
/// Says, in the page as it is now, what became of a hand-in the operator did not answer
/// as taken, and returns whether it did (false: taken — the caller says that). At once,
/// with nothing awaited: the caller has just seen that the page is still the review's.
///   refused  the reason is put on the review it was signed from, which only closes now;
///   gone     the review closes and the page says it was not taken and can be made again;
///   unknown  the review closes and the page says the result is being checked — never the
///            words of the error: a refusal that is not proven is not told as one.
/// `reason(error)`: the words of a proven refusal, where the page has its own for it.
export function toldNotTaken(done,{state,confirmation,toast,reason=friendlyError}) {
  if (done.outcome==='refused') {
    confirmation.refused=true;confirmation.error=reason(done.error);
    return true;
  }
  if (done.outcome==='gone') {
    state.confirm=null;
    toast('The operator did not take the request, and it was not done. Prepare it again.','warning');
    return true;
  }
  if (done.outcome==='unknown') {
    state.confirm=null;
    toast('The operator gave no clear answer. The result is being checked; nothing is sent again.','warning');
    return true;
  }
  return false;
}
/// What one refresh learnt of hand-ins the operator never took and never will, to be said
/// once it ends — to the page it was read for and no other: the owner, the visit (`epoch`:
/// a sign-in anew is another) and the network and pool (`scope`) it began with. Only the
/// names are kept, never a row or what was signed with it. `text(now)` is the one notice
/// of them all — a later notice would take the place of an earlier one — or null where
/// there is nothing to say or the page is another's by now. Their outcome is in their
/// owner's ledger either way. `outcomes(now)`: what is known by now of renewals that were
/// taken (renewal.mjs), to be said by the same page only.
export function notTakenNotices({owner,epoch,scope}) {
  const names=[],ended=[],same=now=>!!owner&&now?.owner===owner&&now.epoch===epoch&&now.scope===scope;
  return {
    addOutcomes(rows) { ended.push(...rows||[]); },
    outcomes(now) { return same(now)?ended:[]; },
    add(rows) { for (const row of rows||[]) names.push(String(row?.summary||'The operation').slice(0,80)); },
    text(now) {
      if (!names.length||!same(now)) return null;
      return names.length===1?names[0]+': the operator did not accept it. Prepare it again.'
        :'The operator did not accept '+names.length+' operations: '+names.join(', ')+'. Prepare them again.';
    }
  };
}
/// Settles the wallet intents of `owner` that still wait for an outcome (an answer lost, a
/// page closed while sending) by what the operator says of each id, asked under `session`
/// — a session of that owner, or nothing is asked: taken — as it says; closed — forgotten
/// and returned, for the page to say so; open, or no answer — left as it is. At most
/// `most` are asked at once, in turns: where more wait, each call goes on from where the
/// last one stopped, so that every one is asked within a few calls whatever the others say.
export async function settleWalletIntents({api,ledger,owner,session},most=5) {
  const under=sessionPair(session?.owner,session?.tag);
  if (!under||under.owner!==owner) return [];
  const all=ledger.unresolved(owner).filter(walletIntent)
    .sort((a,b)=>(Number(a.createdAt)||0)-(Number(b.createdAt)||0)||(a.id<b.id?-1:a.id>b.id?1:0));
  const notTaken=[];
  if (!all.length) return notTaken;
  // The turn is the ledger's, of this network, pool and owner.
  const turns=ledger.turns||(ledger.turns={}),turn='settle.'+ledger.key+'.'+owner;
  const start=(turns[turn]||0)%all.length,share=Math.min(most,all.length);
  const waiting=Array.from({length:share},(_,i)=>all[(start+i)%all.length]);
  turns[turn]=start+share;
  await Promise.all(waiting.map(async row=>{
    let said;
    try { said=await walletSubmission(api,{id:row.operationId,owner,txid:row.txid,session:under}); } catch { return; }
    if (said.state==='taken') taken(ledger,{kind:'wallet',intentId:row.id,txid:row.txid},said.operation);
    else if (said.state==='closed'&&ledger.drop(row.id)) notTaken.push(row);
  }));
  return notTaken;
}
