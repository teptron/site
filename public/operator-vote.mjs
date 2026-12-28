import {at,parseUnits,formatUnits} from './format.mjs';
import {OPERATOR_VOTE_REASONS,readFailed,sessionPair,friendlyError} from './api.mjs';
import {handInAction,toldNotTaken,actionRow} from './signed-actions.mjs';
import {canViewOperator,checkOperatorDashboard,clearOperatorRole,isOperatorPermissionError,roleRefused} from './operator.mjs';
const MAX_I64=9223372036854775807n;
const POSITIVE=/^[1-9][0-9]*$/;
// `superseded`: not sent to the network, and will not be: another call of the same
// ticket went first, or the task waited unsigned too long. Asked for again if wanted.
export const OPERATOR_VOTE_FAILURES=new Set(['failed','rejected','expired','signer_rejected','superseded']);
export const OPERATOR_VOTE_TERMINAL=new Set(['solid',...OPERATOR_VOTE_FAILURES,'cancelled','canceled','prepared_only']);
const UNKNOWN=new Set(['unknown','submission_unknown','reconciliation_required']);
export function operatorVoteReasonCode(value) {
  const category=value?.error?.category||value?.code;
  if(typeof category==='string'&&Object.hasOwn(OPERATOR_VOTE_REASONS,category))return category;
  if(/\bnative vote preflight failed\b/i.test(String(value?.message||'').slice(0,4096)))return 'native_vote_preflight_failed';
  return ({failed:'operator_vote_failed',rejected:'operator_vote_rejected',expired:'operator_vote_expired',signer_rejected:'operator_vote_signer_rejected'})[value?.status]||'operator_vote_rejected';
}
export function operatorVoteReason(job) {
  const code=typeof job?.reasonCode==='string'&&Object.hasOwn(OPERATOR_VOTE_REASONS,job.reasonCode)
    ?job.reasonCode:operatorVoteReasonCode(job);
  return OPERATOR_VOTE_REASONS[code];
}
export function hasPendingOperatorVote(ledger,owner) {
  return ledger.forOwner(owner).some(row=>row.kind==='operator_vote'&&!operatorJobFinal(row));
}
export function voteTerms(form,dashboard,addressToHex) {
  if(dashboard?.health?.source_available!==true||dashboard?.voting?.total_votes==null)
    throw new Error('No confirmed data about the pool votes.');
  if(dashboard.health.reorg_pending)throw new Error('Wait until the chain reconciliation is complete.');
  if(!dashboard.health.signer_available)throw new Error('The operator signature is temporarily unavailable.');
  if(!Array.isArray(form.votes)||form.votes.length<1||form.votes.length>30)
    throw new Error('Enter from 1 to 30 SRs.');
  const seen=new Set(),votes=[];let total=0n;
  // What is wrong with a row is shown in that row.
  form.votes.forEach((row,index)=>{
    const sr=at('sr',()=>{
      let hex;
      try{hex=addressToHex(String(row.sr||'').trim());}catch{throw new Error('Check the address of every SR.');}
      if(!/^41[0-9a-f]{40}$/.test(hex)||seen.has(hex))throw new Error('An SR address is wrong or entered twice.');
      return hex;
    },index);
    const count=String(row.count||'').trim();
    at('count',()=>{if(!POSITIVE.test(count)||BigInt(count)>MAX_I64)throw new Error('The number of votes must be a positive integer.');},index);
    seen.add(sr);total+=BigInt(count);votes.push({sr,count});
  });
  at('count',()=>{if(total>BigInt(dashboard.voting.total_votes))throw new Error('More votes are selected than the pool has.');},form.votes.length-1);
  return at('fee',()=>{
    const fee_limit_sun=parseUnits(form.fee,6,'Fee limit');
    if(BigInt(fee_limit_sun)<=0n||BigInt(fee_limit_sun)>MAX_I64)throw new Error('Enter a positive fee limit.');
    if(BigInt(fee_limit_sun)>BigInt(dashboard.limits.max_fee_limit_sun))
      throw new Error('The fee limit exceeds the maximum the operator allows.');
    return {votes,fee_limit_sun};
  });
}
export function operatorVoteStatus(job) {return OPERATOR_VOTE_FAILURES.has(job.status)?job.status:job.solid?'solid':job.indexed?'included':job.status;}
// What the operator says of the job of an administrator's action — in its answer to the
// hand-in and in the job's own reading (get_operator_vote, get_operator_claim_stake,
// get_operator_exclusion: one record) — by the state
// it names:
//   no transaction yet or ever: prepared, not_found, signer_rejected, superseded;
//   a transaction in no block:  signed, broadcasting, unknown, submitted,
//                               rejected_waiting_expiry, reorged, expired;
//   a transaction in a block:   included (not final), solid (final), failed (either).
const JOB_NO_TX=new Set(['prepared','not_found','signer_rejected','superseded']);
const JOB_SENT=new Set(['signed','broadcasting','unknown','submitted','rejected_waiting_expiry','reorged','expired']);
const JOB_ENDED=new Set(['signer_rejected','superseded','expired']);
/// The job `id` as the operator tells it, whole: both its names are this id, its state
/// is one the operator has, and its transaction and block agree with that state.
/// Anything else is no word of the job: it throws. (The rows of `recent_actions` in the
/// panel are another record and are not read by this.)
export function checkOperatorJob(job,id) {
  const no=()=>new Error('The operator did not return a verifiable task status.');
  if(!job||typeof job!=='object'||Array.isArray(job)||typeof id!=='string'||!id||job.operation_id!==id||job.request_id!==id||
    typeof job.status!=='string'||typeof job.indexed!=='boolean'||typeof job.solid!=='boolean')throw no();
  const tx=typeof job.txid==='string'&&/^[a-f0-9]{64}$/.test(job.txid),status=job.status;
  if(job.txid!==null&&!tx)throw no();
  const whole=JOB_NO_TX.has(status)?!tx&&!job.indexed&&!job.solid
    :JOB_SENT.has(status)?tx&&!job.indexed&&!job.solid
    :status==='included'?tx&&job.indexed&&!job.solid
    :status==='solid'?tx&&job.indexed&&job.solid
    :status==='failed'?tx&&job.indexed:false;
  if(!whole)throw no();
  return job;
}
/// Whether the job, as told, is over for good: its transaction final in a block
/// (succeeded or failed), or never to be in one. A failure in a block not final is not.
export function operatorJobEnded(job) { return job.solid===true||JOB_ENDED.has(job.status); }
/// Whether the row's outcome is final. A failure the operator told in a block not final
/// (`final:false`) is not: that block may be taken back and the job end otherwise.
export function operatorJobFinal(row) { return row.final!==false&&OPERATOR_VOTE_TERMINAL.has(row.status); }
// The jobs the operator makes of an administrator's signed actions — a vote, Claim &
// Stake, an exclusion — are followed the same way, each by its own reading.
//
// Waiting for the admission and following an admitted job are two things, kept apart
// (signed-actions.mjs). A row that waits — handed in, its answer never known — is no job
// yet: it is settled only by what the operator says of the very action that was signed
// (get_action_submission, the proof's nonce), never by a job read under its id. Only a
// row the operator is known to have taken (`admitted`, or one kept as observed) is
// followed here. Of such a row the link and the last state the operator told stay,
// whatever a reading says afterwards that is no state of the job: `not_found`, no
// answer, a job that names another id or is not whole. What is final stays final, and
// a failure in a block not final is followed on: that block may be taken back. Answers
// are taken in the order their readings began (`jobAsked`): one that was long on its
// way — begun before a reading already written — lowers nothing, while a later reading
// may well say less (a block taken back). A row that is gone is not made again.
const WAITS=new Set(['unknown','submitting']);
/// Whether the row is of a job the operator took and has not finished.
export function operatorJobFollowed(row) {
  return !operatorJobFinal(row)&&(row.admitted===true||!WAITS.has(row.stage));
}
/// The turn of a question about a job, taken when it is asked. In the page's memory.
export function jobAsked(ledger) { return ledger.jobClock=(ledger.jobClock||0)+1; }
/// Writes what the operator says of the job `id` (`job`, whole: checkOperatorJob), asked
/// at the turn `asked`, into the row it is of — this owner's, of this kind, as it is now.
/// `admits`: the answer is itself the word that the action was taken (the operator's
/// answer to the hand-in), so a row that waits for its admission takes it too. Returns
/// the state written, or null where nothing was: no such row, not found, a row final
/// already, a row not followed, an answer older than one written.
export function takeOperatorJob(ledger,{owner,kind,id},job,{asked,admits=false,reasons=false}={}) {
  const row=ledger.forOwner(owner).find(one=>one.id===id&&one.kind===kind),status=job.status;
  if(!row||status==='not_found')return null;
  const waits=row.admitted!==true&&WAITS.has(row.stage);
  if(waits?!admits:!operatorJobFollowed(row))return null;
  const seen=ledger.jobSeen||(ledger.jobSeen=new Map());
  if(!(asked>(seen.get(id)||0)))return null;
  seen.set(id,asked);
  ledger.update(id,{operationId:id,txid:job.txid||row.txid,status,final:operatorJobEnded(job),admitted:true,
    stage:UNKNOWN.has(status)?'unknown':'observed',...(reasons?{reasonCode:OPERATOR_VOTE_FAILURES.has(status)?operatorVoteReasonCode(job):null}:{})});
  return status;
}
/// Writes what the operator says of the jobs `rows`, asked just now, into the followed
/// rows of `kind` they are of.
export function reconcileOperatorJobs(ledger,owner,kind,rows,{reasons=false}={}) {
  for(const intent of ledger.forOwner(owner).filter(row=>row.kind===kind&&operatorJobFollowed(row))){
    const job=rows.find(row=>row?.operation_id===intent.id);
    if(job)takeOperatorJob(ledger,{owner,kind,id:intent.id},checkOperatorJob(job,intent.id),{asked:jobAsked(ledger),reasons});
  }
}
/// Reads the job of each followed row of `kind` by its id (`read`) and writes what it says.
export async function followOperatorJobs({state,api,ledger,getEpoch,kind,read,reasons=false}) {
  if(!canViewOperator(state))return {skipped:true};
  const owner=state.owner,epoch=getEpoch(),network=state.config?.network_id,pool=state.config?.pool;
  const current=()=>canViewOperator(state)&&state.owner===owner&&getEpoch()===epoch&&
    state.config?.network_id===network&&state.config?.pool===pool;
  const pending=ledger.forOwner(owner).filter(row=>row.kind===kind&&operatorJobFollowed(row));
  const results=await Promise.allSettled(pending.map(async intent=>{
    const asked=jobAsked(ledger),job=await api.rpc(read,{request_id:intent.id});
    if(!current())return;
    takeOperatorJob(ledger,{owner,kind,id:intent.id},checkOperatorJob(job,intent.id),{asked,reasons});
  }));
  if(!current())return {discarded:true};
  const error=results.find(row=>row.status==='rejected')?.reason;
  if(error){
    if(isOperatorPermissionError(error))clearOperatorRole(state);
    // A failed status read is not told on the page; the next refresh asks again.
    else readFailed(error);
    return {failed:true};
  }
  return {updated:pending.length};
}
export function reconcileOperatorVotes(ledger,owner,rows) { reconcileOperatorJobs(ledger,owner,'operator_vote',rows,{reasons:true}); }
export function refreshOperatorVotes(deps) { return followOperatorJobs({...deps,kind:'operator_vote',read:'get_operator_vote',reasons:true}); }
/// The page's part once an administrator's action is signed: it is handed in once, under
/// the session chosen now, and what became of it is said in the page — if the page is
/// still the review's when that is known. An action the operator makes a job of names
/// its `kind` and `job` (the job's reading): the operator's answer to the hand-in is that
/// job as it stands — whole, and found (anything else is no answer: what became of the
/// action is then asked by what was signed) — and where the admission was learnt
/// without that answer the job is read once. A setting gives `accept` (the operator's
/// answer where it is this action taken; throws otherwise) and `taken(answer)` (writes
/// the row). `said(status,recovered)`: the notice of a taken one, by the row's state.
export async function confirmProvenAction({state,api,ledger,confirmation,getEpoch,method,authorization,kind,accept,taken,job=null,reasons=false,reason,said,done:after=()=>{},toast,refresh}) {
  const id=confirmation.intentId,owner=confirmation.owner,about={owner,kind,id};
  // What was signed is sent only from the review it was signed in, still open, under a
  // session of its owner — named in the call itself and in every question about it.
  if(state.confirm!==confirmation)throw new Error('The confirmation was closed during signing. The request was not sent.');
  const session=sessionPair(api.chosen?.owner,api.chosen?.tag);
  if(!session||session.owner!==owner)throw new Error('The account changed during signing. The request was not sent.');
  if(job){
    accept=answer=>{if(checkOperatorJob(answer,id).status==='not_found')throw new Error('not found');return answer;};
    taken=(answer,asked)=>takeOperatorJob(ledger,about,answer,{asked,admits:true,reasons});
  }
  // The row of this very action, as it is at the moment it is written to or told from
  // (signed-actions.mjs actionRow): a row under its id that is another's, or of another
  // signing, is neither changed nor read for what is said.
  const mine=()=>actionRow(ledger,{id,owner,method,nonce:authorization?.nonce});
  const asked=jobAsked(ledger);
  const done=await handInAction({api,ledger,intentId:id,owner,session,method,params:confirmation.terms,authorization,accept,
    send:()=>api.rpc(method,confirmation.terms,{id,mutation:true,authorization,session})});
  if(done.outcome==='taken'&&!done.recovered){if(mine())taken(done.result,asked);}
  else if(done.outcome==='taken'&&job){
    // Taken, as the operator says of the signed action: its job is read once, by its id,
    // under the same session. A reading that fails changes nothing: the link is kept.
    const again=jobAsked(ledger);
    try{
      const read=checkOperatorJob(await api.rpc(job,{request_id:id},{session}),id);
      if(mine())takeOperatorJob(ledger,about,read,{asked:again,reasons});
    }catch{}
  }
  // The account was changed, or the same signed in anew, meanwhile: this page as it is
  // now is another's — nothing of it is touched, its role and its windows least of all.
  if(state.owner!==owner||getEpoch()!==confirmation.authEpoch)return;
  if(done.error)roleRefused(state,done.error,confirmation,getEpoch);
  // Another review opened, or this one closed: nothing is told. What is told is told
  // here, at once; the refresh that follows tells nothing more of it and changes nothing
  // of what was taken.
  if(state.confirm!==confirmation)return;
  if(!toldNotTaken(done,{state,confirmation,toast,reason})){
    state.confirm=null;after();
    said(mine()?.status??null,done.recovered===true);
  }
  await refresh(true).catch(()=>{});
}
export function createOperatorVoteActions({state,api,wallet,ledger,working,authorizeAction,requireWallet,getEpoch,newIntent,requestId,canonicalAddress,refresh,render,toast,verifyNetwork=expected=>wallet.verifyNetwork(expected)}) {
  const guard=confirmation=>{
    if(!canViewOperator(state)||state.owner!==confirmation.owner||getEpoch()!==confirmation.authEpoch||
      state.config.network_id!==confirmation.networkId||state.config.pool!==confirmation.pool||
      !wallet.matches(confirmation.owner))
      throw new Error('The administrator or network changed. The vote was not sent.');
  };
  return {
    prepare:()=>working('Checking the access and the pool votes…',async()=>{
      await requireWallet();
      if(!canViewOperator(state))throw new Error('A confirmed administrator right is required.');
      if(hasPendingOperatorVote(ledger,state.owner))throw new Error('Wait for the result of the previous vote first.');
      const owner=state.owner,epoch=getEpoch(),networkId=state.config.network_id,pool=state.config.pool;
      try{
        const current=checkOperatorDashboard(await api.rpc('get_operator_dashboard'),owner,{network_id:networkId,pool});
        guard({owner,authEpoch:epoch,networkId,pool});state.operator=current;
        const terms=voteTerms(state.forms['operator-vote'],current,canonicalAddress);
        const intent=newIntent('operator_vote','Pool vote',requestId('operator-vote'));
        const total=terms.votes.reduce((sum,row)=>sum+BigInt(row.count),0n).toString();
        state.confirm={kind:'operator-vote',title:'Replace the pool votes',intentId:intent.id,owner,authEpoch:epoch,networkId,pool,terms,
          details:[['Network',networkId],['Pool',pool],...terms.votes.map(row=>['SR · '+row.sr,row.count+' votes']),['Total votes',total],['Fee limit',formatUnits(terms.fee_limit_sun,6,6)+' TRX']],
          note:'This is the complete new list of the pool votes: the previous list will be replaced. You will confirm this action in TronLink; the operator creates and signs the Vote transaction with the fee limit shown. Acceptance of the request and the final confirmation are shown separately.'};
      }catch(error){roleRefused(state,error,{owner,authEpoch:epoch},getEpoch);throw error;}
    }),
    confirm:confirmation=>confirmation?.refused?undefined:working('Passing the vote request…',async()=>{
      try{
        let authorization;
        try{
          await requireWallet();guard(confirmation);
          const fresh=checkOperatorDashboard(await api.rpc('get_operator_dashboard'),confirmation.owner,
            {network_id:confirmation.networkId,pool:confirmation.pool});
          guard(confirmation);state.operator=fresh;
          const fee=formatUnits(confirmation.terms.fee_limit_sun,6,6).replaceAll('\u202f','');
          const normalized=voteTerms({votes:confirmation.terms.votes,fee},fresh,value=>value);
          if(JSON.stringify(normalized)!==JSON.stringify(confirmation.terms))throw new Error('The terms of the vote changed.');
          await verifyNetwork(confirmation.networkId);guard(confirmation);
          authorization=await authorizeAction({method:'request_operator_vote',params:confirmation.terms,id:confirmation.intentId});
          guard(confirmation);
        }catch(error){roleRefused(state,error,confirmation,getEpoch);throw error;}
        await confirmProvenAction({state,api,ledger,confirmation,getEpoch,method:'request_operator_vote',authorization,job:'get_operator_vote',kind:'operator_vote',reasons:true,toast,refresh,
          // A refusal by the node's check of the Vote is said in the page's own words:
          // what the node wrote of it is for the operator's log, not for the window.
          reason:error=>operatorVoteReasonCode(error)==='native_vote_preflight_failed'?OPERATOR_VOTE_REASONS.native_vote_preflight_failed:friendlyError(error),
          said:status=>toast(OPERATOR_VOTE_FAILURES.has(status)?'The vote failed. Check the task status.':status==='solid'?'The vote is confirmed as final.':UNKNOWN.has(status)?'The result of the Vote is being checked. It is not sent again.':'The Vote request was accepted. Follow the confirmation in the operator tasks.',OPERATOR_VOTE_FAILURES.has(status)?'danger':'success')});
      }finally{render();}
    })
  };
}
