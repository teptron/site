// The page's wiring of its sessions (session-flow.mjs) with the real client
// and the real keeper of choices, against a server whose every answer is
// held until the test gives it: what a late answer may change, and what not.
import test from 'node:test';
import assert from 'node:assert/strict';
import {RpcClient,SESSION_HEADER,SESSION_OVER,SESSION_OF_ANOTHER} from '../public/api.mjs';
import {SessionChoices} from '../public/sessions.mjs';
import {createSessionFlow,SIGN_IN_AGAIN,COOKIE_KEPT_ON_EVERY_MS,COOKIE_RETRY_MS} from '../public/session-flow.mjs';

const config={csrf_token:'c',network_id:'1'.repeat(64),pool:'41'+'2'.repeat(40)};
const A={owner:'41'+'aa'.repeat(20),tag:'a'.repeat(16)},B={owner:'41'+'bb'.repeat(20),tag:'b'.repeat(16)};
// The same wallet as A, signed in anew: another session.
const A2={owner:A.owner,tag:'c'.repeat(16)};
const name=pair=>pair.owner+'.'+pair.tag;
const live=pair=>({authenticated:true,owner:pair.owner,tag:pair.tag,is_admin:false,expires_at_ms:1});
const ABSENT={authenticated:false,is_admin:false};
const tick=()=>new Promise(resolve=>setTimeout(resolve,0));
const storage=(kept=new Map())=>({getItem:key=>kept.has(key)?kept.get(key):null,setItem:(key,value)=>{kept.set(key,String(value));},removeItem:key=>{kept.delete(key);}});

/// A page: its client, its choices, its flow, and what it shows. `epoch`
/// counts the times it was taken back to a visitor's (app.mjs authEpoch).
function page({shared=new Map(),tab=new Map()}={}) {
  const waiting=[],timers=[],clock={ms:1_000_000_000_000};
  const fetchImpl=(_url,options)=>new Promise(resolve=>{
    const body=JSON.parse(options.body),one=Array.isArray(body)?null:body;
    const answered=(status,make)=>resolve({ok:status>=200&&status<300,status,json:async()=>one?make(one):body.map(call=>({...make(call),status}))});
    waiting.push({under:options.headers[SESSION_HEADER],method:one?one.method:body.map(call=>call.method).join(','),
      ok:result=>answered(200,call=>({id:call.id,ok:true,result})),
      refuse:(error,kind='rejected')=>answered(200,call=>({id:call.id,ok:false,error,...(kind?{kind}:{})})),
      status:(code,error)=>resolve({ok:false,status:code,json:async()=>({id:one?.id??null,ok:false,error})})});
  });
  /// The request of `method` that waits for its answer.
  const sent=async method=>{
    for (let i=0;i<50;i++) { const at=waiting.findIndex(request=>request.method===method);if (at>=0) return waiting.splice(at,1)[0];await tick(); }
    throw new Error('no request of '+method+' waits');
  };
  const none=async method=>{ for (let i=0;i<5;i++) await tick();assert.ok(!waiting.some(request=>request.method===method),'a request of '+method+' waits'); };
  const state={owner:null,address:null,accountNote:null,epoch:0};
  const choices=new SessionChoices({tab:storage(tab),shared:storage(shared)});choices.setScope(config);
  let ids=0;
  const api=new RpcClient({fetchImpl,locks:null,onUnauthorized:choice=>flow.ended(choice),onSessionOver:choice=>flow.ended(choice),onAction:choice=>flow.used(choice)});
  api.config=config;
  const clearOwner=()=>{ api.choose(null);state.epoch++;state.owner=null;state.address=null; };
  const flow=createSessionFlow({state,api,choices,clearOwner,render:()=>{},requestId:kind=>'web-'+kind+'-'+(++ids),
    show:(session,address)=>{ state.owner=session.owner;state.address=address; },now:()=>clock.ms,later:(work,ms)=>timers.push({work,at:clock.ms+ms})});
  const shows=()=>[state.owner,api.chosen,state.epoch,state.accountNote];
  return {state,api,choices,flow,sent,none,clock,timers,clearOwner,shows};
}

test('a late answer to a sign-out of one session changes nothing of another',async()=>{
  for (const next of [B,A2]) {
    const p=page();
    p.flow.take(A,live(A),'TA');
    const out=p.flow.signOut();
    const asked=await p.sent('logout');
    assert.equal(asked.under,name(A));
    // The visitor goes over to another account, or signs in anew, before the answer.
    p.flow.take(next,live(next),'TN');
    asked.ok({authenticated:false});await out;
    assert.deepEqual(p.shows(),[next.owner,next,0,null]);
    assert.deepEqual(p.choices.current(),next);assert.deepEqual(p.choices.known(next.owner),next);
    if (next===B) assert.equal(p.choices.known(A.owner),null,'only the session signed out is forgotten');
  }
});

test('a sign-out forgets its session when it is closed or was over, and not when the server cannot say',async()=>{
  for (const answer of [asked=>asked.ok({authenticated:false}),asked=>asked.refuse(SESSION_OVER[0]),asked=>asked.status(401,'session_required')]) {
    const p=page();
    p.flow.take(A,live(A),'TA');
    const out=p.flow.signOut();
    answer(await p.sent('logout'));await out;
    // Back to a visitor's, and no alarm: it is what was asked.
    assert.deepEqual(p.shows(),[null,null,1,null]);
    assert.equal(p.choices.known(A.owner),null);assert.equal(p.choices.current(),null);
  }
  for (const answer of [asked=>asked.status(502,'operator_outcome_unknown'),asked=>asked.refuse('database is locked'),asked=>asked.refuse(SESSION_OVER[0],'internal')]) {
    const p=page();
    p.flow.take(A,live(A),'TA');
    const out=p.flow.signOut();
    answer(await p.sent('logout'));
    await assert.rejects(out);
    assert.deepEqual(p.shows(),[A.owner,A,0,null]);
    assert.deepEqual(p.choices.known(A.owner),A);
  }
});

test('the end of a session takes a page back to a visitor\'s only while the page is under it',async()=>{
  const ends=[['refused',asked=>asked.status(401,'session_required'),'unauthorized'],['over',asked=>asked.refuse(SESSION_OVER[1]),'session_over'],
    ['another wallet\'s',asked=>asked.refuse(SESSION_OF_ANOTHER),'session_over']];
  for (const [what,end,code] of ends) {
    // Still under it: a visitor's page, told to sign in again; once for several calls.
    const p=page();
    p.flow.take(A,live(A),'TA');
    const reads=[p.api.rpc('get_portfolio'),p.api.rpc('get_orders')];
    end(await p.sent('get_portfolio,get_orders'));
    assert.ok((await Promise.allSettled(reads)).every(read=>read.reason?.code===code),what);
    assert.deepEqual(p.shows(),[null,null,1,SIGN_IN_AGAIN],what);
    assert.equal(p.choices.known(A.owner),null);assert.equal(p.choices.current(),null);
    // Under another account, under a new session of the same wallet, or
    // under none by the time the answer comes: the page is left as it is.
    for (const next of [B,A2,null]) {
      const q=page();
      q.flow.take(A,live(A),'TA');
      const read=q.api.rpc('get_portfolio');
      const asked=await q.sent('get_portfolio');
      if (next) q.flow.take(next,live(next),'TN'); else q.clearOwner();
      const before=q.shows();
      end(asked);
      await assert.rejects(read,{code});
      assert.deepEqual(q.shows(),before,what+', then '+(next?name(next):'no session'));
      assert.deepEqual(q.choices.known(A.owner),next===A2?A2:null,'only that session is forgotten');
      if (next) assert.deepEqual(q.choices.current(),next);
    }
  }
});

test('a refusal that is not about the session ends none',async()=>{
  for (const answer of [asked=>asked.refuse('order not found'),asked=>asked.refuse(SESSION_OVER[0],'internal'),asked=>asked.refuse(SESSION_OVER[0],null),
    asked=>asked.status(502,'operator_unavailable'),asked=>asked.status(403,'csrf_failed')]) {
    const p=page();
    p.flow.take(A,live(A),'TA');
    const read=p.api.rpc('get_portfolio');
    answer(await p.sent('get_portfolio'));
    await assert.rejects(read);
    assert.deepEqual(p.shows(),[A.owner,A,0,null]);
    assert.deepEqual(p.choices.known(A.owner),A);
  }
});

test('a sign-in the page no longer waits for is signed out again and touches nothing',async()=>{
  // The page went over to B while the wallet signed for A.
  const p=page();
  p.flow.take(B,live(B),'TB');
  const done=p.flow.opened(live(A),'TA',()=>true);
  const asked=await p.sent('logout');
  assert.equal(asked.under,name(A),'the session opened, not the one the page is under');
  asked.ok({authenticated:false});
  assert.equal(await done,false);
  assert.deepEqual(p.shows(),[B.owner,B,0,null]);
  assert.equal(p.choices.known(A.owner),null);assert.deepEqual(p.choices.current(),B);
  // The wallet or the network changed: the same, also when the sign-out fails.
  const q=page();
  const cancelled=q.flow.opened(live(A),'TA',()=>false);
  (await q.sent('logout')).status(502,'operator_outcome_unknown');
  assert.equal(await cancelled,false);
  assert.deepEqual(q.shows(),[null,null,0,null]);
  // Still waited for: the page is under it.
  assert.equal(await q.flow.opened(live(A),'TA',()=>true),true);
  assert.deepEqual(q.shows(),[A.owner,A,0,null]);assert.equal(q.state.address,'TA');
  assert.deepEqual(q.choices.current(),A);
  await assert.rejects(q.flow.opened({owner:A.owner},'TA',()=>true),/did not open a session/);
});

test('a tab opens under its own session, a new one under the last used, on the server\'s word alone',async()=>{
  const shared=new Map(),tab=new Map();
  { const earlier=page({shared,tab});earlier.flow.take(A,live(A),'TA');earlier.flow.take(B,live(B),'TB'); }
  // A reload of the tab (its own storage), and a new tab (the browser's alone).
  for (const [storages,expected] of [[{shared,tab},B],[{shared},B]]) {
    const p=page(storages);
    const restored=p.flow.restore(owner=>'T-'+owner);
    const asked=await p.sent('refresh_session');
    assert.equal(asked.under,name(expected));
    asked.ok(live(expected));
    assert.equal(await restored,true);
    assert.deepEqual(p.shows(),[expected.owner,expected,0,null]);assert.equal(p.state.address,'T-'+expected.owner);
    assert.deepEqual(p.choices.current(),expected);
  }
  // No session known: nothing is asked.
  const fresh=page();
  assert.equal(await fresh.flow.restore(owner=>owner),false);await fresh.none('refresh_session');
  // The server cannot say: an error, and what is known stays for the next load.
  for (const failure of [asked=>asked.status(502,'operator_unavailable'),asked=>asked.status(502,'invalid_session_response')]) {
    const p=page({shared:new Map(shared),tab:new Map(tab)});
    const restored=p.flow.restore(owner=>owner);
    failure(await p.sent('refresh_session'));
    await assert.rejects(restored);
    assert.equal(p.state.owner,null);assert.equal(p.state.accountNote,null);
    assert.deepEqual(p.choices.current(),B);assert.deepEqual(p.choices.known(B.owner),B);assert.deepEqual(p.choices.last(),B);
  }
  // Over, or no cookie for it: forgotten, a visitor's page, told to sign in again.
  for (const end of [asked=>asked.ok(ABSENT),asked=>asked.status(401,'session_required')]) {
    const p=page({shared:new Map(shared),tab:new Map(tab)});
    const restored=p.flow.restore(owner=>owner);
    end(await p.sent('refresh_session'));
    assert.equal(await restored,false);
    assert.deepEqual(p.shows(),[null,null,1,SIGN_IN_AGAIN]);
    assert.equal(p.choices.current(),null);assert.equal(p.choices.known(B.owner),null);assert.deepEqual(p.choices.known(A.owner),A);
  }
  // The wallet showed another account while the server answered: the answer is not put on the page.
  // — nor is a failure of the server the page's any more: no error, nothing
  // taken back. The same when the wallet's account signed in anew meanwhile.
  const B2={owner:B.owner,tag:'d'.repeat(16)};
  for (const next of [A,B2]) for (const answer of [asked=>asked.ok(live(B)),asked=>asked.ok(ABSENT),
    asked=>asked.status(502,'operator_unavailable'),asked=>asked.status(502,'invalid_session_response'),asked=>asked.status(401,'session_required')]) {
    const p=page({shared:new Map(shared),tab:new Map(tab)});
    const restored=p.flow.restore(owner=>owner);
    const asked=await p.sent('refresh_session');
    assert.equal(asked.under,name(B));
    p.flow.take(next,live(next),'TN');
    answer(asked);
    assert.equal(await restored,false);
    assert.deepEqual(p.shows(),[next.owner,next,0,null]);
    assert.deepEqual(p.choices.current(),next);assert.deepEqual(p.choices.known(next.owner),next);
  }
});

test('after an accepted action a session\'s cookie is kept on, once a day, under that session',async()=>{
  const p=page();
  const act=async(session,answer=asked=>asked.ok({accepted:true}))=>{
    const done=p.api.rpc('cancel_order',{id:'o'},{mutation:true,...(session?{session}:{})});
    answer(await p.sent('cancel_order'));
    return done;
  };
  // Signed in now: its cookie is new. Actions within a day ask nothing.
  assert.equal(await p.flow.opened(live(A),'TA',()=>true),true);
  await act();await p.none('refresh_session');
  p.clock.ms+=COOKIE_KEPT_ON_EVERY_MS-1;
  await act();await p.none('refresh_session');
  // Reads never ask, however long it has been.
  p.clock.ms+=400*COOKIE_KEPT_ON_EVERY_MS;
  const read=p.api.rpc('get_portfolio');(await p.sent('get_portfolio')).ok({});await read;await p.none('refresh_session');
  // A refused action is none.
  await assert.rejects(act(null,asked=>asked.refuse('order not found')));await p.none('refresh_session');
  // An accepted one, a day or more on: asked once, under that session, while
  // the action's answer is the caller's already.
  assert.deepEqual(await act(),{accepted:true});
  const first=await p.sent('refresh_session');
  assert.equal(first.under,name(A));
  // More actions before the answer ask no second time; the page goes over to B meanwhile.
  await act();await p.none('refresh_session');
  p.flow.take(B,live(B),'TB');
  first.ok(live(A));await tick();
  assert.deepEqual(p.shows(),[B.owner,B,0,null],'a late answer changes nothing of the page');
  await act(A);await p.none('refresh_session');
  // B was taken without its cookie being set (the account chosen in the
  // wallet): its first accepted action keeps it on. The server fails: the
  // action stands, and the keeping-on is tried again by itself.
  assert.deepEqual(await act(),{accepted:true});
  (await p.sent('refresh_session')).status(502,'operator_unavailable');await tick();
  assert.deepEqual(p.shows(),[B.owner,B,0,null]);
  assert.deepEqual(p.timers.map(timer=>timer.at-p.clock.ms),[COOKIE_RETRY_MS]);
  p.clock.ms+=COOKIE_RETRY_MS;p.timers.shift().work();
  const again=await p.sent('refresh_session');
  assert.equal(again.under,name(B));
  again.ok(live(B));await tick();
  assert.deepEqual(p.timers,[]);
  await act();await p.none('refresh_session');
  // A day on, the keeping-on learns the session is over: the page under it says so.
  p.clock.ms+=COOKIE_KEPT_ON_EVERY_MS;
  await act();
  (await p.sent('refresh_session')).ok(ABSENT);await tick();
  assert.deepEqual(p.shows(),[null,null,1,SIGN_IN_AGAIN]);
  assert.equal(p.choices.known(B.owner),null);
  // A retry is not made for a session the browser no longer holds.
  const q=page();
  q.flow.take(A,live(A),'TA');
  const done=q.api.rpc('cancel_order',{id:'o'},{mutation:true});(await q.sent('cancel_order')).ok({});await done;
  (await q.sent('refresh_session')).status(502,'operator_unavailable');await tick();
  q.choices.forget(A);
  q.timers.shift().work();await q.none('refresh_session');
});
