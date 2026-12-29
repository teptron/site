// The wiki: its links, its examples, and the switch of the links to the source code.
import test from 'node:test';
import assert from 'node:assert/strict';
import {renderApp} from '../public/views.mjs';
import {wikiPlace} from '../public/wiki.mjs';
import {GITHUB,rich,code} from '../public/wiki/text.mjs';
import {LINKS} from '../public/wiki/links.mjs';
import {EXAMPLES,ORDER_TERMS} from '../public/wiki/api.mjs';
import {rentTerms} from '../public/forms.mjs';
import {tronAddress} from '../public/format.mjs';
import {loginSigningMessage,orderSigningMessage,withdrawalSigningMessage,webActionSigningMessage,readableSigningText} from '../public/signing.mjs';
import {openPage,settle,dashboard} from './page-fixture.mjs';
import {POOL,REWARDS,NET,PRIVATE,state,ids,whole,main,text,entry} from './wiki-fixture.mjs';
import {run,taken,listed,mintBody} from './program-fixture.mjs';

const OWNER='41'+'ab'.repeat(20);
test('the examples to sign are the very texts the site signs',()=>{
  const {signIn,order,withdrawal,action}=EXAMPLES;
  assert.equal(signIn.message,loginSigningMessage(signIn));
  assert.equal(order.signing_message,orderSigningMessage(order.grant));
  assert.equal(withdrawal.signing_message,withdrawalSigningMessage(withdrawal.withdrawal));
  assert.equal(action.message,webActionSigningMessage(action));
  for (const one of [signIn.message,order.signing_message,withdrawal.signing_message,action.message]) assert.equal(readableSigningText(one),one);
  const said=text(whole());
  for (const line of signIn.message.split('\n')) assert.ok(said.includes(line),line);
});

const SAID=['get_time','login','prepare_wallet','submit_wallet','get_wallet_submission','get_operation_list'];

test('the program of the API signs in, keeps the names of its transaction, hands it in once and sees it to its end',async()=>{
  const plain=await run({});
  assert.equal(plain.failed,null);assert.deepEqual(plain.methods,SAID);assert.deepEqual(plain.files,['kept','gone']);
  assert.deepEqual(plain.calls.map(call=>call.token),[undefined,undefined,...Array(4).fill('Bearer token-1')]);
  const [,,prepared,handed,asked,listed]=plain.calls;
  assert.notEqual(prepared.id,handed.id);assert.equal(handed.params.operation_id,prepared.id);assert.equal(asked.params.operation_id,prepared.id);
  assert.equal(prepared.kept,undefined);
  assert.deepEqual(JSON.parse(handed.kept),{network_id:NET,pool:POOL,owner:'41'+'ab'.repeat(20),operation_id:prepared.id,txid:'cd'.repeat(32)},'kept before it is handed in');
  assert.equal(listed.params.id,'cd'.repeat(32));
});

test('whatever is lost, the program asks and never hands in or makes another',async()=>{
  const no=(status,reply)=>()=>({status,reply}),error=(code,more={})=>({ok:false,error:code,...more});
  for (const lost of [()=>({lost:true}),no(502,error('operator_outcome_unknown',{outcome_unknown:true})),no(502,error('operator_unavailable')),no(502,undefined),no(200,null),no(200,undefined),
    no(200,error('x',{kind:'internal'})),no(200,error('x',{kind:'rejected'})),no(200,{ok:true}),no(401,error('session_required'))]) {
    const got=await run({submit_wallet:lost,get_wallet_submission:({params},before)=>before<2?{operation_id:params.operation_id,state:'open'}:undefined});
    assert.equal(got.failed,null);assert.deepEqual(got.files,['kept','gone']);
    assert.equal(got.methods.filter(name=>name==='get_wallet_submission').length,3,'open is waited out');
    assert.equal(got.methods.filter(name=>name==='prepare_wallet').length,1);
  }
  // Not taken: only now may another be made, and not by itself.
  const closed=await run({submit_wallet:()=>({lost:true}),get_wallet_submission:({params})=>({operation_id:params.operation_id,state:'closed'})});
  assert.match(closed.failed.message,/^Not taken/);assert.deepEqual(closed.methods,SAID.slice(0,5));assert.deepEqual(closed.kept,{});
  // Questions that got no answer are asked again, whatever came in its place.
  for (const lost of [()=>({lost:true}),no(503,error('operator_unavailable')),no(502,error('operator_unavailable')),no(429,error('slow')),no(200,null),no(200,[]),no(200,error('syncing',{kind:'unavailable'}))])
    for (const method of ['get_time','login','prepare_wallet','get_wallet_submission','get_operation_list']) {
      const got=await run({[method]:(call,before)=>before<2?lost():undefined},{});
      // The usual answer is what `run` gives where nothing else is said.
      assert.ok(got.methods.filter(name=>name===method).length>=3,method);
    }
});

test('an answer about something else, or not whole, tells the program nothing: it asks again and keeps its file',async()=>{
  const TX='cd'.repeat(32),other='ef'.repeat(32),BODY=mintBody(OWNER,POOL);
  const said=value=>({...BODY,raw_data:{contract:[{type:'TriggerSmartContract',parameter:{value}}]}}),right=BODY.raw_data.contract[0].parameter.value;
  const steps=(id,all)=>({operation:{id,type:'mint',status:'success',steps:all}});
  const wrong={
    prepare_wallet:[()=>({operation_id:'other-mint',transaction:BODY}),({id})=>({operation_id:id,transaction:{...BODY,txID:[TX]}}),({id})=>({operation_id:id,transaction:{txID:TX}}),
      ...[null,[],{},{contract:[]},{contract:{}},{contract:[null]},{contract:[{type:'TransferContract',parameter:right}]},{contract:[{type:'TriggerSmartContract'}]},{contract:Array(2).fill(BODY.raw_data.contract[0])}]
        .map(raw_data=>({id})=>({operation_id:id,transaction:{...BODY,raw_data}})),
      ...[{call_value:11000000},{call_value:'10000000'},{contract_address:REWARDS},{owner_address:REWARDS},{data:right.data.slice(0,-1)+'0'},{data:right.data+'00'},{token_id:1000001,call_token_value:1}]
        .map(other=>({id})=>({operation_id:id,transaction:said({...right,...other})})),
      ({id})=>({operation_id:id,transaction:{...BODY,raw_data_hex:'0b'}}),({id})=>({operation_id:id}),({id})=>({operation_id:id,transaction:null}),({id})=>({operation_id:id,transaction:{raw_data_hex:'0a'}})],
    get_wallet_submission:[()=>({operation_id:'other-mint',state:'closed'}),()=>({state:'closed'}),()=>taken('other-mint',TX),({params})=>taken(params.operation_id,other),
      ({params})=>({...taken('other-mint',TX),operation_id:params.operation_id}),({params})=>({operation_id:params.operation_id,state:'taken'}),({params})=>({operation_id:params.operation_id}),()=>[]],
    get_operation_list:[({params})=>listed(params.id,'success',{state:'solid',txid:other}),({params})=>listed(params.id,'failed',{state:'failed',final:true,txid:other}),
      ({params})=>listed(params.id,'success',{state:'solid',txid:undefined}),({params})=>listed(params.id,'success',{state:'solid',txid:[params.id]}),
      ({params})=>steps(params.id,{}),({params})=>steps(params.id,[null]),({params})=>steps(params.id,'request'),({params})=>steps(params.id,Array(2).fill({key:'request',state:'solid',txid:params.id})),
      ()=>listed(other,'success',{state:'solid'}),()=>listed(other,'failed',{state:'failed',final:true}),({params})=>({operation:{id:params.id,steps:[]}}),
      ({params})=>({operation:{id:params.id,type:'mint',status:'success',steps:[]}}),({params})=>({operation:{id:params.id,type:'mint',status:'success'}}),()=>({}),
      ({params})=>listed(params.id,'success',{state:'done'}),({params})=>listed(params.id,'success',{key:'payout',state:'solid'}),({params})=>listed(params.id,'failed',{state:'failed'}),
      ({params})=>({operation:{...listed(params.id,'success',{state:'solid'}).operation,type:'redeem'}})],
  };
  for (const [method,answers] of Object.entries(wrong)) for (const answer of answers) {
    const got=await run({submit_wallet:()=>({lost:true}),[method]:(call,before)=>before<2?answer(call):undefined}),about=method+' '+answer;
    assert.equal(got.failed,null,about+' '+got.failed);assert.deepEqual(got.files,['kept','gone'],about);
    const asked=got.calls.filter(call=>call.method===method);
    assert.equal(asked.length,3,about);
    if (method==='prepare_wallet') assert.ok(asked.every(call=>call.id===asked[0].id&&call.kept===undefined));
    else assert.ok(asked.every(call=>call.kept),'the file stays until the answer is one: '+about);
    assert.equal(got.methods.filter(name=>name==='submit_wallet').length,1);
  }
});

test('where another pool or network is served now, the program stops and leaves its file',async()=>{
  const names={network_id:NET,pool:POOL,owner:'41'+'ab'.repeat(20),operation_id:'mint-before',txid:'ef'.repeat(32)};
  const over=()=>({reply:{ok:false,error:'web session not found',kind:'rejected'}}),closed=({params})=>({operation_id:params.operation_id,state:'closed'});
  for (const changed of [{pool:'41'+'99'.repeat(20)},{network_id:'99'.repeat(32)}]) {
    const back=await run({about:()=>changed,get_wallet_submission:closed},{'mint.json':JSON.stringify(names)});
    assert.match(back.failed.message,/^Another pool/);assert.deepEqual(back.methods,[]);assert.deepEqual(JSON.parse(back.kept['mint.json']),names);
    // Changed while it runs: the new one knows no session of the old.
    const under=await run({about:before=>before?changed:undefined,get_wallet_submission:(call,before)=>before?closed(call):over()});
    assert.match(under.failed.message,/^Another pool/);assert.deepEqual(under.methods,SAID.slice(0,5));assert.ok('mint.json' in under.kept);
  }
  // A file that does not say of which pool it is, is of none.
  const {pool,...without}=names;
  assert.match((await run({},{'mint.json':JSON.stringify(without)})).failed.message,/^Another pool/);
});

test('a session that ends is opened anew and the program goes on where it was',async()=>{
  for (const over of [{status:401,reply:{ok:false,error:'session_required'}},...['web session not found','web session expired or revoked'].map(error=>({reply:{ok:false,error,kind:'rejected'}}))])
    for (const method of ['prepare_wallet','get_wallet_submission','get_operation_list']) {
      const got=await run({[method]:(call,before)=>before===0?over:undefined});
      assert.equal(got.failed,null,method+' '+got.failed);
      assert.equal(got.methods.filter(name=>name==='login').length,2);
      assert.equal(got.calls.at(-1).token,'Bearer token-2');
      const asked=got.calls.filter(call=>call.method===method);
      assert.equal(asked.length,2);
      if (method==='prepare_wallet') assert.equal(asked[0].id,asked[1].id,'the same preparation, under its id');
    }
});

test('a failure that may still be undone is not the end; one that stands is, and so is a refusal',async()=>{
  const steps=[[ 'failed',{state:'failed',final:false}],['pending',{state:'pending'}],['success',{state:'solid'}]];
  const undone=await run({get_operation_list:({params},before)=>listed(params.id,...steps[before])});
  assert.equal(undone.failed,null);assert.equal(undone.methods.filter(name=>name==='get_operation_list').length,3);
  assert.match(undone.said.at(-1),/success$/);
  const stands=await run({get_operation_list:({params},before)=>before===0?{operation:null}:listed(params.id,'failed',{state:'failed',final:true})});
  assert.equal(stands.methods.filter(name=>name==='get_operation_list').length,2);assert.match(stands.said.at(-1),/failed$/);
  const refused=await run({prepare_wallet:()=>({reply:{ok:false,error:'less TRX than this amount',kind:'rejected'}})});
  assert.match(refused.failed.message,/less TRX than this amount/);assert.deepEqual(refused.methods,SAID.slice(0,3));assert.deepEqual(refused.files,[]);
});

test('stopped on the way and run again, the program goes on with the same transaction',async()=>{
  const names={network_id:NET,pool:POOL,owner:'41'+'ab'.repeat(20),operation_id:'mint-before',txid:'ef'.repeat(32)};
  const again=await run({},{'mint.json':JSON.stringify(names)});
  assert.equal(again.failed,null);
  assert.deepEqual(again.methods,['get_time','login','get_wallet_submission','get_operation_list']);
  assert.deepEqual([again.calls[2].params,again.calls[3].params],[{operation_id:'mint-before'},{id:'ef'.repeat(32)}]);
  assert.deepEqual(again.kept,{});
  const other=await run({},{'mint.json':JSON.stringify({...names,owner:'41'+'cd'.repeat(20)})});
  assert.match(other.failed.message,/another wallet/);assert.deepEqual(other.methods,[]);assert.ok('mint.json' in other.kept);
});

test('the terms of an order are reckoned in the wiki as the form of the site reckons them',()=>{
  const names=['payment_budget_sun','fee_budget_sun','max_fee_limit_sun','max_target_sun','expires_at_ms'];
  const end='\nreturn {'+names.join(',')+'};',chosen=/^const (?:energy|price|least) = .*\n/gm;
  assert.equal(ORDER_TERMS.match(chosen).length,3);
  const reckon=new Function('energy','lease_seconds','price','least','dashboard',ORDER_TERMS.replace(chosen,'')+end),copied=new Function('dashboard',ORDER_TERMS+end);
  // The dashboard as it comes over the wire, and with it fields that are no numbers.
  const wire=dashboard=>JSON.parse(JSON.stringify({...dashboard,energy:{...dashboard.energy,ratio_source:'live_node',estimate:true}}));
  const given=EXAMPLES.dashboard,cost=given.fill_cost;
  const swapped={...cost,first_cost_sun:cost.next_cost_sun,next_cost_sun:cost.first_cost_sun,first_fee_limit_sun:cost.next_fee_limit_sun,next_fee_limit_sun:cost.first_fee_limit_sun};
  const seen=new Set();
  for (const fill_cost of [cost,swapped,{...cost,cover_permille:'0'},{...cost,cover_permille:'1000'},{...cost,cover_permille:'1000',network_fee_sun:'0',first_cost_sun:cost.first_fee_limit_sun}])
    for (const [energy,fills] of [['100000','1'],['100000','2'],['65000','1'],['7654321','200']])
      for (const price of ['1','60','123.456789']) {
        const dashboard={...given,fill_cost,minimum_price_sun_per_million_energy_day:'0'};
        const form=rentTerms({energy,max_fills:fills,duration:'1',duration_unit:'86400',lease_days:'1',price,receiver:''},dashboard,{pool:POOL},OWNER);
        const got=reckon(BigInt(form.energy),BigInt(form.lease_seconds),BigInt(form.price_sun_per_million_energy_day),BigInt(form.min_part_energy),wire(dashboard));
        for (const name of names) assert.equal(String(got[name]),String(form[name]),name+' '+JSON.stringify([energy,fills,price,fill_cost]));
        seen.add(form.fee_budget_sun);
      }
  assert.ok(seen.size>20);
  // The example of the method is that very reckoning.
  const form=rentTerms({energy:'100000',max_fills:'1',duration:'1',duration_unit:'86400',lease_days:'1',price:'60',receiver:''},given,{pool:POOL},OWNER);
  for (const name of [...names,'min_part_energy','energy','lease_seconds']) assert.equal(String(form[name]),String(EXAMPLES.order.grant[name]),name);
  const got=copied(wire(given));
  for (const name of names) assert.equal(String(got[name]),name==='expires_at_ms'?String(given.head.time+2592000000):String(EXAMPLES.order.grant[name]),'copied as it stands: '+name);
  assert.equal(typeof got.expires_at_ms,'number');
  assert.throws(()=>copied(wire({...given,fill_cost:null})),/not known yet/);
});

test('the addresses of the contracts are the pool’s own, to copy; without them it is said that they are not known yet',()=>{
  const shown=entry(whole(),'contract-addresses');
  for (const address of [POOL,REWARDS]) assert.ok(shown.includes('data-value="'+tronAddress(address)+'"')&&shown.includes(address),address);
  const none=entry(whole({dashboard:dashboard()}),'contract-addresses');
  assert.ok(none.includes(tronAddress(POOL))&&!none.includes(tronAddress(REWARDS))&&none.includes('no rewards contract'));
  assert.ok(entry(whole({config:null,dashboard:null}),'contract-addresses').includes('not known yet'));
});

test('text and code of the wiki are escaped, code can be copied whole, links lead to what is there',()=>{
  assert.equal(rich('a <b> & `<i>` [here](#/wiki/api)'),'a &lt;b&gt; &amp; <code>&lt;i&gt;</code> <a class="inline-link" data-action="wiki-go" href="#/wiki/api">here</a>');
  assert.equal(rich('[x](javascript:alert(1))'),'[x](javascript:alert(1))');
  assert.match(rich('[TRON](https://tron.example/a)'),/href="https:\/\/tron\.example\/a" target="_blank" rel="noopener noreferrer"/);
  assert.deepEqual(code('a "<b>"','Request'),{code:'a "<b>"',label:'Request'});
  for (const over of [{},{config:PRIVATE}]) {
    const html=whole(over);
    assert.ok(html.split('<pre').length>20&&html.split('<pre').length===html.split('class="copy-link wiki-copy" data-action="copy"').length);
    const there=new Set([...html.matchAll(/ id="wiki-at-([^"]+)"/g)].map(one=>one[1]));
    assert.equal(there.size,[...html.matchAll(/ id="wiki-at-/g)].length);
    for (const [,to] of html.matchAll(/href="#\/wiki\/([^"]+)"/g)) assert.ok(there.has(wikiPlace(to.split('/'))),'a link leads nowhere: '+to);
    // Every entry has a link of its own.
    for (const id of ids(html)) assert.ok(new RegExp('data-id="'+id+'"[^>]*data-link="#/wiki/[a-z0-9_/-]+"').test(html),id);
  }
});

test('the links to the source code are one switch: in the wiki, and nothing of it without the switch',()=>{
  assert.equal(GITHUB,'https://github.com/teptron');
  const told=github=>JSON.stringify(LINKS.items(state(),github).map(([name,title,blocks])=>[name,title,typeof blocks==='function'?blocks():blocks]));
  for (const name of ['node','contract','site']) assert.ok(told(GITHUB).includes('href=\\"'+GITHUB+'/'+name+'\\"'),name);
  assert.ok(!/github|source code|repositor/i.test(told(null)));
  assert.ok(main(whole()).includes('Source code'));
  assert.ok(told(null).includes('https://t.me/teptron'));
});

test('a link of the wiki opens its entry and brings it into view once; a press writes the link of what it opened',async()=>{
  const p=await openPage({hash:'#/wiki/api/get_book'});
  const seen=[],real=document.getElementById;
  try {
    document.getElementById=id=>id.startsWith('wiki-at-')&&p.html.includes('id="'+id+'"')?{scrollIntoView:()=>seen.push(id)}:real(id);
    await settle();await p.tick();
    assert.ok(p.html.includes('class="active" aria-current="page">Wiki</a>')&&p.html.includes('<div class="wiki-body" id="wiki-api-get_book">'));
    assert.equal(p.html.split('class="wiki-body"').length,2);
    await p.go('#/wiki/renters/price');
    assert.ok(p.html.includes('id="wiki-renters-price">'));
    assert.deepEqual(seen.splice(0).at(-1),'wiki-at-renters-price');
    // Drawn again, the page stays where the visitor has it.
    await p.tick();assert.deepEqual(seen,[]);
    // A section, which opens nothing.
    await p.go('#/wiki/api');assert.deepEqual(seen.splice(0),['wiki-at-api']);
    // Pressed again, the link of the address brings the place back into view.
    await p.click('wiki-go',{},{href:'#/wiki/api'});assert.deepEqual(seen.splice(0),['wiki-at-api']);
    const written=[];globalThis.history={replaceState:(state,title,url)=>written.push(url)};
    await p.click('wiki',{id:'holders-tep',link:'#/wiki/holders/tep'});await p.click('wiki',{id:'holders-tep',link:'#/wiki/holders/tep'});
    assert.deepEqual(written,['#/wiki/holders/tep','#/wiki']);
    // What is no place of the wiki opens the wiki; other sections take nothing after their name.
    await p.go('#/wiki/"><img');assert.ok(p.html.includes('>Wiki</a>')&&!p.html.includes('<img src=x')&&p.html.includes('<div class="wiki">'));
    await p.go('#/stake/energy');assert.ok(p.html.includes('<a href="#/energy" class="active"'));
    assert.deepEqual(seen,[]);
  } finally { document.getElementById=real;delete globalThis.history;p.close(); }
});

test('without its pages for developers the wiki still answers, and says what did not load',()=>{
  const waiting=renderApp(state({wikiPages:null})),failed=renderApp(state({wikiPages:null,wikiFailed:true}));
  for (const html of [waiting,failed]) assert.ok(html.includes('<h2>For TEP holders</h2>')&&!html.includes('href="#/wiki/api"'));
  assert.ok(!waiting.includes('did not load')&&failed.includes('did not load'));
});
