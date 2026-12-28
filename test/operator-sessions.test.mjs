import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {checkOperatorSessions,loadOperatorSessions,operatorSessionsView,createSessionsWatch,SESSIONS_APART_MS,SESSIONS_INSURANCE_MS,SESSIONS_PAGE,QUIET_PAGES} from '../public/operator-sessions.mjs';
import {renderOperatorPage} from '../public/operator-view.mjs';
import {clearOperatorRole,acceptOperatorRole} from '../public/operator.mjs';
import {OWNER,CONFIG,dashboard} from './operator-fixture.mjs';
import {openPage,OWNER as PAGE_OWNER,NET,POOL} from './page-fixture.mjs';

const A='41'+'aa'.repeat(20),B='41'+'bb'.repeat(20);
const open=(id,owner=A,patch={})=>({id:String(id),owner,origin:'https://site.example',ip:'203.0.113.7',created_at_ms:1797000000000+id,last_used_at_ms:1797000500000+id,
  expires_at_ms:1797086900000+id,closed_at_ms:null,close_reason:null,...patch});
const over=(id,reason='signed_out',owner=B,patch={})=>({id:String(id),owner,origin:'https://site.example',ip:null,created_at_ms:1796000000000+id,last_used_at_ms:1796000100000+id,
  expires_at_ms:null,closed_at_ms:1796000200000+id,close_reason:reason,...patch});
const page=(ended,rows,total=rows.length,next=null)=>({schema:1,ended,now_ms:1797000600000,terms:{session_idle_seconds:'86400',sessions_per_wallet:'10',session_history_rows:'1000'},total,limit:SESSIONS_PAGE,next,rows});
const state=patch=>({owner:OWNER,isAdmin:true,route:'operator',operatorTab:'sessions',operator:dashboard(),operatorSessions:null,config:{...CONFIG},forms:{},operatorIntents:[],...patch});
function server(lists) {
  const calls=[];
  return {calls,rpc:async(method,params)=>{calls.push([method,params]);return lists(params);}};
}

test('a page of the sessions is taken only whole: open rows have an end ahead, ended ones when and why',()=>{
  checkOperatorSessions(page(false,[open(2),open(1)]),false);
  checkOperatorSessions(page(true,[over(3),over(4,'idle')]),true);
  checkOperatorSessions(page(false,[],0),false);
  for(const [data,ended] of [[page(true,[]),false],[page(false,[open(1,'T-not-hex')]),false],[page(false,[open(1,A,{expires_at_ms:null})]),false],
    [page(false,[open(1,A,{closed_at_ms:5})]),false],[page(true,[over(1,'idle',B,{closed_at_ms:null})]),true],[page(true,[over(1,'idle',B,{close_reason:null})]),true],
    [page(true,[over(1,'idle',B,{expires_at_ms:9})]),true],[page(false,[open(1,A,{ip:7})]),false],[page(false,[open(1)],0),false],
    [{...page(false,[]),schema:2},false],[{...page(false,[]),next:7},false],[{...page(false,[]),total:'1'},false],[null,false]])
    assert.throws(()=>checkOperatorSessions(data,ended),/incomplete data of the sessions/);
});

test('the tab reads both lists when it is opened, and one more page of a list by its button',async()=>{
  const api=server(params=>params.ended?(params.before?page(true,[over(7,'limit')],3,null):page(true,[over(9),over(8,'idle')],3,'p-ended'))
    :(params.before?page(false,[open(1,B)],3,null):page(false,[open(3),open(2)],3,'2')));
  // Elsewhere, or for one who is no administrator, nothing is asked.
  assert.deepEqual(await loadOperatorSessions({state:state({operatorTab:'overview'}),api,getEpoch:()=>0}),{skipped:true});
  assert.deepEqual(await loadOperatorSessions({state:state({isAdmin:false}),api,getEpoch:()=>0}),{skipped:true});
  assert.equal(api.calls.length,0);
  const here=state();
  assert.deepEqual(await loadOperatorSessions({state:here,api,getEpoch:()=>0}),{updated:true});
  assert.deepEqual(api.calls,[['get_operator_sessions',{ended:false,limit:50}],['get_operator_sessions',{ended:true,limit:50}]]);
  assert.deepEqual([here.operatorSessions.open.rows.map(r=>r.id),here.operatorSessions.open.next,here.operatorSessions.ended.rows.map(r=>r.id),here.operatorSessions.ended.total],[['3','2'],'2',['9','8'],3]);
  let html=operatorSessionsView(here);
  assert.equal(html.match(/data-action="sessions-more"/g).length,2);
  assert.ok(html.includes('2 of 3 are shown.'));
  // The next page of one list continues it, with the place the operator gave.
  assert.deepEqual(await loadOperatorSessions({state:here,api,getEpoch:()=>0,more:'ended'}),{updated:true});
  assert.deepEqual(api.calls.at(-1),['get_operator_sessions',{ended:true,limit:50,before:'p-ended'}]);
  assert.deepEqual([here.operatorSessions.ended.rows.map(r=>r.id),here.operatorSessions.ended.next,here.operatorSessions.open.rows.length],[['9','8','7'],null,2]);
  assert.deepEqual(await loadOperatorSessions({state:here,api,getEpoch:()=>0,more:'open'}),{updated:true});
  assert.deepEqual(here.operatorSessions.open.rows.map(r=>r.id),['3','2','1']);
  html=operatorSessionsView(here);
  assert.ok(!html.includes('data-action="sessions-more"'));
  // Nothing more to read: nothing is asked.
  const asked=api.calls.length;
  assert.deepEqual(await loadOperatorSessions({state:here,api,getEpoch:()=>0,more:'open'}),{skipped:true});
  assert.equal(api.calls.length,asked);
});

test('an answer that comes late, or for another reader, changes nothing; a failed read keeps what was shown',async()=>{
  // The list was read anew while its next page was on its way: the page is of the list before.
  let release;const held=new Promise(resolve=>{release=resolve;});
  const slow={rpc:async(_method,params)=>{ if(params.before){await held;return page(false,[open(1)],3,null);} return params.ended?page(true,[]):page(false,[open(3),open(2)],3,'2'); }};
  const here=state();
  await loadOperatorSessions({state:here,api:slow,getEpoch:()=>0});
  const late=loadOperatorSessions({state:here,api:slow,getEpoch:()=>0,more:'open'});
  await loadOperatorSessions({state:here,api:slow,getEpoch:()=>0});
  release();
  assert.deepEqual(await late,{discarded:true});
  assert.deepEqual(here.operatorSessions.open.rows.map(r=>r.id),['3','2']);
  // Another sign-in meanwhile.
  let epoch=0;
  const moved={rpc:async(_method,params)=>{epoch=1;return params.ended?page(true,[]):page(false,[open(5)]);}};
  const other=state();
  assert.deepEqual(await loadOperatorSessions({state:other,api:moved,getEpoch:()=>epoch}),{discarded:true});
  assert.equal(other.operatorSessions,null);
  // A fault of the read is not told on the page and what was shown stays.
  const kept=state({operatorSessions:{open:{rows:[open(4)],total:1,next:null},ended:{rows:[],total:0,next:null}}});
  const silent=console.error;console.error=()=>{};
  try{assert.deepEqual(await loadOperatorSessions({state:kept,api:{rpc:async()=>{throw new Error('down');}},getEpoch:()=>0}),{failed:true});}finally{console.error=silent;}
  assert.equal(kept.operatorSessions.open.rows[0].id,'4');
  // An incomplete answer is a fault too.
  console.error=()=>{};
  try{assert.deepEqual(await loadOperatorSessions({state:kept,api:{rpc:async()=>({schema:1})},getEpoch:()=>0}),{failed:true});}finally{console.error=silent;}
  // The role taken away: the page of the operator is closed and the lists are gone.
  const refused=Object.assign(new Error('no'),{status:403});
  assert.deepEqual(await loadOperatorSessions({state:kept,api:{rpc:async()=>{throw refused;}},getEpoch:()=>0}),{revoked:true});
  assert.deepEqual([kept.isAdmin,kept.operatorSessions],[false,null]);
});

test('Sessions is a tab of the operator page: who is signed in and from where, what ended and why',()=>{
  const here=state({operatorSessions:{open:{rows:[open(2),open(1,B,{ip:null,origin:'https://<b>x'})],total:2,next:null},
    ended:{rows:[over(9),over(8,'idle'),over(7,'limit'),over(6,'something new')],total:4,next:null}}});
  const html=renderOperatorPage(here);
  assert.match(html,/data-tab="sessions" class="active">Sessions/);
  assert.ok(html.includes('<h2>Open sessions</h2></div><span class="count">2</span>'));
  assert.ok(html.includes('<h2>Ended sessions</h2></div><span class="count">4</span>'));
  assert.ok(html.includes('<th>Wallet</th><th>Address</th><th>Signed in</th><th>Last action</th><th>Ends if unused</th>'));
  assert.ok(html.includes('<th>Wallet</th><th>Address</th><th>Signed in</th><th>Ended</th><th>Why</th>'));
  assert.ok(html.includes('203.0.113.7<small>https://site.example</small>'));
  // What the operator says is shown as text, never as markup.
  assert.ok(html.includes('https://&lt;b&gt;x')&&!html.includes('<b>x'));
  for(const why of ['Signed out','Not used in time','Replaced by a newer sign-in','Ended'])assert.ok(html.includes('<td>'+why+'</td>'),why);
  assert.ok(!html.includes('something new'));
  // No button reads the lists: the page's refresh does while the tab is open.
  assert.ok(!html.includes('data-action="sessions-refresh"')&&!html.includes('>Refresh<'));
  // Empty lists say so; before the first answer the tab says it is loading.
  const none=operatorSessionsView(state({operatorSessions:{open:{rows:[],total:0,next:null},ended:{rows:[],total:0,next:null}}}));
  assert.ok(none.includes('Nobody is signed in.')&&none.includes('No session has ended yet.'));
  assert.match(operatorSessionsView(state()),/Loading the sessions/);
  // No key of a session is asked for or shown: the rows have none and the page names none.
  assert.ok(!/token|hash/i.test(html));
  // The lists go with the role.
  clearOperatorRole(here);assert.equal(here.operatorSessions,null);
  const again=state({operatorSessions:{open:{rows:[],total:0,next:null},ended:{rows:[],total:0,next:null}}});
  acceptOperatorRole(again,{owner:OWNER,is_admin:false});assert.equal(again.operatorSessions,null);
});

/// An operator whose answers are let go by hand, in any order: `calls[n].answer(value)` or `.fail(error)`.
function heldServer() {
  const calls=[];
  return {calls,rpc:(method,params)=>new Promise((answer,fail)=>calls.push({params,answer,fail}))};
}
const lists=(openRows,endedRows,openNext=null,total=null)=>call=>call.answer(call.params.ended?page(true,endedRows):page(false,openRows,total??openRows.length,openNext));
const settle=()=>new Promise(resolve=>setImmediate(resolve));
/// A clock that stands until it is moved, and what waits for it.
function clocked() {
  let ms=1_000_000;
  const waits=[];
  return {now:()=>ms,waiting:()=>waits.filter(wait=>!wait.over).length,
    later:(work,after)=>{ const wait={at:ms+after,work,over:false};waits.push(wait);return ()=>{ wait.over=true; }; },
    async move(by) {
      ms+=by;
      for(const wait of [...waits])if(!wait.over&&wait.at<=ms){wait.over=true;wait.work();}
      for(let i=0;i<8;i++)await settle();
    }};
}
const watched=(here,api,c,more={})=>createSessionsWatch({state:here,api,getEpoch:()=>0,now:c.now,later:c.later,...more});

test('of two readings anew the last asked is shown, in whatever order the answers come',async()=>{
  const api=heldServer(),here=state();
  const first=loadOperatorSessions({state:here,api,getEpoch:()=>0});
  const second=loadOperatorSessions({state:here,api,getEpoch:()=>0});
  await settle();
  assert.equal(api.calls.length,4);
  // The second answers first, then the first: the first is of a turn that is over.
  api.calls.slice(2).forEach(lists([open(9)],[over(8)]));
  assert.deepEqual(await second,{updated:true});
  api.calls.slice(0,2).forEach(lists([open(1)],[]));
  assert.deepEqual(await first,{discarded:true});
  assert.deepEqual([here.operatorSessions.open.rows.map(r=>r.id),here.operatorSessions.ended.rows.map(r=>r.id)],[['9'],['8']]);
  // The other order: the first answers first and is discarded all the same.
  const a=loadOperatorSessions({state:here,api,getEpoch:()=>0}),b=loadOperatorSessions({state:here,api,getEpoch:()=>0});
  await settle();
  api.calls.slice(4,6).forEach(lists([open(2)],[]));
  assert.deepEqual(await a,{discarded:true});
  assert.equal(here.operatorSessions.open.rows[0].id,'9');
  api.calls.slice(6,8).forEach(lists([open(3)],[]));
  assert.deepEqual(await b,{updated:true});
  assert.equal(here.operatorSessions.open.rows[0].id,'3');
  // A late failure of the reading that is over tells nothing and marks nothing.
  const c=loadOperatorSessions({state:here,api,getEpoch:()=>0}),d=loadOperatorSessions({state:here,api,getEpoch:()=>0});
  await settle();
  api.calls.slice(10,12).forEach(lists([open(4)],[]));
  assert.deepEqual(await d,{updated:true});
  api.calls.slice(8,10).forEach(call=>call.fail(new Error('down')));
  assert.deepEqual(await c,{discarded:true});
  assert.deepEqual([here.operatorSessions.open.rows[0].id,here.operatorSessionsFailed],['4',false]);
});

test('a next page asked beside a reading anew is of the list before, whichever answers first',async()=>{
  for(const moreFirst of [true,false]){
    const api=heldServer(),here=state();
    const start=loadOperatorSessions({state:here,api,getEpoch:()=>0});
    await settle();api.calls.forEach(lists([open(3),open(2)],[],'2',3));
    await start;
    const more=loadOperatorSessions({state:here,api,getEpoch:()=>0,more:'open'});
    const anew=loadOperatorSessions({state:here,api,getEpoch:()=>0});
    await settle();
    assert.deepEqual(api.calls.slice(2).map(call=>call.params.before??null),['2',null,null]);
    const answerMore=()=>api.calls[2].answer(page(false,[open(1)],3,null));
    const answerAnew=()=>api.calls.slice(3).forEach(lists([open(7),open(6)],[],'6',4));
    if(moreFirst){answerMore();assert.deepEqual(await more,{discarded:true});answerAnew();}
    else{answerAnew();assert.deepEqual(await anew,{updated:true});answerMore();assert.deepEqual(await more,{discarded:true});}
    assert.deepEqual(await anew,{updated:true});
    assert.deepEqual([here.operatorSessions.open.rows.map(r=>r.id),here.operatorSessions.open.next],[['7','6'],'6'],String(moreFirst));
    // And a next page that fails late, after the list was read anew, marks nothing.
    const late=loadOperatorSessions({state:here,api,getEpoch:()=>0,more:'open'}),again=loadOperatorSessions({state:here,api,getEpoch:()=>0});
    await settle();
    api.calls.slice(-2).forEach(lists([open(8)],[]));
    assert.deepEqual(await again,{updated:true});
    api.calls.at(-3).fail(new Error('down'));
    assert.deepEqual(await late,{discarded:true});
    assert.equal(here.operatorSessionsFailed,false);
  }
});

test('a list that changed since its first page is read anew, never patched beyond what there is',async()=>{
  // Fewer ended sessions are kept by now: the next page says a smaller total.
  const cases=[
    ['fewer kept',page(true,[over(5)],2,null)],
    ['more ended',page(true,[over(5)],4,null)],
    ['a row shown already',page(true,[over(8)],3,null)],
  ];
  for(const [what,next] of cases){
    let asked=0;
    const api={rpc:async(_method,params)=>{asked++;
      if(params.before)return next;
      return params.ended?(asked<=2?page(true,[over(9),over(8)],3,'place'):page(true,[over(9)],1,null)):page(false,[]);}};
    const here=state();
    await loadOperatorSessions({state:here,api,getEpoch:()=>0});
    assert.deepEqual(await loadOperatorSessions({state:here,api,getEpoch:()=>0,more:'ended'}),{updated:true},what);
    // Two calls of the first reading, the page, and two of the reading anew.
    assert.equal(asked,5,what);
    assert.deepEqual([here.operatorSessions.ended.rows.map(r=>r.id),here.operatorSessions.ended.total,here.operatorSessions.ended.next],[['9'],1,null],what);
  }
});

test('a next page whose word of the end disagrees with the rows shown reads the lists anew; a right end does not',async()=>{
  // Fifty-one are kept and fifty shown; one more session ended before "Show
  // more": the total is the same, the window moved, the place is past the end.
  const fifty=Array.from({length:50},(_,n)=>over(100-n));
  const moved=[over(101),...fifty];
  const cases=[
    ['an empty last page',page(true,[],51,null),true],
    ['a short last page',page(true,[over(40,'idle',A)],52,null),true],
    ['a next page with nothing left',page(true,[over(50)],51,'again'),true],
    ['the right end',page(true,[over(50)],51,null),false],
  ];
  for(const [what,next,anew] of cases){
    let asked=0,first=true;
    const api={rpc:async(_method,params)=>{asked++;
      if(params.before)return next;
      if(!params.ended)return page(false,[]);
      const said=first?page(true,fifty,what==='a short last page'?52:51,'place'):page(true,moved.slice(0,50),51,'place2');
      first=false;return said;}};
    const here=state();
    await loadOperatorSessions({state:here,api,getEpoch:()=>0});
    assert.deepEqual(await loadOperatorSessions({state:here,api,getEpoch:()=>0,more:'ended'}),{updated:true},what);
    const list=here.operatorSessions.ended;
    if(anew){
      // Read anew once, from the beginning: the full first page is shown and nothing is asked again.
      assert.equal(asked,5,what);
      assert.deepEqual([list.rows.length,list.rows[0].id,list.total,list.next],[50,'101',51,'place2'],what);
    }else{
      assert.equal(asked,3,what);
      assert.deepEqual([list.rows.length,list.rows.at(-1).id,list.total,list.next],[51,'50',51,null],what);
    }
    assert.equal(here.operatorSessionsFailed,false,what);
  }
});

test('of two next pages of one list the late failure of the second marks nothing',async()=>{
  const api=heldServer(),here=state();
  const start=loadOperatorSessions({state:here,api,getEpoch:()=>0});
  await settle();api.calls.forEach(lists([open(3),open(2)],[],'2',3));
  await start;
  const one=loadOperatorSessions({state:here,api,getEpoch:()=>0,more:'open'}),two=loadOperatorSessions({state:here,api,getEpoch:()=>0,more:'open'});
  await settle();
  assert.deepEqual(api.calls.slice(2).map(call=>call.params.before),['2','2']);
  api.calls[2].answer(page(false,[open(1)],3,null));
  assert.deepEqual(await one,{updated:true});
  const silent=console.error;let told=0;console.error=()=>{told++;};
  try{
    api.calls[3].fail(new Error('down'));
    assert.deepEqual(await two,{discarded:true});
  }finally{console.error=silent;}
  assert.deepEqual([here.operatorSessions.open.rows.map(r=>r.id),here.operatorSessionsFailed,told],[['3','2','1'],false,0]);
  // And its late answer changes nothing either.
  here.operatorSessions.open.next='1';
  const three=loadOperatorSessions({state:here,api,getEpoch:()=>0,more:'open'}),four=loadOperatorSessions({state:here,api,getEpoch:()=>0,more:'open'});
  await settle();
  api.calls.at(-2).fail(new Error('down'));
  console.error=()=>{};
  try{assert.deepEqual(await three,{failed:true});}finally{console.error=silent;}
  // The first failed and the list is as it was: the second, of the same list, still continues it.
  api.calls.at(-1).answer(page(false,[],3,null));
  assert.deepEqual(await four,{updated:true});
  assert.equal(here.operatorSessionsFailed,false);
});

test('a reading that fails is said on the tab with a way to read again',async()=>{
  const silent=console.error;console.error=()=>{};
  try{
    let down=true;
    const api={rpc:async(_method,params)=>{if(down)throw new Error('down');return params.ended?page(true,[over(9)]):page(false,[open(3)]);}};
    // The very first reading fails: no list, the fault and Try again — not "Loading".
    const here=state();
    assert.deepEqual(await loadOperatorSessions({state:here,api,getEpoch:()=>0}),{failed:true});
    let html=operatorSessionsView(here);
    assert.ok(html.includes('The sessions are unavailable')&&!html.includes('Loading the sessions'));
    assert.equal(html.match(/data-action="sessions-refresh"/g).length,1);
    assert.ok(html.includes('>Try again</button>'));
    // Read again, the operator answers: the lists, and no word of a fault.
    down=false;
    assert.deepEqual(await loadOperatorSessions({state:here,api,getEpoch:()=>0}),{updated:true});
    html=operatorSessionsView(here);
    assert.ok(html.includes('<h2>Open sessions</h2>')&&!html.includes('not read anew')&&!html.includes('unavailable'));
    assert.equal(here.operatorSessionsFailed,false);
    // A later reading fails: the lists stay, marked as not read anew, with the way to read again.
    down=true;
    assert.deepEqual(await loadOperatorSessions({state:here,api,getEpoch:()=>0}),{failed:true});
    html=operatorSessionsView(here);
    assert.ok(html.includes('The sessions were not read anew')&&html.includes('<h2>Open sessions</h2>')&&html.includes('<span class="count">1</span>'));
    assert.equal(html.match(/data-action="sessions-refresh"/g).length,1);
    // A next page that fails marks the same; a reading that succeeds takes the mark away.
    here.operatorSessions.open.next='3';here.operatorSessionsFailed=false;
    assert.deepEqual(await loadOperatorSessions({state:here,api,getEpoch:()=>0,more:'open'}),{failed:true});
    assert.equal(here.operatorSessionsFailed,true);
    down=false;
    assert.deepEqual(await loadOperatorSessions({state:here,api,getEpoch:()=>0}),{updated:true});
    assert.equal(here.operatorSessionsFailed,false);
    // The mark goes with the role.
    here.operatorSessionsFailed=true;clearOperatorRole(here);
    assert.deepEqual([here.operatorSessions,here.operatorSessionsFailed],[null,false]);
  }finally{console.error=silent;}
});

// The operator as the lists are now, in pages of two; `hold` keeps an answer back until it is let go.
function listsNow(now) {
  const calls=[],held=[];
  const answer=params=>{
    const all=params.ended?now.ended:now.open,from=params.before?Number(params.before):0,rows=all.slice(from,from+2);
    return page(params.ended,rows,all.length,from+2<all.length?String(from+2):null);
  };
  const api={hold:false,fail:null,rpc:(_method,params)=>{
    calls.push(params);
    if(api.fail?.(params))return Promise.reject(new Error('down'));
    if(!api.hold)return Promise.resolve(answer(params));
    return new Promise(resolve=>held.push(()=>resolve(answer(params))));
  }};
  return {api,calls,held,now};
}
const quietly=(here,api,then)=>loadOperatorSessions({state:here,api,getEpoch:()=>0,quiet:true,then});
const used=(row,by)=>({...row,last_used_at_ms:row.last_used_at_ms+by,expires_at_ms:row.expires_at_ms+by});

test('the page\'s own refresh reads a list anew to the depth it is opened, whole, never old rows beside new',async()=>{
  const l=listsNow({open:[open(1),open(2),open(3)],ended:[over(9)]});
  const here=state();
  assert.deepEqual(await loadOperatorSessions({state:here,api:l.api,getEpoch:()=>0}),{updated:true});
  assert.deepEqual(await loadOperatorSessions({state:here,api:l.api,getEpoch:()=>0,more:'open'}),{updated:true});
  assert.equal(here.operatorSessions.open.rows.length,3);
  // A session of the SECOND page was used, ids and count as they were: its row is read anew too.
  l.now.open=[open(1),open(2),used(open(3),7000)];
  assert.deepEqual(await quietly(here,l.api),{updated:true});
  assert.deepEqual(here.operatorSessions.open.rows,l.now.open);
  assert.equal(here.operatorSessions.open.next,null);
  // Every row of every page as the operator has it now.
  l.now.open=[used(open(1),1),used(open(2),2),used(open(3),9000)];
  assert.deepEqual(await quietly(here,l.api),{updated:true});
  assert.deepEqual(here.operatorSessions.open.rows,l.now.open);
  // As many sessions but other ones: the whole depth anew, as it is now.
  l.now.open=[open(5),open(1),open(2)];
  assert.deepEqual(await quietly(here,l.api),{updated:true});
  assert.deepEqual(here.operatorSessions.open.rows.map(row=>row.id),['5','1','2']);
  // Another number of sessions: from the first page.
  l.now.open=[open(6),open(5),open(1),open(2)];
  assert.deepEqual(await quietly(here,l.api),{updated:true});
  assert.deepEqual([here.operatorSessions.open.rows.length,here.operatorSessions.open.total,here.operatorSessions.open.next],[2,4,'2']);
  // A page after the first fails: nothing of what was read now is shown, the lists stay and are marked.
  const silent=console.error;console.error=()=>{};
  try{
    assert.deepEqual(await loadOperatorSessions({state:here,api:l.api,getEpoch:()=>0,more:'open'}),{updated:true});
    const before=here.operatorSessions;
    l.now.open=l.now.open.map(row=>used(row,3000));
    l.api.fail=params=>params.before&&!params.ended;
    assert.deepEqual(await quietly(here,l.api),{failed:true});
    assert.equal(here.operatorSessions,before);assert.equal(here.operatorSessionsFailed,true);
    // The operator answers again: the whole depth as it is now, the mark gone.
    l.api.fail=null;
    assert.deepEqual(await quietly(here,l.api),{updated:true});
    assert.deepEqual(here.operatorSessions.open.rows,l.now.open);assert.equal(here.operatorSessionsFailed,false);
  }finally{console.error=silent;}
  // A session ended while the pages were read: the count is the same (another came), the page
  // after the first is shorter than the count says and names no next. Not 3 of 4 with nothing
  // to open: the fresh first page with its own next.
  {
    const here=state({operatorSessions:{open:{rows:[],total:0,next:null},ended:{rows:[over(1),over(2),over(3),over(4)],total:4,next:null}}});
    const api={rpc:async(_method,params)=>params.ended?(params.before?page(true,[over(3)],4,null):page(true,[over(1),over(2)],4,'2')):page(false,[],0)};
    assert.deepEqual(await quietly(here,api),{updated:true});
    assert.deepEqual([here.operatorSessions.ended.rows.map(row=>row.id),here.operatorSessions.ended.total,here.operatorSessions.ended.next],[['1','2'],4,'2']);
    assert.equal(here.operatorSessionsFailed,false);
    // A page that names a next though all are shown is no better.
    const more={rpc:async(_method,params)=>params.ended?(params.before?page(true,[over(3),over(4)],4,'4'):page(true,[over(1),over(2)],4,'2')):page(false,[],0)};
    assert.deepEqual(await quietly(here,more),{updated:true});
    here.operatorSessions.ended={rows:[over(1),over(2),over(3),over(4)],total:4,next:null};
    assert.deepEqual(await quietly(here,more),{updated:true});
    assert.deepEqual([here.operatorSessions.ended.rows.length,here.operatorSessions.ended.next],[2,'2']);
    // The right end: every row, and no next.
    const right={rpc:async(_method,params)=>params.ended?(params.before?page(true,[over(3),over(4)],4,null):page(true,[over(1),over(2)],4,'2')):page(false,[],0)};
    here.operatorSessions.ended={rows:[over(1),over(2),over(3),over(4)],total:4,next:null};
    assert.deepEqual(await quietly(here,right),{updated:true});
    assert.deepEqual([here.operatorSessions.ended.rows.map(row=>row.id),here.operatorSessions.ended.next],[['1','2','3','4'],null]);
  }
  // Opened deeper than the refresh reads: shown from its first page, said by the count of the shown.
  const deep=state({operatorSessions:{open:{rows:Array.from({length:QUIET_PAGES*SESSIONS_PAGE+1},(_,n)=>open(n+1)),total:QUIET_PAGES*SESSIONS_PAGE+1,next:null},ended:{rows:[],total:0,next:null}}});
  const big=listsNow({open:deep.operatorSessions.open.rows,ended:[]});
  assert.deepEqual(await quietly(deep,big.api),{updated:true});
  assert.deepEqual([deep.operatorSessions.open.rows.length,deep.operatorSessions.open.next],[2,'2']);
  // It reads nothing on another tab.
  const count=l.calls.length;
  here.operatorTab='overview';
  assert.deepEqual(await quietly(here,l.api),{skipped:true});
  assert.equal(l.calls.length,count);
  // The page asks it with its own refresh, through the watch that knows whether events come.
  const app=readFileSync(new URL('../public/app.mjs',import.meta.url),'utf8');
  const panels=readFileSync(new URL('../public/operator-watch.mjs',import.meta.url),'utf8');
  assert.ok(panels.includes('state.busy?sessions.refreshed():sessions.asked(false)'));
  assert.ok(app.includes('const sessionsWatch=createSessionsWatch({state,api,getEpoch:adminEpoch,render,hidden:()=>document.hidden});'));
});

test('the lists are kept by what the operator says changed: at once on the open tab, marked on a closed one',async()=>{
  const l=listsNow({open:[open(1)],ended:[over(9)]});
  const here=state();
  const c=clocked();
  let drawn=0;
  const watch=watched(here,l.api,c,{render:()=>drawn++});
  await loadOperatorSessions({state:here,api:l.api,getEpoch:()=>0});
  const asked=()=>l.calls.length;
  // Without a link the page's refresh reads every time, as before there were events.
  let count=asked();
  await watch.refreshed();await c.move(15000);await watch.refreshed();
  assert.equal(asked()-count,4);
  // With one, a refresh reads nothing: what changed will be told.
  watch.link(true);count=asked();
  await watch.refreshed();
  assert.equal(asked(),count);
  // Told: read at once, quietly, and drawn.
  l.now.open=[open(1),open(2)];await c.move(SESSIONS_APART_MS);
  const drawnBefore=drawn;
  await watch.changed();
  assert.deepEqual([here.operatorSessions.open.rows.length,asked()-count,drawn>drawnBefore],[2,2,true]);
  // The insurance: not for two minutes, then once.
  count=asked();await c.move(SESSIONS_INSURANCE_MS-1);
  await watch.refreshed();
  assert.equal(asked(),count);
  await c.move(1);
  await watch.refreshed();
  assert.equal(asked()-count,2);
  count=asked();
  await watch.refreshed();
  assert.equal(asked(),count,'counted from the last reading');
  // The tab closed: only marked. Nothing is asked until the page refreshes with the tab open.
  here.operatorTab='overview';
  l.now.open=[open(1),open(2),open(3)];
  assert.equal(watch.changed(),undefined);
  await watch.refreshed();
  assert.equal(asked(),count);
  here.operatorTab='sessions';await c.move(SESSIONS_APART_MS);
  await watch.refreshed();
  assert.deepEqual([here.operatorSessions.open.total,asked()-count],[3,2]);
  count=asked();
  await watch.refreshed();
  assert.equal(asked(),count,'the mark is gone with the reading');
  // The link lost: the timer reads again.
  watch.link(false);await c.move(15000);
  await watch.refreshed();
  assert.equal(asked()-count,2);
  // Another session: nothing of the one before is owed.
  watch.link(true);
  count=asked();
  await watch.refreshed();
  assert.equal(asked(),count);
  watch.reset();watch.link(true);
  await watch.refreshed();
  assert.equal(asked()-count,2,'not read yet under this session');
});

test('a reading the administrator asked for and a change told meanwhile never show the older answer last',async()=>{
  const settle=async()=>{ for(let i=0;i<5;i++)await new Promise(resolve=>setImmediate(resolve)); };
  // Answers let go by hand, each with what the lists are at that moment.
  for(const order of ['the reading asked for answers first','held to the last']){
    const l=listsNow({open:[open(1)],ended:[over(9)]});
    const here=state(),c=clocked();
    const watch=watched(here,l.api,c);
    watch.link(true);
    // The tab is opened: both lists are asked. Their answers are on the way…
    l.api.hold=true;
    const opened=watch.opened();
    await settle();
    assert.equal(l.calls.length,2);
    // …when a session changes and the watch is told.
    const stale=l.held.splice(0);
    l.now.open=[open(2)];
    const told=watch.changed();
    await settle();
    assert.equal(l.calls.length,2,'no second reading beside the one on its way');
    // The answers of the reading asked for are of before the change, whenever they come.
    l.api.hold=false;
    if(order==='held to the last')await settle();
    l.now.open=[open(1)];for(const answer of stale)answer();l.now.open=[open(2)];
    await opened;await told;await settle();
    // One more reading after it, at its distance, and what is shown is what is so now.
    assert.equal(l.calls.length,2,order);
    await c.move(SESSIONS_APART_MS);
    assert.equal(l.calls.length,4,order);
    assert.deepEqual(here.operatorSessions.open.rows.map(row=>row.id),['2'],order);
    // Nothing is owed: a refresh under a live link asks nothing.
    await watch.refreshed();
    assert.equal(l.calls.length,4,order);
  }
  // Try again while a quiet reading is on its way: one more reading, whole, after it.
  {
    const l=listsNow({open:[open(1),open(2),open(3)],ended:[over(9)]});
    const here=state(),c=clocked();
    const watch=watched(here,l.api,c);
    await watch.opened();
    await loadOperatorSessions({state:here,api:l.api,getEpoch:()=>0,more:'open'});
    assert.equal(here.operatorSessions.open.rows.length,3);
    l.api.hold=true;await c.move(SESSIONS_APART_MS);
    const quiet=watch.changed();
    await settle();
    const again=watch.opened();
    l.api.hold=false;
    for(const answer of l.held.splice(0))answer();
    await quiet;await again;await settle();
    assert.equal(here.operatorSessions.open.rows.length,2,'shown from its first page, as asked');
  }
  // A reading asked for that fails late, with a change told meanwhile: read once more, and shown.
  {
    const l=listsNow({open:[open(1)],ended:[over(9)]});
    const here=state(),c=clocked();
    const watch=watched(here,l.api,c);
    watch.link(true);
    let fail;
    const rpc=l.api.rpc;
    l.api.rpc=(method,params)=>l.calls.length<2?(l.calls.push(params),new Promise((_resolve,reject)=>{ fail=()=>reject(new Error('down')); })):rpc(method,params);
    const opened=watch.opened();
    await settle();
    l.now.open=[open(2)];
    watch.changed();
    const said=console.error;console.error=()=>{};
    try{fail();await opened;await settle();await c.move(SESSIONS_APART_MS);}finally{console.error=said;}
    assert.deepEqual([here.operatorSessions?.open.rows.map(row=>row.id),here.operatorSessionsFailed,l.calls.length],[['2'],false,4]);
  }
});

test('the readings of one session are its own: another session does not wait for them, nor is shown them',async()=>{
  const settle=async()=>{ for(let i=0;i<5;i++)await new Promise(resolve=>setImmediate(resolve)); };
  const l=listsNow({open:[open(1)],ended:[over(9)]});
  const here=state();
  let epoch=0;
  const watch=createSessionsWatch({state:here,api:l.api,getEpoch:()=>epoch,now:()=>5});
  watch.link(true);
  // A reading of the first session is on its way when the page goes over to another.
  l.api.hold=true;
  const old=watch.opened();
  await settle();
  const late=l.held.splice(0);
  epoch=1;here.operatorSessions=null;watch.reset();watch.link(true);
  // The new session is told of a change: read at once, not after the other's answer.
  l.api.hold=false;
  l.now.open=[open(7)];
  await watch.changed();
  assert.deepEqual([l.calls.length,here.operatorSessions.open.rows.map(row=>row.id)],[4,['7']]);
  // The other's answer, late: shown to nobody, and nothing more is read for it.
  l.now.open=[open(1)];for(const answer of late)answer();l.now.open=[open(7)];
  await old;await settle();
  assert.deepEqual([l.calls.length,here.operatorSessions.open.rows.map(row=>row.id)],[4,['7']]);
  await watch.refreshed();
  assert.equal(l.calls.length,4);
});

test('while the page is busy a change is held, and read once when the page is free',async()=>{
  const l=listsNow({open:[open(1)],ended:[over(9)]});
  const here=state(),c=clocked();
  const watch=watched(here,l.api,c);
  watch.link(true);
  await watch.opened();
  let count=l.calls.length;
  here.busy='Confirm the operation in the TronLink window…';
  l.now.open=[open(1),open(2)];
  for(let n=0;n<3;n++)assert.equal(watch.changed(),undefined);
  assert.equal(watch.free(),undefined,'still busy');
  assert.equal(l.calls.length,count,'nothing is read under the visitor\'s hands');
  here.busy=null;await c.move(SESSIONS_APART_MS);
  await watch.free();
  assert.deepEqual([l.calls.length-count,here.operatorSessions.open.rows.length],[2,2],'one reading for all of it');
  count=l.calls.length;
  assert.equal(watch.free(),undefined);
  await watch.refreshed();
  assert.equal(l.calls.length,count,'and nothing is owed after it');
  // Held, and the tab closed before the page was free: marked, read when it is shown again.
  here.busy='…';l.now.open=[open(1),open(2),open(3)];
  watch.changed();
  here.operatorTab='overview';here.busy=null;
  assert.equal(watch.free(),undefined);
  assert.equal(l.calls.length,count);
  here.operatorTab='sessions';await c.move(SESSIONS_APART_MS);
  await watch.refreshed();
  assert.deepEqual([l.calls.length-count,here.operatorSessions.open.total],[2,3]);
});

test('many changes while the lists are read are one more reading; a reading that failed or gave way is owed',async()=>{
  const settle=()=>new Promise(resolve=>setImmediate(resolve));
  const l=listsNow({open:[open(1)],ended:[over(9)]});
  const here=state(),c=clocked();
  const watch=watched(here,l.api,c);
  await loadOperatorSessions({state:here,api:l.api,getEpoch:()=>0});
  watch.link(true);
  // A reading on its way, and five changes meanwhile.
  l.api.hold=true;
  let count=l.calls.length;
  const first=watch.changed();
  for(let n=0;n<5;n++)watch.changed();
  assert.equal(l.calls.length-count,2,'one reading, not six');
  l.now.open=[open(1),open(2)];
  l.api.hold=false;
  for(const answer of l.held.splice(0))answer();
  await first;
  assert.equal(l.calls.length-count,2,'not in a row');
  await c.move(SESSIONS_APART_MS);
  assert.equal(l.calls.length-count,4,'and one more after it, for all of them');
  assert.equal(here.operatorSessions.open.rows.length,2);
  // A reading that fails: what was shown stays, marked; the next refresh reads again, link or no.
  await c.move(SESSIONS_APART_MS);l.api.fail=()=>true;count=l.calls.length;
  const said=console.error;console.error=()=>{};
  try{await watch.changed();}finally{console.error=said;}
  assert.equal(here.operatorSessionsFailed,true);
  l.api.fail=null;await c.move(SESSIONS_APART_MS);
  await watch.refreshed();
  assert.deepEqual([here.operatorSessionsFailed,l.calls.length-count],[false,4]);
  count=l.calls.length;
  await watch.refreshed();
  assert.equal(l.calls.length,count);
  // A change told while Show more is being asked gives way to it, and is not lost.
  const deep=listsNow({open:[open(1),open(2),open(3)],ended:[over(9)]});
  const there=state();
  const second=watched(there,deep.api,c);
  await loadOperatorSessions({state:there,api:deep.api,getEpoch:()=>0});
  second.link(true);
  deep.api.hold=true;
  const click=loadOperatorSessions({state:there,api:deep.api,getEpoch:()=>0,more:'open'});
  await second.changed();
  deep.now.open=[used(open(1),5000),open(2),open(3)];
  deep.api.hold=false;
  for(const answer of deep.held.splice(0))answer();
  await click;await settle();await settle();
  assert.deepEqual(there.operatorSessions.open.rows,deep.now.open,'read after the click, to the depth now open');
});

test('what the administrator asks goes before the page\'s own refresh, in either order of the answers',async()=>{
  const settle=()=>new Promise(resolve=>setImmediate(resolve));
  // ---- The refresh is on its way, then Show more; the refresh answers first ----
  {
    const l=listsNow({open:[open(1),open(2),open(3)],ended:[over(9)]});
    const here=state();
    await loadOperatorSessions({state:here,api:l.api,getEpoch:()=>0});
    l.api.hold=true;
    const quiet=quietly(here,l.api);
    let later=0;
    const click=loadOperatorSessions({state:here,api:l.api,getEpoch:()=>0,more:'open',then:()=>later++});
    assert.equal(l.held.length,3);
    // The refresh's two answers come before the click's.
    l.held[0]();l.held[1]();
    assert.deepEqual(await quiet,{discarded:true});
    assert.equal(here.operatorSessions.open.rows.length,2);
    l.api.hold=false;l.held[2]();
    assert.deepEqual(await click,{updated:true});
    // The click was not lost; the refresh that gave way is made after it, to the depth now open.
    await settle();await settle();
    assert.equal(here.operatorSessions.open.rows.length,3);assert.equal(later,1);
    assert.equal(here.operatorSessionsOwed,false);
  }
  // ---- The same, the click answers first ----
  {
    const l=listsNow({open:[open(1),open(2),open(3)],ended:[over(9)]});
    const here=state();
    await loadOperatorSessions({state:here,api:l.api,getEpoch:()=>0});
    l.api.hold=true;
    const quiet=quietly(here,l.api);
    const click=loadOperatorSessions({state:here,api:l.api,getEpoch:()=>0,more:'open'});
    l.api.hold=false;
    l.held[2]();
    assert.deepEqual(await click,{updated:true});
    assert.equal(here.operatorSessions.open.rows.length,3);
    // The late answer of the refresh, of the list as it was before the click, does not undo it:
    // the refresh is made once more, to the depth now open.
    l.now.open=[open(1),open(2),used(open(3),4000)];
    l.held[0]();l.held[1]();
    assert.deepEqual(await quiet,{updated:true});
    assert.deepEqual(here.operatorSessions.open.rows,l.now.open);
  }
  // ---- Show more is on its way, then the refresh: it does not start, and is made after ----
  {
    const l=listsNow({open:[open(1),open(2),open(3)],ended:[over(9)]});
    const here=state();
    await loadOperatorSessions({state:here,api:l.api,getEpoch:()=>0});
    l.api.hold=true;
    let later=0;
    const click=loadOperatorSessions({state:here,api:l.api,getEpoch:()=>0,more:'open',then:()=>later++});
    const asked=l.calls.length;
    assert.deepEqual(await quietly(here,l.api),{skipped:true});
    assert.equal(l.calls.length,asked);assert.equal(here.operatorSessionsOwed,true);
    l.now.open=[used(open(1),5000),open(2),open(3)];
    l.api.hold=false;l.held[0]();
    assert.deepEqual(await click,{updated:true});
    await settle();await settle();
    assert.deepEqual(here.operatorSessions.open.rows,l.now.open);assert.equal(later,1);
  }
  // The page hands its drawing to the click, for the refresh made after it.
  const app=readFileSync(new URL('../public/app.mjs',import.meta.url),'utf8');
  assert.ok(app.includes("more:target.dataset.list==='ended'?'ended':'open',then:render}).then(render);"));
});

test('the page reads the sessions where its tab is opened, with its refresh, and by Try again and Show more',()=>{
  const app=readFileSync(new URL('../public/app.mjs',import.meta.url),'utf8');
  // Opening the tab and Try again read through the watch, which lets one reading anew be on its way at a time.
  assert.ok(app.includes("return panels.opened().then(render);"));
  assert.ok(app.includes("if (action==='sessions-refresh') return sessionsWatch.opened().then(render);"));
  // And every end of the page's being busy lets go what was held meanwhile.
  assert.ok(app.includes('if (!state.busy) parts.free();'));
  assert.ok(app.includes("if (action==='sessions-more') return loadOperatorSessions({state,api,getEpoch:adminEpoch,more:target.dataset.list==='ended'?'ended':'open',then:render}).then(render);"));
});

test('continuous changes: a reading each distance and one after the last; the first after a pause, and what is asked for, at once',async()=>{
  const l=listsNow({open:[open(0)],ended:[over(9)]}),here=state(),c=clocked(),watch=watched(here,l.api,c);
  const readings=()=>l.calls.length/2;
  watch.link(true);await watch.opened();await c.move(60000);
  let before=readings();
  await watch.changed();
  assert.equal(readings()-before,1,'after a pause: at once');
  // Thirty changes in fifteen seconds.
  before=readings();
  for(let n=1;n<=30;n++){l.now.open=[open(n)];watch.changed();await c.move(500);}
  assert.equal(readings()-before,5);
  await c.move(SESSIONS_APART_MS);
  assert.deepEqual([here.operatorSessions.open.rows[0].id,readings()-before<=6],['30',true],'the last is shown');
  before=readings();await c.move(60000);
  assert.deepEqual([readings()-before,c.waiting()],[0,0],'nothing is owed');
  // Asked for within the distance: at once, and it reads what waited for its time too.
  watch.changed();await c.move(1000);
  l.now.open=[open(31)];watch.changed();
  before=readings();
  await watch.opened();
  assert.deepEqual([readings()-before,here.operatorSessions.open.rows[0].id,c.waiting()],[1,'31',0]);
  await c.move(60000);
  assert.equal(readings()-before,1);
});

test('a change told while the lists are read is read after its distance, or at once where the page asks meanwhile, to the depth opened',async()=>{
  for(const asked of [false,true]){
    const l=listsNow({open:[open(1),open(2),open(3)],ended:[over(9)]}),here=state(),c=clocked(),watch=watched(here,l.api,c);
    watch.link(true);await watch.opened();
    await loadOperatorSessions({state:here,api:l.api,getEpoch:()=>0,more:'open'});
    await c.move(SESSIONS_APART_MS);
    l.api.hold=true;
    const reading=watch.changed();await settle();
    const stale=l.held.splice(0),count=l.calls.length;
    for(const answer of stale)answer();
    l.now.open=[open(1),open(2),used(open(3),5000)];watch.changed();
    const again=asked?watch.asked(false):null;
    l.api.hold=false;await c.move(0);
    for(const answer of l.held.splice(0))answer();
    await reading;await again;await c.move(0);
    if(!asked){assert.ok(l.calls.length-count<=1,'no reading in a row');await c.move(SESSIONS_APART_MS);}
    assert.deepEqual(here.operatorSessions.open.rows,l.now.open,String(asked));
    const over_=l.calls.length;await c.move(60000);
    assert.equal(l.calls.length,over_,'once');
  }
});

test('a page nobody sees reads no sessions, not even what waited for its time; seen again it reads them once',async()=>{
  const l=listsNow({open:[open(1)],ended:[over(9)]}),here=state(),c=clocked();
  let hidden=false;
  const watch=watched(here,l.api,c,{hidden:()=>hidden});
  watch.link(true);await watch.opened();
  watch.changed();
  assert.equal(c.waiting(),1);
  let count=l.calls.length;
  hidden=true;await c.move(SESSIONS_APART_MS);
  l.now.open=[open(1),open(2)];
  for(let n=0;n<5;n++){watch.changed();await c.move(4000);}
  assert.deepEqual([l.calls.length-count,watch.owes()],[0,true]);
  hidden=false;
  await watch.refreshed();
  assert.deepEqual([l.calls.length-count,here.operatorSessions.open.rows.length],[2,2]);
  await c.move(60000);
  assert.equal(l.calls.length-count,2);
});

test('what waited for its time is not read once the role or the session is another',async()=>{
  // The role taken away while a change waits: nothing is asked; given back, the change is read.
  const l=listsNow({open:[open(1)],ended:[over(9)]}),here=state(),c=clocked();
  let epoch=0;
  const watch=createSessionsWatch({state:here,api:l.api,getEpoch:()=>epoch,now:c.now,later:c.later});
  watch.link(true);await watch.opened();
  watch.changed();
  let count=l.calls.length;
  clearOperatorRole(here);await c.move(SESSIONS_APART_MS);
  assert.deepEqual([l.calls.length-count,here.operatorSessions],[0,null]);
  acceptOperatorRole(here,{owner:OWNER,is_admin:true});here.operator=dashboard();here.operatorTab='sessions';
  await watch.refreshed();
  assert.deepEqual([l.calls.length-count,here.operatorSessions.open.rows.length],[2,1]);
  // Another session while a change waits: the wait is over with the session, and the new one's
  // first change is read at once.
  watch.changed();
  assert.equal(c.waiting(),1);
  epoch=1;here.operatorSessions=null;watch.reset();watch.link(true);count=l.calls.length;
  assert.equal(c.waiting(),0);
  await c.move(1000);
  assert.equal(l.calls.length,count);
  await watch.changed();
  assert.equal(l.calls.length-count,2);
  // A refusal while the lists are read: the role goes, and nothing is asked again.
  await c.move(SESSIONS_APART_MS);
  const rpc=l.api.rpc;let refused=0;
  l.api.rpc=async()=>{refused++;throw Object.assign(new Error('no'),{status:403});};
  await watch.changed();
  watch.changed();await c.move(60000);await watch.refreshed();
  assert.deepEqual([here.isAdmin,refused],[false,2]);
  l.api.rpc=rpc;
});

test('on the page itself: the section left and opened again, and the page seen again, read the sessions at once; a hidden one does not',async t=>{
  const p=await openPage({hash:'#/operator',admin:true,answers:{get_operator_dashboard:()=>({...dashboard(),owner:PAGE_OWNER,network_id:NET,pool:POOL}),
    get_operator_sessions:call=>page(call.params.ended,call.params.ended?[]:[open(1)])}});
  t.after(()=>p.close());
  const since=()=>{const from=p.requests.length;return ()=>p.requests.slice(from).filter(call=>call.method==='get_operator_sessions').length;};
  await p.link();
  let asked=since();
  await p.click('operator-tab',{tab:'sessions'});
  assert.equal(asked(),2);
  // Within the distance after that reading.
  asked=since();await p.go('#/energy');assert.equal(asked(),0);
  await p.go('#/operator');assert.equal(asked(),2,'opened again');
  await p.seen(false);
  asked=since();
  await p.told('sessions');await p.told('sessions');await p.turn();
  assert.equal(asked(),0,'nobody sees it');
  await p.seen(true);
  assert.equal(asked(),2);
  // Seen again while something of the visitor's is on its way: held, and read when that has ended.
  p.move(5000);
  p.answers.logout=()=>{throw new Error('not now');};p.hold.add('logout');
  await p.click('disconnect');
  await p.seen(false);await p.told('sessions');
  asked=since();
  await p.seen(true);
  assert.equal(asked(),0,'not under the visitor\'s hands');
  await p.release('logout');
  assert.equal(asked(),2);
});
