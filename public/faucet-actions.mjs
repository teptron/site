import {ApiError,handlingEnded,sessionPair,friendlyError} from './api.mjs';
import {formatUnits} from './format.mjs';
import {checkTestFaucet,checkTestTrxRequest,testTrxAmount,faucetRequestActive,reconcileTestTrx,assertFaucetConfirmation,testTrxStanding} from './faucet.mjs';
export function createFaucetActions({state,api,wallet,ledger,working,authorizeAction,requireWallet,getEpoch,newIntent,requestId,refresh,render,toast,verifyNetwork=expected=>wallet.verifyNetwork(expected)}) {
  const guard=confirm=>assertFaucetConfirmation(confirm,{owner:state.owner,epoch:getEpoch(),networkId:state.config.network_id,walletMatches:wallet.matches(confirm.owner)});
  async function prepare() {
    return working('Checking the recipient of the test TRX…',async()=>{
      await requireWallet();
      const scope={owner:state.owner,authEpoch:getEpoch(),networkId:state.config.network_id};
      const info=checkTestFaucet(await api.rpc('get_test_faucet'),scope.owner,state.config);
      guard(scope);
      state.faucet=info;state.faucetError=null;
      if (info.active_request && faucetRequestActive(info.active_request)) {
        reconcileTestTrx(ledger,scope.owner,info.active_request);state.faucetRequest=info.active_request;
        throw new Error('The previous payout is still being processed. Check its status without creating a new request.');
      }
      const amountSun=testTrxAmount(state.forms.faucet.amount,info);
      const intent=newIntent('test_trx','Test TRX payout',requestId('test-trx'));
      state.confirm={...scope,kind:'test-trx',title:'Get test TRX',intentId:intent.id,amountSun,
        details:[['Network','Teptron Private'],['Recipient',wallet.address||state.displayAddress||scope.owner],['I will additionally receive',formatUnits(amountSun,6,6)+' TRX']],
        note:'This is a transfer of native test TRX from the faucet to the selected wallet. The current balance changes only after the transfer is actually included in a block. In TronLink you will confirm a readable permission for exactly this payout; the transfer is signed by the faucet.'};
    });
  }
  /// What became of the request handed in under `session` whose call failed with `error`:
  /// {outcome:'taken',request} | {outcome:'refused'} | {outcome:'unknown'}. Refused is
  /// only what the operator is known not to have taken: the call's handling is over, the
  /// faucet says it has no request under the id, and of this very signed action — by its
  /// nonce — no admission is recorded. Taken is what both say taken, the request being this
  /// owner's, id's and amount's. Answers that are missing, not whole or contradict each
  /// other prove nothing: unknown.
  async function became(error,{id,owner,amountSun,nonce,session}) {
    if (!handlingEnded(error)) return {outcome:'unknown'};
    let said;
    try { said=await testTrxStanding(api,{id,owner,amountSun,nonce,session}); }
    catch { return {outcome:'unknown'}; }
    if (said.state==='taken') return {outcome:'taken',request:said.request};
    // Not taken, and this page sends it no more: open is as good as closed here.
    if (said.state==='closed'||said.state==='open') return {outcome:'refused'};
    return {outcome:'unknown'};
  }
  async function confirm(confirmation) {
    // A request the operator refused is over: its window only closes.
    if (confirmation?.refused) return;
    return working('Sending the request for test TRX…',async()=>{
      const id=confirmation.intentId,owner=confirmation.owner,amountSun=confirmation.amountSun;
      let info,authorization,session;
      try {
        await requireWallet();guard(confirmation);
        info=checkTestFaucet(await api.rpc('get_test_faucet'),owner,state.config);
        guard(confirmation);state.faucet=info;state.faucetError=null;
        if (info.active_request && faucetRequestActive(info.active_request)) {
          reconcileTestTrx(ledger,owner,info.active_request);state.faucetRequest=info.active_request;
          throw new Error('The faucet is already processing a payout to this address. No new request was sent.');
        }
        testTrxAmount(formatUnits(amountSun,6,6).replaceAll('\u202f',''),info);
        await verifyNetwork(confirmation.networkId);guard(confirmation);
        authorization=await authorizeAction({method:'request_test_trx',params:{amount_sun:amountSun},id});
        guard(confirmation);
        // What was signed is sent only from the review it was signed in, still open.
        if (state.confirm!==confirmation) throw new Error('The confirmation was closed during signing. The request was not sent.');
        // The session it is handed in under is named in the call itself and in every
        // question about it afterwards: another account chosen meanwhile changes neither.
        session=sessionPair(api.chosen?.owner,api.chosen?.tag);
        if (!session||session.owner!==owner) throw new Error('The account changed during signing. The request was not sent.');
      } catch(error) {
        // Nothing left the page: nothing is kept of it. Another review opened meanwhile stays.
        if (state.confirm===confirmation) state.confirm=null;
        ledger.update(id,{stage:'observed',status:'prepared_only'});render();
        throw error;
      }
      try {
        ledger.update(id,{operationId:id,stage:'submitting',status:'submission_unknown'});
        let done,failure=null;
        try {
          const raw=await api.rpc('request_test_trx',{amount_sun:amountSun},{id,mutation:true,authorization,session});
          try { done={outcome:'taken',request:checkTestTrxRequest(raw,owner,{requestId:id,amountSun})}; }
          catch { throw new ApiError('The operator did not return a verifiable payout result. Checking it by the same ID.',{code:'invalid_faucet_response',unknown:true}); }
        } catch(error) {
          failure=error;
          done=await became(error,{id,owner,amountSun,nonce:authorization?.nonce,session});
        }
        // The ledger first: it is the request's owner's whatever the page shows now.
        if (done.outcome==='taken') reconcileTestTrx(ledger,owner,done.request,{agreed:true});
        else if (done.outcome==='refused') ledger.drop(id);
        else ledger.update(id,{stage:'unknown',status:'submission_unknown'});
        // The account was changed, or another review opened, while it was on its way: this
        // page as it is now is told nothing of it. What is told is told here, at once:
        // nothing is waited for between this check and the telling, and what is read
        // afterwards tells nothing more.
        if (state.owner!==owner||getEpoch()!==confirmation.authEpoch||state.confirm!==confirmation) return;
        if (done.outcome==='refused') {
          // The request never began: the reason is said in the window it was signed
          // from — on the review itself, whoever looks at the page later — which can
          // only be closed now.
          confirmation.refused=true;confirmation.error=friendlyError(failure);
        } else if (done.outcome==='unknown') {
          // Taken or not is not known: no reason of a refusal that is not proven is told.
          state.confirm=null;
          toast('The operator gave no clear answer. The result is being checked; no second request is sent.','warning');
        } else {
          const request=done.request;
          state.confirm=null;
          // Shown, unless the page already shows this request as final.
          if (!(state.faucetRequest?.request_id===id&&state.faucetRequest.status==='solid'&&request.status!=='solid')) {
            state.faucetRequest=request;state.faucet={...info,active_request:faucetRequestActive(request)?request:null};
          }
          toast(request.status==='solid'?'The test TRX transfer is confirmed as final.':request.status==='rejected'?'The request was rejected. Check the current limit before a new payout.':['submission_unknown','reconciliation_required'].includes(request.status)?'The result of sending is being reconciled. No repeated payout is created.':'The request for test TRX was accepted. Follow the real confirmation of the transfer.',request.status==='rejected'?'danger':['submission_unknown','reconciliation_required'].includes(request.status)?'warning':'success');
        }
        // What the page reads or fails at from here on changes nothing of the request
        // and is told by the refresh itself.
        await refresh(true).catch(()=>{});
      } finally {render();}
    });
  }
  return {prepare,confirm};
}
