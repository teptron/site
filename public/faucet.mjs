import {at,uint,parseUnits} from './format.mjs';
import {ApiError} from './api.mjs';
import {actionSubmission} from './signed-actions.mjs';
const REQUEST_STATUSES=new Set(['queued','signing','submitted','included','solid','submission_unknown','reconciliation_required','rejected']);
const UNCERTAIN=new Set(['submission_unknown','reconciliation_required']);
function units(value) {if(typeof value!=='string')throw new Error('The faucet must return exact integer amounts as strings.');return uint(value);}
export function faucetRequestActive(request) { return Boolean(request)&&!['solid','rejected'].includes(request.status); }
export function checkTestTrxRequest(request,owner,{requestId=null,amountSun=null}={}) {
  if (!request || request.owner!==owner || typeof request.request_id!=='string' || !request.request_id || !REQUEST_STATUSES.has(request.status))
    throw new Error('The faucet returned a request of another owner or an unknown state.');
  if (requestId!==null && request.request_id!==requestId) throw new Error('The ID of the test TRX request changed.');
  const amount=units(request.amount_sun);
  if (amount<=0n || amountSun!==null&&amount.toString()!==amountSun) throw new Error('The amount of the test TRX request changed.');
  if (request.txid!==null && !/^[a-fA-F0-9]{64}$/.test(String(request.txid))) throw new Error('The faucet returned an invalid transaction ID.');
  if (['submitted','included','solid'].includes(request.status)&&!request.txid) throw new Error('The txID of the sent payout was not received.');
  if (['included','solid'].includes(request.status)) {
    const blockOk=Number.isSafeInteger(request.block_number)&&request.block_number>=0 || typeof request.block_number==='string'&&/^(0|[1-9]\d*)$/.test(request.block_number);
    if (!blockOk || !/^[a-fA-F0-9]{64}$/.test(String(request.block_hash))) throw new Error('No confirmation of the exact block of the payout was received.');
  }
  if (request.status==='solid'&&request.solid!==true) throw new Error('The final confirmation of the payout is not proven yet.');
  return request;
}
export function checkTestFaucet(info,owner,config) {
  if (!info || typeof info.enabled!=='boolean' || info.owner!==owner || info.network_id!==config.network_id)
    throw new Error('Could not confirm the owner and the network of the test faucet.');
  if (info.enabled && info.test_only!==true) throw new Error('Test TRX payouts are allowed only in our private network.');
  if (info.enabled) {
    for (const name of ['max_request_sun','treasury_available_sun','fee_reserve_sun']) units(info[name]);
    if (info.wallet_balance_sun!==null) units(info.wallet_balance_sun);
  }
  if (info.active_request) checkTestTrxRequest(info.active_request,owner);
  return info;
}
export function testTrxAmount(value,info) {
  if (!info?.enabled || info.test_only!==true) throw new Error('The test faucet is unavailable right now.');
  return at('amount',()=>{
    const amount=parseUnits(value,6,'TRX amount');
    if (uint(amount)<=0n) throw new Error('Enter a positive TRX amount, at least 0.000001.');
    if (uint(amount)>uint(info.max_request_sun)) throw new Error('The requested amount exceeds the limit the faucet has available now.');
    return amount;
  });
}
/// Whether the row is of a request that was signed and handed in and is not known to be
/// taken: it waits for the operator's word of that very signed action.
export function testTrxWaits(row) {
  return !!row&&row.kind==='test_trx'&&['unknown','submitting'].includes(row.stage)&&row.status==='submission_unknown'&&row.admitted!==true;
}
/// Writes what the operator says of a request into its row. A row that waits is not
/// changed by a request the operator merely shows under its id — the one under way, one
/// read by the id: only the two readings agreeing about the very action that was signed
/// (`testTrxStanding`), or the answer to the hand-in itself, make it taken (`agreed`).
export function reconcileTestTrx(ledger,owner,request,{agreed=false}={}) {
  checkTestTrxRequest(request,owner);
  const old=ledger.all().find(row=>row.id===request.request_id);
  if (old && old.owner!==owner) throw new Error('The local payout ID belongs to another address.');
  if (testTrxWaits(old)&&!agreed) return old;
  // Final is final: an answer that was on its way while the transfer became final lowers nothing.
  if (old?.status==='solid'&&request.status!=='solid') return old;
  return ledger.save({...(old||{}),id:request.request_id,owner,kind:'test_trx',operationId:request.request_id,admitted:true,
    txid:request.txid||undefined,stage:UNCERTAIN.has(request.status)?'unknown':'observed',status:request.status,summary:'Test TRX'});
}
const noAnswer=()=>new ApiError('Invalid operator response',{code:'invalid_response',unknown:true});
const only=(value,names)=>!!value&&typeof value==='object'&&!Array.isArray(value)&&Object.keys(value).sort().join(',')===[...names].sort().join(',');
/// What the operator says became of the request for test TRX handed in under `id` by
/// `owner`, asked under `session`: {state:'none'} | {state:'taken',request} — the request
/// of this very owner, id and (where it is known) amount. Anything else — more or less
/// than that, another id, another owner's request — is no answer: it throws.
export async function testTrxSubmission(api,{id,owner,amountSun=null,session=null}) {
  const answer=await api.rpc('get_test_trx_submission',{request_id:id},session?{session}:{});
  if (only(answer,['request_id','state'])&&answer.request_id===id&&answer.state==='none') return {state:'none'};
  if (!only(answer,['request_id','state','request'])||answer.request_id!==id||answer.state!=='taken') throw noAnswer();
  try { return {state:'taken',request:checkTestTrxRequest(answer.request,owner,{requestId:id,amountSun})}; }
  catch { throw noAnswer(); }
}
/// What became of the request for test TRX that was signed — `amountSun` under `id`, the
/// proof's `nonce` — by the operator's two readings, asked under `session`, the faucet's
/// first: {state:'taken',request} — both say taken, the request being this owner's, id's
/// and amount's; {state:'closed'} | {state:'open'} — the faucet has no request under the id
/// and of the signed action no admission is recorded (its challenge gone, or living still);
/// {state:'contradicting'} — one says taken and the other does not. An answer missing, not
/// whole or about something else throws.
export async function testTrxStanding(api,{id,owner,amountSun,nonce,session}) {
  if (typeof amountSun!=='string'||!amountSun) throw noAnswer();
  const own=await testTrxSubmission(api,{id,owner,amountSun,session});
  const general=await actionSubmission(api,{method:'request_test_trx',id,params:{amount_sun:amountSun},nonce,session});
  if (own.state==='taken'&&general.state==='taken') return {state:'taken',request:own.request};
  if (own.state==='none'&&general.state!=='taken') return {state:general.state};
  return {state:'contradicting'};
}
/// What was signed for a waiting row, as the page kept it with the row (action-auth.mjs):
/// this owner's request under this id. Null where the row does not say.
function signedRequest(row,owner) {
  const signed=row?.actionRequest,proof=signed?.authorization;
  if (!signed||signed.method!=='request_test_trx'||signed.id!==row.id||proof?.owner!==owner||typeof signed.params?.amount_sun!=='string') return null;
  return {id:row.id,owner,amountSun:signed.params.amount_sun,nonce:proof.nonce};
}
/// The faucet as the operator tells it, and the owner's request to show with it. Two
/// things, kept apart:
///
/// The rows that wait — signed, handed in, their answer never known — are settled, every
/// one that names what was signed, whatever else the browser keeps and whatever is shown:
/// each by what the operator says of that very signed action (`testTrxStanding`), asked
/// under `session`, a session of this owner, or not asked at all; at most `most` in one
/// load, in turns. Taken — kept as the operator says; closed — forgotten, and returned in
/// `notTaken` for the page to say so; open, contradicting or no answer — it waits, and the
/// others are asked all the same. The request the faucet shows under way is one more
/// witness of its id, never a way round: of another amount than was signed, or there
/// while the readings say "none", it contradicts them — the row waits, nothing is let go.
///
/// What is shown: the request under way; of an id just settled, what the readings said —
/// they were asked later; else the last request the operator took, followed by its id.
export async function loadTestFaucet(api,ledger,owner,config,session=null,most=5) {
  let info=checkTestFaucet(await api.rpc('get_test_faucet'),owner,config);
  const under=session&&session.owner===owner?session:null,notTaken=[];
  const active=info.active_request||null;
  const kept=()=>ledger.forOwner(owner).filter(row=>row.kind==='test_trx'&&row.status!=='prepared_only'&&row.stage!=='prepared');
  // The rows that wait and can be asked about, oldest first, a share of them in turn.
  const all=kept().filter(testTrxWaits).map(row=>({row,signed:under&&signedRequest(row,owner)})).filter(one=>one.signed)
    .sort((a,b)=>(Number(a.row.createdAt)||0)-(Number(b.row.createdAt)||0)||(a.row.id<b.row.id?-1:a.row.id>b.row.id?1:0));
  const settled=new Map();
  if (all.length) {
    const turns=ledger.turns||(ledger.turns={}),turn='faucet.'+ledger.key+'.'+owner;
    const start=(turns[turn]||0)%all.length,share=Math.min(most,all.length);
    turns[turn]=start+share;
    await Promise.all(Array.from({length:share},(_,i)=>all[(start+i)%all.length]).map(async({row,signed})=>{
      let said;
      try { said=await testTrxStanding(api,{...signed,session:under}); } catch { return; }
      const shown=active&&active.request_id===row.id?active:null;
      if (said.state==='taken') {
        if (shown&&shown.amount_sun!==signed.amountSun) return;
        reconcileTestTrx(ledger,owner,said.request,{agreed:true});settled.set(row.id,said.request);
      // Told by its id and its name only: what was signed is gone with the row.
      } else if (said.state==='closed'&&!shown&&ledger.drop(row.id)) notTaken.push({id:row.id,summary:row.summary});
    }));
  }
  const rowOf=id=>kept().find(row=>row.id===id);
  // What was settled above is done and is returned whatever the reading of what to show
  // comes to: that reading failing is told beside it (`failed`), not instead of it.
  let request=null,failed=null;
  try {
    if (active) {
      const row=rowOf(active.request_id);
      if (settled.has(active.request_id)) request=settled.get(active.request_id);
      // Already final here: what is shown under way was on its way too long. Read by the id below.
      else if (!(row?.status==='solid'&&active.status!=='solid')) {
        request=active;
        // Written, unless its row waits: shown then, and no more.
        reconcileTestTrx(ledger,owner,active);
      }
    }
    if (!request) {
      const saved=kept().filter(row=>!testTrxWaits(row)).at(-1);
      const id=saved&&(saved.operationId||saved.id);
      if (saved&&settled.has(saved.id)) request=settled.get(saved.id);
      else if (saved) {
        request=checkTestTrxRequest(await api.rpc('get_test_trx_request',{request_id:id}),owner,{requestId:id});
        reconcileTestTrx(ledger,owner,request);
      }
    }
  } catch(error) {
    // Nothing was settled: the load fails as it always did.
    if (!notTaken.length) throw error;
    failed=error;request=null;
  }
  return {info,request,...(notTaken.length?{notTaken}:{}),...(failed?{failed}:{})};
}
export function assertFaucetConfirmation(confirm,{owner,epoch,networkId,walletMatches}) {
  if (!confirm || confirm.owner!==owner || confirm.authEpoch!==epoch || confirm.networkId!==networkId || !walletMatches)
    throw new Error('The account or network changed. Check the payout again.');
}
