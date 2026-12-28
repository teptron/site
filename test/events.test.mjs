import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createEvents,told,EVENTS_RETRY_MS,EVENTS_JITTER_MS,EVENTS_APART_MS,EVENTS_PAGE} from '../public/events.mjs';
import {RpcClient,EVENTS_TIMEOUT_MS,SESSION_HEADER} from '../public/api.mjs';
import {SessionChoices} from '../public/sessions.mjs';
import {createSessionFlow,SIGN_IN_AGAIN} from '../public/session-flow.mjs';
import {createAccountSwitch} from '../public/account-switch.mjs';

const A={owner:'41'+'aa'.repeat(20),tag:'0123456789abcdef'},B={owner:'41'+'bb'.repeat(20),tag:'fedcba9876543210'};
const settle=async()=>{ for (let i=0;i<8;i++) await new Promise(resolve=>setImmediate(resolve)); };
/// A cursor as the server gives one: 88 lowercase hex digits.
const at=n=>n.toString(16).padStart(2,'0').repeat(44);
const event=(topic='sessions',at_ms=1795000000000)=>({topic,at_ms});
/// A server whose answers are let go by hand, and a clock that stands
/// until it is moved: what is asked (`asked`), what waits (`pauses`).
function world({random=0}={}) {
  const asked=[],pauses=[],said=[];
  let clock=0;
  const api={events:(cursor,choice,signal)=>new Promise((answer,fail)=>{
    const call={cursor,choice,signal,answer,fail,ended:false};
    signal.addEventListener('abort',()=>{ call.ended=true;fail(new Error('aborted')); });
    asked.push(call);
  })};
  const later=(work,ms)=>{ const pause={ms,work,cancelled:false};pauses.push(pause);return ()=>{ pause.cancelled=true; }; };
  const events=createEvents({api,later,now:()=>clock,random:()=>random,
    onTopics:(topics,choice)=>said.push(['topics',topics,choice.owner]),onResync:choice=>said.push(['resync',choice.owner]),onLink:live=>said.push(['link',live])});
  return {events,asked,pauses,said,move:ms=>{ clock+=ms; },
    /// The pause that waits is over.
    async wake() { const pause=pauses.at(-1);assert.equal(pause.cancelled,false);pause.work();await settle(); }};
}
const ok=body=>({status:200,body,retryAfterMs:null});

test('one request waits for the session the page is under; each answer moves the cursor, and what changed is told',async()=>{
  const w=world();
  w.events.follow(A);
  await settle();
  assert.deepEqual([w.asked.length,w.asked[0].cursor,w.asked[0].choice],[1,null,A]);
  assert.equal(w.events.linked(),false,'no link before the first answer');
  // Read anew: told, and the cursor of that answer is where the next request goes on from.
  w.move(5);
  w.asked[0].answer(ok({cursor:at(1),resync:true}));
  await settle();
  assert.deepEqual(w.said,[['link',true],['resync',A.owner]]);
  // Answered sooner than a second after it was asked: the next is not begun at once.
  assert.deepEqual([w.asked.length,w.pauses.at(-1).ms],[1,EVENTS_APART_MS-5]);
  await w.wake();
  assert.deepEqual([w.asked.length,w.asked[1].cursor],[2,at(1)],'the next request comes with the cursor of the last answer');
  // Held for long, then events: several of one topic are one piece of news; asked again at once.
  w.move(25000);
  w.asked[1].answer(ok({cursor:at(2),events:[event('sessions',1),event('sessions',2),event('other',3)],more:false}));
  await settle();
  assert.deepEqual(w.said.at(-1),['topics',['sessions','other'],A.owner]);
  assert.deepEqual([w.asked.length,w.asked[2].cursor],[3,at(2)]);
  // The hold ended with nothing: the cursor moves all the same, nothing is told.
  const said=w.said.length;
  w.move(25000);
  w.asked[2].answer(ok({cursor:at(3),events:[],more:false}));
  await settle();
  assert.deepEqual([w.said.length,w.asked.length,w.asked[3].cursor],[said,4,at(3)]);
  // A full page with more to come: told, and asked again for the rest.
  w.move(25000);
  w.asked[3].answer(ok({cursor:at(4),events:Array.from({length:EVENTS_PAGE},()=>event()),more:true}));
  await settle();
  assert.deepEqual([w.said.at(-1),w.asked[4].cursor],[['topics',['sessions'],A.owner],at(4)]);
  assert.equal(w.events.linked(),true);
});

test('an answer is taken only whole: a cursor of the server\'s form and exactly one of the two forms',()=>{
  const c=at(7);
  assert.deepEqual(told({cursor:c,resync:true}),{cursor:c,resync:true,topics:[]});
  assert.deepEqual(told({cursor:c,events:[],more:false}),{cursor:c,resync:false,topics:[]});
  assert.deepEqual(told({cursor:c,events:[event('sessions'),event('of_another_kind')],more:false}).topics,['sessions','of_another_kind']);
  assert.ok(told({cursor:c,events:Array.from({length:EVENTS_PAGE},()=>event()),more:true}));
  assert.ok(told({cursor:c,events:Array.from({length:EVENTS_PAGE},()=>event()),more:false}));
  for (const damaged of [
    null,undefined,'text',[],{},
    // The cursor: there, a text, of the form.
    {resync:true},{events:[],more:false},{cursor:'',resync:true},{cursor:'broken',events:[event()],more:false},{cursor:c.slice(2),resync:true},
    {cursor:c+'0',events:[],more:false},{cursor:c.toUpperCase().replace(/0/g,'A'),resync:true},{cursor:7,resync:true},
    // One form or the other, never both, never a word more.
    {cursor:c,resync:true,events:[],more:false},{cursor:c,resync:true,events:[]},{cursor:c,resync:true,more:false},{cursor:c,resync:false},
    {cursor:c,resync:'yes'},{cursor:c},{cursor:c,events:[],more:false,id:'9'},
    // The events: all of the form, `more` there and a yes or no.
    {cursor:c,events:[]},{cursor:c,events:[],more:'no'},{cursor:c,events:{},more:false},{cursor:c,events:null,more:false},
    {cursor:c,events:[{topic:'sessions'}],more:false},{cursor:c,events:[{at_ms:1}],more:false},{cursor:c,events:[event('Sessions')],more:false},
    {cursor:c,events:[event('')],more:false},{cursor:c,events:[{topic:7,at_ms:1}],more:false},{cursor:c,events:[{...event(),id:'9'}],more:false},
    {cursor:c,events:[event('sessions',0)],more:false},{cursor:c,events:[event('sessions',-5)],more:false},{cursor:c,events:[event('sessions',1.5)],more:false},
    {cursor:c,events:[event('sessions','1795000000000')],more:false},{cursor:c,events:[event('sessions',null)],more:false},{cursor:c,events:[null],more:false},
    // A page: 256 at most, and more to come only after a full one.
    {cursor:c,events:Array.from({length:EVENTS_PAGE+1},()=>event()),more:false},{cursor:c,events:[event()],more:true},
    {cursor:c,events:[],more:true},{cursor:c,events:Array.from({length:EVENTS_PAGE-1},()=>event()),more:true},
  ]) assert.equal(told(damaged),null,JSON.stringify(damaged)?.slice(0,90));
});

test('what is told of the lists is asked with where the page stands, taken with the rest or not at all, and given before the topics',async()=>{
  const said=[],asked=[],pauses=[],place={of:'0'.repeat(16),rev:'6',seen:'6',missing:[]};let where={lists:{mine:null}},clock=0;
  const events=createEvents({api:{events:(cursor,_choice,_signal,lists)=>new Promise(answer=>asked.push({cursor,lists,answer}))},now:()=>(clock+=2000),random:()=>0,
    later:work=>{ pauses.push(work);return ()=>{}; },places:()=>where,onLists:(lists,of)=>said.push(['lists',lists,of===where]),onTopics:topics=>said.push(['topics',topics]),onResync:()=>said.push(['resync']),onLink:live=>said.push(['link',live])});
  events.follow(A);await settle();
  assert.deepEqual(asked[0].lists,{mine:null});
  asked[0].answer(ok({cursor:at(1),resync:true,lists:{mine:{at:{of:place.of,rev:'6'},missing:[],resync:true}}}));
  await settle();
  assert.deepEqual(said.splice(0),[['link',true],['lists',{mine:{at:{of:place.of,rev:6},missing:[],resync:true}},true],['resync']]);
  where={lists:{mine:place}};
  asked[1].answer(ok({cursor:at(2),events:[event('account')],more:false,lists:{mine:{at:{of:place.of,rev:'6'},missing:[],resync:true}}}));await settle();said.splice(0);
  // The lists not there, not whole, or not asked for: nothing is taken, neither the cursor nor a topic.
  for (const lists of [undefined,null,{mine:{}},{users:{denied:true}}]) {
    const call=asked.at(-1);assert.deepEqual([call.cursor,call.lists],[at(2),{mine:place}]);
    call.answer(ok({cursor:at(9),events:[event('account')],more:false,...(lists!==undefined&&{lists})}));await settle();
    assert.equal(said.filter(([what])=>what!=='link').length,0);pauses.at(-1)();await settle();
  }
  asked.at(-1).answer(ok({cursor:at(3),events:[event('account')],more:false,lists:{}}));await settle();
  assert.deepEqual(said.slice(-3),[['link',true],['lists',{},true],['topics',['account']]]);
  // Asked with none, an answer with some is no answer.
  assert.equal(told({cursor:at(1),events:[],more:false,lists:{}}),null);
  events.follow(null);
});

test('with no place, a server that cannot say, no answer or an answer that is not whole the cursor stays and the request is made again after a pause',async()=>{
  const w=world({random:0.5});
  w.events.follow(A);
  await settle();
  w.move(2000);
  w.asked[0].answer(ok({cursor:at(1),resync:true}));
  await settle();
  const fails=[
    [{status:429,body:{ok:false,error:'too_many_event_waits'},retryAfterMs:7000},7000],
    [{status:429,body:null,retryAfterMs:null},EVENTS_RETRY_MS],
    [{status:503,body:{ok:false,error:'events_unavailable'},retryAfterMs:null},EVENTS_RETRY_MS],
    // A 200 that is not whole moves nothing and tells nothing, whatever it holds.
    [ok({cursor:'broken',events:[{topic:'sessions'}]}),EVENTS_RETRY_MS],
    [ok({cursor:at(9),events:[event()],more:true}),EVENTS_RETRY_MS],
    [ok({cursor:at(9),resync:true,events:[event()],more:false}),EVENTS_RETRY_MS],
    [ok({cursor:at(9),events:[event('sessions',0)],more:false}),EVENTS_RETRY_MS],
    [ok({cursor:at(9),events:[event()]}),EVENTS_RETRY_MS],
    [ok(null),EVENTS_RETRY_MS],
    [null,EVENTS_RETRY_MS],
  ];
  const before=w.said.length;
  for (const [answer,pause] of fails) {
    const call=w.asked.at(-1),count=w.asked.length;
    assert.equal(call.cursor,at(1),'the cursor of the last whole answer stands');
    w.move(2000);
    if (answer) call.answer(answer); else call.fail(new Error('network'));
    await settle();
    assert.equal(w.events.linked(),false);
    assert.deepEqual([w.asked.length,w.pauses.at(-1).ms],[count,pause+0.5*EVENTS_JITTER_MS],'not again before the pause, which is not the same for every tab');
    await w.wake();
    assert.equal(w.asked.length,count+1);
  }
  // Nothing of them was told; the link was told down once, and is up again with the next whole answer.
  assert.deepEqual(w.said.slice(before),[['link',false]]);
  w.move(2000);
  assert.equal(w.asked.at(-1).cursor,at(1));
  w.asked.at(-1).answer(ok({cursor:at(2),events:[event()],more:false}));
  await settle();
  assert.deepEqual(w.said.slice(-2),[['link',true],['topics',['sessions'],A.owner]]);
  assert.equal(w.asked.at(-1).cursor,at(2));
});

test('the page going over to another session ends the waiting; an answer that comes late is not applied',async()=>{
  const w=world();
  w.events.follow(A);
  await settle();
  const first=w.asked[0];
  // Over to B while the request of A waits.
  w.events.follow(B);
  await settle();
  assert.equal(first.ended,true,'the request of the session before is ended');
  assert.deepEqual([w.asked.length,w.asked[1].choice,w.asked[1].cursor],[2,B,null],'a new waiting, from no cursor: a cursor is its session\'s own');
  // A's answer, late (a server that answered as the request was ended): nothing of it is told.
  first.answer(ok({cursor:at(1),events:[event()],more:false}));
  await settle();
  assert.deepEqual(w.said,[]);
  w.move(2000);
  w.asked[1].answer(ok({cursor:at(2),resync:true}));
  await settle();
  assert.deepEqual(w.said,[['link',true],['resync',B.owner]]);
  assert.deepEqual([w.asked.length,w.asked[2].cursor],[3,at(2)]);
  // Under the same session again: nothing begins anew.
  w.events.follow(B);
  await settle();
  assert.deepEqual([w.asked.length,w.asked[2].ended],[3,false]);
  // A pause that waits is ended too, and nothing is asked after it.
  w.move(2000);
  w.asked[2].answer({status:503,body:null,retryAfterMs:null});
  await settle();
  const pause=w.pauses.at(-1);
  w.events.follow(null);
  await settle();
  assert.deepEqual([pause.cancelled,w.asked.length,w.events.linked()],[true,3,false]);
  assert.deepEqual(w.said.at(-1),['link',false]);
  // A session the server refuses: the waiting ends by itself; signed in again, it begins.
  w.events.follow(A);
  await settle();
  const pauses=w.pauses.length;
  w.asked[3].answer({status:401,body:{ok:false,error:'session_required'},retryAfterMs:null});
  await settle();
  assert.deepEqual([w.asked.length,w.pauses.length],[4,pauses],'not asked again, and no pause begun');
  w.events.follow(null);w.events.follow(A);
  await settle();
  assert.equal(w.asked.length,5);
});

test('the client asks under the session named, with the page\'s token, and says what the server said',async()=>{
  const sent=[],ended=[];
  let reply;
  const fetchImpl=async(url,options)=>{
    if (url==='/api/config') return {ok:true,status:200,json:async()=>({csrf_token:'t'.repeat(43),network_id:'1'.repeat(64),pool:'41'+'2'.repeat(40)})};
    sent.push([url,options]);
    return reply(options);
  };
  const api=new RpcClient({fetchImpl,onUnauthorized:choice=>ended.push(choice),onConnection:()=>assert.fail('an answer about events says nothing of the connection')});
  const answer=(status,body,headers={})=>({ok:status===200,status,json:async()=>body,headers:{get:name=>headers[name]??null}});
  reply=()=>answer(200,{cursor:at(1),resync:true});
  assert.deepEqual(await api.events(null,A),{status:200,body:{cursor:at(1),resync:true},retryAfterMs:null});
  const [url,options]=sent[0];
  assert.deepEqual([url,options.method,options.body,options.credentials,options.cache],['/api/events','POST','{"cursor":null}','same-origin','no-store']);
  assert.deepEqual(options.headers,{'Content-Type':'application/json','X-CSRF-Token':'t'.repeat(43),[SESSION_HEADER]:A.owner+'.'+A.tag});
  reply=()=>answer(429,{ok:false,error:'too_many_event_waits'},{'Retry-After':'15'});
  assert.deepEqual(await api.events(at(1),A),{status:429,body:{ok:false,error:'too_many_event_waits'},retryAfterMs:15000});
  assert.equal(sent[1][1].body,JSON.stringify({cursor:at(1)}));
  await api.events(at(1),A,undefined,{mine:null});
  assert.equal(sent[2][1].body,JSON.stringify({cursor:at(1),lists:{mine:null}}));
  // A body that is no JSON is no body; the status stands.
  reply=()=>({ok:false,status:503,json:async()=>{ throw new Error('not JSON'); },headers:{get:()=>null}});
  assert.deepEqual(await api.events(at(1),A),{status:503,body:null,retryAfterMs:null});
  // Refused for want of its session: told as for every request, that session's.
  reply=()=>answer(401,{ok:false,error:'session_required'});
  assert.equal((await api.events(at(1),A)).status,401);
  assert.deepEqual(ended,[A]);
  // Ended from outside: the request is ended, and nothing is said of the session.
  const stop=new AbortController();
  reply=options=>new Promise((_resolve,reject)=>options.signal.addEventListener('abort',()=>reject(new Error('aborted'))));
  const waiting=api.events(at(1),A,stop.signal);
  await settle();
  stop.abort();
  await assert.rejects(waiting);
  assert.equal(ended.length,1);
  // Longer than the longest hold a gateway may be set to (30 s) and its last reading (10 s).
  assert.ok(EVENTS_TIMEOUT_MS>=45000);
});

/// The page's own parts, wired as app.mjs wires them — the client, the
/// sessions the browser is known to hold, the session flow, the account
/// switch and the events — before a server whose answers about events are
/// let go by hand. The wallet names an account by the text "T-<hex>".
async function page() {
  const waits=[],told=[];
  const fetchImpl=async(url,options={})=>{
    const json=value=>({ok:true,status:200,json:async()=>value,headers:{get:()=>null}});
    if (url==='/api/config') return json({csrf_token:'t'.repeat(43),network_id:'1'.repeat(64),pool:'41'+'2'.repeat(40)});
    const body=JSON.parse(options.body);
    if (url==='/api/rpc') {
      // `use_session`: the server says the session named lives.
      assert.equal(body.method,'use_session');
      return json({id:body.id,ok:true,result:{authenticated:true,owner:body.params.owner,tag:body.params.tag,is_admin:false,expires_at_ms:1795000180000}});
    }
    assert.equal(url,'/api/events');
    // Held; and as a server that may answer just as the request is ended, it is not failed by that.
    return new Promise(resolve=>{
      const wait={under:options.headers[SESSION_HEADER],cursor:body.cursor,ended:false,
        answer:(status,value)=>resolve({ok:status===200,status,json:async()=>value,headers:{get:()=>null}})};
      options.signal.addEventListener('abort',()=>{ wait.ended=true; });
      waits.push(wait);
    });
  };
  const storage=(kept=new Map())=>({getItem:key=>kept.has(key)?kept.get(key):null,setItem:(key,value)=>{kept.set(key,String(value));},removeItem:key=>{kept.delete(key);}});
  const state={owner:null,displayAddress:null,accountNote:null,isAdmin:false};
  const choices=new SessionChoices({tab:storage(),shared:storage()});
  const api=new RpcClient({fetchImpl,locks:null,onUnauthorized:choice=>flow.ended(choice),onSessionOver:choice=>flow.ended(choice)});
  choices.setScope(await api.loadConfig());
  const clearOwner=()=>{ api.choose(null);events.follow(null);state.owner=null;state.displayAddress=null; };
  let ids=0;
  const requestId=kind=>'web-'+kind+'-'+(++ids);
  const flow=createSessionFlow({state,api,choices,clearOwner,render:()=>{},requestId,
    show:(session,address)=>{ state.owner=session.owner;state.displayAddress=address;events.follow(api.chosen); }});
  let clock=0;
  const events=createEvents({api,now:()=>(clock+=2000),later:()=>()=>{},
    onTopics:(topics,choice)=>told.push(['topics',topics,choice.owner]),onResync:choice=>told.push(['resync',choice.owner])});
  let selected=A.owner;
  const wallet={tron:{address:{toHex:text=>String(text).slice(2)}},selected:()=>({owner:selected,address:'T-'+selected})};
  const switcher=createAccountSwitch({state,api,wallet,choices,signOut:pair=>flow.signOut(pair),clearOwner,dropWork:()=>{},acceptRole:()=>{},
    refresh:async()=>{},render:()=>{},requestId,take:(pair,session,address)=>flow.take(pair,session,address)});
  return {state,api,choices,flow,events,switcher,waits,told,select:owner=>{ selected=owner; },
    /// The page is closed: nothing waits on.
    async close() { events.follow(null);for (const wait of waits) wait.answer(503,null);await settle(); }};
}
const name=pair=>pair.owner+'.'+pair.tag;

test('the wallet goes over to an account the browser holds a session for: the waiting goes over with the page',async()=>{
  const p=await page();
  // Signed in as A, and B's session known to the browser from before.
  p.choices.keep(B);
  p.flow.take(A,{owner:A.owner,tag:A.tag,is_admin:false},'T-'+A.owner);
  await settle();
  assert.deepEqual(p.waits.map(wait=>[wait.under,wait.cursor]),[[name(A),null]]);
  p.waits[0].answer(200,{cursor:at(1),resync:true});
  await settle();
  assert.deepEqual([p.told,p.waits.length,p.waits[1].cursor],[[['resync',A.owner]],2,at(1)]);
  // The wallet shows B: the page goes over to B's session, on the server's word.
  p.select(B.owner);
  await p.switcher.changed('accountsChanged','T-'+B.owner);
  await settle();
  assert.deepEqual([p.state.owner,p.api.chosen],[B.owner,B]);
  // A's waiting is ended, and exactly one begins under B, from no cursor.
  assert.equal(p.waits[1].ended,true);
  assert.deepEqual(p.waits.slice(2).map(wait=>[wait.under,wait.cursor,wait.ended]),[[name(B),null,false]]);
  // A's answer, late: nothing of it is told, and B's waiting is as it was.
  p.waits[1].answer(200,{cursor:at(2),events:[event()],more:false});
  await settle();
  assert.deepEqual([p.told.length,p.waits.length],[1,3]);
  // B is told what changes.
  p.waits[2].answer(200,{cursor:at(3),resync:true});
  await settle();
  p.waits[3].answer(200,{cursor:at(4),events:[event()],more:false});
  await settle();
  assert.deepEqual(p.told.slice(1),[['resync',B.owner],['topics',['sessions'],B.owner]]);
  assert.deepEqual([p.waits.length,p.waits[4].under,p.waits[4].cursor],[5,name(B),at(4)]);
  // B's session is refused: forgotten, the page a visitor's and saying so, and nothing more is asked.
  p.waits[4].answer(401,{id:null,ok:false,error:'session_required',outcome_unknown:false});
  await settle();
  assert.deepEqual([p.state.owner,p.api.chosen,p.state.accountNote,p.choices.known(B.owner),p.waits.length],[null,null,SIGN_IN_AGAIN,null,5]);
  assert.deepEqual(p.choices.known(A.owner),A,'the other account is still known to be signed in');
  // Back to A in the wallet: under A again, one waiting, from no cursor.
  p.select(A.owner);
  await p.switcher.changed('accountsChanged','T-'+A.owner);
  await settle();
  assert.deepEqual([p.state.owner,p.waits.length,p.waits[5].under,p.waits[5].cursor],[A.owner,6,name(A),null]);
  // At the start of a page whose wallet shows another account than the session used last: the same way.
  const q=await page();
  q.choices.keep(B);
  q.flow.take(A,{owner:A.owner,tag:A.tag,is_admin:false},'T-'+A.owner);
  q.select(B.owner);
  await q.switcher.settle();
  await settle();
  assert.deepEqual([q.state.owner,q.waits.filter(wait=>!wait.ended).map(wait=>wait.under)],[B.owner,[name(B)]]);
  const told=[p.told.length,q.told.length];
  await p.close();await q.close();
  assert.deepEqual([p.told.length,q.told.length],told);
});

test('the page follows the session it is under, by one way of taking one up, and stops when it is under none',()=>{
  const app=readFileSync(new URL('../public/app.mjs',import.meta.url),'utf8');
  assert.ok(app.includes('acceptOperatorRole(state,session);events.follow(api.chosen); }'),'begun where a session is put on the page');
  assert.ok(app.includes('take:(pair,session,address)=>sessionFlow.take(pair,session,address)});'),'the account switch takes a session up as a sign-in does');
  assert.ok(app.includes('api.choose(null);events.follow(null);parts.reset();'),'ended where the page goes back to a visitor\'s');
  // What it is told goes to the parts of the page, the sessions among them (parts.test.mjs).
  assert.ok(app.includes('createEvents({api,onLink:live=>{ lists.link(live);parts.link(live); },onResync:parts.resync,onTopics:parts.topics,places:()=>lists.places(),onLists:toldOfLists});')&&app.includes('sessions:sessionsWatch,'));
  // No other place puts the page under a session.
  const sources=['app.mjs','account-switch.mjs','session-flow.mjs'].map(file=>readFileSync(new URL('../public/'+file,import.meta.url),'utf8')).join('\n');
  const chosen=sources.split('\n').filter(line=>/api\.choose\((?!null\))/.test(line)).map(line=>line.trim());
  assert.deepEqual(chosen.length,3,chosen.join(' | '));
});
