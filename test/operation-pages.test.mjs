// The cursors of an operation list are of the request they were made for:
// another size, filter or owner is another list, and until its first page is
// shown neither Back nor Next goes by the old cursors.
import test from 'node:test';
import assert from 'node:assert/strict';
import {createOperationActions,initOperations} from '../public/operations.mjs';
import {ApiError} from '../public/api.mjs';

const owner='41'+'a'.repeat(40);
// An operator whose answers the test lets go one by one.
function operator() {
  const calls=[];
  const api={rpc:(_method,params)=>new Promise((resolve,reject)=>calls.push({params,resolve,reject}))};
  const answer=(call,next,rows=2)=>call.resolve({schema:1,scope:call.params.scope,total:60,next,
    rows:Array.from({length:rows},(_,i)=>({id:'r'+i,type:'rent',status:'success',steps:[]}))});
  return {calls,api,answer};
}
const tick=()=>new Promise(r=>setImmediate(r));
function setup(api) {
  const state={owner,route:'account'};initOperations(state);
  return {state,actions:createOperationActions({state,api,getEpoch:()=>1,render:()=>{}})};
}

test('another size: Next waits for the first page of the new size and goes by its next',async()=>{
  const {calls,api,answer}=operator(),{state,actions}=setup(api);
  const old={key:10,id:'old'},fresh={key:5,id:'fresh'};
  const first=actions.load('ordersDone');answer(calls[0],old);await first;
  const l=state.ops.lists.get('ordersDone');
  const resized=actions.limit('ordersDone',50);
  assert.equal(calls[1].params.limit,50);assert.equal(calls[1].params.after,undefined);
  // Next and Back by the 20's cursors are not taken.
  await actions.page('ordersDone',1);await actions.page('ordersDone',-1);
  assert.equal(calls.length,2);
  answer(calls[1],fresh);await resized;
  assert.deepEqual(l.stack,[null]);
  const next=actions.page('ordersDone',1);
  assert.deepEqual(calls[2].params,{...calls[1].params,after:fresh});
  answer(calls[2],null);await next;
  assert.deepEqual(l.stack,[null,fresh]);
});

test('the choice of types of Activity is a new list for both its tables',async()=>{
  const {calls,api,answer}=operator(),{state,actions}=setup(api);
  const loads=[actions.load('history'),actions.load('historyDone')];
  answer(calls[0],{key:9,id:'p'});answer(calls[1],{key:8,id:'d'});await Promise.all(loads);
  // Deep in the completed ones.
  const deeper=actions.page('historyDone',1);answer(calls[2],{key:7,id:'d2'});await deeper;
  assert.equal(state.ops.lists.get('historyDone').stack.length,2);
  const filtered=actions.filter('history','type','rent',false);
  assert.equal(calls.length,5);
  for(const call of calls.slice(3)){assert.equal(call.params.after,undefined);assert.ok(!call.params.types.includes('rent'));}
  for(const key of ['history','historyDone'])for(const step of [1,-1])await actions.page(key,step);
  assert.equal(calls.length,5,'no page by the cursors of the old choice');
  answer(calls[3],{key:3,id:'p3'});answer(calls[4],{key:2,id:'d3'});await filtered;
  assert.deepEqual(state.ops.lists.get('historyDone').stack,[null]);
  const next=actions.page('historyDone',1);
  assert.deepEqual(calls[5].params.after,{key:2,id:'d3'});assert.ok(!calls[5].params.types.includes('rent'));
  answer(calls[5],null);await next;
});

test('a choice whose first page failed goes by no old cursor; a failed Next of the same list keeps its page',async()=>{
  const {calls,api,answer}=operator(),{state,actions}=setup(api);
  const first=actions.load('ordersDone');answer(calls[0],{key:10,id:'a'});await first;
  const l=state.ops.lists.get('ordersDone');
  // A Next that fails: the page shown, its cursors and its Next stay.
  const shown=l.data,next=actions.page('ordersDone',1);
  calls[1].reject(new ApiError('No connection',{code:'transport_unavailable'}));await next;
  assert.equal(l.data,shown);assert.deepEqual(l.stack,[null]);
  const again=actions.page('ordersDone',1);assert.deepEqual(calls[2].params.after,{key:10,id:'a'});
  answer(calls[2],null);await again;assert.equal(l.stack.length,2);
  // Another size whose first page fails: no Back or Next by the old ones,
  // and the refresh asks the first page of the new size.
  const resized=actions.limit('ordersDone',100);
  calls[3].reject(new ApiError('No connection',{code:'transport_unavailable'}));await resized;
  for(const step of [1,-1])await actions.page('ordersDone',step);
  assert.equal(calls.length,4);
  const refresh=actions.refreshVisible();
  // ordersDone is not on the account page: ask it as the refresh of its own page does.
  state.route='energy';const own=actions.refreshVisible();
  await tick();
  const asked=calls.slice(4).filter(c=>c.params.sort==='ended'&&c.params.types?.[0]==='rent');
  assert.equal(asked.length,1);assert.equal(asked[0].params.limit,100);assert.equal(asked[0].params.after,undefined);
  for(const call of calls.slice(4))answer(call,{key:1,id:'z'});
  await Promise.all([refresh,own]);
  assert.deepEqual(l.stack,[null]);assert.equal(l.data.next.id,'z');
});
