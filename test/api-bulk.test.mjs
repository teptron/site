import test from 'node:test';
import assert from 'node:assert/strict';
import {RpcClient,PAGE_SLOTS,ApiError,errorKind,shownError,friendlyError} from '../public/api.mjs';

const config={csrf_token:'c',network_id:'1'.repeat(64),pool:'41'+'2'.repeat(40)};
const reply=(body,status=200)=>({ok:status>=200&&status<300,status,json:async()=>body});
const tick=()=>new Promise(resolve=>setTimeout(resolve,0));

test('reads asked for in the same turn leave in one request and each gets its own answer',async()=>{
  const sent=[];
  const api=new RpcClient({fetchImpl:async(_url,options)=>{
    const body=JSON.parse(options.body);sent.push(body);
    return reply(body.map(call=>call.method==='get_operator_dashboard'
      ? {id:call.id,ok:false,error:{code:'admin_required',message:'operator admin authorization required'},status:403}
      : {id:call.id,ok:true,result:{method:call.method},status:200}));
  }});
  api.config=config;
  const asked=[api.rpc('get_dashboard'),api.rpc('get_portfolio',{owner:'x'}),api.rpc('get_operator_dashboard')];
  const [dashboard,portfolio,admin]=await Promise.allSettled(asked);
  assert.equal(sent.length,1);
  assert.deepEqual(sent[0].map(c=>c.method),['get_dashboard','get_portfolio','get_operator_dashboard']);
  assert.deepEqual(dashboard.value,{method:'get_dashboard'});
  assert.deepEqual(portfolio.value,{method:'get_portfolio'});
  // One refused call does not take the others with it.
  assert.equal(admin.status,'rejected');
  assert.equal(admin.reason.code,'admin_required');
  assert.equal(admin.reason.status,403);
});

test('a single read goes as before, and what changes something always goes alone',async()=>{
  const sent=[];
  const api=new RpcClient({fetchImpl:async(_url,options)=>{
    const body=JSON.parse(options.body);sent.push(body);
    return reply(Array.isArray(body)?body.map(c=>({id:c.id,ok:true,result:{},status:200})):{id:body.id,ok:true,result:{alone:true}});
  }});
  api.config=config;
  assert.deepEqual(await api.rpc('get_dashboard'),{alone:true});
  assert.ok(!Array.isArray(sent[0]));
  await Promise.all([api.rpc('place_order',{},{mutation:true}),api.rpc('login',{}),api.rpc('get_book'),
    api.rpc('cancel_order',{},{authorization:{owner:'x'}})]);
  // The mutation, the login and the signed call each alone; the read alone too, as nothing joined it.
  assert.equal(sent.length,5);
  assert.ok(sent.every(body=>!Array.isArray(body)));
});

test('no more requests than places are in flight; what waits leaves together on the next free one',async()=>{
  const sent=[],release=[];
  const api=new RpcClient({fetchImpl:(_url,options)=>new Promise(resolve=>{
    const body=JSON.parse(options.body);sent.push(body);
    release.push(()=>resolve(reply(Array.isArray(body)?body.map(c=>({id:c.id,ok:true,result:c.method,status:200})):{id:body.id,ok:true,result:body.method})));
  })});
  api.config=config;
  const asked=[];
  for (let i=0;i<PAGE_SLOTS;i++) { asked.push(api.rpc('read_'+i)); await tick(); }
  assert.equal(sent.length,PAGE_SLOTS);
  asked.push(api.rpc('late_a')); await tick();
  asked.push(api.rpc('late_b')); await tick();
  assert.equal(sent.length,PAGE_SLOTS,'every place is taken: nothing more is sent');
  release[0](); await tick(); await tick();
  assert.equal(sent.length,PAGE_SLOTS+1);
  assert.deepEqual(sent[PAGE_SLOTS].map(c=>c.method),['late_a','late_b']);
  release.slice(1).forEach(r=>r());
  assert.deepEqual(await Promise.all(asked),[...Array(PAGE_SLOTS).keys()].map(i=>'read_'+i).concat(['late_a','late_b']));
});

test('an ended session in a bulk is reported once; a lost bulk fails each read as a lost read',async()=>{
  let ended=0;
  const api=new RpcClient({onUnauthorized:()=>ended++,fetchImpl:async(_url,options)=>reply(JSON.parse(options.body)
    .map(c=>({id:c.id,ok:false,error:'session_required',status:401})))});
  api.config=config;
  const results=await Promise.allSettled([api.rpc('get_order_history'),api.rpc('get_operation_list')]);
  assert.deepEqual(results.map(r=>r.reason.code),['unauthorized','unauthorized']);
  assert.equal(ended,1);
  const offline=new RpcClient({fetchImpl:async()=>{throw new Error('offline');}});
  offline.config=config;
  const lost=await Promise.allSettled([offline.rpc('get_dashboard'),offline.rpc('get_book')]);
  assert.deepEqual(lost.map(r=>[r.reason.code,r.reason.unknown]),[['transport_unavailable',false],['transport_unavailable',false]]);
  // An answer that does not match what was asked is not taken for it.
  const mixed=new RpcClient({fetchImpl:async(_url,options)=>reply(JSON.parse(options.body).reverse().map(c=>({id:c.id,ok:true,result:1,status:200})))});
  mixed.config=config;
  const swapped=await Promise.allSettled([mixed.rpc('a'),mixed.rpc('b')]);
  assert.deepEqual(swapped.map(r=>r.reason?.code),['invalid_response','invalid_response']);
});

test('each error says whether the call was refused, could not be asked, or failed unexpectedly',async()=>{
  const answers={
    refused:{ok:false,error:'the price is below the minimum',kind:'rejected'},
    legacy:{ok:false,error:'insufficient free deposit'},
    unavailable:{ok:false,error:'node unavailable',kind:'unavailable'},
    internal:{ok:false,error:'database is locked',kind:'internal'},
    admin:{ok:false,error:{code:'admin_required',message:'operator admin authorization required'},status:403},
    web_lost:{ok:false,error:'operator_outcome_unknown',outcome_unknown:true,status:502},
    web_refused:{ok:false,error:'csrf_failed',status:403},
    broken:{ok:true},
  };
  const api=new RpcClient({fetchImpl:async(_url,options)=>reply(JSON.parse(options.body)
    .map(c=>({id:c.id,status:200,...answers[c.method]})))});
  api.config=config;
  const names=Object.keys(answers);
  const results=await Promise.allSettled(names.map(name=>api.rpc(name)));
  const seen=Object.fromEntries(names.map((name,i)=>[name,[results[i].reason.code,errorKind(results[i].reason)]]));
  assert.deepEqual(seen,{
    refused:['request_rejected','operation'],legacy:['request_rejected','operation'],
    unavailable:['operator_unavailable','connection'],internal:['operator_internal','unexpected'],
    admin:['admin_required','operation'],web_lost:['operator_outcome_unknown','connection'],
    web_refused:['csrf_failed','unexpected'],broken:['invalid_response','unexpected'],
  });
  // The operator's refusal keeps its text; the web server's code is never shown as a text.
  assert.equal(results[0].reason.message,'the price is below the minimum');
  const logged=[],console_=globalThis.console;
  globalThis.console={...console_,error:e=>logged.push(e)};
  try {
    assert.equal(shownError(results[0].reason),'the price is below the minimum');
    for (const i of [2,3]) assert.equal(shownError(results[i].reason),'The service is temporarily unavailable. Try again in a minute.');
    assert.equal(shownError(results[6].reason),null);
    assert.equal(shownError(new Error('Connect TronLink first.')),'Connect TronLink first.');
  } finally { globalThis.console=console_; }
  assert.deepEqual(logged,[results[3].reason,results[6].reason]);
  // A mutation the server lost stays unknown, never resent.
  const single=new RpcClient({fetchImpl:async()=>reply({error:'operator_outcome_unknown'},502)});
  single.config=config;
  await assert.rejects(single.rpc('submit_wallet',{}, {mutation:true}),e=>e instanceof ApiError&&e.unknown&&e.kind==='connection');
});

test('the client says when the server stops answering and when it answers again',async()=>{
  const seen=[];let mode='ok';
  const api=new RpcClient({onConnection:ok=>seen.push(ok),fetchImpl:async(_url,options)=>{
    if (mode==='down') throw new TypeError('Failed to fetch');
    const body=JSON.parse(options.body);
    const one=c=>mode==='node'?{id:c.id,ok:false,error:'node unavailable',kind:'unavailable'}
      :mode==='refused'?{id:c.id,ok:false,error:'no',kind:'rejected'}:{id:c.id,ok:true,result:1};
    return reply(Array.isArray(body)?body.map(c=>({...one(c),status:200})):one(body));
  }});
  api.config=config;
  await api.rpc('get_dashboard');
  mode='down';await assert.rejects(api.rpc('get_dashboard'));
  await assert.rejects(Promise.all([api.rpc('a'),api.rpc('b')]));
  mode='node';await assert.rejects(api.rpc('get_dashboard'));
  mode='refused';await assert.rejects(api.rpc('get_dashboard'));
  mode='ok';await Promise.all([api.rpc('a'),api.rpc('b')]);
  assert.deepEqual(seen,[true,false,false,false,true,true,true]);
});
test('a read the indexer could not make is told without its code, which the client keeps; a refusal of a cursor stays as it is',async()=>{
  for (const [code,said] of [['history_query_failed','We couldn’t load the requested data.'],['active_query_failed','We couldn’t load the requested data.'],
    ['operations_query_failed','We couldn’t load the requested data.'],['invalid_cursor','invalid_cursor'],['cursor_invalidated','cursor_invalidated']]) {
    const api=new RpcClient({fetchImpl:async()=>({ok:true,status:200,headers:new Map(),json:async()=>({ok:false,error:code,kind:'rejected'})})});
    api.config={csrf_token:'c',network_id:'n',pool:'p'};
    const error=await api.rpc('get_delegation_history',{}).then(()=>assert.fail('refused'),error=>error);
    assert.equal(error.message,code);assert.equal(error.code,'request_rejected');assert.equal(errorKind(error),'operation');
    assert.equal(friendlyError(error),said);assert.equal(shownError(error),said);
  }
});
