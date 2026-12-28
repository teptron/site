// The page while the service is not in step with the network's time: it says so
// in one place and offers nothing that changes anything; what it was told before
// is not kept past a refresh that did not confirm it (how it is read: parts.test.mjs).
import test from 'node:test';
import assert from 'node:assert/strict';
import {checkSync,createSyncWord,inStep,pause,syncNotice,CHANGING} from '../public/sync.mjs';
import {renderApp} from '../public/views.mjs';
import {friendlyError} from '../public/api.mjs';

const word=(state,head=1798000000000,allowed=30000)=>({state,head_time_ms:head,allowed_ms:allowed});

test('the operator\'s word is taken as it is, and what is not one is not known',()=>{
  for (const state of ['ready','syncing','not_set_up','fault']) assert.deepEqual(checkSync(word(state)),word(state));
  // What is not known is null, never a number made up.
  assert.deepEqual(checkSync({state:'not_set_up',head_time_ms:null,allowed_ms:null}),{state:'not_set_up',head_time_ms:null,allowed_ms:null});
  assert.deepEqual(checkSync({state:'syncing'}),{state:'syncing',head_time_ms:null,allowed_ms:null});
  for (const not of [undefined,null,'ready',{},{state:'Ready'},{state:'ok'},{state:'ready',head_time_ms:'1'},{state:'ready',head_time_ms:1,allowed_ms:1.5}])
    assert.equal(checkSync(not),null);
});

test('what is said is taken in the order it was asked for, a word and its absence alike',()=>{
  const state={sync:undefined},said=createSyncWord(state);
  assert.equal(inStep(state),false,'before the first refresh');
  const first=said.ask(),second=said.ask(),third=said.ask();
  assert.equal(said.take(second,word('syncing')),true);
  assert.equal(inStep(state),false);
  // Asked before what is shown: a word or none, it changes nothing.
  assert.equal(said.take(first,word('ready')),false);assert.equal(said.take(first,null),false);
  assert.equal(state.sync.state,'syncing');
  assert.equal(said.take(third,word('ready')),true);
  assert.equal(inStep(state),true);
  // Each asking is answered once.
  assert.equal(said.take(third,null),false);
  // None was given: the ready of before is not kept.
  assert.equal(said.take(said.ask(),null),true);
  assert.equal(state.sync,null);assert.equal(inStep(state),false);
});

test('what changes something is offered again as soon as the service is in step, with no reload',()=>{
  const state={sync:undefined},said=createSyncWord(state);
  const paused=()=>{ const drawn=[{name:'submit'},{name:'withdraw'}];pause({querySelectorAll:()=>drawn},state);return drawn.every(control=>control.disabled===true); };
  for (const [answer,shut] of [[word('not_set_up',null,null),true],[word('ready'),false],[null,true],[word('syncing'),true],[word('ready'),false],[word('fault'),true]]) {
    said.take(said.ask(),answer);
    assert.equal(paused(),shut,answer?.state);
  }
});

test('out of step the page says so once and offers nothing that changes anything',()=>{
  const base={route:'energy',owner:null,config:null,dashboard:null,portfolio:null,tep:null,active:null,pending:[],busy:null,
    toast:null,error:null,networkDialog:false,forms:{rent:{},deposit:{},mint:{},unmint:{},faucet:{}}};
  const shown=sync=>renderApp({...base,sync});
  assert.ok(!shown(undefined).includes('sync-notice'),'nothing before the first refresh');
  assert.ok(!shown(word('ready')).includes('sync-notice'));
  for (const state of ['syncing','not_set_up']) {
    const page=shown(word(state));
    assert.equal(page.split('sync-notice').length,2,state);
    assert.ok(page.includes('<strong>Synchronizing</strong>')&&page.includes('Actions are paused.'),state);
  }
  for (const sync of [word('fault'),null]) {
    const page=shown(sync);
    assert.ok(page.includes('<strong>Service unavailable</strong>')&&page.includes('Actions are paused.'));
  }
  // No inner part of the service is named to a visitor.
  for (const sync of [word('syncing'),word('fault'),null]) assert.ok(!/operator|indexer|node|signer|window/i.test(syncNotice({sync})));
  assert.equal(syncNotice({sync:word('ready')}),'');

  // What is drawn is paused: every form's button and every changing action; nothing else.
  const controls=[{name:'submit'},{name:'cancel-order'},{name:'withdraw'}];
  let asked=null;
  const root={querySelectorAll:selector=>{asked=selector;return controls;}};
  pause(root,{sync:word('ready')});
  assert.equal(asked,null);assert.ok(controls.every(control=>control.disabled===undefined));
  for (const sync of [undefined,null,word('syncing'),word('not_set_up'),word('fault')]) {
    for (const control of controls) delete control.disabled;
    pause(root,{sync});
    assert.ok(controls.every(control=>control.disabled===true));
  }
  assert.ok(asked.includes('form[data-form] [type="submit"]'));
  for (const action of CHANGING) assert.ok(asked.includes('[data-action="'+action+'"]'),action);
  for (const reading of ['connect','disconnect','refresh','op-toggle','copy','market-page','account-form','edit-order'])
    assert.ok(!asked.includes('"'+reading+'"'),reading);
});

test('a refusal for being out of step is told to the visitor in plain words',()=>{
  assert.equal(friendlyError(new Error('syncing')),'Synchronizing with the network. Try again in a moment.');
});
