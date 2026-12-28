// A failed read of data (not an action the visitor asked for) is never told on
// the page: a lost connection is the account line's, anything else goes to the
// console, and what was shown before stays.
import test from 'node:test';
import assert from 'node:assert/strict';
import {openPage} from './page-fixture.mjs';
import {ApiError,readFailed,ScopeChanged} from '../public/api.mjs';
import {createOperationActions,initOperations,operationsCard} from '../public/operations.mjs';
import {renderApp} from '../public/views.mjs';
function capture() {
  const errors=[];const original=console.error;console.error=e=>errors.push(e);
  return {errors,restore:()=>{console.error=original;}};
}
const connection=()=>new ApiError('No connection',{code:'transport_unavailable'});
const refusal=()=>new ApiError('NAV history does not match solid anchor',{code:'request_rejected'});
const internal=()=>new ApiError('failure',{code:'operator_internal'});
test('readFailed says nothing; only what is not a lost connection goes to the console',()=>{
  const c=capture();
  try {
    for(const error of [connection(),refusal(),internal(),new Error('broken')]) assert.equal(readFailed(error),undefined);
  } finally {c.restore();}
  assert.equal(c.errors.length,3);
  assert.ok(!c.errors.some(e=>e.code==='transport_unavailable'));
  assert.equal(new ScopeChanged().message,'The network or the pool changed. Reload the page.');
});
test('a failed reload of the operation list keeps the rows shown and no error text',async()=>{
  const row={id:'op1',type:'deposit',status:'pending',steps:[]};
  const page={schema:1,scope:'mine',rows:[row],total:1,next:null};
  for(const error of [connection(),refusal(),internal()]){
    const state={owner:'41'+'a'.repeat(40),route:'account'};initOperations(state);
    let fail=false;
    const api={rpc:async(_method,params)=>{if(fail)throw error;return {...page,scope:params.scope};}};
    const actions=createOperationActions({state,api,getEpoch:()=>0,render:()=>{}});
    const c=capture();
    try {
      await actions.load('history');
      const l=state.ops.lists.get('history');
      const shown=l.data;assert.ok(shown);
      fail=true;await actions.load('history');
      assert.equal(l.data,shown);assert.equal(l.error,null);
      assert.ok(!operationsCard(state,'history').includes('role="alert"'));
    } finally {c.restore();}
  }
});
test('the page notice says only what the visitor can act on, never a read failure',()=>{
  const state={route:'energy',owner:null,config:null,dashboard:null,portfolio:null,tep:null,active:null,pending:[],busy:null,
    toast:null,error:null,networkDialog:false,forms:{rent:{},deposit:{},mint:{},unmint:{},faucet:{}}};
  assert.ok(!renderApp(state).includes('Could not refresh'));
  const reload=renderApp({...state,error:new ScopeChanged().message});
  assert.ok(reload.includes('Reload the page'));assert.ok(!reload.includes('Could not refresh'));
});

for (const [how,again] of [['the timer',p=>p.tick()],['Refresh',p=>p.click('refresh')],['coming back to the page',p=>p.seen(true)]])
  test('a page that could not load at first is loaded by '+how,async()=>{
    const p=await openPage({down:true});
    try {
      assert.ok(p.html.includes('The page could not load. Try again in a moment.'));
      await again(p);
      assert.ok(p.html.includes('The page could not load.')&&!p.requests.length);
      p.down=false;await again(p);
      assert.ok(!p.html.includes('could not load')&&p.count('get_dashboard')===1&&p.html.includes('data-form="rent"'));
      // Loaded once: from then on it is refreshed as any other.
      await again(p);assert.equal(p.configs,3);
    } finally { p.close(); }
  });
