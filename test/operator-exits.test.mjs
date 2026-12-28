import test from 'node:test';
import assert from 'node:assert/strict';
import {ApiError} from '../public/api.mjs';
import {checkOperatorExits,refreshOperatorExits,turnOperatorExits,operatorExitsView,EXITS_PAGE} from '../public/operator-exits.mjs';
import {checkOperatorDashboard} from '../public/operator.mjs';
import {renderOperatorPage} from '../public/operator-view.mjs';
import {OWNER,SR,CONFIG,dashboard} from './operator-fixture.mjs';
const OTHER='41'+'77'.repeat(20);
const row=(id,more={})=>({id:String(id),owner:OTHER,assets_sun:'5000000',stage:'waiting_resource',status:'waiting_resource',...more});
const board=(more={})=>({...dashboard(),exit_requests:{count:'45',open_total_sun:'60012000000',open_by_stage_sun:{ready:'60000000000',unstaking:'5000000',waiting_resource:'7000000'},...more}});
/// The operator with `ids` open, answering by pages as it does.
function fixture(ids) {
  const state={owner:OWNER,isAdmin:true,route:'operator',operator:board(),config:{...CONFIG},forms:{'operator-vote':{votes:[{sr:SR,count:'1'}],fee:'30'},'operator-claim-stake':{fee:'30'}},operatorIntents:[]};
  const f={state,ids,calls:[],refuse:null,epoch:0};
  f.deps={state,getEpoch:()=>f.epoch,api:{rpc:async(method,params)=>{
    f.calls.push([method,params]);if(f.refuse)throw f.refuse;
    const left=f.ids.filter(id=>id>Number(params.after??0)),rows=left.slice(0,params.limit);
    return {schema:1,total:f.ids.length,limit:params.limit,next:left.length>rows.length?String(rows[rows.length-1]):null,rows:rows.map(id=>row(id))};
  }}};
  f.shown=()=>state.operatorExits.data.rows.map(one=>Number(one.id));
  return f;
}
const count=n=>Array.from({length:n},(_,i)=>i+1);
test('the exit requests are shown by pages of twenty, forward and back, and read anew where they stand',async()=>{
  const f=fixture(count(45));
  assert.deepEqual(await refreshOperatorExits(f.deps),{updated:true});
  assert.deepEqual([f.calls[0],f.shown().length],[['get_operator_exits',{limit:EXITS_PAGE}],20]);
  assert.deepEqual(await turnOperatorExits(f.deps,-1),{skipped:true});
  await turnOperatorExits(f.deps,1);await turnOperatorExits(f.deps,1);
  assert.deepEqual([f.calls.at(-1)[1].after,f.shown()],['40',[41,42,43,44,45]]);
  const calls=f.calls.length;assert.deepEqual(await turnOperatorExits(f.deps,1),{skipped:true});assert.equal(f.calls.length,calls);
  await turnOperatorExits(f.deps,-1);
  f.ids=f.ids.filter(id=>id!==25);await refreshOperatorExits(f.deps);
  assert.deepEqual([f.shown()[0],f.shown().includes(25),f.shown().at(-1)],[21,false,41],'the same place, as it is now');
});
test('the requests are read on the page that shows them alone, and what fails leaves what was shown',async()=>{
  const f=fixture(count(3));
  for(const other of [{route:'energy'},{operatorTab:'users'},{isAdmin:false}]) assert.deepEqual(await refreshOperatorExits({...f.deps,state:{...f.state,...other}}),{skipped:true});
  assert.equal(f.calls.length,0);
  await refreshOperatorExits(f.deps);
  f.refuse=new ApiError('the operator is away',{status:503});assert.deepEqual(await refreshOperatorExits(f.deps),{failed:true});
  assert.deepEqual(f.shown(),[1,2,3]);
});
/// Whatever the background asks meanwhile, the page turned to is the one that is shown, and it is read anew after.
test('a page turned to is not lost to a refresh, whichever is asked or answers first',async()=>{
  for(const step of [1,-1]) for(const turnFirst of [true,false]) for(const order of ['in turn','the other way']) {
    const what=[step,turnFirst,order].join(' '),f=fixture(count(60)),to=21;
    await refreshOperatorExits(f.deps);if(step<0){await turnOperatorExits(f.deps,1);await turnOperatorExits(f.deps,1);}
    assert.equal(f.shown()[0],step>0?1:41,what);
    const answer=f.deps.api.rpc,held=[];
    f.deps.api.rpc=(method,params)=>new Promise((done,fail)=>held.push(()=>answer(method,params).then(done,fail)));
    const before=f.calls.length,work=turnFirst?[turnOperatorExits(f.deps,step),refreshOperatorExits(f.deps)]:[refreshOperatorExits(f.deps),turnOperatorExits(f.deps,step)];
    if(turnFirst)work.push(refreshOperatorExits(f.deps));
    const all=Promise.all(work);let over=false;all.then(()=>{over=true;});
    f.ids=f.ids.filter(id=>id!==25);
    for(let n=0;n<20&&!over;n++){ if(held.length)(order==='in turn'?held.shift():held.pop())();await new Promise(done=>setTimeout(done)); }
    assert.ok(over,what);assert.deepEqual([f.shown()[0],f.shown().includes(25)],[to,false],what);
    assert.equal(f.calls.length-before,2,what+': the page turned to, and it anew or the one before it, once');
    assert.equal(f.calls.at(turnFirst||order==='in turn'?-1:-2)[1].after,'20',what);
  }
});
test('a turn that fails leaves the page, which is then read anew; under another role nothing of before is taken',async()=>{
  const f=fixture(count(45));await refreshOperatorExits(f.deps);
  const answer=f.deps.api.rpc;let go;
  const hold=()=>{ f.deps.api.rpc=()=>new Promise((done,fail)=>{ go=refuse=>{ f.deps.api.rpc=answer;refuse?fail(refuse):answer('get_operator_exits',{limit:EXITS_PAGE,after:'20'}).then(done); }; }); };
  hold();let turn=turnOperatorExits(f.deps,1),refresh=refreshOperatorExits(f.deps);
  f.ids=f.ids.slice(1);go(new ApiError('away',{status:503}));
  assert.deepEqual([await turn,await refresh,f.shown()[0]],[{failed:true},{updated:true},2]);
  hold();turn=turnOperatorExits(f.deps,1);refresh=refreshOperatorExits(f.deps);const calls=f.calls.length;
  f.epoch=1;f.state.operatorExits=null;go();
  assert.deepEqual([await turn,await refresh,f.state.operatorExits],[{discarded:true},{discarded:true},null]);
  assert.equal(f.calls.length-calls,1,'the late answer alone');
});
test('a page is taken whole or not at all',()=>{
  const page=(rows,more={})=>({schema:1,total:9,limit:20,next:null,rows,...more});
  assert.ok(checkOperatorExits(page([row(3),row(10)],{next:'10'}),'2'));
  for(const bad of [null,page([row(3),row(3)]),page([row(2)]),page([row(3,{owner:'x'})]),page([row(3,{assets_sun:5})]),page([row(3,{stage:'gone'})]),page([row(3)],{next:'4'}),
    page([],{next:'4'}),page([row(3)],{total:0}),page([row(3)],{schema:2})]) assert.throws(()=>checkOperatorExits(bad,'2'));
});
test('the operator sees the sums of all requests, a page of them with owner and step, below the votes and above the tasks',async()=>{
  const f=fixture(count(45));await refreshOperatorExits(f.deps);
  f.state.operatorExits.data.rows.splice(0,2,row(1,{assets_sun:'60000000000',stage:'ready'}),row(2,{stage:'unstaking'}));
  const html=renderOperatorPage(f.state),at=text=>{ const i=html.indexOf(text);assert.ok(i>=0,text);return i; };
  for(const text of ['Total in progress','Waiting for the resource to be released','Ready to claim','№ 1<','№ 20<','<span class="count">45</span>','data-action="exits-page"']) at(text);
  assert.deepEqual([...html.matchAll(/<h2>(.*?)<\/h2>/g)].map(found=>found[1]).slice(-2),['Exit requests','Current and recent tasks']);
  f.state.operator=board({count:'0',open_total_sun:'0'});f.state.operatorExits.data={schema:1,total:0,limit:20,next:null,rows:[]};
  assert.match(operatorExitsView(f.state),/There are no open exit requests/);
  f.state.operator=dashboard();assert.match(operatorExitsView(f.state),/The list of requests is unavailable right now/);
  const told=board();assert.equal(checkOperatorDashboard(told,OWNER,CONFIG),told);
  assert.throws(()=>checkOperatorDashboard(board({count:45}),OWNER,CONFIG));
});
