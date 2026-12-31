import {RpcClient,IntentLedger,portfolioIntent,readFailed,errorKind,ScopeChanged,randomId,friendlyError,sharedReads} from './api.mjs';
import {heldLists} from './held-rows.mjs';
import {SessionChoices} from './sessions.mjs';
import {createSessionFlow} from './session-flow.mjs';
import {TronWallet} from './wallet.mjs';
import {renderApp,routes,renderRentQuote,rentShortfall,orderReference,depositTotals,withdrawalFee,formMaxInput,ACCOUNT_FORMS} from './views.mjs';
import {formatUnits as amount,number,short,parseUnits,shareQuote,unmintDetails,dateTime,uint,tronAddress,hexAddress} from './format.mjs';
import {rentTerms,rentalTerms,validatePreparedOrder,walletInput,energyForStake,withdrawInput,RENT_DEFAULTS,orderEditable,editForm,fillField} from './forms.mjs';
import {checkPortfolio,checkTepStatus,checkCompletedBook} from './data.mjs';
import {inStep,pause,CHANGING} from './sync.mjs';
import {createParts} from './parts.mjs';
import {reviewStands,REVIEW_CLOSED} from './review.mjs';
import {newPages,loadPage,shownAfter,nextStack,backStack} from './pages.mjs';
import {loadTestFaucet,checkTestFaucet,reconcileTestTrx} from './faucet.mjs';
import {createFaucetActions} from './faucet-actions.mjs';
import {createWalletActions} from './wallet-actions.mjs';
import {handIn,settleWalletIntents,settleActionIntents,toldNotTaken,notTakenNotices} from './signed-actions.mjs';
import {createRenewals,settleRenewals,openRenewals,placeRenewal,validatePreparedRenewal,renewalRefusal,RENEW_DEFAULTS,AUTO_DEFAULTS} from './renewal.mjs';
import {composeSignIn,validatePreparedWithdrawal} from './signing.mjs';
import {workWithFeedback,copyWithFeedback,formError,placeFormError,noticePlace,anchorOf} from './feedback.mjs';
import {createAccountSwitch} from './account-switch.mjs';
import {morph} from './morph.mjs';
import {createWebActionAuthorizer} from './action-auth.mjs';
import {acceptOperatorRole,clearOperatorRole,refreshOperator,refreshRole,canViewOperator} from './operator.mjs';
import {createOperatorWatch} from './operator-watch.mjs';
import {operatorJobFollowed,createOperatorVoteActions,refreshOperatorVotes} from './operator-vote.mjs';
import {hasPendingOperatorAction,createOperatorClaimActions,refreshOperatorClaims} from './operator-claim.mjs';
import {createOperatorSettingActions,SETTING_FORM} from './operator-settings.mjs';
import {createOperatorExclusionActions,refreshOperatorRewards,refreshOperatorExclusions} from './operator-rewards.mjs';
import {OPERATOR_TABS} from './operator-view.mjs';
import {loadOperatorSessions,createSessionsWatch} from './operator-sessions.mjs';
import {createEvents} from './events.mjs';
import {refreshOperatorExits,turnOperatorExits} from './operator-exits.mjs';
import {createOperatorReleaseActions,refreshOperatorReleases,tickRelease} from './operator-releases.mjs';
import {loadOperatorWitnesses,showMoreWitnesses,chooseWitness,witnessesWanted} from './operator-witnesses.mjs';
import {initOperations,createOperationActions,operationOrder,closeOrderHistories} from './operations.mjs';
import {networkOf,hasTestFaucet} from './network.mjs';
import {createNetworkCheck,ownGenesis} from './sign-in-network.mjs';
import {createNoteActions} from './notifications.mjs';
import {loadWiki,wikiPlace} from './wiki.mjs';
import {ownOrder,portfolioNames,acceptPortfolio,readStarted,loadPortfolio,createOrderReads,cancelNotice,createOrderWindow} from './own-orders.mjs';
const app=document.getElementById('app');
const state={
  route:'energy',config:null,dashboard:null,portfolio:null,tep:null,active:null,activeError:false,
  isAdmin:false,operator:null,operatorError:null,offline:false,
  owner:null,displayAddress:null,faucet:null,faucetRequest:null,faucetError:null,error:null,toast:null,busy:'Loading…',confirm:null,networkDialog:false,networkError:null,networkWarning:null,networkVerified:false,signingIn:false,
  orderView:'own',editOrder:null,editLoading:false,accountForm:null,renew:null,pending:[],
  // The public orders that are over, a page at a time, shown under the public book.
  marketDone:newPages(20),
  // The open public orders, a page at a time as well: a busy pool has thousands.
  marketOpen:newPages(20),
  forms:{rent:{...RENT_DEFAULTS},edit:{...RENT_DEFAULTS},renew:{...RENEW_DEFAULTS},'auto-renew':{...AUTO_DEFAULTS},deposit:{amount:''},withdraw:{amount:''},delegate:{amount:''},undelegate:{amount:''},mint:{amount:''},unmint:{amount:''},claim:{amount:''},faucet:{amount:''},'operator-vote':{votes:[{sr:'',count:''}],fee:'30'},'operator-claim-stake':{fee:'30'},'operator-settings':{...SETTING_FORM},'operator-exclusion':{account:''}}
};
initOperations(state);
const ledger=new IntentLedger();
let toastTimer=null,renderTimer=null,authEpoch=0;
// What is asked and signed by the role is of this visit and of this term of the role
// (operator.mjs): lost and given again, it is another.
const adminEpoch=()=>authEpoch+'.'+(state.roleTerm||0);
// The line under the account button says when the server does not answer,
// and goes back by itself with the next answer.
const storageOf=name=>{try{return window[name];}catch{return null;}};
// Which of the browser's sessions this tab is under (sessions.mjs).
const choices=new SessionChoices({tab:storageOf('sessionStorage'),shared:storageOf('localStorage')});
// A request refused for want of its session (the browser no longer holds
// it: signed out in another tab, the site's data cleared), or answered by
// the operator's word that the session is over (it ran out, or was pushed
// out by a sign-in elsewhere): that session is forgotten, and a page still
// under it goes back to a visitor's and says so — also when a refresh in
// the background learnt it. An answer to a request asked under an earlier
// session changes nothing of the present one (session-flow.mjs).
const api=new RpcClient({onUnauthorized:choice=>sessionFlow.ended(choice),onSessionOver:choice=>sessionFlow.ended(choice),
  onAction:choice=>sessionFlow.used(choice),onConnection:connected=>{
  if (state.offline===!connected) return;
  state.offline=!connected;render();
}});
const sessionFlow=createSessionFlow({state,api,choices,clearOwner,render,requestId,
  show:(session,address)=>{ state.owner=session.owner;state.displayAddress=address;acceptOperatorRole(state,session);events.follow(api.chosen); }});
const sessionsWatch=createSessionsWatch({state,api,getEpoch:adminEpoch,render,hidden:()=>document.hidden});
// The page is read by its parts, each when it changed (parts.mjs); what changed is learnt as
// it happens, for the session the page is under and whatever section is open (events.mjs).
const panels=createOperatorWatch({state,readBoard,readTables,readRewards,readJobs,sessions:sessionsWatch,hidden:()=>document.hidden,
  unfinished:()=>ledger.forOwner(state.owner).some(row=>OPERATOR_JOBS.has(row.kind)&&operatorJobFollowed(row)),withBoard:()=>hasPendingOperatorAction(ledger,state.owner)});
const parts=createParts({state,api,scope:requireScope,render,readMarket,readAccount,readLists,readRole,readWaiting,waits:()=>ledger.unresolved(state.owner).length>0||openRenewals(ledger,state.owner).length>0,panels,sessions:sessionsWatch,
  marketShown:()=>state.route==='energy'&&state.orderView==='market',hidden:()=>document.hidden});
const refresh=parts.refresh;
const events=createEvents({api,onLink:live=>{ lists.link(live);parts.link(live); },onResync:parts.resync,onTopics:parts.topics,places:()=>lists.places(),onLists:toldOfLists});
// A wallet gone over to another node or network is one not looked at yet. An
// account changed says nothing of the network: what is known stays.
const wallet=new TronWallet({onInvalidated:(reason,address)=>{if (reason==='setNode'||reason==='chainChanged') {state.networkWarning=null;state.networkVerified=false;} accountSwitch.changed(reason,address);},onWaiting:(waiting,signing)=>{state.walletWaiting=waiting;if (signing) state.reviewChecking=false;render();}});
// The one check of the wallet's network the page makes, for a sign-in and
// for every action (sign-in-network.mjs).
const verifyNetwork=createNetworkCheck({wallet,state,readOwnGenesis:()=>ownGenesis(location.origin)});
const authorizeAction=createWebActionAuthorizer({state,api,wallet,ledger,getEpoch:()=>authEpoch,render,isOpen:id=>(state.confirm?.intentId??state.confirm?.id)===id,verifyNetwork});
const operatorVoteActions=createOperatorVoteActions({state,api,wallet,ledger,working,authorizeAction,requireWallet,getEpoch:adminEpoch,newIntent,requestId,canonicalAddress,refresh,render,toast,verifyNetwork});
const operatorClaimActions=createOperatorClaimActions({state,api,wallet,ledger,working,authorizeAction,requireWallet,getEpoch:adminEpoch,newIntent,requestId,refresh,render,toast,verifyNetwork});
const operatorSettingActions=createOperatorSettingActions({state,api,wallet,ledger,working,authorizeAction,requireWallet,getEpoch:adminEpoch,newIntent,requestId,refresh,render,toast,verifyNetwork});
const operatorReleaseActions=createOperatorReleaseActions({state,api,wallet,ledger,working,authorizeAction,requireWallet,getEpoch:adminEpoch,newIntent,requestId,refresh,render,toast,verifyNetwork});
const operatorExclusionActions=createOperatorExclusionActions({state,api,wallet,ledger,working,authorizeAction,requireWallet,getEpoch:adminEpoch,newIntent,requestId,canonicalAddress,refresh,render,toast,verifyNetwork});
// The pages of operations are held and told of their changes, those of the tables and of the bell alike.
const lists=heldLists({state,api,getEpoch:()=>authEpoch});
const operationActions=createOperationActions({state,api:lists,getEpoch:()=>authEpoch,render});
const orderWindow=createOrderWindow({state,api,getEpoch:()=>authEpoch,render});
const noteActions=createNoteActions({state,api:lists,storage:(()=>{try{return window.localStorage;}catch{return null;}})(),getEpoch:()=>authEpoch,render});
const faucetActions=createFaucetActions({state,api,wallet,ledger,working,authorizeAction,requireWallet,getEpoch:()=>authEpoch,newIntent,requestId,refresh,render,toast,verifyNetwork});
const renewals=createRenewals({state,api,ledger,working,requireWallet,fresh:()=>freshPool(authEpoch),free:()=>depositTotals(state.portfolio).available,getEpoch:()=>authEpoch,here:()=>here(),newIntent,requestId,render,
  sign:message=>wallet.signMessage(message),authorizeAction,toast,refresh});
function requestId(kind) { return 'web-'+kind+'-'+randomId(); }
// The page goes back to a visitor's: its requests are made under no session
// from now on. What the tab and the browser know of their sessions stays —
// only a session that is over is forgotten, where that is learnt.
function clearOwner() {
  api.choose(null);events.follow(null);parts.reset();
  authEpoch++;clearOperatorRole(state);initOperations(state);renewals.close();state.editOrder=null;state.editLoading=false;state.orderSeen=null;
  state.owner=null;state.displayAddress=null;state.faucet=null;state.faucetRequest=null;state.faucetError=null;state.portfolio=null;state.tep=null;state.active=null;state.pending=[];state.confirm=null;state.orderWindow=null;state.accountMenu=false;
  state.notes=null;state.notesOpen=false;
}
function render() {
  // Every end of the page's being busy is drawn: what changed meanwhile is read now.
  if (!state.busy) parts.free();
  const focused=document.activeElement, fieldId=focused?.id;
  const selection=typeof focused?.selectionStart==='number'?[focused.selectionStart,focused.selectionEnd]:null;
  const wasModal=!!document.querySelector('[role="dialog"]');
  state.pending=state.owner?ledger.unresolved(state.owner):[];
  state.walletName=state.owner?wallet.accountName(state.owner):null;
  state.operatorIntents=state.owner?ledger.forOwner(state.owner).filter(row=>['operator_vote','operator_claim_stake'].includes(row.kind)):[];
  // The page is drawn anew as a text, also by the periodic refresh, and the
  // screen is brought to it. What the visitor opened stays open, and the page
  // stays where it was scrolled to.
  const opened=[...document.querySelectorAll('details[id]')].filter(item=>item.open).map(item=>item.id);
  const scrolled=[window.scrollX,window.scrollY];
  // Only what differs from the page as it stands is changed (morph.mjs).
  morph(app,renderApp(state));
  // Out of step with the network nothing that changes anything is offered (sync.mjs).
  pause(app,state);
  for (const id of opened) { const item=document.getElementById(id);if(item) item.open=true; }
  // A form that is no longer on the page takes its error with it.
  if (state.formError&&!placeFormError(app,state.formError,tag=>document.createElement(tag))) state.formError=null;
  if (window.scrollX!==scrolled[0]||window.scrollY!==scrolled[1]) window.scrollTo(scrolled[0],scrolled[1]);
  revealNote();revealWiki();
  placeToast();
  document.title='Teptron — '+(routes[state.route]||routes.energy);
  if (fieldId) {
    const next=document.getElementById(fieldId);
    // Only a field that had to be drawn anew is given the caret back.
    if (next&&next!==document.activeElement) { next.focus({preventScroll:true});if(selection&&next.setSelectionRange)try{next.setSelectionRange(...selection);}catch{} }
  }
  if (!wasModal && (state.confirm||state.networkDialog||state.orderWindow)) document.querySelector('[role="dialog"] button')?.focus();
}
// A notice stands in the window beside what caused it: under the control that
// was last used, for as long as that is recent. A notice nothing on the page
// caused (the wallet changed its account) stands at the top of the window.
let used=null;
function noteUse(element) {
  const at=anchorOf(element?.closest?.('button,a,summary,[data-action]')||element);
  if (at) used={at,time:Date.now()};
}
function toast(text,type='success',{duration=type==='danger'?15000:8000,anchored=true,order=null}={}) {
  const at=anchored&&used&&Date.now()-used.time<180000?used.at:null;
  clearTimeout(toastTimer);state.toast={text,type,floating:true,at,order};render();
  toastTimer=setTimeout(()=>{state.toast=null;render();},duration);
}
function placeToast() {
  const note=app.querySelector('.floating-toast');
  if (!note||!state.toast) return;
  const box=note.getBoundingClientRect();
  const place=noticePlace(state.toast.at,{width:box.width,height:box.height},{width:window.innerWidth,height:window.innerHeight});
  note.style.right='auto';note.style.bottom='auto';note.style.left=place.left+'px';note.style.top=place.top+'px';
}
// The form whose submission is being handled. The work it starts shows what
// is wrong in that form; work started by anything else keeps the notice.
let submitted=null;
// The visit of the forms of a section. It ends when the visitor goes to another section — also
// when they come back — or opens or closes a form in it. What is being prepared belongs to the
// visit it was begun in: left, it opens no window, and nothing is said of it.
let visit=0;
function leaveForms() { visit++; }
const hereNow=()=>{ const mine=visit;return ()=>mine===visit; };
// Whether the visit of the work under way still lasts.
let here=()=>true;
const LEFT='The form was left. Nothing was signed.';
function working(label,work) {
  const form=submitted;submitted=null;
  if (state.busy) return;
  const mine=here=hereNow();
  // A review can be closed while it is checked, until the wallet is asked for the signature; that
  // wait has its own end (walletWaiting), and what is signed goes its way.
  state.reviewChecking=Boolean(state.confirm);
  return workWithFeedback(state,label,async()=>{
    // Work ends with an error only before anything of it was handed in.
    try { return await work(); }
    catch(error) { if (mine()||errorKind(error)==='unexpected') throw error; }
    finally { if (here===mine) here=()=>true; }
  },{render,toast,form});
}
// What was being prepared or reviewed is dropped; the session stays.
function dropWork() { authEpoch++;state.confirm=null;state.orderWindow=null;state.accountMenu=false; }
const accountSwitch=createAccountSwitch({state,api,wallet,choices,signOut:pair=>sessionFlow.signOut(pair),clearOwner,dropWork,acceptRole:acceptOperatorRole,refresh,render,requestId,
  // A session the browser held is put on the page as a sign-in's is: one way for both.
  take:(pair,session,address)=>sessionFlow.take(pair,session,address)});
// Signing in and out announce nothing when they go well. What went wrong is
// said under the account button, not in a notice.
function accountWork(label,work) {
  state.accountNote=null;
  return workWithFeedback(state,label,work,{render,toast:message=>{state.accountNote=message;render();}});
}
function requireScope() {
  try {
    const key=ledger.assertScope(state.config);
    ledger.assertScope(api.config);
    return key;
  } catch(error) {clearOwner();throw error;}
}
async function connect() {
  await accountWork('Connecting TronLink…',async()=>{
   // While the sign-in is under way what its check found is said on the page.
   state.signingIn=true;
   try {
    requireScope();
    state.networkError=null;state.toast=null;render();
    const current=await wallet.connect();
    const epoch=authEpoch,scope=requireScope();
    const sameWallet=()=>epoch===authEpoch && wallet.matches(current.owner);
    const sameScope=()=>requireScope()===scope;
    const changed=()=>new Error('The account or network changed during sign-in. Connect the wallet again.');
    // The wallet's network, or on the private test stand alone a warning in
    // its place (sign-in-network.mjs): said before the signature is asked.
    try { await verifyNetwork(state.config.network_id); }
    catch(error) { state.networkDialog=true;throw error; }
    if (!sameWallet() || !sameScope()) throw changed();
    state.networkDialog=false;state.networkError=null;render();
    // The text is the site's own, timed by the operator's clock: this
    // device's may be wrong.
    const time=await api.rpc('get_time',{}, {id:requestId('time')});
    if (!Number.isSafeInteger(time?.now_ms)) throw new Error('The service did not tell its time. Try again.');
    const signIn=composeSignIn({owner:current.owner,network_id:state.config.network_id,pool:state.config.pool,origin:location.origin},time.now_ms);
    if (!sameWallet() || !sameScope()) throw changed();
    state.busy='Confirm the sign-in in TronLink…';render();
    const signature=await wallet.signMessage(signIn.message);
    if (!sameWallet() || !sameScope()) throw changed();
    // The network is checked again after the signature: it may have been changed while the wallet waited.
    await verifyNetwork(state.config.network_id);
    if (!sameWallet() || !sameScope()) throw changed();
    const session=await api.rpc('login',{owner:signIn.owner,nonce:signIn.nonce,issued_at_ms:signIn.issued_at_ms,expires_at_ms:signIn.expires_at_ms,signature},{id:requestId('login')});
    // The session opened is named by its wallet and its tag; its cookie is
    // the browser's and never read here. A sign-in the page no longer waits
    // for is signed out again, and touches nothing of what the page is now.
    if (!await sessionFlow.opened(session,current.address,()=>sameWallet()&&sameScope()&&session.owner===current.owner)) throw changed();
    await refresh(true);
   } finally { state.signingIn=false; }
  });
}
async function disconnect() {
  // What is known of the wallet's network is not touched: it is said only
  // under a session (networkNotice), so it goes with a sign-out that was
  // confirmed and stays with one that failed.
  await accountWork('Ending the session…',()=>sessionFlow.signOut());
}
// The page of public orders that are over, while the public book is shown. Like
// every refresh, a failure keeps what was shown and says nothing on the page.
// `after` and `stack`: the page asked and the cursors of the pages from then on
// (pages.mjs); a refresh asks the shown page again, Back and Next another. True when the page asked was taken.
async function loadMarketPage(m,method,after=shownAfter(m),stack=m.stack,moved=false) {
  if ((m.loading&&!moved)||state.orderView!=='market'||state.route!=='energy') return false;
  const open=method==='get_book';
  try {
    return await loadPage(m,a=>api.rpc(method,a===null?{limit:m.limit}:{limit:m.limit,after:a}).then(data=>checkCompletedBook(data,open)),after,stack);
  }
  catch(error) { readFailed(error);return false; }
  finally { render(); }
}
// Both pages of the public book, asked together: the open orders and those that are over.
async function readMarket() {
  const taken=await Promise.all([loadMarketPage(state.marketOpen,'get_book'),loadMarketPage(state.marketDone,'get_completed_book')]);
  return taken.every(Boolean);
}
// The faucet and the owner's TEP are read in two places each: only the answer asked last is shown.
let faucetAsked=0,faucetShown=0,tepAsked=0,tepShown=0;
function showsFaucet(turn) { if (turn<faucetShown) return false;faucetShown=turn;return true; }
function showsTep(turn) { if (turn<tepShown) return false;tepShown=turn;return true; }
// What was signed and, as the operator itself says, never taken and never to be: said in one
// notice, and only if the page is still the one this was read for — seen here, with nothing
// awaited before the notice.
function sayNotTaken(notices) {
  let scopeNow=null;
  try { scopeNow=requireScope(); } catch {}
  const notTaken=notices?.text({owner:state.owner,epoch:authEpoch,scope:scopeNow});
  // And what became of the renewals that were taken, in the same notice.
  const ended=notices?.outcomes({owner:state.owner,epoch:authEpoch,scope:scopeNow})||[],good=!notTaken&&ended.every(one=>one.good);
  const text=[notTaken,...ended.map(one=>one.text)].filter(Boolean).join(' ');
  if (text) toast(text,good?'success':notTaken?'danger':'warning',{duration:15000});
}
// What is the signed-in owner's: a part of the page read when it is told of (parts.mjs). True
// when all of it was read for the page as it still is: what failed is owed, and read again.
async function readAccount() {
  // What this reading learns was never taken, for the page it began for (signed-actions.mjs).
  let notices=null,taken=false;
  try {
    const scope=requireScope();
    if (state.owner) {
      const owner=state.owner,epoch=authEpoch,previousFaucet=state.faucetRequest,faucetTurn=++faucetAsked,tepTurn=++tepAsked;
      // An answer is taken only by the visit it was asked in: the same owner signed in anew is another.
      const still=()=>state.owner===owner&&authEpoch===epoch;
      notices=notTakenNotices({owner,epoch,scope});
      // The session this reading began under: what is asked about this owner's intents
      // later in it is asked under that session by name, whatever is chosen by then. (Its
      // reads say their owner themselves, and are taken only if it is this one.)
      const session=api.chosen;
      const named=portfolioNames(state,ledger,owner),seq=readStarted(state);
      const results=await Promise.allSettled([api.rpc('get_portfolio',{named}),api.rpc('get_tep_status'),
        api.rpc('get_active_delegations',{account:owner,role:'any',view:'latest',include_expired:true,limit:100}),
        hasTestFaucet(state.config)?loadTestFaucet(api,ledger,owner,state.config,session?.owner===owner?session:null):Promise.resolve({info:null,request:null})]);
      if (requireScope()!==scope) throw new ScopeChanged();
      if (still()) {
        // A request for test TRX that waited and, as the operator says, was never taken:
        // kept to be said before anything else of these answers is looked at — whatever
        // they turn out to be, its row is gone already.
        if (results[3].status==='fulfilled') notices.add(results[3].value.notTaken);
        if (results[0].status==='fulfilled') {
          if (results[0].value.owner!==owner) throw new Error('The operator returned data of another owner.');
          acceptPortfolio(state,ledger,owner,checkPortfolio(results[0].value,owner),named,seq);
        } else if (results[0].reason?.status!==401) readFailed(results[0].reason);
        if (results[1].status==='fulfilled') {
          if (results[1].value.owner!==owner) throw new Error('Wrong owner of the TEP data.');
          const tep=checkTepStatus(results[1].value,owner);
          if (showsTep(tepTurn)) state.tep=tep;
        } else if (results[1].reason?.status!==401) readFailed(results[1].reason);
        const lent=results[2].status==='fulfilled'&&Array.isArray(results[2].value?.rows);
        state.active=lent?results[2].value:null;state.activeError=!lent;
        if (!showsFaucet(faucetTurn)) {
          // Asked since by another reading: what that one says is shown.
        } else if (results[3].status==='fulfilled'&&results[3].value.failed) {
          if (results[3].value.failed?.status!==401) {state.faucetError=true;readFailed(results[3].value.failed);}
        } else if (results[3].status==='fulfilled') {
          state.faucet=results[3].value.info;state.faucetRequest=results[3].value.request;state.faucetError=null;
          const current=state.faucetRequest;
          if (current&&['included','solid'].includes(current.status)&&(previousFaucet?.request_id!==current.request_id||previousFaucet?.status!==current.status)) {
            const again=portfolioNames(state,ledger,owner),againSeq=readStarted(state);
            const fresh=await Promise.allSettled([api.rpc('get_portfolio',{named:again}),api.rpc('get_test_faucet')]);
            if (still()) {
              if (fresh[0].status==='fulfilled') acceptPortfolio(state,ledger,owner,checkPortfolio(fresh[0].value,owner),again,againSeq);
              if (fresh[1].status==='fulfilled') {
                state.faucet=checkTestFaucet(fresh[1].value,owner,state.config);
                if (state.faucet.active_request) {state.faucetRequest=state.faucet.active_request;reconcileTestTrx(ledger,owner,state.faucetRequest);}
              } else if (fresh[1].reason?.status!==401) {state.faucetError=true;readFailed(fresh[1].reason);}
            }
          }
        } else if (results[3].reason?.status!==401) {state.faucetError=true;readFailed(results[3].reason);}
        // A wallet transaction handed in with no answer: what the operator says became of it.
        const unanswered=await settleWalletIntents({api,ledger,owner,session}).catch(()=>[]);
        notices.add(unanswered);
        // An administrator's action handed in with no answer: what the operator says of
        // the very action that was signed. One it took is a job from then on, followed
        // with the others by its own reading.
        notices.add(await settleActionIntents({api,ledger,owner,session}).catch(()=>[]));
        // A renewal without an answer, or without its outcome yet; and the open form of one.
        const renewed=await settleRenewals({api,ledger,owner,session});
        notices.add(renewed.notTaken);notices.addOutcomes(renewed.outcomes);
        if (still()) renewals.read();
        // The tables of the operator's panel are not the owner's: read with the panels.
        // Under the Activity the bell asks what the tables do: once for both.
        // While their changes are told the lists are a part of their own, read when they are told of.
        let tables=[],bell=true;
        const reads=sharedReads(lists,still);
        if (lists.live()) await parts.lists.asked();
        else [tables,bell]=await Promise.all([state.route==='operator'?[]:operationActions.refreshVisible(reads),noteActions.load(reads)]);
        taken=still()&&lent&&results.every(one=>one.status==='fulfilled'&&!one.value?.failed)&&tables.every(one=>one.value===true)&&bell;
      }
    }
  } catch(error) {if (error instanceof ScopeChanged) state.error=error.message; else readFailed(error);}
  finally { sayNotTaken(notices);render(); }
  return taken;
}
// The lists of operations shown, and the bell, as they are by what was told of their changes: taken
// from what is held of them (held-rows.mjs).
async function readLists() {
  const owner=state.owner,epoch=authEpoch,reads=sharedReads(lists,()=>state.owner===owner&&authEpoch===epoch);
  const [tables,bell]=await Promise.all([operationActions.refreshVisible(reads),noteActions.load(reads)]);
  render();
  return tables.every(one=>one.value===true)&&bell;
}
// What came of the lists with the events. Denied an administrator's, the page is none's any more.
function toldOfLists(said,asked) {
  const {changed,denied}=lists.told(said,asked);
  if (denied) { clearOperatorRole(state);render(); }
  if (changed) parts.lists.changed();
}
// What the owner sent and has no outcome of, and nothing else: each thing asked about in its
// own way, under the session of now; nothing is sent again.
async function readWaiting() {
  let notices=null,taken=false;
  try {
    const scope=requireScope(),owner=state.owner,epoch=authEpoch,session=api.chosen,rows=ledger.unresolved(owner);
    const still=()=>state.owner===owner&&authEpoch===epoch;
    notices=notTakenNotices({owner,epoch,scope});
    const asksFaucet=hasTestFaucet(state.config)&&rows.some(row=>row.kind==='test_trx'),faucetTurn=asksFaucet?++faucetAsked:0;
    const results=await Promise.allSettled([settleWalletIntents({api,ledger,owner,session}),settleActionIntents({api,ledger,owner,session}),
      asksFaucet?loadTestFaucet(api,ledger,owner,state.config,session?.owner===owner?session:null):null,
      rows.some(portfolioIntent)?loadPortfolio({state,api,ledger},owner,portfolioNames(state,ledger,owner),still):null,settleRenewals({api,ledger,owner,session})]);
    const [wallets,actions,faucet,,renewed]=results.map(one=>one.status==='fulfilled'?one.value:null);
    notices.add(wallets);notices.add(actions);notices.add(faucet?.notTaken);notices.add(renewed?.notTaken);notices.addOutcomes(renewed?.outcomes);
    if (requireScope()!==scope) throw new ScopeChanged();
    if (still()) {
      for (const one of results) if (one.status==='rejected'&&one.reason?.status!==401) readFailed(one.reason);
      if (faucet&&!faucet.failed&&showsFaucet(faucetTurn)) { state.faucet=faucet.info;state.faucetRequest=faucet.request;state.faucetError=null; }
      taken=results.every(one=>one.status==='fulfilled');
    }
  } catch(error) {if (error instanceof ScopeChanged) state.error=error.message; else readFailed(error);}
  finally { sayNotTaken(notices);render(); }
  return taken;
}
// The operator's panels, each read when it is told of (operator-watch.mjs). True when it was
// read for the role as it still is.
async function readBoard() {
  // The page of the exit requests that is shown, and the rentals to release, are asked for with the board.
  const board=refreshOperator({state,api,getEpoch:adminEpoch,force:true}),page=refreshOperatorExits({state,api,getEpoch:adminEpoch}),waiting=refreshOperatorReleases({state,api,getEpoch:adminEpoch});
  const done=await board;
  // The SRs to choose among come with the form; the board does not wait for them.
  if (witnessesWanted(state)) loadOperatorWitnesses({state,api,getEpoch:adminEpoch}).then(render);
  render();
  const [exits,releases]=await Promise.all([page,waiting]);
  render();
  return done.updated===true&&exits.failed!==true&&releases.failed!==true;
}
async function readTables() {
  const tables=await operationActions.refreshVisible();
  return tables.every(one=>one.value===true);
}
async function readRewards() {
  const done=await refreshOperatorRewards({state,api,getEpoch:adminEpoch});
  render();
  return done.updated===true;
}
// The administrator's jobs, followed to their end, in any section.
const OPERATOR_JOBS=new Set(['operator_vote','operator_claim_stake','operator_exclusion']);
async function readJobs() {
  const deps={state,api,ledger,getEpoch:adminEpoch};
  const done=await Promise.all([refreshOperatorVotes(deps),refreshOperatorClaims(deps),refreshOperatorExclusions(deps)]);
  render();
  return done.every(one=>Object.hasOwn(one,'updated'));
}
// Whether the session is an administrator's now. One given the role is shown its panels at once.
async function readRole() {
  const done=await refreshRole({state,api,getEpoch:adminEpoch});
  render();
  if (done.given) panels.asked();
  return done.updated===true;
}
// The pool as it is now, for what is about to be reckoned from it or signed by it, and only
// for the page that asked (`epoch`). Out of step with the network nothing is.
async function freshPool(epoch) {
  const dashboard=await parts.fresh();
  if (epoch!==authEpoch) throw new Error('The account or network changed meanwhile. Nothing was signed.');
  if (!inStep(state)) throw new Error('syncing');
  return dashboard;
}
function canonicalAddress(value) {
  const known=hexAddress(value);
  if (known) return known;
  const result=wallet.tron?.address?.toHex(value);
  if (!/^41[0-9a-fA-F]{40}$/.test(String(result))) throw new Error('Invalid recipient address.');
  return result.toLowerCase();
}
async function requireWallet() {
  const scope=requireScope();
  if (!state.owner) throw new Error('Connect TronLink first.');
  if (state.confirm?.intentId && !ledger.forOwner(state.owner).some(row=>row.id===state.confirm.intentId))
    throw new Error('This confirmation belongs to the previous network or pool. Reload the page.');
  if (ledger.unresolved(state.owner).length) throw new Error('First check the result of the operation sent earlier.');
  if (!wallet.owner) await wallet.connect();
  if (wallet.owner!==state.owner) throw new Error('Another account is selected in TronLink. Select '+short(state.displayAddress||tronAddress(state.owner),6)+' in TronLink, or log out and connect the other account.');
  await verifyNetwork(state.config.network_id);
  if (requireScope()!==scope) throw new Error('The network or the pool changed. The operation was not sent.');
  if (!here()) throw new Error(LEFT);
}
// Every window to sign in opens with a new intent: none for a form that was left.
function newIntent(kind,summary,id=requestId(kind)) {
  requireScope();
  if (!here()) throw new Error(LEFT);
  return ledger.save({id,owner:state.owner,kind,summary,stage:'prepared',status:'prepared_only',createdAt:Date.now()});
}
// `form` is 'rent' for a new order and 'edit' for the change of an own open one.
async function prepareRent(form='rent') {
  await working('Preparing the rental terms…',async()=>{
    // The page the order is prepared for: the same session, the same visit of the form.
    const epoch=authEpoch,edited=state.editOrder;
    const still=()=>epoch===authEpoch&&here()&&(form!=='edit'||state.editOrder===edited);
    const left=()=>new Error('The account or network changed while the order was being prepared. Nothing was signed.');
    await requireWallet();
    const dashboard=await freshPool(epoch);
    if (!still()) throw left();
    const input={...state.forms[form]};
    // Nothing is prepared for signing that the deposit cannot hold.
    const lacks=rentShortfall(state,form);
    if (lacks!==null) throw new Error('The deposit lacks '+amount(lacks,6,6)+' TRX for this order. Add TRX to the deposit, or make the order smaller.');
    const terms=rentTerms(input,dashboard,state.config,state.owner,canonicalAddress);
    // A changed order is a new order that takes the place of the open one, in one step.
    const replaced=form==='edit'?ownOrder(state,state.editOrder):null;
    if (form==='edit') {
      if (state.editLoading) throw new Error('The order is still being read. Try again in a moment.');
      if (!orderEditable(replaced)) { state.editOrder=null;throw new Error('The order is no longer open, so it cannot be changed.'); }
      terms.replaces=replaced.id;
    }
    const id=requestId('order');
    const prepared=await api.rpc('prepare_order',terms,{id});
    if (!still()) throw left();
    validatePreparedOrder(prepared,terms,state.config,state.owner,id);
    const intent=newIntent('order',(replaced?'Change of an order: ':'Rental ')+terms.energy+' Energy',id);
    ledger.update(intent.id,{orderId:prepared.grant.order_id});
    state.confirm={kind:'order',title:replaced?'Change of order '+orderReference(replaced.id):'Energy rental order',prepared,intentId:intent.id,form,input,terms,requestedId:id,
      replaces:replaced?.id,
      note:(replaced?'The order you are changing is closed and this one takes its place in one step: either both happen or neither. What was already delivered stays as it is. ':'')+
        'The rental is paid from the payment deposit as it is filled. '+(terms.renewal_times?'The order is delivered whole, and the renewals shown are paid from the deposit one by one. ':'The signature allows delivery in parts within the limits shown. ')+'The rest of the reserve is released by the rules of the order; obligations already issued remain after it is cancelled.'};
  });
}
// The Energy a stake gives at the network's rate of the moment, as the review says it.
function energyLine(stakeSun) {
  const given=energyForStake(stakeSun,state.dashboard?.energy);
  return given===null?'—':'≈ '+number(given);
}
function actionDetails(action) {
  switch(action.type) {
    case 'deposit':return [['Top-up',amount(action.amount_sun)+' TRX'],['Purpose','Payment deposit for rentals']];
    case 'delegate_energy':return [['Energy',energyLine(action.amount_sun)],['Stake delegated',amount(action.amount_sun)+' TRX'],['Resource','Energy, not locked'],['To','Your payment deposit '+short(state.portfolio?.account?.related_deposit,10)]];
    case 'undelegate_energy':return [['Energy',energyLine(action.amount_sun)],['Stake taken back',amount(action.amount_sun)+' TRX'],['Resource','Energy'],['From','Your payment deposit '+short(state.portfolio?.account?.related_deposit,10)]];
    // No minimum is signed (the rate never falls); the estimate at the current rate is said.
    case 'mint':return [['I deposit',amount(action.assets_sun)+' TRX'],['Estimate','≈ '+amount(shareQuote(action.assets_sun,state.dashboard?.tep?.nav),18,6)+' TEP']];
    case 'unmint':return unmintDetails(action.shares,state.dashboard?.tep?.nav);
    case 'withdraw':return [['Redeem request',short(action.id,12)],['Requested payout',amount(action.assets_sun)+' TRX']];
    case 'cancel_unmint':return [['Redeem request',short(action.id,12)]];
    default:return [];
  }
}
const actionTitles={delegate_energy:'Energy delegation to the deposit',undelegate_energy:'Energy return from the deposit',deposit:'Payment deposit top-up',mint:'TEP mint',unmint:'TEP redeem request',withdraw:'TRX claim',cancel_unmint:'Redeem cancellation'};
// The wallet's own operations, and the answer for an operation that is already done
// (wallet-actions.mjs).
const walletActions=createWalletActions({state,api,ledger,working,requireWallet,getEpoch:()=>authEpoch,scope:requireScope,
  newIntent,requestId,refresh,toast,fresh:()=>freshPool(authEpoch),here:()=>here(),titles:actionTitles,details:actionDetails,
  notes:action=>action.type==='cancel_unmint'?'The redeem request is closed at once and its TRX are turned back into TEP at the current rate. The TEP come to your wallet with the transaction. Cancellation is possible only until the unstaking for the request has started.':undefined});
function prepareWallet(action) { return walletActions.prepareWallet(action); }
// A claim of rewards: the amount is checked in its form first; the claim itself is the
// wallet's own operation.
async function prepareRewardClaim(source) {
  let asked;
  try {
    asked=parseUnits(state.forms.claim.amount,6,'Amount');
    if (BigInt(asked)<=0n) throw new Error('Enter the amount to claim.');
  } catch(error) { state.formError=formError(source,error);render();return; }
  await walletActions.prepareRewardClaim(asked);
}
// What a prepared withdrawal must say for this wallet to sign it.
function withdrawalScope(id,amount_sun) {
  return {request_id:id,network_id:state.config.network_id,pool:state.config.pool,owner:state.owner,
    deposit:state.portfolio?.account?.related_deposit,amount_sun};
}
async function prepareWithdraw() {
  await working('Preparing the withdrawal…',async()=>{
    await requireWallet();
    const input=withdrawInput(state.forms.withdraw,depositTotals(state.portfolio).available,withdrawalFee(state.portfolio));
    const id=requestId('withdraw');
    const prepared=await api.rpc('prepare_deposit_withdrawal',input,{id});
    validatePreparedWithdrawal(prepared,withdrawalScope(id,input.amount_sun));
    const intent=newIntent('deposit_withdraw','Withdrawal of '+amount(input.amount_sun)+' TRX from the deposit',id);
    state.confirm={kind:'deposit-withdraw',title:'TRX withdrawal from the payment deposit',prepared,intentId:intent.id,amount_sun:input.amount_sun,
      details:[['Amount',amount(input.amount_sun)+' TRX'],['From','Payment deposit '+short(prepared.withdrawal.deposit,10)],['To','Your address '+short(state.owner,10)],['Sign before',dateTime(Number(prepared.withdrawal.expiration_ms))]],
      note:'You are signing a text request, not a transaction. With it the operator sends one transfer of this amount from your deposit to your own address. The network fee of the transfer is paid by the deposit.'};
  });
}
async function confirmAction() {
  const confirmation=state.confirm;
  if (!confirmation) return;
  if (confirmation.kind==='test-trx') return faucetActions.confirm(confirmation);
  if (confirmation.kind==='operator-vote') return operatorVoteActions.confirm(confirmation);
  if (confirmation.kind==='operator-claim-stake') return operatorClaimActions.confirm(confirmation);
  if (confirmation.kind==='operator-setting') return operatorSettingActions.confirm(confirmation);
  if (confirmation.kind==='operator-exclusion') return operatorExclusionActions.confirm(confirmation);
  if (confirmation.kind==='operator-release') return operatorReleaseActions.confirm(confirmation);
  if (confirmation.kind==='auto-renewal') return renewals.confirmAuto(confirmation);
  if (confirmation.kind==='auto-off') return renewals.confirmOff(confirmation);
  const epoch=authEpoch;
  await working('Checking the wallet and the network…',async()=>{
    await requireWallet();
    // The review is signed only while it is the one open, in the visit and the session it was confirmed in.
    const open=()=>state.confirm===confirmation&&epoch===authEpoch&&here();
    const stillOpen=()=>{ if (!open()) throw new Error(REVIEW_CLOSED); };
    stillOpen();
    if (!await reviewStands({state,confirmation,ledger,canonicalAddress,details:actionDetails,fresh:()=>freshPool(epoch),
      current:open})) return;
    stillOpen();
    state.busy=confirmation.kind==='cancel-order'?'Cancelling the rest of the order…':'Confirm the operation in the TronLink window…';render();
    let parameters,method,id,authorization;
    try {
      if (confirmation.kind==='order') {
        validatePreparedOrder(confirmation.prepared,confirmation.terms,state.config,state.owner,confirmation.requestedId||confirmation.prepared.grant.order_id);
        stillOpen();
        const signature=await wallet.signMessage(confirmation.prepared.signing_message);
        parameters={grant:confirmation.prepared.grant,grant_authorization:signature};
        if (confirmation.replaces) parameters.replaces=confirmation.replaces;
        method='place_order';id=confirmation.intentId+'-admit';
      } else if (confirmation.kind==='deposit-withdraw') {
        const withdrawal=confirmation.prepared.withdrawal;
        const message=validatePreparedWithdrawal(confirmation.prepared,withdrawalScope(withdrawal.request_id,confirmation.amount_sun));
        stillOpen();
        parameters={withdrawal,authorization:await wallet.signMessage(message)};
        method='submit_deposit_withdrawal';id=confirmation.intentId+'-submit';
      } else if (confirmation.kind==='renewal') {
        const message=validatePreparedRenewal(confirmation.prepared,confirmation.scope);
        stillOpen();
        parameters={grant:confirmation.prepared.grant,grant_authorization:await wallet.signMessage(message)};
        method='place_renewal';id=confirmation.intentId+'-submit';
      } else if (confirmation.kind==='wallet') {
        stillOpen();
        const transaction=await wallet.signTransaction(confirmation.prepared.transaction);
        parameters={operation_id:confirmation.prepared.operation_id,transaction};method='submit_wallet';id=confirmation.intentId+'-submit';
      } else {
        parameters={id:confirmation.order.id};method='cancel_order';id=confirmation.intentId;
        authorization=await authorizeAction({method,params:parameters,id,intentId:confirmation.intentId});
      }
    } catch(error) {
      // Nothing was signed, so nothing is: the review stays as it was, to sign again or close.
      throw error;
    }
    // What was signed is sent only by the page that asked for it: the same
    // visit (an account changed and changed back is another), the same
    // confirmation still open, the same account selected in the wallet.
    requireScope();
    const intentOwner=ledger.all().find(row=>row.id===confirmation.intentId)?.owner;
    if (epoch!==authEpoch || state.confirm!==confirmation) throw new Error('The account changed or the confirmation was closed during signing. The operation was not sent.');
    if (state.owner!==intentOwner || !wallet.matches(intentOwner)) throw new Error('The account changed during signing. The operation was not sent.');
    state.busy='Passing the signed operation to the operator…';render();
    // Handed in once; what became of it is the ledger's by the time this returns
    // (signed-actions.mjs). What follows only says it on the page.
    // The session it is handed in under is named in the call itself, and in every
    // question about it afterwards: another account chosen meanwhile changes neither.
    const session=api.chosen;
    if (!session||session.owner!==intentOwner) throw new Error('The account changed during signing. The operation was not sent.');
    const renewal=confirmation.kind==='renewal',once=()=>api.rpc(method,parameters,{id,mutation:true,authorization,session});
    const done=await handIn({api,ledger,kind:confirmation.kind,intentId:confirmation.intentId,owner:intentOwner,session,
      // A renewal the network is not ready for goes again as it was signed, for as long as it is good.
      send:renewal?()=>placeRenewal({send:once,expiresAt:Number(parameters.grant.expires_at_ms),state,render,still:()=>epoch===authEpoch&&state.confirm===confirmation}):once,
      lease:confirmation.scope?.lease,
      operationId:confirmation.prepared?.operation_id,orderId:confirmation.prepared?.grant?.order_id||confirmation.order?.id,
      txid:confirmation.prepared?.transaction?.txID});
    // The account was changed, or another review opened, while it was on its way: its
    // outcome is in its owner's ledger; this page as it is now is told nothing of it.
    if (epoch!==authEpoch||state.confirm!==confirmation||state.owner!==intentOwner) return;
    if (renewal&&done.outcome==='refused') done.error=new Error(renewalRefusal(done.error));
    // Refused — the operation never began: nothing is kept of it, and the reason is said
    // in the window it was signed from, which can only be closed now. Unknown — taken or
    // not is not known: it is followed under its id until it is, and no reason of a
    // refusal that is not proven is told. Either is said at once (signed-actions.mjs);
    // what the page reads afterwards tells nothing more of it.
    if (toldNotTaken(done,{state,confirmation,toast})) { await refresh(true);return; }
    state.confirm=null;
    const result=done.result;
    const cancelled=confirmation.kind==='cancel-order'?cancelNotice(result):null;
    if (cancelled) toast(cancelled.text,cancelled.type,{order:cancelled.order,duration:cancelled.order?15000:8000});
    else toast(confirmation.kind==='order'?(confirmation.replaces?'The order is changed: the new one took the place of the old. Follow it in the “Private” section.':'The order was accepted by the operator. Follow its execution in the “Private” section.'):renewal?'The renewal was accepted. Its result will be told here and under Activity.':'The operation was passed to the operator. The final confirmation will appear in the history.');
    if (confirmation.kind==='order') state.orderView='own';
    if (renewal) state.forms.renew.days=RENEW_DEFAULTS.days;
    // The change is made: its form under the order closes.
    if (confirmation.replaces) closeEdit();
    await refresh(true);
  });
}
// Edit opens the change at once and fills it from the order read anew by its name: the
// list offers Edit by what its row says, and the order itself is checked (own-orders.mjs).
// A cancellation of an order beyond the portfolio's open ones reads it the same way.
const orderReads=createOrderReads({state,api,ledger,getEpoch:()=>authEpoch,render,toast,friendly:friendlyError,
  closeHistories:id=>closeOrderHistories(state,id),
  fillEdit:order=>{
    let terms;try{terms=rentalTerms(state.dashboard);}catch{terms=undefined;}
    state.forms.edit=editForm(order,state.owner,terms,state.dashboard?.head?.time??null);
  }});
function closeEdit() { leaveForms();orderReads.closeEdit();state.forms.edit={...RENT_DEFAULTS};state.formError=null; }
async function prepareCancellation(id) {
  if (!state.owner) return toast('Connect the wallet.','warning');
  const still=hereNow(),order=await orderReads.cancelTarget(id);
  if (!order||!still()||state.busy) return;
  const intent=newIntent('cancel_order','Cancellation of the rest of the order');
  ledger.update(intent.id,{orderId:order.id});
  state.confirm={kind:'cancel-order',title:'Cancel the rest of order '+orderReference(order.id)+'?',intentId:intent.id,order,
    details:[['Order ID',order.id],['Unfilled Energy',String(order.remaining_energy)],['Remaining payment',amount(order.remaining_budget_sun)+' TRX']],
    note:'In TronLink you will confirm a permission to cancel exactly this order. No new parts will be delivered. Obligations already signed or sent remain until their result is reconciled.'};
  render();
}
async function ticketAction(kind,id) {
  const ticket=state.tep?.exit_tickets?.find(t=>t.id===id);
  if (!ticket) return toast('Refresh the list of orders before running the operation.','warning');
  if (kind==='withdraw'&&!ticket.can_withdraw) return;
  let action={type:kind,id};
  if (kind==='withdraw') action.assets_sun=String(ticket.assets_sun);
  if (kind==='cancel_unmint') {
    // Only until the unstake for the request has begun; the pool refuses later.
    if (!ticket.can_cancel) return toast('The unstaking for this request has already started, so it cannot be cancelled.','warning');
    // No minimum: TEP back for the request are worth what it was, whatever their number.
    action={...action,min_shares:'0'};
  }
  await prepareWallet(action);
}
// While the page waits for the wallet, closing the dialog gives the wait up:
// the wallet may never answer (its window closed by a click elsewhere).
function abandonWallet() {
  // Signed and not taken yet: only its going again ends, and what became of it is then asked.
  if (state.renewalWaiting) return state.renewalWaiting();
  if (!wallet.abandon) return;
  if (state.confirm?.intentId) ledger.drop(state.confirm.intentId);
  state.confirm=null;state.networkDialog=false;state.networkError=null;
  wallet.abandon();
}
function closeDialog() {
  if (state.orderWindow&&!state.confirm&&!state.networkDialog) return orderWindow.close();
  const id=state.confirm?.intentId;
  if (state.busy) {
    // Handed in — its row is in the storage from then on: followed to its end, whatever is shown.
    if (id&&ledger.stored().some(row=>row.id===id)) return;
    if (!state.confirm&&!wallet.abandon) return;
  }
  // A review closed unsigned leaves nothing, also while something is waited for on the way to
  // its signature: what comes of the waiting finds it closed.
  if (id) ledger.drop(id);
  state.confirm=null;state.networkDialog=false;state.networkError=null;
  wallet.abandon?.();render();
}
document.addEventListener('click',event=>{
  const target=event.target.closest('[data-action]');
  // The account menu closes on a click anywhere; its own button toggles it.
  // So does the list of the bell.
  const accountWas=state.accountMenu, menu=accountWas||state.notesOpen;
  const bell=target?.dataset.action==='notes';
  if (accountWas) state.accountMenu=false;
  if (state.notesOpen&&!bell) noteActions.close();
  if (!target || target.disabled) { if (menu) render();return; }
  noteUse(target);
  const action=target.dataset.action;
  if (CHANGING.has(action)&&!inStep(state)) return;
  if (action==='account-menu') { state.accountMenu=!accountWas;render();return; }
  if (bell) { noteActions.toggle();return; }
  if (action==='note-open') return openNote(target.dataset.list,target.dataset.id);
  if (menu) render();
  if (action==='connect'||action==='retry-connect') return connect();
  if (action==='disconnect') return disconnect();
  if (action==='network') { state.networkDialog=true;state.networkError=null;render();return; }
  if (action==='close-dialog') return closeDialog();
  if (action==='abandon-wallet') return abandonWallet();
  if (action==='confirm-action') return confirmAction();
  if (action==='refresh') return readAgain(true);
  if(action==='vote-add'&&canViewOperator(state)&&!state.busy){
    if(state.forms['operator-vote'].votes.length<30)state.forms['operator-vote'].votes.push({sr:'',count:''});render();return;
  }
  if(action==='vote-remove'&&canViewOperator(state)&&!state.busy){
    const index=Number(target.dataset.index),rows=state.forms['operator-vote'].votes;
    if(Number.isInteger(index)&&index>=0&&index<rows.length&&rows.length>1)rows.splice(index,1);render();return;
  }
  if (action==='dismiss-toast') { state.toast=null;render();return; }
  // "Max" inside the amount field of an account form: the most it can take, exact.
  if (action==='form-max') {
    const kind=target.dataset.formMax,all=state.forms[kind]?formMaxInput(state,kind):null;
    if (all!==null) {
      state.forms[kind].amount=all;
      // The field keeps the focus it had (see 'mousedown'), and a field being typed in is
      // left alone by the drawing: the number is written into it here.
      fillField(target.closest('form')?.querySelector('input[name="amount"]'),all,document.activeElement);
    }
    render();return;
  }
  // A question of the wiki opens its answer, and closes it. What is open stays open while the page lives.
  if (action==='wiki') {
    event.preventDefault();
    const id=target.dataset.id;
    state.wiki={...(state.wiki||{}),[id]:!state.wiki?.[id]};
    // The address becomes the link of what was opened; it goes nowhere by that.
    globalThis.history?.replaceState?.(null,'',state.wiki[id]&&target.dataset.link||'#/wiki');
    render();return;
  }
  // A link within the wiki. The one the address already has leads nowhere by itself: it is gone to here.
  if (action==='wiki-go') {
    const to=target.getAttribute('href');
    if (to!==location.hash) return;
    event.preventDefault();openWiki(to.split('/').slice(2));render();return;
  }
  // A mark beside a line of the bill opens the note under that line, and closes it.
  if (action==='hint') {
    event.preventDefault();
    const id=target.dataset.hint;
    state.hints={...(state.hints||{}),[id]:!state.hints?.[id]};
    const form=RENT_FORMS.find(item=>id.startsWith(item+'-'));
    if (form) updateRentQuote(form);
    return;
  }
  // The minus and the plus at the ends of a slider move it one step, as if it had been dragged there.
  if (action==='range-step') {
    event.preventDefault();
    const slider=target.parentElement.querySelector('input[type="range"]');
    if (!slider) return;
    const next=Math.min(Number(slider.max),Math.max(Number(slider.min),Number(slider.value)+Number(target.dataset.step)));
    if (String(next)!==slider.value) { slider.value=String(next);slider.dispatchEvent(new Event('input',{bubbles:true})); }
    return;
  }
  if (action==='market-orders'||action==='own-orders') {
    leaveForms();
    state.orderView=action==='own-orders'?'own':'market';render();
    if (state.orderView==='market') return parts.market.asked();
    return state.owner?operationActions.refreshVisible():undefined;
  }
  // Back and Next of the public orders that are over.
  // Back and Next of the public orders: of the open ones and of those that are over.
  if (action==='market-page'||action==='market-open-page') {
    const open=action==='market-open-page',m=open?state.marketOpen:state.marketDone;
    const stack=Number(target.dataset.step)>0?nextStack(m):backStack(m);
    if (!stack) return;
    return loadMarketPage(m,open?'get_book':'get_completed_book',stack[stack.length-1],stack,true)
      // A change told while the page was being turned gave way to it: read now.
      .then(()=>{ if (parts.market.owes()) parts.market.changed(); });
  }
  // "Deposit" beside the payment balance leads to the account with its top-up form open.
  // "Mint TEP" under the pool leads the same way to the form that mints, and shows it.
  if (action==='open-deposit'||action==='open-mint') {
    leaveForms();
    state.accountForm=action==='open-mint'?'mint':'deposit';state.formError=null;
    state.reveal=state.accountForm;
    // Minting is on the stake tab, the deposit on the account's.
    const tab=state.accountForm==='mint'?'stake':'account';
    if (state.route===tab) { render();revealForm(); } else location.hash='#/'+tab;
    return;
  }
  // An action of the account page opens its form under its row; again closes it.
  if (action==='account-form') {
    const name=Object.hasOwn(ACCOUNT_FORMS,target.dataset.name)?target.dataset.name:null;
    leaveForms();
    state.accountForm=state.accountForm===name?null:name;state.formError=null;render();
    if (state.accountForm) app.querySelector('form.account-form input')?.focus();
    return;
  }
  // A rental being renewed: its form under its row, opened and closed by the same button.
  if (action==='renew') {
    const open=state.renew?.lease===target.dataset.id;
    leaveForms();renewals.close();
    if (open) { render();return; }
    return renewals.open(target.dataset.id);
  }
  if (action==='auto-off') return renewals.prepareOff(target.dataset.id);
  // Under a row stands one thing: opening the history of an order closes its change.
  if (action==='op-toggle') {
    if (state.editOrder&&operationOrder(state,target.dataset.list,target.dataset.id)===state.editOrder) closeEdit();
    return operationActions.toggle(target.dataset.list,target.dataset.id);
  }
  if (action==='op-page') return Promise.resolve(operationActions.page(target.dataset.list,Number(target.dataset.step))).then(panels.turned);
  if (action==='operator-tab'&&canViewOperator(state)) {
    state.operatorTab=OPERATOR_TABS.includes(target.dataset.tab)?target.dataset.tab:'overview';render();
    return panels.opened().then(render);
  }
  if (action==='sessions-refresh') return sessionsWatch.opened().then(render);
  if (action==='sessions-more') return loadOperatorSessions({state,api,getEpoch:adminEpoch,more:target.dataset.list==='ended'?'ended':'open',then:render}).then(render);
  if (action==='exits-page') return turnOperatorExits({state,api,getEpoch:adminEpoch},Number(target.dataset.step)).then(render);
  if (action==='release-rentals'&&canViewOperator(state)) return operatorReleaseActions.prepare();
  if (action==='witnesses-load'){
    // The card says it is reading while the operator is asked.
    const read=loadOperatorWitnesses({state,api,getEpoch:adminEpoch}).then(render);
    render();return read;
  }
  if (action==='witnesses-more'){showMoreWitnesses(state);render();return;}
  if (action==='witness-choose'&&canViewOperator(state)&&!state.busy){chooseWitness(state,target.dataset.address);render();return;}
  if (action==='exclusion'&&canViewOperator(state)) return operatorExclusionActions.prepare(target.dataset.account,target.dataset.excluded==='true');
  if (action==='cancel-order') return prepareCancellation(target.dataset.id);
  if (action==='order-open') return orderWindow.open(target.dataset.id);
  // Edit opens the change of the order under its row, in the place of its history, filled with what is
  // left of the order; Edit again closes it. The page stays where it is, and the form of a new order
  // is not touched. Nothing is sent until the change is reviewed and signed.
  if (action==='edit-order') {
    if (state.editOrder===target.dataset.id) { closeEdit();render();return; }
    if (!state.owner||!target.dataset.id) return;
    leaveForms();
    return orderReads.openEdit(target.dataset.id);
  }
  if (action==='edit-cancel') { closeEdit();render();return; }
  if (['withdraw','cancel-unmint'].includes(action)) return ticketAction(action.replaceAll('-','_'),target.dataset.id);
  if (action==='copy') return copyWithFeedback(target.dataset.value,{toast});
});
const RENT_FORMS=['rent','edit'];
function updateRentQuote(form) {
  const quote=document.getElementById(form+'-quote');
  if (!quote) return;
  // The bill that was opened stays open while the cost is reckoned anew.
  const opened=quote.querySelector('details')?.open;
  morph(quote,renderRentQuote(state,form));
  const bill=quote.querySelector('details');if (bill&&opened) bill.open=true;
  // The button that leads to signing follows the cost: an order the deposit cannot hold is not offered.
  const submit=quote.closest('form')?.querySelector('[data-rent-submit]');
  if (submit) submit.disabled=!state.owner||Boolean(state.busy)||!inStep(state)||rentShortfall(state,form)!==null;
}
// The form a control belongs to: the one it stands in, or the one it names.
function formOf(control) {
  return control.form?.dataset?.form?control.form:control.closest('form[data-form]');
}
// "Max" only fills its field in. It does not take the focus: on a phone the keyboard would
// close under the tap and the page would jump.
document.addEventListener('mousedown',event=>{
  if (event.target.closest?.('[data-action="form-max"]')) event.preventDefault();
  // A mark with a note over the page: a press opens the note, the next press closes it, a
  // press anywhere else closes it too. The note is shown while its mark has the focus.
  const mark=event.target.closest?.('.tip button');
  if (mark) { event.preventDefault(); if (document.activeElement===mark) mark.blur(); else mark.focus(); }
});
document.addEventListener('input',event=>{
  // A slider has no name of its own: it sets the field it stands under, and that field shows its value at once.
  const form=formOf(event.target), name=event.target.name||event.target.dataset.sets;
  if (!form || !state.forms[form.dataset.form] || !name) return;
  if (event.target.dataset.sets) { const field=form.querySelector('input[name="'+name+'"]');if(field)field.value=event.target.value; }
  // And the slider follows what is typed in its field.
  else { const slider=form.querySelector('input[data-sets="'+name+'"]');if(slider&&/^[0-9]{1,2}$/.test(event.target.value.trim()))slider.value=event.target.value.trim(); }
  // What was wrong is being corrected: the note goes as soon as the form is typed in.
  if (state.formError?.form===form.dataset.form) {
    state.formError=null;placeFormError(app,null);
    for (const marked of app.querySelectorAll('[aria-invalid]')) marked.removeAttribute('aria-invalid');
  }
  if(form.dataset.form==='operator-vote'&&event.target.dataset.voteIndex!==undefined){
    const item=state.forms['operator-vote'].votes[Number(event.target.dataset.voteIndex)];
    if(item&&['sr','count'].includes(name))item[name]=event.target.value;
    return;
  }
  // A box that is not ticked says nothing.
  const box=event.target.type==='checkbox';
  state.forms[form.dataset.form][name]=box&&!event.target.checked?'':event.target.value;
  if (RENT_FORMS.includes(form.dataset.form)) updateRentQuote(form.dataset.form);
  // What the empty fields of the rental stand for follows what is typed in the others.
  // An account form is judged at once, from the balances the page already holds: "more than
  // you have" comes and goes with the typing and asks the server nothing.
  if (Object.hasOwn(ACCOUNT_FORMS,form.dataset.form)) { clearTimeout(renderTimer);render();return; }
  if (box||['renew','auto-renew'].includes(form.dataset.form)) { clearTimeout(renderTimer);render();return; }
  if (RENT_FORMS.includes(form.dataset.form)) {
    clearTimeout(renderTimer);renderTimer=setTimeout(render,150);
  }
});
document.addEventListener('change',event=>{
  const list=event.target.dataset?.opList;
  if (list) {
    if (event.target.dataset.opFilter) return Promise.resolve(operationActions.filter(list,event.target.dataset.opFilter,event.target.value,event.target.checked)).then(panels.turned);
    if (event.target.dataset.opLimit!==undefined) return Promise.resolve(operationActions.limit(list,event.target.value)).then(panels.turned);
  }
  if (event.target.dataset?.release) { tickRelease(state,event.target.dataset.release,event.target.checked);render();return; }
  const form=formOf(event.target);
  if (form&&event.target.name) {
    if(form.dataset.form==='operator-vote'&&event.target.dataset.voteIndex!==undefined){
      const item=state.forms['operator-vote'].votes[Number(event.target.dataset.voteIndex)];
      if(item&&['sr','count'].includes(event.target.name))item[event.target.name]=event.target.value;
      return;
    }
    state.forms[form.dataset.form][event.target.name]=event.target.type==='checkbox'&&!event.target.checked?'':event.target.value;
    if (RENT_FORMS.includes(form.dataset.form)) updateRentQuote(form.dataset.form);
  }
});
document.addEventListener('submit',event=>{
  const form=event.target.closest('form[data-form]');
  if (!form) return;
  event.preventDefault();
  if (!inStep(state)) return;
  noteUse(event.submitter||form.querySelector('button[type="submit"]')||form);
  const source={form:form.dataset.form,setting:form.dataset.setting||null};
  submitted=source;
  // Whatever the form starts takes `submitted` at once; nothing later may find it.
  try { return submitForm(form,source); } finally { submitted=null; }
});
// What the owner holds of what a form spends: TEP for a redeem, the wallet's TRX for a mint.
function heldFor(kind) {
  if (kind==='unmint') return state.portfolio?.account?.balance??null;
  if (kind==='mint'||kind==='deposit') return state.portfolio?.wallet?.trx_balance_sun??null;
  return null;
}
function submitForm(form,source) {
  if(form.dataset.form==='operator-vote')return operatorVoteActions.prepare();
  if(form.dataset.form==='operator-claim-stake')return operatorClaimActions.prepare();
  if(form.dataset.form==='operator-settings')return operatorSettingActions.prepare(form.dataset.setting);
  if(form.dataset.form==='operator-exclusion')return operatorExclusionActions.prepare(state.forms['operator-exclusion'].account,true);
  for (const [key,value] of new FormData(form)) state.forms[form.dataset.form][key]=String(value);
  const kind=form.dataset.form;
  if (RENT_FORMS.includes(kind)) return prepareRent(kind);
  if (kind==='faucet') return faucetActions.prepare();
  if (kind==='withdraw') return prepareWithdraw();
  if (kind==='renew') return renewals.prepare();
  if (kind==='auto-renew') return renewals.prepareAuto();
  if (kind==='claim') return prepareRewardClaim(source);
  // What is wrong with the input is said at once, by the pool as it is shown; the action itself
  // is made of the pool as it is now, where it is reckoned from it at all.
  const make=()=>walletInput(kind,state.forms[kind],state.dashboard?.tep?.nav,state.portfolio?.account?.deposit_energy,state.dashboard?.energy,heldFor(kind));
  let action;
  try { action=make(); }
  catch(error) { state.formError=formError(source,error);render();return; }
  return prepareWallet(kind==='deposit'?action:make);
}
document.addEventListener('keydown',event=>{
  if (state.accountMenu&&event.key==='Escape') { state.accountMenu=false;render();return; }
  if (state.notesOpen&&event.key==='Escape') { noteActions.close();render();return; }
  // A row of operations in focus opens and closes its history with Enter or Space, as a click does.
  const row=event.target.closest?.('tr[data-action="op-toggle"]');
  if (row&&event.target===row&&(event.key==='Enter'||event.key===' ')&&!(state.confirm||state.networkDialog||state.orderWindow)) {
    event.preventDefault();row.click();return;
  }
  if (!(state.confirm||state.networkDialog||state.orderWindow)) return;
  if (event.key==='Escape') {event.preventDefault();closeDialog();}
  if (event.key==='Tab') {
    const nodes=[...document.querySelectorAll('[role="dialog"] button:not([disabled]),[role="dialog"] a,[role="dialog"] input')];
    const first=nodes[0],last=nodes.at(-1);
    if(event.shiftKey&&document.activeElement===first){event.preventDefault();last?.focus();}
    else if(!event.shiftKey&&document.activeElement===last){event.preventDefault();first?.focus();}
  }
});
// A line of the bell leads to its operation under Activity, with its history open.
async function openNote(list,id) {
  if (!['history','historyDone'].includes(list)||!id) return;
  noteActions.close();
  if (location.hash!=='#/account') location.hash='#/account';
  await operationActions.load(list);
  // The row is brought into view once, by the first drawing that has it.
  state.noteTarget={list,id};
  // Its buttons blink twice, white to green, so what waits for the owner is seen at once.
  state.noteFlash={list,id,until:Date.now()+NOTE_FLASH_MS};
  clearTimeout(noteFlashTimer);noteFlashTimer=setTimeout(()=>{state.noteFlash=null;render();},NOTE_FLASH_MS+100);
  if (!state.ops.expanded.has(list+'|'+id)) await operationActions.toggle(list,id);
  else render();
}
const NOTE_FLASH_MS=2200;
let noteFlashTimer=null;
function revealNote() {
  const target=state.noteTarget;
  if (!target) return;
  const row=[...document.querySelectorAll('tr[data-action="op-toggle"]')].find(r=>r.dataset.list===target.list&&r.dataset.id===target.id);
  if (row) { state.noteTarget=null;row.scrollIntoView({block:'center'}); }
}
// The form a button on another page led to is brought into view once, when its page is drawn.
function revealForm() {
  const name=state.reveal;state.reveal=null;
  if (name) document.querySelector('form[data-form="'+name+'"]')?.scrollIntoView({block:'center'});
}
// What the address names in the wiki: opened, and brought into view when it is on the page.
function openWiki(rest) {
  const place=state.wikiAt=wikiPlace(rest);
  if (place) state.wiki={...(state.wiki||{}),[place]:true};
  if (state.wikiPages||state.wikiAsked) return;
  state.wikiAsked=true;
  loadWiki().then(pages=>{ state.wikiPages=pages; },error=>{ state.wikiFailed=true;readFailed(error); }).then(render);
}
// Until the page has loaded what is above the place still grows: it is brought into view again.
let booted=false;
function revealWiki() {
  const place=state.wikiAt&&document.getElementById('wiki-at-'+state.wikiAt);
  if (!place) return;
  if (booted) state.wikiAt=null;
  place.scrollIntoView({block:'start'});
}
function route() {
  // Only the wiki has places of its own after its name.
  const [name,...rest]=location.hash.replace(/^#\/?/,'').split('?')[0].split('/').filter(Boolean);
  state.route=Object.hasOwn(routes,name||'')&&(name==='wiki'||!rest.length)?name:'energy';
  state.wikiAt=null;
  if (state.route==='wiki') openWiki(rest);
  leaveForms();closeDialog();render();revealForm();
  parts.shown();
  if(state.route==='operator'&&canViewOperator(state)&&!state.busy)refresh(true);
  // Opened under the visitor's hands: read when the page is free.
  else if(state.route==='operator')panels.changed();
  else if(state.owner&&!state.busy)operationActions.refreshVisible();
}
window.addEventListener('hashchange',route);
document.addEventListener('visibilitychange',()=>{if(!document.hidden)readAgain(true);});
// The first load, tried again until it is done: by the timer, by Refresh, by coming back to the page.
let loaded=false,loading=null;
function load() { return loading??=loadOnce().finally(()=>{ loading=null; }); }
async function loadOnce() {
  try {
    const config=await api.loadConfig();
    ledger.setScope(config);
    state.config=config;wallet.networkName=networkOf(config).wallet;
    const scope=requireScope();
    // The tab opens under the session it was under before a reload; a new
    // tab under the one used last in the browser. The server is asked
    // whether that session lives, and its cookie is kept on by the asking.
    // "Over" forgets it; a server that cannot say fails the load and keeps
    // what is known for the next one.
    choices.setScope(config);
    await sessionFlow.restore(tronAddress);
    if (requireScope()!==scope) throw new ScopeChanged();
    await accountSwitch.settle();
    loaded=true;state.error=null;
    render();await refresh(true);
  } catch(error) {
    // Nothing loaded yet: the page says so in plain words; what went wrong is
    // in the console, a lost connection also in the account line.
    clearOwner();readFailed(error);
    if (errorKind(error)==='connection') state.offline=true;
    state.error=error instanceof ScopeChanged?error.message:'The page could not load. Try again in a moment.';
  }
  finally {booted=true;state.busy=null;render();}
}
const readAgain=force=>loaded?refresh(force):load();
async function boot() {
  route();
  await load();
  setInterval(()=>{if(!state.busy)readAgain();},15000);
}
boot();
