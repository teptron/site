import test from 'node:test';
import assert from 'node:assert/strict';
import {workWithFeedback,copyWithFeedback} from '../public/feedback.mjs';
import {renderApp} from '../public/views.mjs';
import {ApiError,IntentLedger,RpcClient} from '../public/api.mjs';

const owner='41'+'11'.repeat(20);
function fixture() {
  const confirmation={kind:'wallet',title:'TEP mint',intentId:'stable-mint',
    prepared:{operation_id:'stable-mint',transaction:{txID:'original-id',raw_data_hex:'original-bytes'}},
    details:[['I deposit','50 TRX']]};
  const state={route:'wiki',owner:null,config:{},dashboard:null,pending:[],
    forms:{mint:{},unmint:{}},confirm:confirmation,busy:null,toast:null};
  const toasts=[],renders=[];
  return {state,confirmation,toasts,renders,ui:{
    render:()=>renders.push(renderApp(state)),
    toast:(message,type)=>toasts.push({message,type})
  }};
}

test('pending preflight is visible inside review and blocks duplicate clicks',async()=>{
  const {state,confirmation,toasts,renders,ui}=fixture();
  let release,calls=0;
  const gate=new Promise(resolve=>{release=resolve;});
  const running=workWithFeedback(state,'Checking the wallet and the network…',async()=>{
    calls++;await gate;throw new Error('The node returned HTTP 403.');
  },ui);
  const pending=renders.at(-1);
  assert.match(pending,/aria-busy="true"/);
  assert.match(pending,/role="status"/);
  assert.match(pending,/Checking the wallet and the network…/);
  assert.match(pending,/data-action="confirm-action" disabled/);
  await workWithFeedback(state,'duplicate',async()=>{calls++;},ui);
  assert.equal(calls,1);
  release();await running;
  assert.equal(state.busy,null);assert.equal(state.confirm,confirmation);
  assert.equal(state.confirm.prepared.operation_id,'stable-mint');
  assert.equal(state.confirm.prepared.transaction.raw_data_hex,'original-bytes');
  assert.match(renders.at(-1),/role="alert"/);
  assert.match(renders.at(-1),/The node returned HTTP 403/);
  assert.equal(toasts.length,0);
  assert.equal(calls,1,'failed work is not automatically repeated');
});

test('declined signing remains readable and only an explicit retry reuses the same preparation',async()=>{
  const {state,confirmation,toasts,renders,ui}=fixture();
  let prompts=0;
  const sign=async()=>{prompts++;throw 'Confirmation declined by user';};
  await workWithFeedback(state,'Confirm the operation in the TronLink window…',sign,ui);
  assert.match(confirmation.error,/The signature was rejected/);
  assert.equal(prompts,1);assert.equal(toasts.length,0);
  const original=confirmation.prepared;
  let duringRetry;
  await workWithFeedback(state,'Confirm the operation in the TronLink window…',async()=>{
    duringRetry=state.confirm.error;
    prompts++;assert.equal(state.confirm.prepared,original);
    assert.equal(state.confirm.intentId,'stable-mint');
  },ui);
  assert.equal(duringRetry,null);assert.equal(prompts,2);
  assert.equal(state.confirm,confirmation);assert.equal(state.busy,null);
  assert.ok(!renders.at(-1).includes('role="alert"'));
});

test('provider error text is escaped in the financial dialog',async()=>{
  const {state,renders,ui}=fixture();
  await workWithFeedback(state,'Signature…',async()=>{throw new Error('<script>provider failure</script>');},ui);
  const html=renders.at(-1);
  assert.match(html,/&lt;script&gt;provider failure&lt;\/script&gt;/);
  assert.ok(!html.includes('<script>provider failure'));
  assert.match(html,/aria-busy="false"/);
  assert.ok(!html.includes('data-action="confirm-action" disabled'));
});

test('account invalidation during work cannot restore an old confirmation',async()=>{
  const {state,confirmation,toasts,ui}=fixture();
  await workWithFeedback(state,'Signature…',async()=>{
    state.confirm=null;throw new Error('The account changed.');
  },ui);
  assert.equal(state.confirm,null);assert.equal(confirmation.error,null);
  assert.equal(toasts.length,1);assert.equal(state.busy,null);
});

test('network setup keeps its own visible node diagnostics',async()=>{
  const {state,ui}=fixture();
  state.confirm=null;state.networkDialog=true;
  const error=Object.assign(new Error('HTTP 403'),{nodeUrl:'http://localhost:19200/node'});
  await workWithFeedback(state,'Checking the network…',async()=>{throw error;},ui);
  assert.deepEqual(state.networkError,{message:'HTTP 403',nodeUrl:'http://localhost:19200/node'});
});

test('unknown submitted outcome remains fenced with its original ID and no retry',async()=>{
  const {state,toasts,ui}=fixture(),map=new Map();
  const ledger=new IntentLedger({getItem:key=>map.get(key)||null,setItem:(key,value)=>map.set(key,value)});
  ledger.save({id:'stable-mint',owner,kind:'mint',operationId:'stable-mint',stage:'prepared',status:'prepared_only'});
  let requests=0;
  await workWithFeedback(state,'Passing to the operator…',async()=>{
    requests++;ledger.update('stable-mint',{stage:'unknown',status:'unknown'});
    state.confirm=null;throw new ApiError('The result of sending is unknown.',{code:'transport_unavailable',unknown:true});
  },ui);
  assert.equal(requests,1);assert.equal(state.confirm,null);
  assert.equal(ledger.unresolved(owner)[0].id,'stable-mint');
  // Whether it was carried out is not known, and that is what is said; it is followed in the history.
  assert.deepEqual(toasts.map(t=>t.message),[UNSURE]);assert.equal(state.busy,null);
});

const AWAY='The service is temporarily unavailable. Try again in a minute.';
const UNSURE='The service did not answer. The request may have been carried out: check before you repeat it.';
const silent=()=>{const logged=[];return {logged,log:{error:error=>logged.push(error)}};};
test('a refusal and a service that is away are said in the dialog, the second in the page\'s own words; what is not known is not',async()=>{
  for (const [error,shown] of [
    [new ApiError('the price is below the minimum',{code:'request_rejected'}),/the price is below the minimum/],
    [new ApiError('operator admin authorization required',{code:'admin_required',status:403}),/operator admin authorization required/],
    [new Error('Connect TronLink first.'),/Connect TronLink first/],
  ]) {
    const {state,confirmation,toasts,ui}=fixture(),{logged,log}=silent();
    await workWithFeedback(state,'Preparing…',async()=>{throw error;},{...ui,log});
    assert.match(confirmation.error,shown);assert.equal(toasts.length,0);assert.equal(logged.length,0);
  }
  for (const code of ['transport_unavailable','operator_outcome_unknown','operator_unavailable']) {
    const {state,confirmation,toasts,renders,ui}=fixture(),{logged,log}=silent();
    await workWithFeedback(state,'Preparing…',async()=>{throw new ApiError('node unavailable',{code});},{...ui,log});
    // The dialog stays, ready to be confirmed again, and says so; never the error's own text.
    assert.equal(state.confirm,confirmation);assert.equal(confirmation.error,AWAY);assert.equal(state.busy,null);
    assert.equal(toasts.length,0);assert.equal(logged.length,0);
    assert.ok(renders.at(-1).includes(AWAY)&&!renders.at(-1).includes('node unavailable'));
    assert.ok(!renders.at(-1).includes('data-action="confirm-action" disabled'),'ready again, not busy');
  }
  for (const [code,unknown,said] of [['operator_internal',false,AWAY],['upstream_unavailable',false,AWAY],['upstream_unavailable',true,UNSURE],['operator_outcome_unknown',true,UNSURE],
    ['invalid_response',true,UNSURE],['invalid_response',false,null],['csrf_failed',false,null],['request_failed',false,null]]) {
    const {state,confirmation,toasts,ui}=fixture(),{logged,log}=silent();
    const error=new ApiError('storage failed',{code,unknown});
    await workWithFeedback(state,'Preparing…',async()=>{throw error;},{...ui,log});
    assert.equal(confirmation.error,said,code);assert.equal(toasts.length,0);assert.equal(state.busy,null);
    assert.deepEqual(logged,error.kind==='connection'?[]:[error],'its own text is for the console');
  }
});
test('without a dialog, a refusal and a service that is away become a notice',async()=>{
  const {state,toasts,ui}=fixture(),{logged,log}=silent();state.confirm=null;
  await workWithFeedback(state,'Ending the session…',async()=>{throw new ApiError('lost',{code:'transport_unavailable'});},{...ui,log});
  await workWithFeedback(state,'Ending the session…',async()=>{throw new ApiError('broken',{code:'invalid_response'});},{...ui,log});
  assert.deepEqual(toasts.map(t=>t.message),[AWAY]);assert.equal(logged.length,1);
  await workWithFeedback(state,'Ending the session…',async()=>{throw new ApiError('refused',{code:'request_rejected'});},{...ui,log});
  assert.deepEqual(toasts.map(t=>t.message),[AWAY,'refused']);
});
test('what the server answers to an action reaches the visitor through the client in the page\'s own words',async()=>{
  const secret='signer at 10.0.0.1 is stale';
  for (const [status,body,mutation,said] of [
    [502,{ok:false,error:'operator_outcome_unknown',outcome_unknown:true,message:secret},true,UNSURE],
    [502,{ok:false,error:'operator_outcome_unknown',outcome_unknown:true,message:secret},false,AWAY],
    [503,{ok:false,error:'operator_unavailable',message:secret},false,AWAY],
    [502,{ok:false,error:'upstream_unavailable',message:secret},false,AWAY],
    [200,{ok:false,error:secret,kind:'unavailable'},false,AWAY],
    [200,{ok:false,error:secret,kind:'internal'},false,AWAY],
    [200,{ok:false,error:'syncing',kind:'unavailable'},false,'Synchronizing with the network. Try again in a moment.'],
    [200,{ok:false,error:'the price is below the minimum',kind:'rejected'},false,'the price is below the minimum'],
    [500,{ok:false,error:secret},false,null],
  ]) {
    const {state,confirmation,renders,ui}=fixture(),{log}=silent();let asked=0;
    const api=new RpcClient({fetchImpl:async()=>{asked++;return {ok:status===200,status,headers:new Map(),json:async()=>body};}});
    api.config={csrf_token:'c',network_id:'n',pool:'p'};
    await workWithFeedback(state,'Preparing…',()=>api.rpc('prepare_order',{},{mutation}),{...ui,log});
    assert.equal(confirmation.error,said,JSON.stringify(body));assert.equal(asked,1,'asked once');
    const page=renders.at(-1);
    assert.ok(!page.includes('10.0.0.1')&&(said===null||page.includes(said)),'as it stands on the page');
  }
});
test('the account button says there is no connection in place of Connected, with a red dot, and goes back',()=>{
  const {state}=fixture();state.confirm=null;state.owner=owner;
  assert.match(renderApp(state),/title="Connected">.*?<i class="live-dot"><\/i>/);
  state.offline=true;
  let html=renderApp(state);
  assert.match(html,/title="No connection">.*?<i class="live-dot bad"><\/i>/);assert.ok(!/Connected/.test(html));
  state.owner=null;html=renderApp(state);
  assert.match(html,/account-offline" role="status">No connection</,'under the button for a visitor not signed in');
  state.owner=owner;state.offline=false;
  assert.match(renderApp(state),/Connected/);assert.ok(!/No connection/.test(renderApp(state)));
});

test('copy acknowledgement follows clipboard success and expires promptly',async()=>{
  const notices=[];let release;
  const pending=copyWithFeedback('full-original-order-id',{clipboard:{writeText:async value=>{
    assert.equal(value,'full-original-order-id');await new Promise(resolve=>{release=resolve;});
  }},toast:(...args)=>notices.push(args)});
  assert.deepEqual(notices,[]);release();assert.equal(await pending,true);
  assert.deepEqual(notices,[['Copied','success',{floating:true,duration:1800}]]);
});
test('clipboard failure never reports copied and leaves a manual-copy fallback',async()=>{
  for(const clipboard of [{writeText:async()=>{throw Error('denied');}},{}]){
    const notices=[];
    assert.equal(await copyWithFeedback('full-original-order-id',{clipboard,toast:(...args)=>notices.push(args)}),false);
    assert.equal(notices.length,1);assert.equal(notices[0][1],'warning');
    assert.match(notices[0][0],/Could not copy/);assert.match(notices[0][0],/full-original-order-id/);
    assert.equal(notices[0][2].floating,true);assert.ok(!notices[0][0].includes('Copied'));
  }
});
test('copy popup is an accessible visible status and escapes copied content',()=>{
  const {state}=fixture();state.confirm=null;state.toast={text:'Copied <unsafe>',type:'success',floating:true};
  const html=renderApp(state);assert.match(html,/floating-toast/);assert.match(html,/aria-live="polite" aria-atomic="true"/);
  assert.match(html,/Copied &lt;unsafe&gt;/);assert.ok(!html.includes('Copied <unsafe>'));
});
