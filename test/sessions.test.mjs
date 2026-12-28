import test from 'node:test';
import assert from 'node:assert/strict';
import {RpcClient,SESSION_HEADER,SESSION_OVER,SESSION_OF_ANOTHER,sessionEnded,sessionPair,samePair,errorKind,friendlyError,shownError,ApiError} from '../public/api.mjs';
import {SessionChoices,sessionsKey} from '../public/sessions.mjs';

const config={csrf_token:'c',network_id:'1'.repeat(64),pool:'41'+'2'.repeat(40)};
const A={owner:'41'+'aa'.repeat(20),tag:'a'.repeat(16)},B={owner:'41'+'bb'.repeat(20),tag:'b'.repeat(16)};
const name=pair=>pair.owner+'.'+pair.tag;
const reply=(body,status=200)=>({ok:status>=200&&status<300,status,json:async()=>body});
const tick=()=>new Promise(resolve=>setTimeout(resolve,0));
/// A server that answers every call, and keeps what it was sent: the
/// session named in the header (undefined: none) and the methods.
function server(answer=call=>({id:call.id,ok:true,result:{method:call.method},status:200})) {
  const sent=[];
  const fetchImpl=async(url,options={})=>{
    if (url==='/api/config') return reply(config);
    const body=options.body===undefined?null:JSON.parse(options.body);
    sent.push({url,under:options.headers?.[SESSION_HEADER],methods:body===null?null:Array.isArray(body)?body.map(c=>c.method):body.method});
    if (body===null) return reply({id:'web-session',ok:true,result:{authenticated:true}});
    return Array.isArray(body)?reply(body.map(answer)):reply(answer(body));
  };
  return {sent,fetchImpl};
}
function storage() {
  const kept=new Map();
  return {kept,getItem:key=>kept.has(key)?kept.get(key):null,setItem:(key,value)=>{kept.set(key,String(value));},removeItem:key=>{kept.delete(key);}};
}

test('a session is named by a wallet and a tag, and by nothing else',()=>{
  assert.deepEqual(sessionPair(A.owner,A.tag),A);
  for (const [owner,tag] of [[A.owner,'short'],[A.owner.toUpperCase(),A.tag],['',A.tag],[A.owner,undefined],[A.owner,A.tag+'0'],[null,null]])
    assert.equal(sessionPair(owner,tag),null);
  assert.ok(samePair(A,{...A}));assert.ok(!samePair(A,B));assert.ok(!samePair(null,null));assert.ok(!samePair(A,{...A,tag:B.tag}));
});

test('a call leaves under the session it was asked under, also when it waited for the settings',async()=>{
  // The settings are not loaded yet: every call waits for them, and the
  // session is changed twice while they wait.
  let release;const waited=new Promise(resolve=>{release=resolve;});
  const s=server();
  const api=new RpcClient({fetchImpl:async(url,options)=>{ if (url==='/api/config') await waited;return s.fetchImpl(url,options); }});
  api.choose(A);const first=api.rpc('get_portfolio');
  api.choose(B);const second=api.rpc('get_orders');
  api.choose(null);const third=api.rpc('get_pool');
  api.choose(A);
  await tick();assert.deepEqual(s.sent,[]);
  release();
  await Promise.all([first,second,third]);
  assert.deepEqual(s.sent.map(r=>[r.under,r.methods]).sort((x,y)=>String(x[1]).localeCompare(String(y[1]))),
    [[B.owner+'.'+B.tag,'get_orders'],[undefined,'get_pool'],[name(A),'get_portfolio']]);
});

test('calls of two sessions, and of none, never leave in one request',async()=>{
  const s=server();
  const api=new RpcClient({fetchImpl:s.fetchImpl});api.config=config;
  api.choose(A);const asked=[api.rpc('get_portfolio'),api.rpc('get_orders')];
  api.choose(B);asked.push(api.rpc('get_portfolio'));
  api.choose(null);asked.push(api.rpc('get_pool'));
  api.choose(A);asked.push(api.rpc('get_account'));
  api.choose(null);asked.push(api.rpc('get_book'));
  const answers=await Promise.all(asked);
  // Each answer is its own call's.
  assert.deepEqual(answers.map(a=>a.method),['get_portfolio','get_orders','get_portfolio','get_pool','get_account','get_book']);
  // One request a session: what was asked under it, in the order asked.
  assert.deepEqual(s.sent.map(r=>[r.under,r.methods]),[
    [name(A),['get_portfolio','get_orders','get_account']],[name(B),'get_portfolio'],[undefined,['get_pool','get_book']]]);
});

test('more calls of one session than a request holds keep their order beside another session\'s',async()=>{
  const s=server();
  const api=new RpcClient({fetchImpl:s.fetchImpl});api.config=config;
  const asked=[];
  api.choose(A);for (let i=0;i<18;i++) asked.push(api.rpc('get_pool',{n:i}));
  api.choose(B);asked.push(api.rpc('get_book'));
  api.choose(A);asked.push(api.rpc('get_account'));
  await Promise.all(asked);
  const ofA=s.sent.filter(r=>r.under===name(A)).flatMap(r=>r.methods);
  assert.deepEqual(ofA,[...Array(18).fill('get_pool'),'get_account']);
  assert.ok(s.sent.every(r=>r.under===name(A)||(r.under===name(B)&&r.methods==='get_book')));
});

test('a sign-in and the question of a held session go under none; a sign-out and a refresh under their own',async()=>{
  const s=server();
  const api=new RpcClient({fetchImpl:s.fetchImpl});api.config=config;
  api.choose(A);
  await api.rpc('login',{owner:B.owner});
  await api.rpc('use_session',B);
  await api.rpc('refresh_session');
  await api.rpc('logout');
  // Named by the caller: this session, or none, whatever the page is under.
  await api.rpc('logout',{}, {session:B});
  await api.rpc('get_portfolio',{}, {session:null});
  await api.rpc('get_portfolio',{}, {session:{owner:'x',tag:'y'}});
  assert.deepEqual(s.sent.map(r=>[r.methods,r.under]),[['login',undefined],['use_session',undefined],['refresh_session',name(A)],
    ['logout',name(A)],['logout',name(B)],['get_portfolio',undefined],['get_portfolio',undefined]]);
});

test('a request refused for want of its session tells which session that was',async()=>{
  const refusedOf=[];
  const answer=call=>({id:call.id,ok:false,error:'session_required',status:401});
  const s=server(answer);
  const api=new RpcClient({onUnauthorized:choice=>refusedOf.push(choice),fetchImpl:async(url,options)=>{
    const body=JSON.parse(options.body);
    s.sent.push(options.headers[SESSION_HEADER]);
    // A whole request under a session the browser does not hold is refused as one.
    return Array.isArray(body)&&options.headers[SESSION_HEADER]===name(A)?reply({id:null,ok:false,error:'session_required'},401)
      :Array.isArray(body)?reply(body.map(answer)):reply(answer(body),401);
  }});api.config=config;
  api.choose(A);const old=[api.rpc('get_portfolio'),api.rpc('get_orders')];
  // The page has gone over to another session by the time the refusal comes.
  api.choose(B);
  const results=await Promise.allSettled(old);
  assert.ok(results.every(r=>r.status==='rejected'&&r.reason.code==='unauthorized'));
  assert.deepEqual(refusedOf,[A],'said once, of the session the calls were asked under');
  assert.deepEqual(api.chosen,B,'the client changes nothing of the present choice by itself');
  await assert.rejects(api.rpc('get_portfolio'),{code:'unauthorized'});
  await assert.rejects(api.rpc('get_portfolio',{}, {session:null}),{code:'unauthorized'});
  await assert.rejects(Promise.all([api.rpc('get_portfolio'),api.rpc('get_orders')]),{code:'unauthorized'});
  assert.deepEqual(refusedOf,[A,B,null,B]);
});

test('a session is over only by the operator\'s plain word of it',()=>{
  const over={id:'r',ok:false,error:SESSION_OVER[0],kind:'rejected'};
  for (const said of [...SESSION_OVER,SESSION_OF_ANOTHER]) assert.ok(sessionEnded(200,{...over,error:said}),said);
  for (const [status,body] of [[200,{...over,kind:'internal'}],[200,{...over,kind:'unavailable'}],[200,{id:'r',ok:false,error:SESSION_OVER[0]}],
    [200,{...over,result:{authenticated:false}}],[200,{...over,error:'web session scope mismatch'}],[200,{...over,error:'order not found'}],
    [200,{...over,error:{code:'admin_required'}}],[200,{...over,ok:true}],[502,over],[401,over],[200,null],[200,{}]])
    assert.ok(!sessionEnded(status,body),JSON.stringify([status,body]));
});

test('the end of a session is told once, of the session asked under; a sign-out and other refusals tell nothing',async()=>{
  const told=[];
  let answer=call=>({id:call.id,ok:false,error:SESSION_OVER[1],kind:'rejected',status:200});
  const s=server(call=>answer(call));
  const api=new RpcClient({fetchImpl:s.fetchImpl,onSessionOver:choice=>told.push(['over',choice]),onUnauthorized:choice=>told.push(['refused',choice])});api.config=config;
  api.choose(A);
  // One call, then several in one request: one word each time.
  await assert.rejects(api.rpc('get_portfolio'),{code:'session_over',kind:'operation'});
  const several=await Promise.allSettled([api.rpc('get_portfolio'),api.rpc('get_orders'),api.rpc('get_account')]);
  assert.ok(several.every(one=>one.reason?.code==='session_over'));
  // Asked under A, answered when the page is under B: still said of A.
  const late=api.rpc('cancel_order',{id:'o'},{mutation:true});api.choose(B);
  await assert.rejects(late,{code:'session_over'});
  assert.deepEqual(told,[['over',A],['over',A],['over',A]]);
  // A sign-out of a session that is over: its caller is told, no one else.
  await assert.rejects(api.rpc('logout',{}, {session:A}),{code:'session_over'});
  // The same words under no session say nothing of one.
  await assert.rejects(api.rpc('get_portfolio',{}, {session:null}),{code:'request_rejected'});
  // Another refusal, a failure with those words, an operator that cannot say.
  for (const [body,code] of [[{error:'order not found',kind:'rejected'},'request_rejected'],[{error:SESSION_OVER[0],kind:'internal'},'operator_internal'],
    [{error:SESSION_OVER[0],kind:'unavailable'},'operator_unavailable'],[{error:SESSION_OVER[0]},'request_rejected']]) {
    answer=call=>({id:call.id,ok:false,status:200,...body});
    await assert.rejects(api.rpc('get_portfolio'),{code});
    await assert.rejects(Promise.all([api.rpc('get_portfolio'),api.rpc('get_orders')]),{code});
  }
  assert.equal(told.length,3);
});

test('who the page is cannot be said by a server that fails',async()=>{
  for (const [status,body,code] of [[502,{ok:false,error:'operator_unavailable'},'operator_unavailable'],[502,{ok:false,error:'invalid_session_response'},'invalid_session_response']]) {
    const api=new RpcClient({fetchImpl:async()=>reply(body,status)});api.config=config;api.choose(A);
    await assert.rejects(api.session(),{code,status:502});
    assert.deepEqual(api.chosen,A);
  }
});

test('an accepted action is said of the session it was made under, and nothing else is',async()=>{
  const acted=[];
  let answer=call=>({id:call.id,ok:true,result:{method:call.method},status:200});
  const s=server(call=>answer(call));
  const api=new RpcClient({fetchImpl:s.fetchImpl,onAction:choice=>{ acted.push(choice);throw new Error('the keeper of cookies failed'); }});api.config=config;
  const quiet=console.error;console.error=()=>{};
  try {
    api.choose(A);
    // Accepted, and the answer is the action's own whatever became of the saying.
    assert.deepEqual(await api.rpc('cancel_order',{id:'o'},{mutation:true}),{method:'cancel_order'});
    const asked=api.rpc('place_order',{},{mutation:true,authorization:undefined});api.choose(B);
    await asked;
    assert.deepEqual(acted,[A,A]);
    // Reads, the calls about sessions, an action under no session, a refused action: nothing.
    await api.rpc('get_portfolio');await api.rpc('refresh_session');await api.rpc('logout');await api.rpc('login',{});
    await api.rpc('cancel_order',{id:'o'},{mutation:true,session:null});
    answer=call=>({id:call.id,ok:false,error:'order not found',kind:'rejected',status:200});
    await assert.rejects(api.rpc('cancel_order',{id:'o'},{mutation:true}),{code:'request_rejected'});
    assert.equal(acted.length,2);
  } finally { console.error=quiet; }
});

test('who the page is is asked of the chosen session, and of none nothing is asked',async()=>{
  const s=server();
  const api=new RpcClient({fetchImpl:s.fetchImpl});api.config=config;
  assert.deepEqual(await api.session(),{authenticated:false});
  assert.deepEqual(s.sent,[]);
  api.choose(A);
  assert.deepEqual(await api.session(),{authenticated:true});
  assert.deepEqual(s.sent,[{url:'/api/session',under:name(A),methods:null}]);
  // A session named that the browser does not hold: no one.
  const absent=new RpcClient({fetchImpl:async()=>reply({ok:false,error:'session_required'},401)});absent.choose(A);
  assert.deepEqual(await absent.session(),{authenticated:false});
});

test('what sets or removes a session\'s cookie runs one at a time in the browser',async()=>{
  const s=server(),held=[];let running=0,most=0;
  // The browser's locks: one holder of a name at a time.
  let last=Promise.resolve();
  const locks={request:(lock,work)=>{
    held.push(lock);
    const run=last.then(async()=>{ running++;most=Math.max(most,running);try { return await work(); } finally { running--; } });
    last=run.catch(()=>{});return run;
  }};
  const api=new RpcClient({locks,fetchImpl:async(url,options)=>{ await tick();return s.fetchImpl(url,options); }});api.config=config;
  api.choose(A);
  await Promise.all([api.rpc('login',{}),api.rpc('refresh_session'),api.rpc('logout'),api.rpc('use_session',A),api.rpc('get_pool'),
    api.rpc('cancel_order',{id:'o'},{mutation:true})]);
  assert.deepEqual(held,Array(3).fill('teptron.sessions.'+config.network_id+'.'+config.pool),'the three that change cookies, by the network and the pool');
  assert.equal(most,1);
  // A browser without locks: the calls go as they are.
  const plain=new RpcClient({locks:undefined,fetchImpl:s.fetchImpl});plain.config=config;
  assert.deepEqual(await plain.rpc('logout'),{method:'logout'});
});

test('the tab keeps its own session, the browser what it holds, for one network and pool',()=>{
  const tab=storage(),shared=storage();
  const choices=new SessionChoices({tab,shared});
  choices.setScope(config);
  assert.equal(choices.current(),null);assert.equal(choices.last(),null);assert.equal(choices.known(A.owner),null);
  choices.keep(A);choices.keep(B);
  assert.deepEqual(choices.current(),B);assert.deepEqual(choices.last(),B);
  assert.deepEqual(choices.known(A.owner),A);assert.deepEqual(choices.known(B.owner),B);
  // Another tab of the same browser: under none of its own, the same hints.
  const other=new SessionChoices({tab:storage(),shared});other.setScope(config);
  assert.equal(other.current(),null);assert.deepEqual(other.last(),B);assert.deepEqual(other.known(A.owner),A);
  // It goes over to A: this tab stays where it was.
  other.keep(A);
  assert.deepEqual(choices.current(),B);assert.deepEqual(choices.last(),A);
  // The tab leaves its session: what the browser holds stays.
  choices.leave();
  assert.equal(choices.current(),null);assert.deepEqual(choices.known(B.owner),B);
  // A session that is over is forgotten: by its tab, by the hints, as the last used.
  other.forget(A);
  assert.equal(other.current(),null);assert.equal(other.known(A.owner),null);assert.equal(other.last(),null);
  assert.deepEqual(other.known(B.owner),B);
  // A later session of the wallet is not forgotten by the name of an earlier one.
  const later={owner:B.owner,tag:'c'.repeat(16)};
  choices.keep(later);choices.forget(B);
  assert.deepEqual(choices.known(B.owner),later);assert.deepEqual(choices.current(),later);
  // Another network or pool: nothing of this one.
  const elsewhere=new SessionChoices({tab,shared});elsewhere.setScope({...config,pool:'41'+'3'.repeat(40)});
  assert.equal(elsewhere.current(),null);assert.equal(elsewhere.last(),null);assert.equal(elsewhere.known(B.owner),null);
  assert.throws(()=>sessionsKey({network_id:'x',pool:config.pool}));
  // Only names are kept: nothing that could be a token.
  for (const value of [...tab.kept.values(),...shared.kept.values()]) assert.ok(!/[0-9a-f]{64}/.test(value.replace(config.network_id,'')),value);
});

test('what the storages hold is taken only where it names a session; a browser without them still works',()=>{
  const tab=storage(),shared=storage(),key=sessionsKey(config);
  const choices=new SessionChoices({tab,shared});choices.setScope(config);
  for (const [inTab,inShared] of [['not json','{'],['[]','[1]'],['{"owner":"x","tag":"y"}','{"by":{"x":"y","'+A.owner+'":"zz"},"last":{"owner":1}}'],['null','{"by":[]}']]) {
    tab.kept.set(key,inTab);shared.kept.set(key,inShared);
    assert.equal(choices.current(),null);assert.equal(choices.last(),null);assert.equal(choices.known(A.owner),null);assert.equal(choices.known('x'),null);
  }
  // No more wallets are remembered than a browser may hold sessions for, and a few more.
  for (let i=0;i<40;i++) choices.keep({owner:'41'+i.toString(16).padStart(40,'0'),tag:'d'.repeat(16)});
  assert.equal(Object.keys(JSON.parse(shared.kept.get(key)).by).length,32);
  assert.equal(choices.known('41'+'0'.repeat(40)),null);assert.ok(choices.known('41'+(39).toString(16).padStart(40,'0')));
  const failing={getItem:()=>{throw new Error('denied');},setItem:()=>{throw new Error('denied');},removeItem:()=>{throw new Error('denied');}};
  for (const none of [new SessionChoices({tab:failing,shared:failing}),new SessionChoices()]) {
    none.setScope(config);none.keep(A);none.forget(A);none.leave();
    assert.equal(none.current(),null);assert.equal(none.known(A.owner),null);
  }
});

test('a browser full of sessions is told what to do about it',()=>{
  const words=/too many accounts here\. Log out of one you no longer use, or clear this site's data/;
  // The operator's refusal, and the server's own of cookies it will not read.
  const full=new ApiError('this browser holds too many sessions of the site',{code:'request_rejected',status:200});
  const unread=new ApiError('The request could not be completed (too_many_session_cookies)',{code:'too_many_session_cookies',status:400});
  for (const error of [full,unread]) {
    assert.equal(errorKind(error),'operation');
    assert.match(friendlyError(error),words);assert.match(shownError(error),words);
  }
});
