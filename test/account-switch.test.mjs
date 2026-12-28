import test from 'node:test';
import assert from 'node:assert/strict';
import {createAccountSwitch,USE_SESSION} from '../public/account-switch.mjs';
import {noticePlace,workWithFeedback} from '../public/feedback.mjs';
import {SessionChoices} from '../public/sessions.mjs';
import {createSessionFlow} from '../public/session-flow.mjs';
import {renderApp} from '../public/views.mjs';

const A='41'+'aa'.repeat(20),B='41'+'bb'.repeat(20);
// The fake wallet names an account by the text "T-<hex>".
const base58=owner=>'T-'+owner;
// The tag of the one session a wallet has in these tests.
const tagOf=owner=>owner.slice(2,18);
const pairOf=owner=>({owner,tag:tagOf(owner)});
/// `sessions`: the wallets whose session lives at the server; `known`: those
/// the browser is known to hold one for (by default the same); `failing`:
/// the server cannot say.
function fixture({sessions=[A],known=sessions,selected=A,owner=A,failing=false}={}) {
  const state={owner,displayAddress:owner?base58(owner):null,confirm:{kind:'order'},accountMenu:true,isAdmin:false};
  const calls=[],toasts=[],kept=new Set(sessions),hinted=new Set(known),forgotten=[],under=[];
  let drops=0,refreshes=0,current=selected;
  const wallet={tron:{address:{toHex:text=>{if(!String(text).startsWith('T-'))throw new Error('bad');return String(text).slice(2);}}},
    selected:()=>current?{owner:current,address:base58(current)}:null};
  const api={chosen:owner?pairOf(owner):null,choose(pair){this.chosen=pair;},rpc:async(method,params,options={})=>{
    calls.push([method,params]);
    if (method==='logout') { under.push(options.session);return {authenticated:false}; }
    assert.equal(method,USE_SESSION);
    if (failing) throw Object.assign(new Error('unavailable'),{code:'operator_unavailable'});
    return kept.has(params.owner)&&params.tag===tagOf(params.owner)
      ?{authenticated:true,owner:params.owner,tag:params.tag,is_admin:params.owner===A}:{authenticated:false,is_admin:false};
  }};
  const choices={known:wanted=>hinted.has(wanted)?pairOf(wanted):null,keep:pair=>hinted.add(pair.owner),
    forget:pair=>{hinted.delete(pair.owner);forgotten.push(pair);}};
  const signOut=async pair=>{ await api.rpc('logout',{}, {session:pair});choices.forget(pair); };
  const switcher=createAccountSwitch({state,api,wallet,choices,signOut,
    clearOwner:()=>{api.choose(null);state.owner=null;state.displayAddress=null;state.confirm=null;state.isAdmin=false;},
    dropWork:()=>{drops++;state.confirm=null;},
    acceptRole:(target,session)=>{target.isAdmin=session.is_admin===true;},
    refresh:async()=>{refreshes++;},render:()=>{},toast:(text,type='success')=>toasts.push([type,text]),
    requestId:kind=>'web-'+kind+'-1',label:address=>address.slice(0,6)});
  return {state,api,calls,toasts,switcher,hinted,forgotten,under,select:value=>{current=value;},counts:()=>({drops,refreshes})};
}

test('the page goes over only to a session the server says lives, and forgets one that is over',async()=>{
  // The browser is known to hold a session for B; the server says it is over.
  const over=fixture({sessions:[A],known:[A,B]});
  await over.switcher.changed('accountsChanged',base58(B));
  assert.equal(over.state.owner,null);assert.equal(over.api.chosen,null);
  assert.deepEqual(over.forgotten,[pairOf(B)]);assert.ok(!over.hinted.has(B)&&over.hinted.has(A));
  // The server cannot say: the page is a visitor's for now, and nothing is forgotten.
  const unsaid=fixture({sessions:[A,B],failing:true});
  await unsaid.switcher.changed('accountsChanged',base58(B));
  assert.equal(unsaid.state.owner,null);assert.equal(unsaid.api.chosen,null);
  assert.deepEqual(unsaid.forgotten,[]);assert.ok(unsaid.hinted.has(B));
  // No session known for the account: the server is not asked.
  const none=fixture({sessions:[A,B],known:[A]});
  await none.switcher.changed('accountsChanged',base58(B));
  assert.equal(none.state.owner,null);assert.deepEqual(none.calls,[]);
});

test('a late answer about a kept session changes nothing of a sign-in made by hand meanwhile',async()=>{
  // The browser holds A1 for the wallet's account A. The wallet goes over to
  // A; while the server is asked of A1, the visitor connects and A2 opens.
  const A1={owner:A,tag:'1'.repeat(16)},A2={owner:A,tag:'2'.repeat(16)};
  const storage=(kept=new Map())=>({getItem:key=>kept.has(key)?kept.get(key):null,setItem:(key,value)=>{kept.set(key,String(value));},removeItem:key=>{kept.delete(key);}});
  for (const late of ['lives','absent','unsaid']) {
    const choices=new SessionChoices({tab:storage(),shared:storage()});
    choices.setScope({network_id:'1'.repeat(64),pool:'41'+'2'.repeat(40)});
    choices.keep(A1);choices.keep(pairOf(B));
    const state={owner:B,displayAddress:base58(B),isAdmin:false,accountNote:null};
    let answer,asked=0,refreshes=0,epoch=0;
    const api={chosen:pairOf(B),choose(pair){this.chosen=pair;},rpc:(method,params)=>{
      assert.deepEqual([method,params],[USE_SESSION,A1]);asked++;
      return new Promise((resolve,reject)=>{ answer={lives:()=>resolve({authenticated:true,owner:A,tag:A1.tag,is_admin:false}),
        absent:()=>resolve({authenticated:false,is_admin:false}),unsaid:()=>reject(Object.assign(new Error('unavailable'),{code:'operator_unavailable'}))}; });
    }};
    const switcher=createAccountSwitch({state,api,choices,signOut:async()=>{},
      wallet:{tron:{address:{toHex:text=>String(text).slice(2)}},selected:()=>({owner:A,address:base58(A)})},
      clearOwner:()=>{api.choose(null);epoch++;state.owner=null;state.displayAddress=null;state.isAdmin=false;},dropWork:()=>{},
      acceptRole:(target,session)=>{target.isAdmin=session.is_admin===true;},refresh:async()=>{refreshes++;},render:()=>{},requestId:kind=>'web-'+kind+'-1'});
    const changed=switcher.changed('accountsChanged',base58(A));
    await new Promise(resolve=>setTimeout(resolve,0));
    assert.equal(asked,1);assert.equal(state.owner,null);
    // The sign-in by hand, as session-flow.mjs takes it up: A2, an administrator's.
    api.choose(A2);choices.keep(A2);state.owner=A;state.displayAddress=base58(A);state.isAdmin=true;
    answer[late]();await changed;
    assert.deepEqual([api.chosen,choices.current(),choices.known(A),choices.last()],[A2,A2,A2,A2],late);
    assert.deepEqual([state.owner,state.displayAddress,state.isAdmin,state.accountNote,refreshes,epoch],[A,base58(A),true,null,0,1],late);
    assert.deepEqual(choices.known(B),pairOf(B));
  }
});

test('another account in the wallet ends no session and shows the one kept for it',async()=>{
  const f=fixture({sessions:[A,B]});
  await f.switcher.changed('accountsChanged',base58(B));
  assert.equal(f.state.owner,B);assert.equal(f.state.displayAddress,base58(B));
  assert.equal(f.state.isAdmin,false);assert.equal(f.state.confirm,null);
  // Asked by the wallet and the tag, and the page's requests go under it from then on.
  assert.deepEqual(f.calls,[[USE_SESSION,pairOf(B)]]);
  assert.deepEqual(f.api.chosen,pairOf(B));
  assert.equal(f.counts().refreshes,1);
  // Nothing is announced: the account button shows who is signed in.
  assert.deepEqual(f.toasts,[]);assert.ok(!f.state.accountNote);
  // And back: the first account is still signed in, with its own role.
  await f.switcher.changed('setAccount',base58(A));
  assert.equal(f.state.owner,A);assert.equal(f.state.isAdmin,true);
  assert.ok(!f.calls.some(([method])=>method==='logout'));
});

test('an account that has not signed in sees the page as a visitor, and the first one is kept',async()=>{
  const f=fixture({sessions:[A]});
  await f.switcher.changed('accountsChanged',base58(B));
  assert.equal(f.state.owner,null);
  // Said under the account button, not in a notice.
  assert.match(f.state.accountNote,/previous account stays signed in/);assert.deepEqual(f.toasts,[]);
  assert.ok(!f.calls.some(([method])=>method==='logout'));
  await f.switcher.changed('accountsChanged',base58(A));
  assert.equal(f.state.owner,A);
  // Back on an account that is signed in: the line goes.
  assert.equal(f.state.accountNote,null);
});

test('told of one change twice, as TronLink tells it, the page still says why it is a visitor\'s',async()=>{
  // One notice after the other, and the second while the first is being answered; the browser
  // holds nothing for the account, or a session that is over by now.
  for (const known of [[A],[A,B]]) for (const together of [true,false]) {
    const f=fixture({sessions:[A],known});
    const first=f.switcher.changed('accountsChanged',base58(B));if (!together) await first;
    await Promise.all([first,f.switcher.changed('accountsChanged',base58(B))]);
    assert.equal(f.state.owner,null);assert.match(f.state.accountNote||'',/previous account stays signed in/,known.length+' '+together);
    // And nothing of it is left once an account is signed in.
    await f.switcher.changed('accountsChanged',base58(A));
    assert.equal(f.state.owner,A);assert.equal(f.state.accountNote,null);
  }
  for (const together of [true,false]) {
    const f=fixture();
    const first=f.switcher.changed('disconnect');if (!together) await first;
    await Promise.all([first,f.switcher.changed('disconnectWeb')]);
    assert.match(f.state.accountNote||'',/disconnected/,String(together));
    assert.deepEqual(f.calls.map(([method])=>method),['logout']);
  }
  // A visitor's page, signed in to nothing, has nothing to say of another account.
  const visitor=fixture({owner:null,sessions:[]});
  await visitor.switcher.changed('accountsChanged',base58(B));
  assert.ok(!visitor.state.accountNote);
});

// The switch with the page's own way of a session (session-flow.mjs), every answer of the server
// given by hand. Signed in as A at first; `known`: the others the browser holds a session for.
function together({known=[]}={}) {
  const storage=(kept=new Map())=>({getItem:key=>kept.has(key)?kept.get(key):null,setItem:(key,value)=>{kept.set(key,String(value));},removeItem:key=>{kept.delete(key);}});
  const choices=new SessionChoices({tab:storage(),shared:storage()}),asked=[],works={dropped:0,refreshed:0};
  choices.setScope({network_id:'1'.repeat(64),pool:'41'+'2'.repeat(40)});
  for (const owner of known) choices.keep(pairOf(owner));
  const state={owner:null,displayAddress:null,accountNote:null,isAdmin:false};
  const api={chosen:null,choose(pair){this.chosen=pair;},rpc:(method,params)=>new Promise((resolve,reject)=>asked.push({method,params,resolve,reject}))};
  let epoch=0;
  const clearOwner=()=>{epoch++;api.choose(null);state.owner=null;state.displayAddress=null;};
  const flow=createSessionFlow({state,api,choices,clearOwner,render:()=>{},requestId:kind=>kind,show:(session,address)=>{state.owner=session.owner;state.displayAddress=address;}});
  let selected=A;
  const switcher=createAccountSwitch({state,api,choices,signOut:pair=>flow.signOut(pair),clearOwner,dropWork:()=>{epoch++;works.dropped++;},acceptRole:()=>{},
    wallet:{tron:{address:{toHex:text=>String(text).slice(2)}},selected:()=>selected?{owner:selected,address:base58(selected)}:null},
    refresh:async()=>{works.refreshed++;},render:()=>{},requestId:kind=>kind,take:(pair,session,address)=>flow.take(pair,session,address)});
  const signIn=owner=>flow.take(pairOf(owner),{owner,tag:tagOf(owner),is_admin:false},base58(owner));
  // Connect, from where the wallet has signed (app.mjs): the operator's answer opens `pair`, and
  // what goes wrong is shown under the account button.
  const connect=pair=>{
    const began=epoch,wanted=()=>began===epoch&&selected===pair.owner;
    state.accountNote=null;
    return workWithFeedback(state,'Connecting TronLink…',async()=>{
      const session=await api.rpc('login',{owner:pair.owner,tag:pair.tag});
      if (!await flow.opened(session,base58(pair.owner),wanted)) throw new Error(CHANGED);
    },{render:()=>{},toast:message=>{state.accountNote=message;}});
  };
  signIn(A);
  return {state,api,choices,flow,works,asked,signIn,connect,
    // The question of this method that waits, once the page has come to it.
    waiting:async method=>{ await settled();const call=asked.findLast(asked=>asked.method===method);assert.ok(call,method);return call; },
    told:(reason,owner)=>{ if (owner!==undefined) selected=owner;return switcher.changed(reason,owner?base58(owner):undefined); },
    // The server's answer to the question asked last of all, or to the n-th.
    answer:(how,call=asked.at(-1))=>({lives:()=>call.resolve({authenticated:true,owner:call.params.owner,tag:call.params.tag,is_admin:false}),
      over:()=>call.resolve({authenticated:false}),unsaid:()=>call.reject(Object.assign(new Error('unavailable'),{code:'operator_unavailable'}))})[how](),
    // What the visitor is told: the last word of it, or null.
    word:()=>state.accountNote?/disconnected/.test(state.accountNote)?'disconnected':/previous account stays signed in/.test(state.accountNote)?'another':state.accountNote:null};
}
const CHANGED='The account or network changed during sign-in. Connect the wallet again.';
const settled=()=>new Promise(resolve=>setTimeout(resolve,0));
const C='41'+'cc'.repeat(20);

test('a sign-in by hand while a disconnection or a change is answered carries nothing of either',async()=>{
  // The site was disconnected; the logout is held, B signs in, then the logout ends, either way.
  for (const end of ['over','unsaid']) {
    const f=together(),left=f.told('disconnect');
    assert.equal(f.word(),'disconnected','said at once, not when the server has answered');
    f.signIn(B);assert.equal(f.word(),null);
    f.answer(end);await left;
    assert.deepEqual([f.state.owner,f.api.chosen,f.word()],[B,pairOf(B),null],end);
  }
  // Over to B, whose session is asked of; meanwhile the visitor signs in as B by hand. The
  // sign-in ends before the answer about the session kept, or after it.
  for (const how of ['lives','over','unsaid']) for (const before of [true,false]) {
    const f=together({known:[B]}),change=f.told('accountsChanged',B),hand={owner:B,tag:'9'.repeat(16)};
    const kept=await f.waiting('use_session'),byHand=f.connect(hand),login=await f.waiting('login');
    if (before) { f.answer('lives',login);await byHand;f.answer(how,kept);await change; }
    else {
      f.answer(how,kept);await change;f.answer('lives',login);
      // The page is under the session kept already: the one opened by hand is one too many.
      if (how==='lives') f.answer('over',await f.waiting('logout'));
      await byHand;
    }
    assert.deepEqual([f.state.owner,f.api.chosen,f.word()],[B,how==='lives'&&!before?pairOf(B):hand,null],how+' '+before);
    assert.deepEqual(f.asked.filter(call=>call.method==='logout').length,how==='lives'&&!before?1:0);
  }
});

test('a sign-in the page no longer needs is closed without an error, unless something did change',async()=>{
  // B's kept session was taken while the wallet signed for B: the second one, B2, is signed out.
  const B2={owner:B,tag:'9'.repeat(16)};
  const closing=async()=>{
    const f=together({known:[B]}),change=f.told('accountsChanged',B),kept=await f.waiting('use_session');
    const done=f.connect(B2),login=await f.waiting('login');
    f.answer('lives',kept);await change;f.answer('lives',login);
    const logout=await f.waiting('logout');
    assert.deepEqual([f.state.owner,f.api.chosen,f.word()],[B,pairOf(B),null]);
    return {f,done,logout};
  };
  for (const how of ['over','unsaid']) {
    const {f,done,logout}=await closing();
    f.answer(how,logout);await done;
    assert.deepEqual([f.state.owner,f.api.chosen,f.word(),f.choices.known(B)],[B,pairOf(B),null,pairOf(B)],how);
  }
  // While that is being signed out the network, the account or the connection does change: the
  // sign-in did not succeed, and says so.
  for (const [reason,owner,end] of [['chainChanged',undefined,[B,pairOf(B)]],['accountsChanged',C,[null,null]],['disconnect',undefined,[null,null]]]) {
    const {f,done,logout}=await closing();
    const told=f.told(reason,owner);await settled();
    f.answer('over',logout);
    if (reason==='disconnect') f.answer('over',f.asked.filter(call=>call.method==='logout').at(-1));
    await Promise.all([done,told]);
    assert.deepEqual([f.state.owner,f.api.chosen,f.word()],[...end,CHANGED],reason);
  }
  // Gone over to another account that is signed in: that one is not B's sign-in.
  { const {f,done,logout}=await closing();f.signIn(C);f.answer('over',logout);await done;
    assert.deepEqual([f.state.owner,f.api.chosen,f.word()],[C,pairOf(C),CHANGED]); }
});

test('a change of account is brought to its end whatever else the wallet tells meanwhile',async()=>{
  for (const [reason,owner] of [['chainChanged'],['setNode'],['accountsChanged',null],['setAccount',null]])
    for (const [how,end] of [['over',[null,null,'another',0]],['unsaid',[null,null,'another',0]],['lives',[B,pairOf(B),null,1]]]) {
      const f=together({known:[B]}),change=f.told('accountsChanged',B);
      await f.told(reason,owner);
      // The work begun is dropped, and the page is under no session until the answer.
      assert.deepEqual([f.works.dropped,f.state.owner,f.api.chosen],[1,null,null],reason);
      f.answer(how);await change;await settled();
      assert.deepEqual([f.state.owner,f.api.chosen,f.word(),f.works.refreshed],end,reason+' '+how);
      assert.equal(f.asked.filter(call=>call.method==='logout').length,0);
    }
});

test('what is said in the end does not depend on when the server answered',async()=>{
  // Over to an account that is not signed in, then disconnected: told before, or after, the answer.
  for (const late of [true,false]) {
    const f=together({known:[B]}),change=f.told('accountsChanged',B);
    if (!late) { f.answer('over');await change;assert.equal(f.word(),'another'); }
    await f.told('disconnect');
    if (late) { f.answer('over');await change; }
    assert.deepEqual([f.state.owner,f.word()],[null,'disconnected'],'late '+late);
  }
  // Disconnected, then another account shown: the previous one is not signed in any more.
  for (const late of [true,false]) {
    const f=together(),left=f.told('disconnect');
    if (!late) { f.answer('over');await left; }
    await f.told('accountsChanged',B);
    if (late) { f.answer('over');await left; }
    assert.deepEqual([f.state.owner,f.word()],[null,'disconnected'],'late '+late);
  }
  // A failure of a sign-in said meanwhile in the same place changes nothing of what the next notice says.
  const f=together();
  await f.told('accountsChanged',B);f.state.accountNote='The signature was rejected in TronLink.';
  await f.told('accountsChanged',B);
  assert.equal(f.word(),'another');
});

test('what was said to one visitor is not said to the next',async()=>{
  for (const reason of ['accountsChanged','disconnect']) {
    const f=together(),told=f.told(reason,reason==='disconnect'?undefined:B);
    if (reason==='disconnect') f.answer('over');await told;
    assert.ok(f.word());
    // B signs in and logs out by itself; the wallet then shows C, and is disconnected.
    f.signIn(B);assert.equal(f.word(),null);
    const out=f.flow.signOut();f.answer('over');await out;
    assert.deepEqual([f.state.owner,f.word()],[null,null]);
    await f.told('accountsChanged',C);assert.equal(f.word(),null,reason);
    await f.told('disconnect');assert.equal(f.word(),null,reason);
  }
});

test('the same account, a locked wallet and a network change keep the session',async()=>{
  const f=fixture();
  await f.switcher.changed('setAccount',base58(A));
  assert.equal(f.state.owner,A);assert.ok(f.state.confirm);assert.deepEqual(f.calls,[]);
  f.select(null);
  await f.switcher.changed('accountsChanged');
  assert.equal(f.state.owner,A);assert.equal(f.state.confirm,null);
  f.state.confirm={kind:'order'};
  await f.switcher.changed('chainChanged');
  assert.equal(f.state.owner,A);assert.equal(f.state.confirm,null);
  assert.deepEqual(f.calls,[]);assert.equal(f.counts().drops,2);assert.deepEqual(f.toasts,[]);assert.ok(!f.state.accountNote);
});

test('disconnecting the site in the wallet ends the session',async()=>{
  const f=fixture();
  await f.switcher.changed('disconnectWeb');
  assert.equal(f.state.owner,null);
  assert.deepEqual(f.calls.map(([method])=>method),['logout']);
  // Signed out under the session the page was under, though the page has left it; and forgotten.
  assert.deepEqual(f.under,[pairOf(A)]);assert.equal(f.api.chosen,null);assert.deepEqual(f.forgotten,[pairOf(A)]);
  assert.match(f.state.accountNote,/disconnected/);assert.deepEqual(f.toasts,[]);
});

test('an account the wallet names wrongly is not taken on its word',async()=>{
  const f=fixture({sessions:[A,B]});
  // An unreadable name falls back to what the wallet itself shows.
  await f.switcher.changed('accountsChanged','garbage');
  assert.equal(f.state.owner,A);assert.deepEqual(f.calls,[]);
});

test('only the latest change of account decides what the page shows',async()=>{
  const f=fixture({sessions:[A,B]});
  const first=f.switcher.changed('accountsChanged',base58(B));
  const second=f.switcher.changed('accountsChanged',base58(A));
  await Promise.all([first,second]);
  assert.equal(f.state.owner,A);
});

test('at the start the page goes over to the account the wallet already shows',async()=>{
  const kept=fixture({sessions:[A,B],selected:B});
  await kept.switcher.settle();
  assert.equal(kept.state.owner,B);
  const none=fixture({sessions:[A],selected:B});
  await none.switcher.settle();
  assert.equal(none.state.owner,null);
  const same=fixture();
  await same.switcher.settle();
  assert.equal(same.state.owner,A);assert.deepEqual(same.calls,[]);
  const hidden=fixture({selected:null});
  await hidden.switcher.settle();
  assert.equal(hidden.state.owner,A);
});

test('the account button opens a menu with Log out instead of ending the session',()=>{
  const state=patch=>({route:'energy',config:{},dashboard:null,owner:A,displayAddress:null,portfolio:null,tep:null,active:null,
    pending:[],busy:null,toast:null,forms:{rent:{},mint:{},unmint:{},deposit:{},faucet:{}},...patch});
  const closed=renderApp(state());
  assert.ok(closed.includes('data-action="account-menu" aria-haspopup="menu" aria-expanded="false"'));
  assert.ok(!closed.includes('data-action="disconnect"'));
  const open=renderApp(state({accountMenu:true}));
  assert.ok(open.includes('aria-expanded="true"'));
  // Opened, it says how the account stands and its whole address; Log out is under them.
  assert.match(open,/<div class="account-menu" role="menu"><p class="account-status" role="status">Connected<\/p><button type="button" class="account-address-copy" data-action="copy" data-value="(T[1-9A-HJ-NP-Za-km-z]{33})" title="Copy the address"><code>\1<\/code><\/button><button type="button" class="account-logout" role="menuitem" data-action="disconnect">Log out<\/button><\/div>/);
  // The dot of the button is green while all is well; pointing at the button says "Connected".
  assert.ok(closed.includes('title="Connected">')&&closed.includes('<i class="live-dot"></i></button>')&&!closed.includes('account-status'));
  // Something wrong turns the dot red; the words are on the button's title and, opened, in its menu.
  for (const [patch,words] of [[{offline:true},'No connection'],[{accountNote:'The wallet changed the account. <b>'},'The wallet changed the account. &lt;b&gt;']]) {
    const wrong=renderApp(state({...patch,accountMenu:true}));
    assert.ok(wrong.includes('title="'+words+'">')&&wrong.includes('<i class="live-dot bad"></i></button>'),words);
    assert.ok(wrong.includes('<p class="account-status danger-text" role="alert">'+words+'</p>'),words);
    // Nothing is said under the button for an account that is signed in.
    assert.ok(wrong.includes('</div></span></div><p class="small account-note" aria-hidden="true"></p></div></header>'),words);
  }
  // The wallet's own name of the account stands on the button, where it gives one; else the address in short.
  const named=renderApp(state({walletName:'SUB #1 <b>'}));
  assert.ok(named.includes('<span>SUB #1 &lt;b&gt;</span><i class="live-dot"></i></button>')&&named.includes('aria-label="Account SUB #1 &lt;b&gt;, Connected"'));
  assert.match(closed,/<span>T[1-9A-HJ-NP-Za-km-z]{5}…[^<]*<\/span><i class="live-dot"><\/i><\/button>/);
  assert.ok(!renderApp(state({owner:null,accountMenu:true})).includes('account-menu'));
  // What went wrong with signing in is one red line under the button, and no notice.
  const failed=renderApp(state({owner:null,accountNote:'The signature was rejected in TronLink. <b>'}));
  assert.ok(failed.includes('<span>Connect TronLink</span></button></span></div><p class="small account-note danger-text" role="alert">The signature was rejected in TronLink. &lt;b&gt;</p></div></header>'));
  assert.ok(!failed.includes('class="notice'));
  // What the page is doing is said in the same place, not in a block that
  // comes and goes; it ends as the error or as "Connected".
  const loading=renderApp(state({owner:null,busy:'Loading…',accountNote:'old'}));
  assert.ok(loading.includes('<p class="small account-note account-work" role="status"><span class="spinner" aria-hidden="true"></span><span>Loading…</span></p></div></header>'));
  assert.ok(!loading.includes('work-indicator')&&!loading.includes('danger-text'));
  // While an account is signed in the line is empty: its button says how it stands.
  const done='<p class="small account-note" aria-hidden="true"></p></div></header>';
  assert.ok(renderApp(state()).includes(done)&&open.includes(done)&&!closed.includes('account-done'));
  // The line is there with nothing to say as well, so the page never moves
  // when its words come and go.
  assert.ok(renderApp(state({owner:null})).includes('</button></span></div><p class="small account-note" aria-hidden="true"></p></div></header>'));
  // The menu hangs from the button, over the line.
  assert.ok(open.includes('<span class="account-anchor"><button type="button" class="wallet-chip"'));
  assert.ok(open.includes('Log out</button></div></span></div><p class="small account-note'));
});

test('a notice stands under the control that caused it and stays inside the window',()=>{
  const view={width:1200,height:800},size={width:100,height:40};
  // Under the control, centred on it.
  assert.deepEqual(noticePlace({left:300,top:500,bottom:520,width:20},size,view),{left:260,top:528});
  // No room below: above it.
  assert.deepEqual(noticePlace({left:300,top:770,bottom:790,width:20},size,view),{left:260,top:722});
  // At an edge it is moved in, not cut.
  assert.deepEqual(noticePlace({left:1190,top:100,bottom:120,width:10},size,view),{left:1092,top:128});
  assert.deepEqual(noticePlace({left:0,top:100,bottom:120,width:10},size,view),{left:8,top:128});
  // Nothing on the page caused it: the top of the window, in the middle.
  assert.deepEqual(noticePlace(null,size,view),{left:550,top:16});
  // A notice larger than the window still starts inside it.
  assert.deepEqual(noticePlace(null,{width:2000,height:40},view),{left:8,top:16});
});
