import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {notTakenNotices} from '../public/signed-actions.mjs';
import {ApiError,IntentLedger,friendlyError} from '../public/api.mjs';
import {checkTestFaucet,checkTestTrxRequest,testTrxAmount,reconcileTestTrx,loadTestFaucet} from '../public/faucet.mjs';
import {createFaucetActions} from '../public/faucet-actions.mjs';
import {renderApp} from '../public/views.mjs';
import {workWithFeedback} from '../public/feedback.mjs';
const owner='41'+'11'.repeat(20),other='41'+'22'.repeat(20),network='aa'.repeat(32),otherNetwork='bb'.repeat(32),txid='cc'.repeat(32),blockHash='dd'.repeat(32);
// The session the page is under, and the nonce of the action the wallet signed.
const PAIR={owner,tag:'ab'.repeat(8)},OTHER_PAIR={owner:other,tag:'cd'.repeat(8)},NONCE='action/'+'5e'.repeat(32);
const PROOF={owner,origin:'https://site.example',nonce:NONCE,issued_at_ms:1000,expires_at_ms:181000,signature:'0x'+'11'.repeat(65),signature_scheme:'tip191_utf8_v1'};
const config={network:'private',test_only:true,network_id:network,pool:'41'+'33'.repeat(20)};
const info=()=>({enabled:true,test_only:true,network_id:network,owner,wallet_balance_sun:'7000000',max_request_sun:'1000000000000000',treasury_available_sun:'1000000002000000',fee_reserve_sun:'2000000',active_request:null});
function request(status='queued',changes={}) {
  return {request_id:'test-trx-id',owner,amount_sun:'1000000',status,txid:['queued','signing'].includes(status)?null:txid,
    block_number:['included','solid'].includes(status)?100:null,block_hash:['included','solid'].includes(status)?blockHash:null,solid:status==='solid',...changes};
}
function memory(){const rows=new Map();return {getItem:k=>rows.get(k)||null,setItem:(k,v)=>rows.set(k,v)};}
function harness({getInfo=async()=>info(),post=async()=>request(),store=memory(),refresh=async()=>{},id='test-trx-id',
  // What the operator says stands under a request's id: nothing, unless a test says otherwise.
  standing=async id=>({request_id:id,state:'none'}),
  // What it says of the signed action itself, by its nonce: no admission, no living challenge.
  verdict=async asked=>({request_id:asked.request_id,state:'closed',nonce:NONCE}),
  // What happens while the wallet signs.
  signing=async()=>{},
  // true: errors are told the page's own way (feedback.mjs), not thrown to the test.
  feedback=false}={}) {
  const ledger=new IntentLedger(store),calls=[],toasts=[],notTaken=[];
  const state={owner,displayAddress:'T-selected-wallet',config,forms:{faucet:{amount:'1'}},faucet:null,faucetRequest:null,faucetError:null,confirm:null,portfolio:{wallet:{trx_balance_sun:'7000000'}}};
  const control={epoch:1,matches:true,correctNetwork:true,refreshes:0,signatures:0};
  const wallet={address:'T-selected-wallet',matches:address=>control.matches&&address===owner,
    verifyNetwork:async expected=>{if(!control.correctNetwork||expected!==network)throw new Error('wrong network');return network;},
    signTransaction:async()=>{control.signatures++;throw new Error('Must not sign a faucet transfer in the recipient wallet');}};
  const api={chosen:PAIR,rpc:async(method,params={},options={})=>{
    calls.push({method,params,options});
    if(method==='get_test_faucet')return getInfo(calls.filter(c=>c.method===method).length);
    if(method==='request_test_trx')return post(params,options);
    if(method==='get_test_trx_submission')return standing(params.request_id);
    if(method==='get_action_submission')return verdict(params);
    throw new Error('Unexpected method '+method);
  }};
  const h={state,ledger,calls,control,toasts,store,api,notTaken};
  // 'real': the page's own refresh of the faucet (app.mjs): the real load, under the
  // session chosen when it begins, shown only to the owner it was read for.
  const reload=refresh==='real'?async()=>{
    const reader=state.owner,got=await loadTestFaucet(api,ledger,reader,config,api.chosen?.owner===reader?api.chosen:null);
    if(state.owner!==reader)return;
    state.faucet=got.info;state.faucetRequest=got.request;state.faucetError=null;notTaken.push(...(got.notTaken||[]));
  }:refresh;
  // As action-auth.mjs does it: the exact signed request is kept with the row.
  const authorizeAction=async({method,params,id})=>{
    await signing(h);
    const saved=ledger.update(id,{actionRequest:{method,id,params:structuredClone(params),authorization:{...PROOF}}});
    if(!saved?.actionRequest)throw new Error('The action ID no longer belongs to the current confirmation.');
    return saved.actionRequest.authorization;
  };
  h.actions=createFaucetActions({state,api,wallet,ledger,authorizeAction,
    working:feedback?(label,work)=>workWithFeedback(state,label,work,{render:()=>{},toast:(...args)=>toasts.push(args),log:{error(){}}}):async(_label,work)=>work(),
    requireWallet:async()=>{if(!state.owner||ledger.unresolved(state.owner).length)throw new Error('unresolved previous request');},
    getEpoch:()=>control.epoch,newIntent:(kind,summary,id)=>ledger.save({id,owner:state.owner,kind,summary,stage:'prepared',status:'prepared_only'}),
    requestId:()=>id,refresh:async()=>{control.refreshes++;await reload();},render:()=>{},toast:(...args)=>toasts.push(args)});
  return h;
}
test('arbitrary faucet amounts preserve one-SUN precision and the advertised finite cap',()=>{
  assert.equal(testTrxAmount('0.000001',info()),'1');
  assert.equal(testTrxAmount('1000000000',info()),'1000000000000000');
  for(const text of ['0','-1','1e6','0.0000001','1000000000.000001'])assert.throws(()=>testTrxAmount(text,info()));
  assert.throws(()=>testTrxAmount('1',{...info(),enabled:false}));
  assert.throws(()=>testTrxAmount('1',{...info(),test_only:false}));
});
test('faucet source must match authenticated owner, exact private network and string quantities',()=>{
  assert.equal(checkTestFaucet(info(),owner,config).owner,owner);
  for(const changes of [{owner:other},{network_id:otherNetwork},{test_only:false},{max_request_sun:100}])
    assert.throws(()=>checkTestFaucet({...info(),...changes},owner,config));
  assert.throws(()=>checkTestTrxRequest(request('queued',{owner:other}),owner));
  assert.throws(()=>checkTestTrxRequest(request('queued',{amount_sun:'1000001'}),owner,{amountSun:'1000000'}));
});
test('submitted, included and solid states require their actual transaction and block proof',()=>{
  assert.throws(()=>checkTestTrxRequest(request('submitted',{txid:null}),owner));
  assert.throws(()=>checkTestTrxRequest(request('included',{block_hash:null}),owner));
  assert.throws(()=>checkTestTrxRequest(request('solid',{solid:false}),owner));
  assert.equal(checkTestTrxRequest(request('solid'),owner).solid,true);
});
test('reload restores the backend active request without calling the issuance API',async()=>{
  const store=memory(),ledger=new IntentLedger(store),calls=[];
  const api={rpc:async method=>{calls.push(method);return {...info(),active_request:request('signing')};}};
  const snapshot=await loadTestFaucet(api,ledger,owner,config);
  assert.equal(snapshot.request.request_id,'test-trx-id');
  assert.deepEqual(calls,['get_test_faucet']);
  const restored=new IntentLedger(store);
  assert.equal(restored.forOwner(owner)[0].operationId,'test-trx-id');
  assert.equal(restored.forOwner(owner)[0].amount_sun,undefined);
  assert.equal(restored.forOwner(owner)[0].transaction,undefined);
});
test('a lost response is reconciled by the old owned ID and passive getters only',async()=>{
  // The row of a request that was signed and handed in, with what was signed kept beside it.
  const ledger=new IntentLedger(memory());ledger.save({id:'test-trx-id',operationId:'test-trx-id',owner,kind:'test_trx',stage:'unknown',status:'submission_unknown',
    actionRequest:{method:'request_test_trx',id:'test-trx-id',params:{amount_sun:'1000000'},authorization:{...PROOF}}});
  const calls=[];
  const api={rpc:async(method,params,options)=>{calls.push({method,params,session:options?.session});
    return method==='get_test_faucet'?info():method==='get_action_submission'?{request_id:params.request_id,state:'taken',nonce:NONCE}
      :{request_id:params.request_id,state:'taken',request:request('submitted')};}};
  await loadTestFaucet(api,ledger,owner,config,PAIR);
  // Both readings, of the very action that was signed, under the owner's session.
  assert.deepEqual(calls.map(c=>c.method),['get_test_faucet','get_test_trx_submission','get_action_submission']);
  assert.deepEqual(calls[1].params,{request_id:'test-trx-id'});
  assert.deepEqual(calls[2].params,{method:'request_test_trx',request_id:'test-trx-id',params:{amount_sun:'1000000'}});
  assert.deepEqual([calls[1].session,calls[2].session],[PAIR,PAIR]);
  assert.equal(ledger.unresolved(owner).length,0);
  assert.equal(ledger.all()[0].txid,txid);
});
test('unknown and reorg reconciliation states keep the old request fenced',()=>{
  const ledger=new IntentLedger(memory());
  reconcileTestTrx(ledger,owner,request('submission_unknown'));
  assert.equal(ledger.unresolved(owner).length,1);
  reconcileTestTrx(ledger,owner,request('included'));
  assert.equal(ledger.unresolved(owner).length,0);
  reconcileTestTrx(ledger,owner,request('reconciliation_required'));
  assert.equal(ledger.unresolved(owner).length,1);
  assert.equal(ledger.all().length,1);
});
test('review has no issuance side effect; explicit confirmation sends exact amount and ID without recipient-wallet transaction signing',async()=>{
  const h=harness();await h.actions.prepare();
  assert.equal(h.calls.filter(c=>c.method==='request_test_trx').length,0);
  assert.equal(h.state.confirm.amountSun,'1000000');assert.equal(h.state.confirm.owner,owner);
  await h.actions.confirm(h.state.confirm);
  const posts=h.calls.filter(c=>c.method==='request_test_trx');
  assert.equal(posts.length,1);assert.deepEqual(posts[0].params,{amount_sun:'1000000'});assert.equal(posts[0].options.id,'test-trx-id');
  assert.equal(h.control.signatures,0);
  assert.equal(h.state.faucet.wallet_balance_sun,'7000000');
  assert.equal(h.state.portfolio.wallet.trx_balance_sun,'7000000');
  assert.equal(h.control.refreshes,1);
});
test('account, auth generation and network changes abort before issuance',async()=>{
  for(const alter of [
    h=>{h.state.owner=other;},
    h=>{h.control.epoch++;},
    h=>{h.state.config={...config,network_id:otherNetwork};},
    h=>{h.control.matches=false;},
    h=>{h.control.correctNetwork=false;}
  ]) {
    const h=harness();await h.actions.prepare();const confirmation=h.state.confirm;alter(h);
    await assert.rejects(h.actions.confirm(confirmation));
    assert.equal(h.calls.filter(c=>c.method==='request_test_trx').length,0);
  }
});
test('a reduced live cap or another active request stops confirmation before any transfer',async()=>{
  for(const second of [{...info(),max_request_sun:'500000'},{...info(),active_request:request('queued',{request_id:'other-active-id'})}]) {
    const h=harness({getInfo:async count=>count===1?info():second});
    await h.actions.prepare();await assert.rejects(h.actions.confirm(h.state.confirm));
    assert.equal(h.calls.filter(c=>c.method==='request_test_trx').length,0);
  }
});
test('unknown submission never automatically reissues, including another explicit prepare attempt',async()=>{
  const h=harness({post:async()=>{throw new ApiError('lost response',{unknown:true});}});
  await h.actions.prepare();const confirmation=h.state.confirm;
  await h.actions.confirm(confirmation);
  // Said as what it is: being checked — not as a refusal.
  assert.deepEqual(h.toasts.map(args=>args[1]),['warning']);
  assert.equal(h.calls.filter(c=>c.method==='request_test_trx').length,1);
  assert.equal(h.ledger.unresolved(owner).length,1);
  await assert.rejects(h.actions.prepare());
  assert.equal(h.calls.filter(c=>c.method==='request_test_trx').length,1);
});
// Nothing exists before the signed action is taken: a signed request the operator refused
// is no operation. It is said in the window it was signed from and leaves nothing behind.
const refused=text=>new ApiError(text,{code:'request_rejected',status:200});
test('a signed request the operator refused leaves no row; the page opened again shows none and a new request can be made',async()=>{
  const refusal=refused('test faucet treasury capacity is reserved or insufficient');
  let refuse=true;
  const h=harness({post:async()=>{if(refuse)throw refusal;return request();}});
  await h.actions.prepare();const confirmation=h.state.confirm;
  await h.actions.confirm(confirmation);
  assert.equal(confirmation.refused,true);assert.equal(confirmation.error,friendlyError(refusal));
  assert.equal(h.state.confirm,confirmation);assert.deepEqual(h.toasts,[]);
  // The operator was asked what stands under the id, once, and said: nothing — and of the
  // signed action itself, as it was signed, once: no admission. Both under the session
  // the request was handed in under.
  assert.deepEqual(h.calls.filter(c=>c.method==='get_test_trx_submission').map(c=>c.params),[{request_id:'test-trx-id'}]);
  assert.deepEqual(h.calls.filter(c=>c.method==='get_action_submission').map(c=>c.params),[{method:'request_test_trx',request_id:'test-trx-id',params:{amount_sun:'1000000'}}]);
  for (const call of h.calls.filter(c=>['request_test_trx','get_test_trx_submission','get_action_submission'].includes(c.method)))
    assert.deepEqual(call.options.session,PAIR,call.method);
  assert.deepEqual(h.ledger.stored(),[],'nothing of a refused request is kept');
  assert.equal(h.ledger.unresolved(owner).length,0);
  // The page opened again: the same storage, another ledger, other handlers, a new id.
  const calls=[],again=new IntentLedger(h.store);
  const api={rpc:async method=>{calls.push(method);if(method==='get_test_faucet')return info();throw new Error('not to be asked: '+method);}};
  const snapshot=await loadTestFaucet(api,again,owner,config);
  assert.equal(snapshot.request,null);assert.deepEqual(calls,['get_test_faucet']);
  const html=faucetPage({faucet:snapshot.info,faucetRequest:snapshot.request,faucetError:null});
  assert.ok(html.includes('>Get TRX</button>')&&!html.includes('type="submit" disabled'),'the faucet is there to be asked again');
  const next=harness({store:h.store,id:'test-trx-next',post:async()=>request('queued',{request_id:'test-trx-next'})});
  await next.actions.prepare();await next.actions.confirm(next.state.confirm);
  assert.deepEqual(next.calls.filter(c=>c.method==='request_test_trx').map(c=>c.options.id),['test-trx-next']);
  assert.deepEqual(next.ledger.stored().map(row=>[row.id,row.status]),[['test-trx-next','queued']]);
});
test('a refused request is said in the window it was signed from, which only closes — and to no other window or account',async()=>{
  const reason='test faucet treasury capacity is reserved or insufficient';
  const sent=h=>h.calls.filter(c=>c.method==='request_test_trx').length;
  const told=h=>h.toasts.filter(args=>args[1]==='danger'||String(args[0]).includes(reason)||String(args[0]).includes(friendlyError(new Error(reason))));
  const h=harness({feedback:true,post:async()=>{throw refused(reason);}});
  await h.actions.prepare();const confirmation=h.state.confirm;
  await h.actions.confirm(confirmation);
  assert.deepEqual(h.ledger.stored(),[]);
  assert.equal(h.state.confirm,confirmation);
  // Said as the page says a refusal (api.mjs friendlyError).
  const said=friendlyError(new Error(reason));
  assert.equal(confirmation.refused,true);assert.equal(confirmation.error,said);
  assert.deepEqual(h.toasts,[]);
  const html=faucetPage({faucet:h.state.faucet,faucetRequest:null,faucetError:null,confirm:h.state.confirm});
  const dialog=html.slice(html.indexOf('class="modal-backdrop"'));
  assert.ok(dialog.includes(said)&&dialog.includes('data-action="close-dialog">Close</button>')&&!dialog.includes('data-action="confirm-action"'));
  // Pressed again by whatever means, nothing leaves.
  await h.actions.confirm(confirmation);
  assert.equal(sent(h),1);assert.deepEqual(h.ledger.stored(),[]);
  // Another review opened while it was on its way: that one is told nothing.
  const another={kind:'wallet',title:'Another review',details:[]};
  const w=harness({feedback:true,post:async()=>{w.state.confirm=another;throw refused(reason);}});
  await w.actions.prepare();await w.actions.confirm(w.state.confirm);
  assert.deepEqual(w.ledger.stored(),[]);
  assert.equal(w.state.confirm,another);assert.equal(another.error??null,null);assert.equal(another.refused,undefined);
  assert.deepEqual(told(w),[]);
  // Another account chosen while it was on its way: neither is that one.
  const a=harness({feedback:true,post:async()=>{a.state.owner=other;a.state.confirm=null;a.control.epoch++;throw refused(reason);}});
  await a.actions.prepare();await a.actions.confirm(a.state.confirm);
  assert.equal(sent(a),1);assert.equal(a.state.confirm,null);
  assert.deepEqual(told(a),[]);assert.deepEqual(a.ledger.forOwner(other),[]);
  // Another session chosen while it was on its way: what became of it is asked under the
  // session it was handed in under, and its row is its owner's.
  const p=harness({feedback:true,post:async()=>{p.api.chosen=OTHER_PAIR;p.state.owner=other;p.state.confirm=null;p.control.epoch++;throw refused(reason);}});
  await p.actions.prepare();await p.actions.confirm(p.state.confirm);
  const asked=p.calls.filter(c=>['get_test_trx_submission','get_action_submission'].includes(c.method));
  assert.equal(asked.length,2);
  for (const call of asked) assert.deepEqual(call.options.session,PAIR,call.method);
  assert.deepEqual(p.ledger.stored(),[]);assert.deepEqual(told(p),[]);
  // No session of the request's owner when it is to leave: it does not leave.
  const n=harness();await n.actions.prepare();n.api.chosen=OTHER_PAIR;
  await assert.rejects(n.actions.confirm(n.state.confirm));
  assert.equal(sent(n),0);assert.deepEqual(n.ledger.stored(),[]);
  // The account changed and the window closed while the page read anew after the refusal:
  // the reason was put on the review it belongs to, and the page as it is now is told nothing.
  const r=harness({feedback:true,post:async()=>{throw refused(reason);},refresh:async()=>{r.state.owner=other;r.state.confirm=null;r.control.epoch++;}});
  await r.actions.prepare();const reviewed=r.state.confirm;await r.actions.confirm(reviewed);
  assert.equal(r.control.refreshes,1);assert.equal(r.state.confirm,null);
  assert.deepEqual(r.toasts,[]);assert.deepEqual(r.ledger.stored(),[]);
  // The same while it read anew after an answer that proved nothing.
  const u=harness({feedback:true,post:async()=>{throw refused(reason);},standing:async()=>({state:'none'}),
    refresh:async()=>{u.state.owner=other;u.state.confirm=null;u.control.epoch++;}});
  await u.actions.prepare();await u.actions.confirm(u.state.confirm);
  assert.deepEqual(told(u),[]);assert.equal(u.ledger.unresolved(owner).length,1);
  // Another review opened while the wallet signed: the request does not leave, and that
  // review stays as it is.
  const s=harness({feedback:true,signing:async h=>{h.state.confirm=another;}});
  delete another.error;
  await s.actions.prepare();await s.actions.confirm(s.state.confirm);
  assert.equal(sent(s),0);assert.deepEqual(s.ledger.stored(),[]);
  assert.equal(s.state.confirm,another);assert.equal(another.error??null,null);assert.equal(another.refused,undefined);
  assert.deepEqual(s.toasts.map(args=>args[0]),['The confirmation was closed during signing. The request was not sent.']);
});
test('a refusal is not taken for "none" unless the operator says so of this very request',async()=>{
  const refusal=refused('test faucet request already active');
  // Recorded all the same (an error after the record was written): it was taken.
  const says=state=>async asked=>({request_id:asked.request_id,state,nonce:NONCE});
  const taken=harness({post:async()=>{throw refusal;},standing:async id=>({request_id:id,state:'taken',request:request('queued')}),verdict:says('taken')});
  await taken.actions.prepare();await taken.actions.confirm(taken.state.confirm);
  assert.equal(taken.ledger.stored()[0]?.status,'queued');
  assert.equal(taken.ledger.unresolved(owner).length,0);
  // "None" of the faucet is not enough: of the signed action itself the operator must say,
  // by its nonce, that no admission is recorded. Its challenge still living (open) is no
  // admission either: this page sends it no more.
  const open=harness({post:async()=>{throw refusal;},verdict:says('open')});
  await open.actions.prepare();const reviewed=open.state.confirm;await open.actions.confirm(reviewed);
  assert.equal(reviewed.refused,true);assert.deepEqual(open.ledger.stored(),[]);
  // Answers that contradict each other, a general answer that is missing, not whole, of
  // another action or in another word, a request of another amount: nothing is known.
  const none=async id=>({request_id:id,state:'none'});
  for (const [standing,verdict] of [
    [none,says('taken')],
    [async id=>({request_id:id,state:'taken',request:request('queued')}),says('closed')],
    [async id=>({request_id:id,state:'taken',request:request('queued')}),says('open')],
    [async id=>({request_id:id,state:'taken',request:request('queued',{amount_sun:'2000000'})}),says('taken')],
    [none,async()=>{throw new ApiError('gateway',{status:502,unknown:true});}],
    [none,async asked=>({request_id:asked.request_id,state:'closed'})],
    [none,async asked=>({request_id:asked.request_id,state:'closed',nonce:'action/'+'00'.repeat(32)})],
    [none,async asked=>({request_id:asked.request_id,state:'closed',nonce:NONCE,more:1})],
    [none,async()=>({request_id:'another',state:'closed',nonce:NONCE})],
    [none,async asked=>({request_id:asked.request_id,state:'none',nonce:NONCE})]]) {
    const h=harness({feedback:true,post:async()=>{throw refusal;},standing,verdict});await h.actions.prepare();
    const reviewed=h.state.confirm;await h.actions.confirm(reviewed);
    assert.equal(h.ledger.unresolved(owner).length,1);
    assert.equal(h.calls.filter(c=>c.method==='request_test_trx').length,1);
    // A refusal that is not proven is not told: neither its reason nor as an error.
    assert.equal(reviewed.refused,undefined);assert.equal(reviewed.error??null,null);
    assert.deepEqual(h.toasts.map(args=>args[1]),['warning']);
    assert.ok(!String(h.toasts[0][0]).includes(refusal.message));
  }
  // No answer, an answer that is not whole, an answer about another request, a lost response
  // to the request itself: nothing is known. The row waits; nothing is sent a second time.
  for (const [post,standing] of [
    [async()=>{throw refusal;},async()=>{throw new ApiError('gateway',{status:502,unknown:true});}],
    [async()=>{throw refusal;},async()=>({state:'none'})],
    [async()=>{throw refusal;},async()=>({request_id:'another',state:'none'})],
    [async()=>{throw refusal;},async id=>({request_id:id,state:'none',more:1})],
    [async()=>{throw refusal;},async id=>({request_id:id,state:'taken',request:request('queued',{owner:other})})],
    [async()=>{throw new ApiError('lost',{unknown:true});},async id=>({request_id:id,state:'none'})],
    [async()=>{throw new ApiError('bad gateway',{status:502,code:'operator_unavailable'});},async id=>({request_id:id,state:'none'})]]) {
    const h=harness({post,standing});await h.actions.prepare();
    const reviewed=h.state.confirm;await h.actions.confirm(reviewed);
    assert.equal(reviewed.refused,undefined);
    assert.equal(h.ledger.unresolved(owner).length,1);
    assert.equal(h.calls.filter(c=>c.method==='request_test_trx').length,1);
    await assert.rejects(h.actions.prepare(),'a request waited for holds the next one back');
  }
});
// What the page reads afterwards — its own refresh, the real one — is no way round the two
// readings: neither the request the faucet shows under way nor a reading by the id makes
// a waiting row taken, and what is shown of it never becomes what was signed.
test('a waiting request is made taken by the two readings alone, whatever the refresh that follows is shown',async()=>{
  const reason='test faucet treasury capacity is reserved or insufficient';
  const says=state=>async asked=>({request_id:asked.request_id,state,nonce:NONCE});
  const waits=(h,name)=>{
    const row=h.ledger.stored()[0];
    assert.deepEqual([row.id,row.stage,row.status,row.admitted],['test-trx-id','unknown','submission_unknown',undefined],name);
    assert.equal(row.actionRequest.params.amount_sun,'1000000',name);
    assert.equal(h.ledger.unresolved(owner).length,1,name);
    assert.equal(h.calls.filter(c=>c.method==='request_test_trx').length,1,name);
    // Told as being checked: no "found", no reason of a refusal that is not proven.
    assert.deepEqual(h.toasts.map(args=>args[1]),['warning'],name);
    assert.ok(!/found/i.test(h.toasts[0][0])&&!h.toasts[0][0].includes(friendlyError(new Error(reason))),name);
  };
  // Refused in words; the faucet says taken, of the signed action no admission is recorded.
  let h=harness({feedback:true,refresh:'real',post:async()=>{throw refused(reason);},
    standing:async id=>({request_id:id,state:'taken',request:request('queued')}),verdict:says('closed')});
  await h.actions.prepare();await h.actions.confirm(h.state.confirm);
  assert.equal(h.control.refreshes,1);waits(h,'taken and closed');
  assert.equal(h.state.faucetRequest,null);
  // The faucet shows a request under way under the very id, of another amount; the readings do not answer.
  const under=amount=>async count=>count<=2?info():{...info(),active_request:request('queued',{amount_sun:amount})};
  for (const amount of ['2000000','1000000']) {
    h=harness({feedback:true,refresh:'real',getInfo:under(amount),post:async()=>{throw refused(reason);},standing:async()=>({state:'none'})});
    await h.actions.prepare();await h.actions.confirm(h.state.confirm);
    waits(h,'under way, '+amount);
    // The same on the page opened again, with a session of the owner and without one.
    for (const session of [PAIR,null]) {
      const again=new IntentLedger(h.store);
      const api={rpc:async(method,params)=>method==='get_test_faucet'?{...info(),active_request:request('queued',{amount_sun:amount})}
        :method==='get_test_trx_submission'?{request_id:params.request_id,state:'taken',request:request('queued',{amount_sun:amount})}
        :{request_id:params.request_id,state:'closed',nonce:NONCE}};
      // Another amount than was signed is no answer about it; the same amount, and "closed" beside it, contradicts: it waits.
      const shown=await loadTestFaucet(api,again,owner,config,session);
      assert.equal(shown.request.amount_sun,amount);assert.equal(shown.notTaken,undefined);
      const row=again.stored()[0];
      assert.deepEqual([row.stage,row.status,row.admitted],['unknown','submission_unknown',undefined],amount);
    }
    // And by the page's own second look at the faucet (app.mjs): the request under way is shown, the row is not touched.
    reconcileTestTrx(h.ledger,owner,request('queued',{amount_sun:amount}));
    assert.equal(h.ledger.stored()[0].stage,'unknown');
  }
  // Both say taken, of this owner, id and amount: taken — by the refresh too.
  h=harness({feedback:true,refresh:'real',post:async()=>{throw new ApiError('lost',{unknown:true});},
    standing:async id=>({request_id:id,state:'taken',request:request('submitted')}),verdict:says('taken')});
  await h.actions.prepare();await h.actions.confirm(h.state.confirm);
  assert.deepEqual(h.ledger.stored().map(row=>[row.id,row.stage,row.status,row.admitted]),[['test-trx-id','observed','submitted',true]]);
  assert.equal(h.state.faucetRequest.status,'submitted');
  // A request taken is followed by its id from then on, and what it becomes is written.
  const calls=[],again=new IntentLedger(h.store);
  const followed=await loadTestFaucet({rpc:async(method,params)=>{calls.push(method);return method==='get_test_faucet'?info():request('solid');}},again,owner,config,PAIR);
  assert.deepEqual(calls,['get_test_faucet','get_test_trx_request']);
  assert.equal(followed.request.status,'solid');assert.equal(again.stored()[0].status,'solid');
});
test('a payout really under way still holds a new request back after a refusal',async()=>{
  const active={...info(),active_request:request('signing',{request_id:'other-active-id'})};
  const h=harness({getInfo:async count=>count<=2?info():active,post:async()=>{throw refused('test faucet request already active');}});
  await h.actions.prepare();const reviewed=h.state.confirm;await h.actions.confirm(reviewed);
  assert.equal(reviewed.refused,true);
  assert.deepEqual(h.ledger.stored(),[]);
  await assert.rejects(h.actions.prepare(),/previous payout is still being processed/);
  assert.equal(h.ledger.stored()[0].id,'other-active-id');
});
test('a request the operator took stays taken whatever the page fails at afterwards',async()=>{
  const h=harness({refresh:async()=>{throw new ApiError('read failed',{status:502,unknown:true});}});
  await h.actions.prepare();await h.actions.confirm(h.state.confirm).catch(()=>{});
  assert.equal(h.ledger.stored()[0].status,'queued');
  assert.equal(h.ledger.unresolved(owner).length,0);
});
test('a request still waited for is not let go by "none" alone, on the page opened again too',async()=>{
  // The answer to the request itself was lost: its handling is not known to be over.
  const waiting=async()=>{
    const h=harness({post:async()=>{throw new ApiError('lost',{unknown:true});}});
    await h.actions.prepare();await h.actions.confirm(h.state.confirm);
    assert.equal(h.ledger.unresolved(owner).length,1);
    assert.equal(h.ledger.stored()[0].actionRequest?.authorization?.nonce,NONCE);
    return h.store;
  };
  let said=[];
  const api=(own,general)=>({rpc:async(method,params,options)=>{said.push([method,options?.session]);if(method==='get_test_faucet')return info();
    if(method==='get_test_trx_submission')return own(params.request_id);
    if(method==='get_action_submission')return general(params);throw new Error('not to be asked: '+method);}});
  const none=async id=>({request_id:id,state:'none'}),taken=async id=>({request_id:id,state:'taken',request:request('submitted')});
  const says=state=>async asked=>({request_id:asked.request_id,state,nonce:NONCE});
  const failing=async()=>{throw new ApiError('gateway',{status:502,unknown:true});};
  // Opened again: "none", and the signed action's challenge lives still — it waits: the
  // operator may yet take it. Both were asked under the owner's session.
  let store=await waiting(),again=new IntentLedger(store);
  let snapshot=await loadTestFaucet(api(none,says('open')),again,owner,config,PAIR);
  assert.equal(snapshot.request,null);assert.equal(snapshot.notTaken,undefined);
  assert.equal(again.unresolved(owner).length,1,'none while the admission is open proves nothing yet');
  assert.deepEqual(said,[['get_test_faucet',undefined],['get_test_trx_submission',PAIR],['get_action_submission',PAIR]]);
  const next=harness({store,id:'test-trx-next'});
  await assert.rejects(next.actions.prepare(),'and nothing new is prepared meanwhile');
  assert.equal(next.calls.filter(c=>c.method==='request_test_trx').length,0);
  // Readings that contradict each other: it waits.
  for (const [own,general] of [[none,says('taken')],[taken,says('closed')],[taken,says('open')]]) {
    await loadTestFaucet(api(own,general),again,owner,config,PAIR);
    assert.equal(again.unresolved(owner).length,1);assert.equal(again.stored()[0].admitted,undefined);
  }
  // Without a session of its owner nothing is asked about it at all: the page's chosen
  // session is no stand-in.
  for (const session of [null,OTHER_PAIR]) {
    said=[];
    await loadTestFaucet(api(none,says('closed')),again,owner,config,session);
    assert.deepEqual(said.map(call=>call[0]),['get_test_faucet']);assert.equal(again.unresolved(owner).length,1);
  }
  // No answer about it, of either reading: it waits, nothing is forgotten, and the faucet is there.
  for (const [own,general] of [[failing,says('closed')],[none,failing],[none,async asked=>({request_id:asked.request_id,state:'closed',nonce:'action/'+'00'.repeat(32)})]]) {
    const shown=await loadTestFaucet(api(own,general),again,owner,config,PAIR);
    assert.equal(shown.info.enabled,true);assert.equal(shown.notTaken,undefined);
    assert.equal(again.unresolved(owner).length,1);
  }
  // Taken after all, as both say: settled by what the operator says.
  const found=await loadTestFaucet(api(taken,says('taken')),again,owner,config,PAIR);
  assert.equal(found.request.status,'submitted');assert.equal(again.unresolved(owner).length,0);
  assert.equal(again.stored()[0].admitted,true);
  // "None", and no admission to come: it is let go, and returned for the page to say so.
  store=await waiting();again=new IntentLedger(store);
  snapshot=await loadTestFaucet(api(none,says('closed')),again,owner,config,PAIR);
  assert.deepEqual(snapshot.notTaken.map(row=>row.id),['test-trx-id']);
  assert.equal(snapshot.request,null);assert.deepEqual(again.stored(),[]);
  // A waiting row that names nothing signed cannot be asked about: it stays.
  const bare=new IntentLedger(memory());
  bare.save({id:'test-trx-id',operationId:'test-trx-id',owner,kind:'test_trx',stage:'unknown',status:'submission_unknown'});
  said=[];await loadTestFaucet(api(none,says('closed')),bare,owner,config,PAIR);
  assert.deepEqual(said.map(call=>call[0]),['get_test_faucet']);assert.equal(bare.unresolved(owner).length,1);
});
// The operator as one load of the faucet meets it: `active` — the request it shows under
// way; `own`, `general` — its two readings by id (absent: no answer); `byId` — a request
// read by its id (absent: not to be read).
function operator({active=null,own={},general={},byId={}}={}) {
  const calls=[],down=()=>new ApiError('gateway',{status:502,unknown:true});
  return {calls,rpc:async(method,params)=>{
    const id=params?.request_id;calls.push(id?method+':'+id:method);
    if(method==='get_test_faucet')return {...info(),active_request:active};
    if(method==='get_test_trx_submission'){if(own[id]===undefined)throw down();return own[id]==='none'?{request_id:id,state:'none'}:{request_id:id,state:'taken',request:own[id]};}
    if(method==='get_action_submission'){if(!general[id])throw down();return {request_id:id,state:general[id],nonce:NONCE};}
    if(method==='get_test_trx_request'){if(!byId[id])throw new Error('not to be read: '+id);return byId[id];}
    throw new Error('unexpected '+method);
  }};
}
/// A row that waits, with what was signed kept beside it.
const waitingRow=(ledger,id,createdAt=1)=>ledger.save({id,operationId:id,owner,kind:'test_trx',stage:'unknown',status:'submission_unknown',createdAt,summary:'Test TRX payout',
  actionRequest:{method:'request_test_trx',id,params:{amount_sun:'1000000'},authorization:{...PROOF}}});
const rowsOf=ledger=>ledger.stored().map(row=>[row.id,row.stage,row.status,row.admitted===true]);
test('the request the faucet shows under way is a witness of its id, never a way round the two readings',async()=>{
  const A='test-trx-id',load=(op,ledger)=>loadTestFaucet(op,ledger,owner,config,PAIR);
  // Under way as queued when the faucet was read; final by the time the two readings were:
  // the later word is shown and kept, and the earlier one is not written over it.
  let ledger=new IntentLedger(memory());waitingRow(ledger,A);
  let got=await load(operator({active:request('queued'),own:{[A]:request('solid')},general:{[A]:'taken'}}),ledger);
  assert.equal(got.request.status,'solid');assert.deepEqual(rowsOf(ledger),[[A,'observed','solid',true]]);
  // Under way, and the readings say "none" and "closed": they contradict. It waits; it is
  // neither told as not taken nor written as taken.
  ledger=new IntentLedger(memory());waitingRow(ledger,A);
  got=await load(operator({active:request('queued'),own:{[A]:'none'},general:{[A]:'closed'}}),ledger);
  assert.equal(got.notTaken,undefined);assert.equal(got.request.status,'queued');
  assert.deepEqual(rowsOf(ledger),[[A,'unknown','submission_unknown',false]]);
  assert.equal(ledger.stored()[0].actionRequest.authorization.nonce,NONCE);
  // Under way with another amount than was signed, both readings saying taken of the signed one: it waits.
  got=await load(operator({active:request('queued',{amount_sun:'2000000'}),own:{[A]:request('queued')},general:{[A]:'taken'}}),ledger);
  assert.deepEqual(rowsOf(ledger),[[A,'unknown','submission_unknown',false]]);
  // Already known final here, and shown under way as queued by an answer that was long on
  // its way: nothing is lowered, and the request is read by its id.
  ledger=new IntentLedger(memory());reconcileTestTrx(ledger,owner,request('solid'));
  const late=operator({active:request('queued'),byId:{[A]:request('solid')}});
  got=await load(late,ledger);
  assert.equal(got.request.status,'solid');assert.deepEqual(rowsOf(ledger),[[A,'observed','solid',true]]);
  assert.deepEqual(late.calls,['get_test_faucet','get_test_trx_request:'+A]);
  reconcileTestTrx(ledger,owner,request('included'));
  assert.deepEqual(rowsOf(ledger),[[A,'observed','solid',true]]);
});
test('every waiting request has its turn, whatever else is kept or shown',async()=>{
  const A='test-trx-id',B='taken-elsewhere',load=(op,ledger)=>loadTestFaucet(op,ledger,owner,config,PAIR);
  const other=(status)=>request(status,{request_id:B});
  // A waits; in another session of the owner B was taken and is under way.
  const store=memory();let ledger=new IntentLedger(store);waitingRow(ledger,A);
  let op=operator({active:other('signing'),own:{[A]:'none'},general:{[A]:'open'}});
  let got=await load(op,ledger);
  assert.equal(got.request.request_id,B);
  assert.deepEqual(rowsOf(ledger),[[A,'unknown','submission_unknown',false],[B,'observed','signing',true]]);
  // The page opened again, B final and no longer under way, A's admission closed: B is
  // followed by its id, and A is asked about all the same — and let go.
  ledger=new IntentLedger(store);
  op=operator({own:{[A]:'none'},general:{[A]:'closed'},byId:{[B]:other('solid')}});
  got=await load(op,ledger);
  assert.deepEqual(op.calls.slice().sort(),['get_action_submission:'+A,'get_test_faucet','get_test_trx_request:'+B,'get_test_trx_submission:'+A].sort());
  assert.deepEqual(got.notTaken.map(row=>row.id),[A]);assert.equal(got.request.status,'solid');
  assert.deepEqual(rowsOf(ledger),[[B,'observed','solid',true]]);assert.equal(ledger.unresolved(owner).length,0);
  // Then nothing waits, and nothing more is asked than the faucet and B.
  op=operator({byId:{[B]:other('solid')}});await load(op,new IntentLedger(store));
  assert.deepEqual(op.calls,['get_test_faucet','get_test_trx_request:'+B]);
  // Several wait, an old row beside them names nothing signed, one answer does not come:
  // the others are settled by theirs.
  const many=memory();ledger=new IntentLedger(many);
  ledger.save({id:'bare',operationId:'bare',owner,kind:'test_trx',stage:'unknown',status:'submission_unknown',createdAt:0});
  for (const [n,id] of ['w1','w2','w3'].entries()) waitingRow(ledger,id,n+1);
  reconcileTestTrx(ledger,owner,other('solid'));
  ledger=new IntentLedger(many);
  op=operator({own:{w1:'none',w3:request('submitted',{request_id:'w3'})},general:{w1:'closed',w3:'taken'},byId:{[B]:other('solid')}});
  got=await load(op,ledger);
  assert.ok(!op.calls.some(call=>call.endsWith(':bare')),'what names nothing signed is not asked about');
  assert.deepEqual(got.notTaken.map(row=>row.id),['w1']);
  assert.deepEqual(Object.fromEntries(rowsOf(ledger).map(([id,...rest])=>[id,rest])),{
    bare:['unknown','submission_unknown',false],w2:['unknown','submission_unknown',false],
    [B]:['observed','solid',true],w3:['observed','submitted',true]});
  // What was just settled is shown as the readings said it, with no further reading.
  assert.equal(got.request.request_id,'w3');assert.ok(!op.calls.includes('get_test_trx_request:w3'));
  // More wait than one load asks about: each load takes its share, in turn, and none is passed over.
  const crowd=new IntentLedger(memory());
  const ids=Array.from({length:7},(_,n)=>'q'+n);
  ids.forEach((id,n)=>waitingRow(crowd,id,n+1));
  const open=Object.fromEntries(ids.map(id=>[id,'open'])),nothing=Object.fromEntries(ids.map(id=>[id,'none']));
  const asked=op=>op.calls.filter(call=>call.startsWith('get_action_submission:')).map(call=>call.split(':')[1]).sort();
  op=operator({own:nothing,general:open});await load(op,crowd);
  assert.deepEqual(asked(op),['q0','q1','q2','q3','q4']);
  op=operator({own:nothing,general:open});await load(op,crowd);
  assert.deepEqual(asked(op),['q0','q1','q2','q5','q6']);
  assert.equal(crowd.unresolved(owner).length,7);
});
// The refresh of the page as far as the faucet goes (app.mjs): what was never taken is
// kept for the owner, visit and scope the refresh began for and said once at its end, in
// one notice; a failed reading of the request to show is the faucet's error as before.
async function refreshOnce(view,op,ledger,{between=async()=>{}}={}) {
  const reader=view.owner,notices=notTakenNotices({owner:reader,epoch:view.epoch,scope:'scope'});
  try {
    const got=await loadTestFaucet(op,ledger,reader,config,PAIR);
    if (view.owner===reader) {
      notices.add(got.notTaken);
      if (got.failed) view.faucetError=true;
      else { view.faucet=got.info;view.faucetRequest=got.request;view.faucetError=null; }
    }
  } catch { view.faucetError=true; }
  await between();
  const text=notices.text({owner:view.owner,epoch:view.epoch,scope:'scope'});
  if (text) view.toasts.push(text);
}
test('what was never taken is said once, whatever the reading of the request to show comes to, and to its owner only',async()=>{
  const A='test-trx-id',B='taken-elsewhere',other2=request('signing',{request_id:B});
  const store=memory(),view={owner,epoch:1,toasts:[],faucet:null,faucetRequest:null,faucetError:null};
  let ledger=new IntentLedger(store);waitingRow(ledger,A);
  // First: B under way, A's admission still open.
  await refreshOnce(view,operator({active:other2,own:{[A]:'none'},general:{[A]:'open'}}),ledger);
  assert.deepEqual(view.toasts,[]);assert.equal(view.faucetRequest.request_id,B);
  // Second: A is closed and let go — and the reading of B fails.
  const failing=operator({own:{[A]:'none'},general:{[A]:'closed'}});
  const got=await loadTestFaucet(failing,new IntentLedger(store),owner,config,PAIR).then(value=>value,error=>({thrown:error}));
  assert.equal(got.thrown,undefined,'what was settled is returned, not lost with the failed reading');
  assert.deepEqual(got.notTaken,[{id:A,summary:'Test TRX payout'}]);assert.ok(got.failed);assert.equal(got.request,null);
  // (The same cycle as the page runs it, from the same beginning.)
  const again=memory();ledger=new IntentLedger(again);waitingRow(ledger,A);reconcileTestTrx(ledger,owner,other2);
  const page={owner,epoch:1,toasts:[],faucet:'before',faucetRequest:other2,faucetError:null};
  await refreshOnce(page,operator({own:{[A]:'none'},general:{[A]:'closed'}}),ledger);
  assert.deepEqual(page.toasts,['Test TRX payout: the operator did not accept it. Prepare it again.']);
  assert.equal(page.faucetError,true);assert.equal(page.faucet,'before');assert.equal(page.faucetRequest,other2);
  assert.deepEqual(rowsOf(ledger),[[B,'observed','signing',true]]);
  // Third: B final. Nothing more is said of A.
  await refreshOnce(page,operator({byId:{[B]:request('solid',{request_id:B})}}),ledger);
  assert.equal(page.toasts.length,1);assert.equal(page.faucetError,null);assert.equal(page.faucetRequest.status,'solid');
  // A failed reading with nothing settled fails the load as it always did.
  await assert.rejects(loadTestFaucet(operator({}),ledger,owner,config,PAIR));
  // Another account, or the same one signed in anew, by the time it is to be said: not said;
  // the outcome is in the ledger of the owner it was read for.
  for (const change of [v=>{v.owner=other;},v=>{v.epoch++;}]) {
    const l=new IntentLedger(memory());waitingRow(l,A);
    const v={owner,epoch:1,toasts:[],faucet:null,faucetRequest:null,faucetError:null};
    await refreshOnce(v,operator({own:{[A]:'none'},general:{[A]:'closed'}}),l,{between:async()=>change(v)});
    assert.deepEqual(v.toasts,[]);assert.deepEqual(l.forOwner(owner),[]);
  }
  // Several at once: one notice names them all.
  const l=new IntentLedger(memory());for (const [n,id] of ['w1','w2'].entries()) waitingRow(l,id,n+1);
  const v={owner,epoch:1,toasts:[],faucet:null,faucetRequest:null,faucetError:null};
  await refreshOnce(v,operator({own:{w1:'none',w2:'none'},general:{w1:'closed',w2:'closed'}}),l);
  assert.deepEqual(v.toasts,['The operator did not accept 2 operations: Test TRX payout, Test TRX payout. Prepare them again.']);
  // The notice itself: of a wallet's row too; only for the owner, visit and scope it was made for; nothing without a row.
  const box=notTakenNotices({owner,epoch:3,scope:'net.pool'});
  assert.equal(box.text({owner,epoch:3,scope:'net.pool'}),null);
  box.add([{id:'m',summary:'TEP mint',actionRequest:{authorization:{signature:'s'}}}]);box.add(undefined);
  assert.equal(box.text({owner,epoch:3,scope:'net.pool'}),'TEP mint: the operator did not accept it. Prepare it again.');
  for (const now of [{owner:other,epoch:3,scope:'net.pool'},{owner,epoch:4,scope:'net.pool'},{owner,epoch:3,scope:'other.pool'},{owner,epoch:3,scope:null},{owner:null,epoch:3,scope:'net.pool'}])
    assert.equal(box.text(now),null,JSON.stringify(now));
  // The page keeps them this way: by the refresh, bound to what it began for, and no row in its state.
  const app=readFileSync(new URL('../public/app.mjs',import.meta.url),'utf8');
  assert.ok(app.includes('notices=notTakenNotices({owner,epoch,scope});'));
  assert.ok(app.includes('const notTaken=notices?.text({owner:state.owner,epoch:authEpoch,scope:scopeNow});'));
  assert.ok(!app.includes('state.notTaken'));
});
function faucetPage(bits) {
  return renderApp({route:'test-trx',owner,displayAddress:'T-selected-wallet',config,dashboard:null,portfolio:null,tep:null,active:null,
    pending:[],busy:null,toast:null,error:null,networkDialog:false,forms:{rent:{},deposit:{},mint:{},unmint:{},faucet:{amount:'1'}},...bits});
}
test('fourth page shows transfer amount and actual balance separately with private recipient and true lifecycle',()=>{
  const state={route:'test-trx',owner,displayAddress:'T-selected-wallet',config,dashboard:null,portfolio:null,tep:null,active:null,
    pending:[],busy:null,toast:null,error:null,networkDialog:false,faucet:info(),faucetRequest:request('queued'),faucetError:null,
    forms:{rent:{},deposit:{},mint:{},unmint:{},faucet:{amount:'1'}}};
  const html=renderApp(state);
  assert.ok(html.includes('href="#/test-trx"'));assert.ok(html.includes('How many TRX to add?'));
  assert.ok(html.includes('7<span>TRX</span>'));
  assert.ok(html.includes('In the faucet queue'));assert.ok(html.includes('not the desired final balance'));
  assert.ok(!html.includes('name="receiver"'));
  const confirm=renderApp({...state,confirm:{kind:'test-trx',title:'Get test TRX',details:[['Recipient','T-selected-wallet'],['I will additionally receive','1 TRX']]}});
  assert.ok(confirm.includes('data-action="confirm-action">Get TRX'));
  assert.ok(!confirm.includes('data-action="confirm-action">Sign in TronLink'));
});
test('faucet errors and unknown outcomes do not fabricate balances or an included block',()=>{
  const state={route:'test-trx',owner,displayAddress:'T-selected-wallet',config,dashboard:null,portfolio:null,tep:null,active:null,pending:[],
    busy:null,toast:null,error:null,networkDialog:false,faucet:info(),faucetRequest:request('submission_unknown',{block_number:999,block_hash:blockHash}),
    faucetError:true,forms:{rent:{},deposit:{},mint:{},unmint:{},faucet:{amount:'1'}}};
  const html=renderApp(state);
  assert.ok(html.includes('LAST BALANCE RECEIVED'));assert.ok(html.includes('The result of sending is being checked'));
  // A failed read of the faucet is not told on the page.
  assert.ok(!html.includes('temporarily unavailable'));assert.ok(!html.includes('role="alert"'));
  assert.ok(!html.includes('<strong>999</strong>'));assert.ok(html.includes('type="submit" disabled'));
});
