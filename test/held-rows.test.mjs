// The lists of operations read by one who holds rows of them (held-rows.mjs): what is asked,
// how a page is put together, and what an answer that does not fit, or comes late, does.
import test from 'node:test';
import assert from 'node:assert/strict';
import {heldLists,HELD_PAGES} from '../public/held-rows.mjs';
import {sharedReads} from '../public/api.mjs';
import {initOperations,createOperationActions,operationsCard} from '../public/operations.mjs';
import {createNoteActions} from '../public/notifications.mjs';
import {acceptOperatorRole,clearOperatorRole} from '../public/operator.mjs';
import {openPage,settle,OWNER} from './page-fixture.mjs';
import {given,tagOf,Places} from './held-fixture.mjs';
import {createEvents} from '../public/events.mjs';

const PENDING={scope:'mine',limit:100,statuses:['pending']},ENDED={scope:'mine',limit:50,statuses:['failed','success','cancelled'],sort:'ended'};
const op=(id,status='pending',at=1000,more={})=>({id,type:'mint',owner:OWNER,status,started_at_ms:at,summary:{shares:'1000000000000000000'},steps:[{key:'wait',state:'solid',at_ms:at}],actions:[],history:[{status:'done',text:'begun'}],...more});
const quietly=async work=>{ const said=console.error;console.error=()=>{};try { return await work(); } finally { console.error=said; } };
/// A page's lists before an operator of `f.ops`; an answer may be held, and spoiled on its way.
function lists(ops=[]) {
  const f={ops,places:new Places(),sent:[],epoch:0,spoil:null,held:[],hold:false,drawn:0};
  f.whole=q=>q.id!==undefined?{schema:1,scope:q.scope,operation:f.ops.find(row=>row.id===q.id)??null}
    :(rows=>({schema:1,scope:q.scope,source:{missing:[]},total:rows.length,limit:q.limit,next:null,status_counts:{all:f.ops.length},rows}))(f.ops.filter(row=>!q.statuses||q.statuses.includes(row.status)));
  f.api={rpc:async(method,params)=>{
    f.sent.push(params);
    const answer=structuredClone(given(f.whole(params),params,f.places)),spoiled=f.spoil?f.spoil(answer,params):answer;
    if (f.hold) await new Promise((go,lose)=>f.held.push({go,lose,params}));
    if (spoiled instanceof Error) throw spoiled;
    return spoiled;
  }};
  f.state={owner:OWNER,isAdmin:false,route:'account',operatorTab:'users',config:{network_id:'n'}};initOperations(f.state);
  f.lists=heldLists({state:f.state,api:f.api,getEpoch:()=>f.epoch});
  f.actions=createOperationActions({state:f.state,api:f.lists,getEpoch:()=>f.epoch,render:()=>{ f.drawn++; }});
  f.bell=createNoteActions({state:f.state,api:f.lists,storage:null,getEpoch:()=>f.epoch,render:()=>{}});
  /// One refresh of the Activity with the bell: what each took, and what was asked.
  f.refresh=async()=>{ f.sent.length=0;const reads=sharedReads(f.lists,()=>true),[tables,bell]=await Promise.all([f.actions.refreshVisible(reads),f.bell.load(reads)]);
    return [...tables.map(one=>one.value),bell]; };
  f.ask=q=>f.lists.rpc('get_operation_list',q);
  f.plain=page=>({...page,rows:page.rows.map(({tag,started_key,ended_key,...row})=>row)});
  f.expected=q=>{ const {status_counts,...page}=given(f.whole(q),q);return page; };
  return f;
}
const haves=f=>f.sent.filter(q=>q.id===undefined).map(q=>q.have.length);
const tags=rows=>rows.map(tagOf);

test('the first reading names nothing, the next what was given; put together it is the whole page with all beside the rows',async()=>{
  const f=lists([op('a'),op('b'),op('c','success')]);
  const first=await f.ask(PENDING);
  assert.deepEqual(f.sent,[{...PENDING,have:[],at:true}]);
  assert.deepEqual(f.plain(first),f.expected(PENDING));
  assert.deepEqual(first.rows.map(row=>row.tag),tags(f.ops.slice(0,2)),'each row with the tag of its version');
  const again=await f.ask(PENDING);
  assert.deepEqual(f.sent[1],{...PENDING,have:tags(f.ops.slice(0,2)),at:true});
  assert.deepEqual(again,first);
  // One changed, one gone, one new, in another order: and the count and the statuses are of now.
  f.ops=[op('d'),op('b','pending',1000,{summary:{shares:'5'}}),op('c','success')];
  const now=await f.ask(PENDING);
  assert.deepEqual(f.plain(now),f.expected(PENDING));
  await f.ask(PENDING);
  assert.deepEqual(f.sent[3].have,tags(f.ops.slice(0,2)),'what was given last, and nothing of before');
  // Asked otherwise it is another page, which holds its own; the names of a request in another order are the same.
  await f.ask({...PENDING,types:['mint']});await f.ask({...PENDING,after:{key:1,id:'a'}});await f.ask({statuses:['pending'],limit:100,scope:'mine'});
  assert.deepEqual(f.sent.slice(4).map(q=>q.have.length),[0,0,2]);
  // One operation by its name, and every other call, go as they are.
  const others=[['get_operation_list',{scope:'mine',id:'d',tag:true}],['get_book',{limit:20}]];
  f.api.rpc=async(...call)=>call;
  for (const call of others) assert.deepEqual(await f.lists.rpc(...call),call);
});
test('the history alone another: the row is given again under another tag; back as it was, it is held no more and given once',async()=>{
  const f=lists([op('a')]),was=await f.ask(PENDING);
  f.ops=[op('a','pending',1000,{history:[{status:'done',text:'begun'},{status:'solid',text:'seen'}]})];
  const now=await f.ask(PENDING);
  assert.deepEqual(f.plain(now),f.plain(was));assert.notEqual(now.rows[0].tag,was.rows[0].tag);
  f.ops=[op('a')];
  assert.deepEqual(await f.ask(PENDING),was);
});
test('no more pages are held than so many: the one not read for longest goes',async()=>{
  const f=lists([op('a')]),page=i=>({...PENDING,limit:i+1});
  for (let i=0;i<HELD_PAGES;i++) await f.ask(page(i));
  await f.ask(page(0));await f.ask({...PENDING,limit:99});
  assert.equal(f.state.ops.held.get('mine').ranges.size,HELD_PAGES);
  f.sent.length=0;await f.ask(page(0));await f.ask(page(1));
  assert.deepEqual(haves(f),[1,0]);
});

test('the bell and the Activity ask once for each half, whatever was read before by either',async()=>{
  for (const before of ['nothing','the bell','the tables','a half']) {
    const f=lists([op('a'),op('c','failed')]);
    if (before==='the bell') await f.bell.load();
    if (before==='the tables') await f.actions.refreshVisible();
    if (before==='a half') await f.ask(ENDED);
    assert.deepEqual(await f.refresh(),[true,true,true],before);
    assert.deepEqual(f.sent.map(q=>q.sort||'started').sort(),['ended','started'],before+': two requests');
    assert.deepEqual(haves(f),before==='nothing'?[0,0]:before==='a half'?[0,1]:[1,1],before);
    await f.refresh();assert.deepEqual(haves(f),[1,1]);
  }
});
test('a page that does not fit what was asked is asked once more whole, for all who wait for it; nothing of it is taken',async()=>{
  const other=tagOf(op('z')),bad={
    'a tag not held':page=>[other,...page.rows.slice(1)],
    'a tag held twice':page=>[page.rows[0],page.rows[0]],
    'a tag and the same whole':page=>[page.rows[0],{...given(op1(),{}).rows[0],tag:page.rows[0]}],
    'one tag of two operations':page=>[page.rows[0],{...op('b'),tag:page.rows[0]}],
    'one operation in two versions':page=>[page.rows[0],{...op('a','pending',2000),tag:other}],
    'a row with no tag':page=>[page.rows[0],op('b')],
    'a tag of no form':page=>[page.rows[0],{...op('b'),tag:'X'.repeat(32)}],
    'a row that is none':page=>[null,page.rows[1]],
    'another operation under a tag held':page=>[{...op('new'),tag:page.rows[0]}],
    'the operation held given again':page=>[{...given({rows:[op('a')]},{}).rows[0],tag:page.rows[0]},page.rows[1]],
    'its content another under the tag held':page=>[{...op('a','pending',5000,{summary:{shares:'7'}}),tag:page.rows[0]},page.rows[1]],
    'a number for a row':page=>[page.rows[0],7],
  };
  const op1=()=>({rows:[op('a')]});
  for (const [what,rows] of Object.entries(bad)) {
    const f=lists([op('a'),op('b'),op('c','failed')]);
    await f.refresh();const events=f.state.notes,shown=f.state.ops.lists.get('history').data;
    f.ops=[op('a'),op('b'),op('c','failed')];
    f.spoil=(answer,q)=>q.sort||!q.have.length?answer:{...answer,rows:rows(answer)};
    assert.deepEqual(await f.refresh(),[true,true,true],what);
    assert.deepEqual(f.sent.map(q=>[q.sort||'started',q.have.length]),[['started',2],['ended',1],['started',0]],what+': one more, and one for both');
    assert.deepEqual(f.state.ops.lists.get('history').data,shown,what);
    assert.deepEqual(f.state.notes.events,events.events);
    // The whole one spoiled too: no third, and what was shown stays, of the table and of the bell.
    const held=f.state.ops.lists.get('history').data,notes=f.state.notes;
    f.ops.push(op('new'));
    f.spoil=(answer,q)=>q.sort?answer:{...answer,rows:what==='a tag not held'||what.startsWith('a tag held')||['a tag and the same whole','one tag of two operations'].includes(what)||what.endsWith('tag held')||what.endsWith('given again')?[other]:rows({rows:[given({rows:[op('a')]},{have:[]}).rows[0],op('b')]})};
    assert.deepEqual(await quietly(f.refresh),[false,true,false],what);
    assert.equal(f.sent.filter(q=>!q.sort).length,2,what);
    assert.ok(f.state.ops.lists.get('history').data===held&&f.state.notes===notes,what+': the very ones of before');
    // The next reading is whole, and taken.
    f.spoil=null;assert.deepEqual(await f.refresh(),[true,true,true]);
    assert.deepEqual(haves(f),[0,1],what);
    assert.equal(f.state.ops.lists.get('history').data.rows.length,3);
  }
});
test('the page is checked after its rows are put back; a wrong one is no answer and is not held',async()=>{
  for (const [what,spoil] of Object.entries({'another scope':page=>({...page,scope:'users'}),'no list':page=>({...page,rows:'none'}),'a wrong next':page=>({...page,next:{}}),'nothing':()=>null,'a row of another status':page=>({...page,rows:[given({rows:[op('a','failed')]},{have:[]}).rows[0]]})})) {
    const f=lists([op('a')]);
    await f.refresh();const [table,bell]=[f.state.ops.lists.get('history').data,f.state.notes];
    f.spoil=(answer,q)=>q.sort?answer:spoil(answer);
    assert.deepEqual(await quietly(f.refresh),[false,true,false],what);
    assert.equal(f.sent.length,2,what+': it is no matter of what is held, and is not asked again');
    assert.ok(f.state.ops.lists.get('history').data===table&&f.state.notes===bell,what);
    f.spoil=null;assert.deepEqual(await f.refresh(),[true,true,true]);assert.deepEqual(haves(f),[0,0]);
  }
  // A call that failed holds nothing either.
  const f=lists([op('a')]);await f.ask(PENDING);
  f.spoil=()=>new Error('lost');await assert.rejects(f.ask(PENDING),/lost/);
  f.spoil=null;await f.ask(PENDING);assert.deepEqual(haves(f),[0,1,0]);
});
test('an answer is put together by what its own request named, though the page was read again meanwhile',async()=>{
  const f=lists([op('a'),op('b')]);await f.ask(PENDING);
  f.hold=true;const late=f.ask(PENDING);await settle();
  f.ops=[op('d')];const fresh=f.ask(PENDING);await settle();
  const [first,second]=f.held.splice(0);f.hold=false;
  second.go();assert.deepEqual((await fresh).rows.map(row=>row.id),['d']);
  first.go();assert.deepEqual((await late).rows.map(row=>row.id),['d'],'of before what is held: that stands');
  assert.equal(f.sent.length,3,'and nothing is asked again');
  assert.deepEqual((await f.ask(PENDING)).rows.map(row=>row.id),['d']);
});

test('another owner, session or term of the role: what is held goes, and a late answer leaves nothing and asks nothing',async()=>{
  const USERS={...PENDING,scope:'users'};
  const turns={
    'another owner':f=>{ f.state.owner='41'+'bb'.repeat(20);f.epoch++;initOperations(f.state); },
    'the same owner signed in anew':f=>{ f.epoch++; },
    'the lists begun anew':f=>{ initOperations(f.state); },
    'the role lost':f=>clearOperatorRole(f.state),
    'the role given again':f=>{ clearOperatorRole(f.state);acceptOperatorRole(f.state,{owner:OWNER,is_admin:true}); },
  };
  for (const [what,turn] of Object.entries(turns)) for (const faulty of [false,true]) {
    const f=lists([op('a')]),role=what.startsWith('the role'),q=role?USERS:PENDING;
    acceptOperatorRole(f.state,{owner:OWNER,is_admin:true});
    await f.ask(q);await f.ask(role?PENDING:USERS);
    if (faulty) f.spoil=answer=>({...answer,rows:[tagOf(op('z'))]});
    f.hold=true;const late=f.ask(q);await settle();
    turn(f);
    f.hold=false;const sent=f.sent.length;
    f.held[0].go();await assert.rejects(late,undefined,what);
    assert.equal(f.sent.length,sent,what+': nothing is asked for a visit that is over');
    assert.ok(!role||!f.state.ops.held.has('users'),what);
    f.spoil=null;f.sent.length=0;
    if (what==='the role lost') { assert.deepEqual([...f.state.ops.held.keys()],['mine'],'the owner\'s own stays'); continue; }
    await f.ask(q);assert.deepEqual(haves(f),[0],what+': read whole');
    if (role) { await f.ask(PENDING);assert.deepEqual(haves(f),[0,1],'the owner\'s own is held on'); }
  }
});

// ---- The open history ----

const slot=f=>f.state.ops.expanded.get('history|a');
const details=f=>f.sent.filter(q=>q.id!==undefined);
async function opened(ops=[op('a'),op('b')]) { const f=lists(ops);await f.actions.load('history');await f.actions.toggle('history','a');f.sent.length=0;return f; }
const V=(n,more={})=>op('a','pending',1000,{history:Array.from({length:n},(_,i)=>({step:'wait',status:'done',text:'line '+i,at_ms:1000+i,txid:null,block:null})),...more});

test('an open history is asked with its tag, and again only when the row of the list is of another version',async()=>{
  const f=lists([V(1),op('b')]);await f.actions.load('history');await f.actions.toggle('history','a');
  assert.deepEqual(details(f),[{scope:'mine',id:'a',tag:true}]);
  assert.equal(slot(f).data.history.length,1);
  f.sent.length=0;
  for (let n=0;n<3;n++) await f.actions.load('history');
  f.ops=[V(1),op('b','pending',2000)];await f.actions.load('history');
  assert.equal(details(f).length,0,'another row is no matter of it');
  // The history alone is another: read once, and shown.
  f.ops=[V(2),op('b')];await f.actions.load('history');await f.actions.load('history');
  assert.equal(details(f).length,1);assert.equal(slot(f).data.history.length,2);
});
test('the list told one version and the history came of the next; the list back at the first, it is read again',async()=>{
  const f=await opened([V(1)]);
  // The row is another, so the history is read; it comes of a version later still, B.
  f.ops=[V(2)];const real=f.whole;
  f.whole=q=>q.id===undefined?real(q):{schema:1,scope:'mine',operation:V(3)};
  await f.actions.load('history');
  assert.deepEqual([slot(f).data.history.length,details(f).length],[3,1]);
  // The block of B taken off: the list tells what it told before, all of it held.
  f.whole=real;
  await f.actions.load('history');
  assert.equal(f.sent.at(-2).have.length,1);
  assert.deepEqual([slot(f).data.history.length,details(f).length],[2,2],'not taken for read by the list\'s own tag');
  await f.actions.load('history');assert.equal(details(f).length,2);
});
test('after a reading that failed, an operation not found or a row not in the list, the next reading is made',async()=>{
  // Failed: what was shown stays, and it is read again though the row is the same.
  let f=await opened([V(1)]);
  f.ops=[V(2)];f.spoil=(answer,q)=>q.id===undefined?answer:new Error('lost');
  await quietly(()=>f.actions.load('history'));
  assert.deepEqual([slot(f).data.history.length,slot(f).error],[1,null]);
  f.spoil=null;await f.actions.load('history');
  assert.deepEqual([details(f).length,slot(f).data.history.length],[2,2]);
  // Not found: said, beside what was shown.
  f=await opened([V(1)]);
  f.ops=[V(2)];f.spoil=(answer,q)=>q.id===undefined?answer:{...answer,operation:null};
  await f.actions.load('history');
  assert.match(slot(f).error,/did not find/);assert.equal(slot(f).data.history.length,1);
  f.spoil=null;await f.actions.load('history');
  assert.deepEqual([details(f).length,slot(f).data.history.length,slot(f).error],[2,2,null]);
  // Gone from the page (it ended, or others came before it): drawn nowhere, and not read. Back on it,
  // it is open still: of the version it was read in, nothing is asked; of another, it is read once.
  f=await opened([V(1),op('b')]);const ended=V(2,{status:'success'});
  f.ops=[op('b'),ended];for (let n=0;n<3;n++) await f.actions.load('history');
  assert.equal(details(f).length,0);assert.doesNotMatch(operationsCard(f.state,'history'),/op-history-row/);
  f.ops=[V(1),op('b')];await f.actions.load('history');
  assert.equal(details(f).length,0);assert.match(operationsCard(f.state,'history'),/op-history-row/);
  f.ops=[op('b'),ended];await f.actions.load('history');
  f.ops=[V(3),op('b')];await f.actions.load('history');await f.actions.load('history');
  assert.deepEqual([details(f).length,slot(f).data.history.length],[1,3]);
  // No tag in the answer: nothing to go by.
  f=await opened([V(1)]);f.spoil=(answer,q)=>{ if (q.id!==undefined) delete answer.operation.tag;return answer; };
  f.ops=[V(2)];await f.actions.load('history');await f.actions.load('history');assert.equal(details(f).length,2);
});
test('an answer that is not the operation asked for with its whole history is no reading of it, under the right tag too',async()=>{
  const line={step:'wait',status:'done',text:'x',at_ms:1,txid:null,block:null};
  const as=more=>answer=>({...answer,operation:{...answer.operation,...more}});
  const bad={
    'nothing':()=>null,'another form':answer=>({...answer,schema:2}),'another scope':answer=>({...answer,scope:'users'}),'no word of the operation':({operation,...answer})=>answer,
    'a name and a tag alone':answer=>({schema:1,scope:'mine',operation:{id:'a',tag:answer.operation.tag}}),
    'another operation':as({id:'b'}),'no type':as({type:undefined}),'no steps':as({steps:undefined}),
    'no history':as({history:undefined}),'null for a history':as({history:null}),'a text for a history':as({history:'none'}),'an object for a history':as({history:{length:0}}),
    'a line that is none':as({history:[null]}),'a text for a line':as({history:['x']}),'a line with no text':as({history:[{...line,text:undefined}]}),'a line with no status':as({history:[{...line,status:null}]}),
    'a time of no form':as({history:[{...line,at_ms:'soon'}]}),'a transaction of no form':as({history:[{...line,txid:7}]}),'a block of no form':as({history:[{...line,block:{}}]}),'an error of no form':as({history:[{...line,error:{}}]}),
    'a tag of no form':as({tag:'x'}),
  };
  for (const [what,spoil] of Object.entries(bad)) {
    // Opened for the first time so, and read again so.
    let f=lists([V(2)]);await f.actions.load('history');
    f.spoil=(answer,q)=>q.id===undefined?answer:spoil(answer);
    await quietly(()=>f.actions.toggle('history','a'));
    assert.deepEqual(slot(f),{loading:false,data:null,error:null},what);operationsCard(f.state,'history');
    f.spoil=null;await f.actions.load('history');assert.equal(slot(f).data.history.length,2,what);
    f=await opened([V(1)]);const shown=slot(f).data,html=operationsCard(f.state,'history');
    f.ops=[V(2)];f.spoil=(answer,q)=>q.id===undefined?answer:spoil(answer);
    for (let n=1;n<=2;n++) {
      await quietly(()=>f.actions.load('history'));
      assert.deepEqual([details(f).length,slot(f).data===shown,slot(f).error,slot(f).loading],[n,true,null,false],what+': what was shown stays, and it is asked again');
      assert.equal(operationsCard(f.state,'history'),html,what);
    }
    f.spoil=null;f.sent.length=0;await f.actions.load('history');await f.actions.load('history');
    assert.deepEqual([details(f).length,slot(f).data.history.length],[1,2],what);
  }
  // A history with nothing in it is one.
  const f=await opened([V(0)]);await f.actions.load('history');
  assert.deepEqual([details(f).length,slot(f).data.history],[0,[]]);assert.match(operationsCard(f.state,'history'),/No changes of this operation are recorded/);
});
test('of two readings of one history the one asked later stands, and one closed meanwhile takes none',async()=>{
  const f=await opened([V(1)]);
  const real=f.api.rpc;let gate=[];
  f.api.rpc=async(method,q)=>{ const answer=real(method,q);if (q.id!==undefined) await new Promise(go=>gate.push(go));return answer; };
  f.ops=[V(2)];const first=f.actions.load('history');await settle();
  f.ops=[V(3)];const second=f.actions.load('history',undefined,undefined,true);await settle();
  assert.equal(gate.length,2);
  gate[1]();await second;gate[0]();await first;
  assert.equal(slot(f).data.history.length,3);
  gate=[];f.sent.length=0;f.api.rpc=real;
  await f.actions.load('history');assert.equal(details(f).length,0,'it is of the row\'s version');
  // Closed and opened again: the reading of before is not the new one's.
  f.api.rpc=async(method,q)=>{ const answer=real(method,q);if (q.id!==undefined) await new Promise(go=>gate.push(go));return answer; };
  f.ops=[V(4)];const old=f.actions.load('history');await settle();
  await f.actions.toggle('history','a');f.ops=[V(5)];const anew=f.actions.toggle('history','a');await settle();
  gate[0]();await old;assert.deepEqual([slot(f).loading,slot(f).data],[true,null]);
  gate[1]();await anew;assert.equal(slot(f).data.history.length,5);
});

// ---- The page itself ----

test('on the page: read whole at first, by tags after; what the bell has read the Activity holds, and the lists of the panel likewise',async t=>{
  const ops=[{...op('mine-1'),steps:[]}],p=await openPage({hash:'#/energy',admin:true,answers:{get_operation_list:call=>({schema:1,scope:call.params.scope,rows:call.params.statuses?.[0]==='pending'?ops:[],total:call.params.statuses?.[0]==='pending'?1:0,limit:call.params.limit,next:null})}});
  t.after(()=>p.close());
  await p.link();
  const asked=async work=>{ const from=p.requests.length;await work();return p.requests.slice(from).filter(call=>call.method==='get_operation_list').map(({params:q})=>[q.scope,q.types?'orders':'all',q.statuses.length===1?'pending':'ended',q.have.length].join(' ')).sort(); };
  // The bell has read the halves on this page; under the Activity they are the tables' too, one request each.
  assert.deepEqual(await asked(()=>p.go('#/account')),[]);
  assert.deepEqual(await asked(()=>p.told('account')),[]);
  assert.deepEqual(await asked(()=>p.say({anew:['mine']})),['mine all ended 0','mine all pending 1']);
  // The operator's lists, held while the role lasts.
  await p.go('#/operator');await p.click('operator-tab',{tab:'users'});
  assert.deepEqual(await asked(()=>p.say({anew:['users']})),['users all ended 0','users all pending 1']);
});

// ---- Told of by the events ----

/// The lists of `lists()` with the events of a server whose answers the test gives.
async function linked(ops,q) {
  const f=lists(ops),asked=[],pauses=[];let clock=0;
  f.told=[];
  const events=createEvents({api:{events:(_cursor,_choice,_signal,lists)=>new Promise(answer=>asked.push({lists,answer}))},now:()=>(clock+=2000),random:()=>0,later:work=>{ pauses.push(work);return ()=>{}; },
    onLink:on=>f.lists.link(on),onTopics(){},onResync(){},places:()=>f.lists.places(),onLists:(said,of)=>f.told.push(f.lists.told(said,of))});
  f.at=()=>asked.at(-1).lists.mine;
  f.answer=async mine=>{ asked.at(-1).answer({status:200,body:{cursor:'ab'.repeat(44),events:[],more:false,lists:mine?{mine}:{}}});await settle(); };
  f.fail=async()=>{ asked.at(-1).answer({status:503,body:null});await settle(); };
  f.wake=async()=>{ pauses.at(-1)();await settle(); };
  if (q) await f.ask(q);
  events.follow({owner:OWNER,tag:'0123456789abcdef'});await settle();await f.answer(f.at()?undefined:{at:{of:OF,rev:'1'},missing:[],resync:true});
  f.sent.length=0;return f;
}
const wire=(row,q=PENDING)=>given({rows:[row],total:1},{...q,have:[],at:true}).rows[0];
const OF=new Places().of,told=(rev,changes,counts)=>({at:{of:OF,rev:String(rev)},changes:changes.map(([rev,row])=>({rev:String(rev),...(typeof row==='string'?{gone:row}:{row:wire(row)})})),more:false,counts,missing:[]});
const part=(rev,upto,changes)=>{ const {counts,missing,...answer}=told(rev,changes);return {...answer,more:true,upto:String(upto)}; };
const ids=page=>page.rows.map(row=>row.id);

test('while the events come a page held is given with nothing asked, as it is by what was told; with no link it is read',async()=>{
  const f=await linked([op('a',undefined,3),op('b',undefined,2)],PENDING);
  assert.deepEqual([ids(await f.ask(PENDING)),f.sent.length],[['a','b'],0]);
  await f.answer(told(4,[[2,op('c',undefined,9)],[3,'a'],[4,op('b',undefined,2,{summary:{shares:'5'}})]],[['mint','pending',2]]));
  assert.deepEqual(f.told.at(-1),{changed:true,denied:false});
  const now=await f.ask(PENDING);
  assert.deepEqual([ids(now),now.rows[1].summary.shares,now.total,now.next,f.sent.length],[['c','b'],'5',2,null,0]);
  await f.fail();
  f.ops=[op('d')];
  assert.deepEqual([ids(await f.ask(PENDING)),haves(f)],[['d'],[2]],'the link down: read, by the tags held');
});
test('the portions of a long answer are shown with the last alone; a failure between them loses none, and goes on from its place',async()=>{
  const f=await linked([op('a',undefined,3)],PENDING);
  await f.answer(part(2,3,[[2,op('b',undefined,2)]]));
  assert.deepEqual(f.told.at(-1),{changed:false,denied:false});
  let page=await f.ask(PENDING);assert.deepEqual([ids(page),page.total],[['a'],1],'neither the row nor the count');
  assert.deepEqual(f.at(),{of:OF,rev:'2',seen:'3',missing:[]});
  await f.fail();await f.wake();
  assert.deepEqual(f.at(),{of:OF,rev:'2',seen:'3',missing:[]},'from where the portion ended');
  await f.answer(told(3,[[3,op('c',undefined,1)]],[['mint','pending',3]]));
  page=await f.ask(PENDING);assert.deepEqual([ids(page),page.total,f.sent.length],[['a','b','c'],3,0]);
});
test('a page a row went from, with more beyond it, is read once more by the tags of those left',async()=>{
  const q={...PENDING,limit:2},ops=[op('a',undefined,3),op('b',undefined,2),op('c',undefined,1)],g=await linked(ops);
  const whole=g.whole;g.whole=q=>{ const page=whole(q),rows=page.rows.slice(0,q.limit);return {...page,rows,next:rows.length<page.rows.length?{key:rows.at(-1).started_at_ms,id:rows.at(-1).id}:null}; };
  assert.deepEqual(ids(await g.ask(q)),['a','b']);g.sent.length=0;
  g.ops=ops.slice(1);g.places.list('mine').rev=2;
  await g.answer(told(2,[[2,'a']],[['mint','pending',2]]));
  const now=await g.ask(q);
  assert.deepEqual([ids(now),now.next,haves(g)],[['b','c'],null,[1]]);
  await g.ask(q);assert.equal(g.sent.length,1);
});
test('a page on its way is one reading for all who ask for it while the events come, and what is told meanwhile is laid over it',async()=>{
  const f=await linked([op('a',undefined,3)]);
  f.hold=true;const first=f.ask(PENDING);await settle();
  await f.answer(told(2,[[2,op('b',undefined,2)]],[['mint','pending',2]]));
  const second=f.ask(PENDING);await settle();assert.equal(f.held.length,1);
  f.held[0].go();
  assert.deepEqual([ids(await first),ids(await second),(await second).total],[['a','b'],['a','b'],2]);
  // With no link nothing is told: each asking is a reading of its own.
  f.hold=false;await f.fail();f.hold=true;f.held.length=0;const both=[f.ask(PENDING),f.ask(PENDING)];await settle();
  assert.equal(f.held.length,2);for (const one of f.held) one.go();await Promise.all(both);
});
test('a page that comes short by what was told while it was on its way is read once more before it is given',async()=>{
  const q={...PENDING,limit:2},ops=[op('a',undefined,3),op('b',undefined,2),op('c',undefined,1)],f=await linked(ops),whole=f.whole;
  f.whole=q=>{ const page=whole(q),rows=page.rows.slice(0,q.limit);return {...page,rows,next:rows.length<page.rows.length?{key:rows.at(-1).started_at_ms,id:rows.at(-1).id}:null}; };
  f.hold=true;const asked=f.ask(q);await settle();
  await f.answer(told(2,[[2,'a']],[['mint','pending',2]]));
  f.ops=ops.slice(1);f.places.list('mine').rev=2;f.hold=false;f.held[0].go();
  assert.deepEqual([ids(await asked),haves(f)],[['b','c'],[0,1]]);
});
test('what was asked for in another term of the role, or from a place that is no more, changes nothing of what is held now',async()=>{
  const f=lists([op('a')]);acceptOperatorRole(f.state,{owner:OWNER,is_admin:true});
  const before=f.lists.places();
  clearOperatorRole(f.state);acceptOperatorRole(f.state,{owner:OWNER,is_admin:true});f.lists.places();
  assert.deepEqual(f.lists.told({users:{denied:true},operator:{denied:true}},before),{changed:false,denied:false},'the role of now was not denied');
  // A page of another line came since: what goes on from the line before is of other records.
  await f.ask(PENDING);const from=f.lists.places();
  f.places.of='1'.repeat(16);await f.ask(PENDING);await f.ask(PENDING);
  const list=f.state.ops.held.get('mine');
  assert.deepEqual([list.place().of,list.turn!==from.held.mine.turn],['1'.repeat(16),true]);
  f.lists.told({mine:{at:{of:OF,rev:2},changes:[{rev:2,id:'b',row:wire(op('b'))}],more:false,counts:[['mint','pending',2]],missing:[]}},from);
  assert.equal(list.place().of,'1'.repeat(16));
  assert.deepEqual(ids(await f.ask(PENDING)),['a']);
});
test('a page of a line that is over, come after the place was told anew, is read again and takes nothing of what is held',async()=>{
  const B='b'.repeat(16);
  for (const late of [2,12]) for (const portions of [false,true]) {
    const f=lists([op('x'),op('y','success')]),what='A/'+late+(portions?' between portions':'');
    await f.ask(PENDING);const from=f.lists.places();
    f.places.list('mine').rev=late;f.hold=true;const asked=f.ask(ENDED);await settle();f.hold=false;
    // Anew, from another line, and what is shown is read there.
    f.lists.told({mine:{at:{of:B,rev:10},missing:[],resync:true}},from);
    f.places.of=B;Object.assign(f.places.list('mine'),{rev:10,pages:new Map()});f.ops=[op('x'),op('z','success')];
    await f.ask(PENDING);
    if (portions) { const {lists:place}=f.lists.places();assert.equal(place.mine.rev,'10');
      f.lists.told({mine:{at:{of:B,rev:11},changes:[{rev:11,id:'w',row:wire(op('w'))}],more:true,upto:13}},f.lists.places());f.places.list('mine').rev=13; }
    const place=f.lists.places().lists.mine,turn=f.lists.places().held.mine.turn,sent=f.sent.length;
    assert.deepEqual([place.of,place.rev,place.seen],portions?[B,'11','13']:[B,'10','10'],what);
    f.held[0].go();
    assert.deepEqual(ids(await asked),['z'],what+': of the line of now');
    assert.equal(f.sent.length,sent+1,what+': one more reading');
    assert.deepEqual([f.lists.places().lists.mine,f.lists.places().held.mine.turn],[place,turn],what+': the place stands');
    const list=f.state.ops.held.get('mine');
    assert.deepEqual([[...list.ranges.values()].map(range=>range.old),list.portions.size],[[false,false],portions?1:0],what+': the other page and the portions too');
  }
});
test('a page held and how many there are are of one moment, though another page was read later',async()=>{
  const x=op('x',undefined,3),ended=op('x','success',3,{ended_at_ms:4}),DONE=[['mint','success',1]];
  const shown=async(f,q)=>{ const page=await f.ask(q);return [ids(page),page.total]; };
  for (const between of [false,true]) {
    const f=await linked([x],PENDING),whole=f.whole,what=between?'between portions':'before the event';
    if (between) await f.answer(part(2,3,[[2,'gone']]));
    const last=between?3:2;
    f.ops=[ended];f.places.list('mine').rev=last;f.whole=q=>({...whole(q),counts:DONE});
    assert.deepEqual(await shown(f,ENDED),[['x'],1],what);
    assert.deepEqual(await shown(f,PENDING),[['x'],1],what+': as it was, whole');
    // The request that waited was asked before that page came.
    await f.answer(told(last,[[last,ended]],DONE));
    assert.deepEqual([await shown(f,PENDING),await shown(f,ENDED)],[[[],0],[['x'],1]],what+': told');
    assert.equal(f.sent.length,1,what+': the one page that was not held');
  }
  // What is told to a moment before the later page leaves it as it is.
  const f=await linked([x],PENDING),whole=f.whole;
  f.ops=[ended,op('v','success',2,{ended_at_ms:3})];f.places.list('mine').rev=3;f.whole=q=>({...whole(q),counts:[['mint','success',2]]});
  assert.deepEqual(await shown(f,ENDED),[['x','v'],2]);
  await f.answer(told(2,[[2,ended]],DONE));
  assert.deepEqual([await shown(f,PENDING),await shown(f,ENDED)],[[[],0],[['x','v'],2]]);
  await f.answer(told(3,[[3,op('v','success',2,{ended_at_ms:3})]],[['mint','success',2]]));
  assert.deepEqual([await shown(f,PENDING),await shown(f,ENDED),f.sent.length],[[[],0],[['x','v'],2],1]);
});
test('an open history on its way is not asked for again by the same version of its row',async()=>{
  const f=await opened([V(1)]),real=f.api.rpc,gate=[];
  f.api.rpc=async(method,q)=>{ const answer=real(method,q);if (q.id!==undefined) await new Promise(go=>gate.push(go));return answer; };
  f.ops=[V(2)];const both=[f.actions.load('history')];await settle();both.push(f.actions.load('history'));await settle();
  assert.equal(gate.length,1);gate[0]();await Promise.all(both);
  assert.equal(slot(f).data.history.length,2);
});
test('the account told of while the lists are on their way: it leaves them to their own reading, and is whole',async t=>{
  const p=await openPage({hash:'#/account'});t.after(()=>p.close());
  await p.link();p.hold.add('get_operation_list');
  const from=p.requests.length,asked=method=>p.requests.slice(from).filter(call=>call.method===method).length;
  await p.say({topics:['account'],anew:['mine']});
  assert.deepEqual([asked('get_operation_list'),asked('get_portfolio')],[2,1]);
  await p.release('get_operation_list');
  for (let n=0;n<2;n++) await p.turn();
  assert.deepEqual([asked('get_operation_list'),asked('get_portfolio')],[2,1],'nothing is owed');
});
test('on the page: an operation begun, changed and gone comes with the events, in the table and the bell, and no list is asked for',async t=>{
  const p=await openPage({hash:'#/account',answers:{get_operation_list:call=>({schema:1,scope:call.params.scope,rows:call.params.statuses?.[0]==='pending'?[op('mine-1')]:[],total:call.params.statuses?.[0]==='pending'?1:0,limit:call.params.limit,next:null})}});
  t.after(()=>p.close());
  await p.link();
  const from=p.requests.length,bell=()=>/note-count">([^<]*)/.exec(p.html)?.[1]??'';
  const say=async(rev,changes,counts)=>{ p.places.list('mine').rev=rev;await p.say({lists:{mine:told(rev,changes,counts)}}); };
  assert.ok(p.html.includes('mine-1')&&!p.html.includes('mine-2'));
  const before=bell();
  await say(2,[[2,op('mine-2')]],[['mint','pending',2]]);
  assert.ok(p.html.includes('mine-1')&&p.html.includes('mine-2'));
  await say(3,[[3,op('mine-2','failed',1000,{ended_at_ms:Date.now(),steps:[{key:'transaction',state:'failed',at_ms:Date.now()}]})]],[['mint','pending',1],['mint','failed',1]]);
  assert.ok(p.html.includes('mine-2'));assert.notEqual(bell(),before,'the bell rings by it');
  await say(4,[[4,'mine-1']],[['mint','failed',1]]);
  assert.ok(!p.html.includes('mine-1')&&p.html.includes('mine-2'));
  for (let n=0;n<9;n++) await p.turn();
  assert.deepEqual(p.requests.slice(from).filter(call=>call.method==='get_operation_list'),[]);
});
