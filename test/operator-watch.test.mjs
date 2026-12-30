// The administrator's part of the page: each panel read by the topic that tells of it and
// no other; how often each is read when nothing is told; and the role — what goes with it
// when it is lost, and that nothing asked before brings any of it back.
import test from 'node:test';
import assert from 'node:assert/strict';
import {openPage,settle,denied,OWNER,NET,POOL} from './page-fixture.mjs';
import * as panel from './operator-fixture.mjs';
import {readFileSync} from 'node:fs';
import {RpcClient,ApiError} from '../public/api.mjs';
import {createOperatorWatch} from '../public/operator-watch.mjs';
import {acceptOperatorRole,clearOperatorRole,ADMIN_LISTS} from '../public/operator.mjs';
import {initOperations,createOperationActions,OP_LISTS} from '../public/operations.mjs';

const NO_ACCESS='Administrator access is not confirmed',HEX='41'+'33'.repeat(20);
const row=(id,more={})=>({id,type:'service',owner:OWNER,status:'pending',started_at_ms:1798000000000,summary:{kind:'some '+id},steps:[],actions:[],...more});
const rowsPage=(params,rows=[],next=null)=>({schema:1,scope:params.scope,rows,total:rows.length+(next?1:0),limit:params.limit,next});
const board=(more={})=>({...panel.dashboard(),owner:OWNER,network_id:NET,pool:POOL,...more});
const rewards=(more={})=>({schema:1,contract:HEX,excluded:[],holders:[],income_sun:'1000000',accrued_all_sun:'0',taken_all_sun:'0',unshared_sun:'0',more:false,source_available:true,...more});
const ANSWERS={get_operator_dashboard:()=>board(),get_operator_exits:()=>({schema:1,total:0,limit:20,next:null,rows:[]}),get_operator_rewards:()=>rewards(),get_operator_releases:()=>({schema:1,total:0,rows:[]}),
  get_operator_sessions:call=>({schema:1,ended:call.params.ended,total:0,next:null,rows:[]})};
async function page(t,options={}) {
  const p=await openPage({hash:'#/operator',admin:true,...options,answers:{...ANSWERS,...options.answers}});
  t.after(()=>p.close());return p;
}
const lists=(p,scope)=>p.requests.filter(call=>call.method==='get_operation_list'&&call.params.scope===scope).length;
/// How often each part of the administrator's was asked for since: the dashboard, the lists of the
/// users, those of the operator, the rewards, the sessions.
const PARTS=p=>[p.count('get_operator_dashboard'),lists(p,'users'),lists(p,'operator'),p.count('get_operator_rewards'),p.count('get_operator_sessions')];
const since=p=>{ const from=PARTS(p);return ()=>PARTS(p).map((n,i)=>n-from[i]); };
const TABS={overview:0,users:1,service:2,rewards:3,sessions:4,settings:0};
const only=(...parts)=>[0,0,0,0,0].map((_,i)=>parts.includes(i)?([1,2,4].includes(i)?2:1):0);
const quietly=async work=>{ const said=console.error;console.error=()=>{};try { return await work(); } finally { console.error=said; } };

// ---- The refusal of a list by its code, in the call that was refused ----

/// A page's client before a server that answers each call of a request apart.
function lister({refuse=()=>false}={}) {
  const sent=[],held=[],f={hold:false,refuse,sent,held,rows:'first'};
  const answer=call=>f.refuse(call)?{id:call.id,ok:false,status:200,error:{code:'admin_required',message:'operator admin authorization required'}}
    :{id:call.id,ok:true,status:200,result:call.params.id?{schema:1,scope:call.params.scope,operation:row(call.params.id,{history:[],summary:{kind:'whole '+f.rows}})}:rowsPage(call.params,[row(f.rows)])};
  const api=new RpcClient({fetchImpl:async(url,options)=>{
    const body=JSON.parse(options.body);sent.push([].concat(body).map(call=>call.params.scope));
    if (f.hold) await new Promise(go=>held.push(go));
    const said=Array.isArray(body)?body.map(answer):answer(body);
    return {ok:true,status:200,json:async()=>said,headers:{get:()=>null}};
  }});
  api.config={network_id:NET,pool:POOL,csrf_token:'t'};api.choose({owner:OWNER,tag:'0123456789abcdef'});
  const state={owner:OWNER,isAdmin:false,route:'operator',operatorTab:'users',config:{network_id:NET,pool:POOL}};
  initOperations(state);acceptOperatorRole(state,{owner:OWNER,is_admin:true});
  f.epoch=0;
  return Object.assign(f,{state,actions:createOperationActions({state,api,getEpoch:()=>f.epoch,render:()=>{ f.drawn=[state.isAdmin,f.shown('users')]; }}),
    shown:key=>state.ops.lists.get(key)?.data?.rows[0].id??null,
    async release() { f.hold=false;for (const go of held.splice(0)) go();await settle(); }});
}

test('the lists that go with the role are the lists of the administrators\' scopes',()=>{
  assert.deepEqual([...ADMIN_LISTS].sort(),Object.keys(OP_LISTS).filter(key=>OP_LISTS[key].scope!=='mine').sort());
});

test('a list or a detail refused by its code takes the role and every list of the administrator\'s; one\'s own beside it, in the same request, stays',async()=>{
  for (const [key,scope] of [['users','users'],['service','operator']]) for (const detail of [false,true]) {
    const what=key+(detail?' detail':' list'),f=lister(),{state,actions}=f;
    await Promise.all(['history','users','usersDone','service','serviceDone'].map(one=>actions.load(one)));
    await actions.toggle('history','mine-1');await actions.toggle('users','first');await actions.toggle('service','first');
    assert.deepEqual([f.shown('users'),f.shown('service'),state.ops.expanded.size],['first','first',3],what);
    state.confirm={kind:'operator-setting'};
    f.refuse=call=>call.params.scope!=='mine';f.rows='second';f.sent.length=0;
    if (detail) { await actions.toggle(key,'first');await Promise.all([actions.load('history'),actions.toggle(key,'first')]); }
    else await Promise.all([actions.load('history'),actions.load(key)]);
    assert.deepEqual(f.sent[0].sort(),['mine',scope].sort(),what+': one request');
    assert.deepEqual([state.isAdmin,state.confirm,f.shown('history')],[false,null,'second'],what+': the role, and one\'s own read');
    assert.deepEqual([...ADMIN_LISTS].map(one=>state.ops.lists.has(one)),[false,false,false,false],what);
    assert.deepEqual([...state.ops.expanded.keys()],['history|mine-1'],what);
  }
});

test('a role lost between a list and the history opened in it is gone from what is drawn too',async()=>{
  const f=lister();
  await f.actions.load('users');await f.actions.toggle('users','first');
  assert.deepEqual(f.drawn,[true,'first']);
  f.refuse=call=>Boolean(call.params.id);
  await f.actions.load('users');
  assert.equal(f.state.isAdmin,false);
  assert.deepEqual(f.drawn,[false,null]);
});

test('denied the lists by the events, the page loses the role with all that was shown by it, and asks for one\'s own alone',async t=>{
  const p=await page(t,{answers:{get_operation_list:call=>rowsPage(call.params,call.params.scope==='mine'?[]:[row('op-shown')])}});
  await p.link();await p.click('operator-tab',{tab:'users'});
  assert.match(p.html,/op-shown/);
  assert.deepEqual(Object.keys(p.events.at(-1).lists),['mine','operator','users']);
  const asked=since(p);
  await p.say({lists:{operator:{denied:true},users:{denied:true}}});
  assert.ok(p.html.includes(NO_ACCESS)&&!p.html.includes('op-shown'));
  p.move(5000);await p.told('users','operator');await p.turn();
  assert.deepEqual([asked(),Object.keys(p.events.at(-1).lists)],[only(),['mine']]);
});

test('what is refused of one\'s own list, or for another reason, takes no role',async()=>{
  const f=lister({refuse:call=>call.params.scope==='mine'});
  await quietly(()=>f.actions.load('history'));
  assert.equal(f.state.isAdmin,true,'the owner\'s own list is no matter of the role');
  const state=f.state,failing=error=>createOperationActions({state,api:{rpc:async()=>{ throw error; }},getEpoch:()=>0,render:()=>{}});
  // The words of the refusal without its code are a text as any other.
  for (const error of [new ApiError('operator admin authorization required',{code:'request_rejected',status:200}),new ApiError('lost',{code:'transport_unavailable'}),new Error('broken')]) {
    await quietly(()=>failing(error).load('users'));await quietly(()=>failing(error).toggle('users','x'));
    assert.equal(state.isAdmin,true,error.message);state.ops.expanded.clear();
  }
});

test('a list or a detail asked before the role was lost comes back to nothing, though the role was given again in the same session',async()=>{
  for (const refused of [false,true]) for (const detail of [false,true]) {
    const f=lister(),{state,actions}=f,what=(detail?'detail':'list')+(refused?' refused':'');
    const ask=()=>detail?actions.toggle('users','first'):actions.load('users');
    f.hold=true;const late=ask();await settle();
    clearOperatorRole(state);assert.equal(state.isAdmin,false);
    acceptOperatorRole(state,{owner:OWNER,is_admin:true});
    // The new visit of the role opens the same thing itself.
    const [old]=f.held.splice(0),fresh=ask();await settle();
    f.refuse=()=>refused;f.rows='old';old();await quietly(()=>late);await settle();
    assert.equal(state.isAdmin,true,what+': a refusal of before is not this role\'s');
    if (detail) assert.deepEqual(state.ops.expanded.get('users|first'),{loading:true,data:null,error:null},what);
    else assert.equal(f.shown('users'),null,what);
    f.refuse=()=>false;f.rows='new';await f.release();await fresh;
    assert.equal(detail?state.ops.expanded.get('users|first').data.summary.kind:f.shown('users'),detail?'whole new':'new',what);
  }
});

test('a late refusal of the session before takes nothing of the one the page is under',async()=>{
  for (const detail of [false,true]) {
    const f=lister();
    f.hold=true;const late=detail?f.actions.toggle('users','first'):f.actions.load('users');await settle();
    f.epoch=1;initOperations(f.state);
    f.refuse=()=>true;await f.release();await late;
    assert.equal(f.state.isAdmin,true);
  }
});

// ---- The page itself ----

test('a refusal of a list on the page: the operator\'s section closes, and nothing more of it is asked',async t=>{
  for (const tab of ['users','service']) {
    let on=true;
    const p=await page(t,{answers:{get_operation_list:call=>{
      if (call.params.scope!=='mine'&&!on) throw denied(200);
      return rowsPage(call.params,call.params.scope==='mine'?[]:[row('op-shown')]);
    }}});
    await p.link();await p.click('operator-tab',{tab});
    assert.match(p.html,/op-shown/);
    on=false;p.admin=false;
    p.move(5000);await p.told(tab==='users'?'users':'operator');
    assert.ok(p.html.includes(NO_ACCESS)&&!p.html.includes('op-shown'),tab);
    const asked=since(p);
    p.move(5000);await p.told('users','operator','sessions');for (let n=0;n<9;n++) await p.turn();
    assert.deepEqual(asked(),only(),tab);
    p.close();
  }
});

test('what leaves together: a turn with no link, and all read anew by a link — each panel its own reads and no other panel\'s',async t=>{
  const OWN=['get_portfolio','get_tep_status','get_active_delegations'],BELL=['mine 100 pending','mine 50 failed,success,cancelled ended'],BOOK=['get_book','get_completed_book'];
  const two=scope=>[scope+' 20 pending',scope+' 20 failed,success,cancelled ended'];
  const PANELS={overview:['get_operator_dashboard','get_operator_exits','get_operator_releases'],settings:['get_operator_dashboard'],users:two('users'),service:two('operator'),rewards:['get_operator_rewards'],
    sessions:['get_operator_sessions open','get_operator_sessions ended']};
  const say=({method,params:q})=>method==='get_operation_list'?[q.scope,q.limit,q.statuses?.join(),q.sort].filter(Boolean).join(' '):method==='get_operator_sessions'?method+(q.ended?' ended':' open'):method;
  const asked=async(p,work)=>{ const from=p.sent.length;await work();return p.sent.slice(from).map(calls=>calls.map(say)); };
  for (const [tab,panels] of Object.entries(PANELS)) {
    // The lists are told of by their changes: read anew only where these cannot be told.
    const p=await page(t),shows={users:'users',service:'operator'}[tab],rest=shows?[]:panels;await p.click('operator-tab',{tab});
    assert.deepEqual(await asked(p,()=>p.turn()),[['get_dashboard'],[...OWN,...panels],BELL],tab+': a turn');
    assert.deepEqual(await asked(p,()=>p.told()),[['session_info','describe','get_dashboard',...OWN,...rest]],tab+': anew');
    p.move(5000);
    assert.deepEqual((await asked(p,()=>p.say({anew:['mine','operator','users']}))).flat().sort(),[...BELL,...(shows?panels:[])].sort(),tab+': the lists anew, each once');
    p.close();
  }
  const p=await openPage({hash:'#/energy'});t.after(()=>p.close());
  await p.click('market-orders');
  assert.deepEqual(await asked(p,()=>p.turn()),[['get_dashboard'],BOOK,OWN,BELL],'the book: a turn');
  assert.deepEqual(await asked(p,()=>p.told()),[['session_info','describe','get_dashboard',...BOOK,...OWN]],'the book: anew');
});

test('each topic reads the panel it is told of, while shown, and nothing beside it',async t=>{
  const p=await page(t);
  await p.link();
  const reads={operator:['overview','rewards','settings'],users:[],sessions:['sessions'],pool:[],account:[],market:[],sync:[]};
  for (const tab of Object.keys(TABS)) {
    await p.click('operator-tab',{tab});
    for (const [topic,tabs] of Object.entries(reads)) {
      p.move(5000);const asked=since(p);
      await p.told(topic);
      assert.deepEqual(asked(),tabs.includes(tab)?only(TABS[tab]):only(),topic+' on '+tab);
    }
    for (const [scope,shown] of [['operator','service'],['users','users'],['mine',null]]) {
      p.move(5000);const asked=since(p);
      await p.say({anew:[scope]});
      assert.deepEqual(asked(),shown===tab?only(TABS[tab]):only(),'the list '+scope+' anew on '+tab);
    }
  }
  // Away from the section nothing of it is read.
  await p.go('#/energy');p.move(5000);
  const asked=since(p);
  await p.told('operator','users','sessions');for (let n=0;n<9;n++) await p.turn();
  assert.deepEqual(asked(),only());
});

test('what is told while the panels are read, or of a tab that is closed, is not lost, and many changes keep their distance',async t=>{
  let said='first';
  const p=await page(t,{answers:{get_operation_list:call=>rowsPage(call.params,call.params.scope==='mine'||call.params.statuses[0]!=='pending'?[]:[row('op-'+said)])}});
  await p.link();await p.click('operator-tab',{tab:'users'});p.move(5000);
  p.hold.add('get_operation_list');
  const anew={topics:['users'],anew:['users']};let read=since(p);
  await p.say(anew);
  // Told again before the answer: it is of after that, and one reading does for both.
  const before=p.held.splice(0);assert.equal(before.length,2);
  said='second';await p.say(anew);
  p.hold.clear();for (const one of before) one.go();await settle();
  assert.match(p.html,/op-second/);await p.turn();
  assert.deepEqual(read(),only(1));
  // Told of while another tab is open: read when the tab is, and once.
  await p.click('operator-tab',{tab:'overview'});p.move(5000);
  said='third';await p.say(anew);
  const asked=since(p);
  await p.click('operator-tab',{tab:'users'});
  assert.match(p.html,/op-third/);assert.deepEqual(asked(),only(1));
});

test('with nothing told: the State every 15 seconds, the Settings and the Rewards in a minute, the sessions in two, the lists not at all; with no link all of it every turn',async t=>{
  const p=await page(t);
  await p.link();
  const turns={overview:12,settings:3,rewards:3,service:0,users:0,sessions:1};
  for (const [tab,times] of Object.entries(turns)) {
    await p.click('operator-tab',{tab});
    const asked=since(p);
    for (let n=0;n<12;n++) await p.turn();
    assert.deepEqual(asked(),only(TABS[tab]).map(n=>n*times),tab);
  }
  const q=await page(t);
  for (const tab of Object.keys(TABS)) {
    await q.click('operator-tab',{tab});
    const asked=since(q);
    for (let n=0;n<3;n++) await q.turn();
    assert.deepEqual(asked(),only(TABS[tab]).map(n=>n*3),tab+' with no link');
  }
});

test('opened, seen again and refreshed by the page\'s own action, what is shown is read at once and once',async t=>{
  const p=await page(t,{hash:'#/energy'});
  await p.link();
  assert.deepEqual(PARTS(p),only(),'nothing of it is read elsewhere');
  let asked=since(p);
  await p.go('#/operator');
  assert.deepEqual(asked(),only(0));
  for (const tab of ['settings','users','service','rewards','sessions','overview']) {
    // The lists held are as they were told: nothing is asked for them.
    const again=['users','service'].includes(tab)?only():only(TABS[tab]);
    asked=since(p);await p.click('operator-tab',{tab});
    assert.deepEqual(asked(),only(TABS[tab]),tab+' opened');
    asked=since(p);await p.click('refresh');
    assert.deepEqual(asked(),again,tab+' refreshed');
    await p.seen(false);asked=since(p);
    await p.told('operator','users','sessions');await p.turn();
    assert.deepEqual(asked(),only(),tab+' not seen');
    await p.seen(true);
    assert.deepEqual(asked(),again,tab+' seen again');
  }
});

test('an unfinished job is followed every 15 seconds and at once when it is told of, in any section, until it has ended',async t=>{
  for (const [kind,read,withBoard] of [['operator_vote','get_operator_vote',1],['operator_claim_stake','get_operator_claim_stake',1],['operator_exclusion','get_operator_exclusion',0]]) {
    let status='submitted';
    const p=await page(t,{hash:'#/energy',rows:[{id:'web-job-1',owner:OWNER,kind,stage:'observed',status,admitted:true,operationId:'web-job-1',summary:'A job',createdAt:1}],
      answers:{[read]:call=>panel.job(call.params.request_id,status)}});
    await p.link();
    const asked=()=>[p.count(read),p.count('get_operator_dashboard')];
    let from=asked();const more=()=>asked().map((n,i)=>n-from[i]);
    for (let n=0;n<3;n++) await p.turn();
    assert.deepEqual(more(),[3,3*withBoard],kind);
    p.move(5000);from=asked();await p.told('operator');
    assert.deepEqual(more(),[1,withBoard],kind+' told of');
    p.move(5000);from=asked();await p.told('users','sessions');
    assert.deepEqual(more(),[0,0],kind);
    status='solid';p.move(5000);await p.told('operator');
    assert.deepEqual(p.rows().map(one=>one.status),['solid'],kind);
    p.move(5000);from=asked();await p.told('operator');for (let n=0;n<4;n++) await p.turn();
    assert.deepEqual(more(),[0,0],kind+' ended');
    p.close();
  }
});

test('a change told while the page is busy is read once when it is free',async t=>{
  const p=await page(t,{answers:{logout:()=>{ throw new Error('not now'); }}});
  await p.link();
  await p.click('operator-tab',{tab:'users'});p.move(5000);
  p.hold.add('logout');await p.click('disconnect');
  const asked=since(p);
  await p.say({topics:['users'],anew:['users']});await p.say({topics:['users'],anew:['users']});
  assert.deepEqual(asked(),only(),'not under the visitor\'s hands');
  await p.release('logout');
  assert.deepEqual(asked(),only(1));
});

test('a change that gave way to a page being turned is read after it, whichever of the two ends first',async()=>{
  for (const first of ['the page','the reading']) {
    let ms=0;const waits=[],reads=[];
    const move=async by=>{ ms+=by;for (const one of waits.splice(0)) if (one.at<=ms) one.work(); else waits.push(one);await settle(); };
    const state={owner:OWNER,route:'operator',operatorTab:'users'};acceptOperatorRole(state,{owner:OWNER,is_admin:true});
    const none=async()=>true,watch=createOperatorWatch({state,readBoard:none,readRewards:none,readJobs:none,unfinished:()=>false,withBoard:()=>false,
      readTables:()=>new Promise(taken=>reads.push(taken)),sessions:{over(){},refreshed(){},asked(){},opened(){}},now:()=>ms,later:(work,after)=>{ const one={at:ms+after,work};waits.push(one);return ()=>{ one.work=()=>{}; }; }});
    watch.link(true);
    watch.topics.users.changed();
    assert.equal(reads.length,1);
    // The page is being turned: this reading takes one table only.
    if (first==='the page') { watch.turned();reads[0](false);await settle(); } else { reads[0](false);await settle();watch.turned(); }
    await move(3000);
    assert.equal(reads.length,2,first);
    reads[1](true);await settle();await move(3000);watch.turned();await move(3000);
    assert.equal(reads.length,2,first+': nothing is owed');
  }
});

// ---- The role asked anew ----

test('told to read anew, the page asks for its role again: lost, the section closes; given, it opens and is read at once',async t=>{
  const p=await page(t);
  await p.link();
  assert.equal(p.count('session_info'),1);
  p.admin=false;
  await p.told();
  assert.ok(p.html.includes(NO_ACCESS)&&!p.html.includes('#/operator"'),'closed, and no way there is offered');
  let asked=since(p);
  for (let n=0;n<3;n++) await p.turn();
  assert.deepEqual([asked(),p.count('session_info')],[only(),2],'the timer asks for no role');
  p.admin=true;
  await p.told();
  assert.ok(p.html.includes('The operator is working'));
  assert.deepEqual(asked(),only(0));
  // Not told anew, the page goes by the role it has.
  await p.told('users','operator','account','pool');
  assert.equal(p.count('session_info'),3);
});

test('a role that cannot be read stays as it is and is asked for again by the next turn; a session over is a visitor\'s page',async t=>{
  for (const [what,broken] of [['no answer',()=>{ throw new Error('not now'); }],['another owner',()=>({authenticated:true,owner:HEX,is_admin:false})],['no word of the role',()=>({authenticated:true,owner:OWNER})]]) {
    const p=await page(t);
    await p.link();
    p.answers.session_info=broken;
    await p.told();
    assert.ok(p.html.includes('The operator is working'),what);
    delete p.answers.session_info;p.admin=false;
    await p.turn();
    assert.ok(p.html.includes(NO_ACCESS),what);
    const asked=p.count('session_info');await p.turn();
    assert.equal(p.count('session_info'),asked,what+': said, and asked no more');
    p.close();
  }
  const p=await page(t);
  await p.link();
  p.answers.session_info=()=>{ throw new Error('web session not found'); };
  await p.told();
  assert.match(p.html,/The session has ended/);
});

test('what was asked under the role before it was lost shows nothing and takes nothing under the role given again',async t=>{
  for (const [tab,method,answer,mark] of [['overview','get_operator_dashboard',say=>board({as_of:{head:{number:say},solid:{number:say}}}),'Current block: '],
    ['rewards','get_operator_rewards',say=>rewards({income_sun:say+'000000'}),'<span>Came in</span><strong>'],
    ['sessions','get_operator_sessions',(say,call)=>({schema:1,ended:call.params.ended,total:Number(say),next:'on',rows:[]}),'<h2>Open sessions</h2></div><span class="count">']]) {
    for (const refused of [false,true]) {
      let say='111',refuse=false;const what=tab+(refused?' refused':'');
      const p=await page(t,{answers:{[method]:call=>{ if (refuse) throw denied(403);return answer(say,call); }}});
      await p.link();await p.click('operator-tab',{tab});
      assert.ok(p.html.includes(mark+'111'),what);
      p.move(5000);p.hold.add(method);
      await p.told(tab==='sessions'?'sessions':'operator');
      const late=p.held.splice(0);assert.ok(late.length,what);
      p.admin=false;await p.told();assert.ok(p.html.includes(NO_ACCESS),what);
      p.admin=true;await p.told();
      assert.ok(!p.html.includes(NO_ACCESS)&&!p.html.includes(mark+'111'),what+': nothing of before is shown');
      assert.ok(p.held.length,what+': read anew, not after the one of before');
      say='222';refuse=refused;for (const one of late) one.go();await settle();
      assert.ok(!p.html.includes(NO_ACCESS)&&!p.html.includes(mark+'222'),what+': the late answer');
      say='333';refuse=false;await p.release(method);
      assert.ok(p.html.includes(mark+'333'),what);
      p.close();
    }
  }
});

test('a word of the role asked for before a refusal does not give the role back; it is asked for again',async t=>{
  let refuse=false;
  const p=await page(t,{answers:{get_operator_dashboard:()=>{ if (refuse) throw denied(403);return board(); }}});
  await p.link();
  // Two requests: the panel's, and the one of all that is read anew.
  p.hold.add('get_operator_dashboard');await p.told('operator');
  p.hold.add('session_info');await p.told();
  refuse=true;await p.release('get_operator_dashboard');
  assert.ok(p.html.includes(NO_ACCESS));
  // It was asked while the role stood, and says that it does.
  await p.release('session_info');
  assert.ok(p.html.includes(NO_ACCESS));
  refuse=false;
  const asked=p.count('session_info');await p.turn();
  assert.equal(p.count('session_info'),asked+1);
  assert.ok(p.html.includes('The operator is working'),'the operator\'s word of now');
});

test('a review of the administrator\'s closed with the role is not opened by the reading it waited for',async t=>{
  const limits={...panel.dashboard().limits,minimum_price_sun_per_million_energy_day:'35000000'};
  let refuse=false;
  const p=await page(t,{answers:{get_operator_dashboard:()=>{ if (refuse) throw denied(403);return board({limits}); }}});
  await p.link();await p.click('operator-tab',{tab:'settings'});
  const form={form:'operator-settings',setting:'minimum_price_sun_per_million_energy_day'};
  p.move(5000);p.hold.add('get_operator_dashboard');await p.told('operator');
  await p.type('operator-settings','minimum_price_sun_per_million_energy_day','60');
  await p.submit('operator-settings',{},form);
  const [panel_,own]=p.held;
  assert.equal(p.held.length,2);
  refuse=true;panel_.go();await settle();
  refuse=false;own.go();await settle();
  assert.deepEqual([p.dialog(),p.signs.length],[null,0]);
  // Without the refusal the same reading opens it.
  p.hold.clear();await p.told();
  await p.click('operator-tab',{tab:'settings'});
  await p.submit('operator-settings',{},form);
  assert.equal(p.dialog(),'Minimum price');
});

test('whatever is asked or signed by the role is of one term of it',()=>{
  const app=readFileSync(new URL('../public/app.mjs',import.meta.url),'utf8');
  assert.ok(app.includes("const adminEpoch=()=>authEpoch+'.'+(state.roleTerm||0);"));
  for (const line of app.split('\n')) if (/(createOperator\w+Actions|createSessionsWatch|loadOperator\w+|refreshOperator\w*|refreshRole)\(\{/.test(line))
    assert.ok(line.includes('getEpoch:adminEpoch')&&!line.includes('()=>authEpoch'),line.trim().slice(0,90));
});
