// The page in parts, each read when the operator says it changed: the market,
// the pool, the sync, the account, the operator's panels, and the role (parts.mjs, watch.mjs).
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createWatch} from '../public/watch.mjs';
import {createParts,HEAVY_APART_MS,INSURANCE_MS,POOL_INSURANCE_MS} from '../public/parts.mjs';
import {createEvents} from '../public/events.mjs';
import {inStep} from '../public/sync.mjs';
import {renderApp} from '../public/views.mjs';
import {RENT_DEFAULTS} from '../public/forms.mjs';
import {NO_YIELD,SAID,TERMS} from './whole-fixture.mjs';

const settle=async()=>{ for (let i=0;i<12;i++) await new Promise(resolve=>setImmediate(resolve)); };
const quietly=async work=>{ const said=console.error;console.error=()=>{};try { return await work(); } finally { console.error=said; } };
const NET='1'.repeat(64),POOL='41'+'2'.repeat(40),A={owner:'41'+'aa'.repeat(20),tag:'0123456789abcdef'},B={owner:'41'+'bb'.repeat(20),tag:'fedcba9876543210'};
const config={network_id:NET,pool:POOL};
const word=state=>({state,head_time_ms:1798000000000,allowed_ms:30000});
const dashboard=(number=100,sync='ready')=>({network_id:NET,pool:POOL,head:{number,time:1798000000000+number},solid:{number:number-1,time:1798000000000},
  ...SAID,energy:{available_energy:'1',delegated_energy_estimate:'1',total_energy_estimate:'2',total_energy_limit:'180000000000',total_energy_weight:'19000000000'},
  tep:{total_supply:'1',total_assets_sun:'1',accounted_liquid_sun:'1',non_liquid_sun:'0',total_reserved_sun:'0',ready_liabilities_sun:'0',
    nav:{numerator_sun:'1',denominator_units:'1',one_tep_units:'1',one_tep_sun:'1'},apy:NO_YIELD,apy_days:[]},
  open_orders:7,release_schedule:{points:[],expired_pending_release_sun:'0'},sync:word(sync)});

/// A clock that stands until it is moved, and what waits for it.
function clocked() {
  let ms=1_000_000;
  const waits=[];
  return {now:()=>ms,waits,
    later:(work,after)=>{ const wait={at:ms+after,work,over:false};waits.push(wait);return ()=>{ wait.over=true; }; },
    async move(by) {
      ms+=by;
      for (const wait of waits) if (!wait.over&&wait.at<=ms) { wait.over=true;wait.work(); }
      await settle();
    }};
}
/// The parts of a page before an operator whose answers are let go by hand
/// (`hold`) or come at once, wired as app.mjs wires them.
function page({owner=A.owner,route='energy'}={}) {
  const clock=clocked(),calls=[],held=[],read=[],p={hidden:false,scope:'net.pool',hold:new Set(),says:{get_dashboard:()=>dashboard(),describe:()=>({sync:word('ready')})}};
  const state={owner,route,orderView:'market',config,dashboard:null,busy:null,forms:{rent:{...RENT_DEFAULTS}}};
  const api={rpc:method=>{
    calls.push(method);
    const say=()=>{ const said=p.says[method]();if (said instanceof Error) throw said;return said; };
    if (!p.hold.has(method)) return (async()=>say())();
    return new Promise((resolve,reject)=>held.push({method,answer:(made=say)=>{ try { resolve(made()); } catch (error) { reject(error); } }}));
  }};
  const part=name=>async()=>{ read.push(name);if (p.fail===name) return false;return true; };
  const sessions=['changed','refreshed','opened','free','link','reset'].reduce((all,name)=>({...all,[name]:value=>{ if (name!=='free') read.push('sessions.'+name+(value===undefined?'':':'+value)); }}),{});
  // The operator's panels are their own watch (operator-watch.mjs): only what they are told of is seen here.
  const say=name=>()=>{ read.push(name); },panels={changed:say('panels.changed'),refreshed:say('panels'),asked:say('panels'),free(){},link(){},reset(){},topics:{operator:{changed:say('panels.operator')},users:{changed:say('panels.users')}}};
  const parts=createParts({state,api,scope:()=>p.scope,render:()=>{},readMarket:part('market'),readAccount:part('account'),panels,readRole:part('role'),
    readWaiting:part('waiting'),waits:()=>Boolean(p.waits),sessions,
    marketShown:()=>state.route==='energy'&&state.orderView==='market',hidden:()=>p.hidden,now:clock.now,later:clock.later});
  return Object.assign(p,{state,parts,clock,calls,held,read,
    count:name=>[...calls,...read].filter(said=>said===name).length,
    clear() { calls.length=0;read.length=0; }});
}
const counts=p=>['get_dashboard','describe','market','account'].map(name=>p.count(name));

test('a change is read at once; repeats keep their distance, and the last change is never lost',async()=>{
  const clock=clocked();
  let reads=0,free;
  const watch=createWatch({read:()=>{ reads++;return new Promise(resolve=>{ free=()=>resolve(true); }); },apartMs:3000,insuranceMs:120000,now:clock.now,later:clock.later});
  watch.link(true);
  // The first is read at once.
  watch.changed();
  assert.equal(reads,1);
  // Changes while it is read are one more reading, not begun before the distance is kept.
  for (let n=0;n<5;n++) watch.changed();
  free();await settle();
  assert.equal(reads,1);
  await clock.move(2999);
  assert.equal(reads,1);
  await clock.move(1);
  assert.equal(reads,2,'one for all five');
  free();await settle();
  // A change within the distance after a reading: kept until it has passed, however many there are.
  await clock.move(1000);
  watch.changed();watch.changed();
  assert.equal(reads,2);
  await clock.move(2000);
  assert.equal(reads,3);
  free();await settle();
  // Continuous changes: a reading each distance, no more, and one after the last.
  const before=reads;
  for (let n=0;n<30;n++) { watch.changed();free();await clock.move(500); }
  assert.ok(reads-before<=5,'15 s of changes: '+(reads-before));
  free();await settle();
  await clock.move(3000);free();await settle();
  const last=reads;
  await clock.move(60000);
  assert.equal(reads,last,'nothing is owed');
});

test('a reading asked for by the page itself keeps no distance, and is never answered by one begun before it',async()=>{
  const clock=clocked(),frees=[];
  const watch=createWatch({read:()=>new Promise(resolve=>frees.push(()=>resolve(true))),apartMs:3000,insuranceMs:120000,now:clock.now,later:clock.later});
  watch.link(true);
  watch.changed();
  let over=false;
  const asked=watch.asked().then(()=>{ over=true; });
  frees[0]();await settle();
  assert.deepEqual([frees.length,over],[2,false],'read once more, at once');
  frees[1]();await asked;
  // The timer beside a reading on its way begins no other.
  watch.link(false);await clock.move(3000);
  watch.refreshed();watch.refreshed();
  assert.equal(frees.length,3);
  frees[2]();await settle();await clock.move(3000);
  assert.equal(frees.length,3);
});

test('the timer keeps the distance and the visitor\'s work as a change does; what is asked for does not',async()=>{
  const clock=clocked(),at=[],start=clock.now();
  let busy=false;
  const watch=createWatch({read:async()=>{ at.push(clock.now()-start);return true; },busy:()=>busy,apartMs:3000,insuranceMs:60000,now:clock.now,later:clock.later});
  watch.link(true);
  watch.changed();await settle();
  await clock.move(100);watch.changed();
  await clock.move(100);watch.refreshed();watch.refreshed();
  await clock.move(2800);
  assert.deepEqual(at,[0,3000],'one reading, at its distance');
  // Due by the insurance, with the page busy at that moment: read when it is free.
  await clock.move(60000);busy=true;watch.refreshed();await settle();
  assert.equal(at.length,2);
  busy=false;watch.free();await settle();
  assert.equal(at.length,3);
  // Owed, and busy when the distance is over.
  await clock.move(1000);watch.changed();busy=true;
  await clock.move(2000);
  assert.equal(at.length,3);
  await clock.move(5000);busy=false;watch.free();await settle();
  assert.equal(at.length,4);
  await clock.move(100);watch.asked();await settle();
  assert.equal(at.length,5);
  await clock.move(10000);
  assert.equal(at.length,5,'nothing is owed');
});

test('the pool and the market keep their distance from the timer and from a section shown, busy or not',async()=>{
  for (const [topic,call] of [['pool','get_dashboard'],['market','market']]) {
    const p=page();
    p.parts.link(true);await p.parts.refresh(true);
    await p.clock.move(HEAVY_APART_MS);p.clear();
    p.parts.topics([topic]);await settle();
    await p.clock.move(100);p.parts.topics([topic]);
    await p.clock.move(100);await p.parts.refresh();p.parts.shown();await settle();
    assert.equal(p.count(call),1,topic);
    await p.clock.move(2800);
    assert.equal(p.count(call),2,topic);
    await p.clock.move(HEAVY_APART_MS);p.parts.shown();await p.parts.refresh();
    assert.equal(p.count(call),2,topic+': nothing is owed');
    // Told during a reading, and the page busy when the distance is over: once, when it is free.
    let done;const read=p.parts[topic];
    if (topic==='pool') { p.hold.add('get_dashboard');done=()=>p.held.pop().answer(); }
    p.parts.topics([topic]);p.parts.topics([topic]);await settle();
    p.state.busy='…';done?.();await settle();
    await p.clock.move(HEAVY_APART_MS);p.parts.shown();await settle();
    assert.equal(p.count(call),3,topic+' busy');
    p.state.busy=null;p.parts.free();await settle();
    assert.equal(p.count(call),4,topic+' free');
    done?.();await settle();assert.equal(read.owes(),false);
  }
});

test('a reading that failed is owed: by the timer, not in a row; one of the session before is nobody\'s',async()=>{
  const clock=clocked();
  let reads=0,taken=false,free=null;
  const watch=createWatch({read:async()=>{ reads++;if (free===true) await new Promise(resolve=>{ free=resolve; });return taken; },apartMs:3000,insuranceMs:120000,now:clock.now,later:clock.later});
  watch.link(true);
  await watch.changed();
  await clock.move(10000);
  assert.equal(reads,1,'no retry of its own');
  taken=true;
  await watch.refreshed();await watch.refreshed();
  assert.equal(reads,2,'read by the timer, and then nothing is owed');
  // A pause that waits for the distance ends with the session.
  watch.changed();watch.reset();
  await clock.move(3000);
  assert.equal(reads,2);
  // A throw is a failure as any other.
  const broken=createWatch({read:async()=>{ throw new Error('broken'); },insuranceMs:0,now:clock.now,later:clock.later});
  await quietly(()=>broken.changed());
  assert.equal(broken.owes(),true);
});

test('each topic reads its own part and no other; the sync does not wait for the pool',async()=>{
  const p=page();
  p.parts.link(true);
  await p.parts.refresh(true);
  assert.deepEqual(counts(p),[1,0,1,1],'the pool\'s answer brings the sync with it');
  await p.clock.move(HEAVY_APART_MS);
  p.clear();
  p.parts.topics(['market']);await settle();
  assert.deepEqual(counts(p),[0,0,1,0]);
  p.parts.topics(['sessions','of_another_kind']);await settle();
  assert.deepEqual([counts(p),p.count('sessions.changed')],[[0,0,1,0],1]);
  const panels=()=>['panels.operator','panels.users','panels.changed','role'].map(name=>p.count(name));
  p.parts.topics(['operator']);assert.deepEqual(panels(),[1,0,0,0]);
  p.parts.topics(['users']);assert.deepEqual([panels(),counts(p)],[[1,1,0,0],[0,0,1,0]]);
  p.parts.topics(['account']);await settle();
  assert.deepEqual([counts(p),p.count('panels'),p.count('waiting')],[[0,0,1,1],0,0],'the account alone: neither the pool nor the panels');
  p.hold.add('get_dashboard');
  p.parts.topics(['pool','sync']);await settle();
  assert.deepEqual(counts(p),[1,1,1,1],'the sync is read beside a pool that has not answered');
  assert.equal(p.state.sync.state,'ready');
  p.held.pop().answer();await settle();
});

test('while the line lives the timer reads the rest only; the pool and the market by their insurance; a visitor as before',async()=>{
  const p=page();
  p.parts.link(true);
  await p.parts.refresh(true);
  p.clear();
  for (let at=15000;at<POOL_INSURANCE_MS;at+=15000) { await p.clock.move(15000);await p.parts.refresh(); }
  assert.deepEqual(counts(p).slice(0,3),[0,1,0],'the sync once: not read apart from the pool yet');
  assert.deepEqual([p.count('account'),p.count('panels')],[0,3],'the account is told of; the panels have their own clock');
  await p.clock.move(15000);await p.parts.refresh();
  assert.deepEqual(counts(p),[1,1,0,1],'the pool in a minute, and the account');
  for (let at=POOL_INSURANCE_MS;at<INSURANCE_MS;at+=15000) { await p.clock.move(15000);await p.parts.refresh(); }
  assert.deepEqual(counts(p),[2,1,1,2],'the market in two');
  // Where nothing of the pool is shown, two minutes too.
  p.state.route='wiki';p.clear();
  await p.clock.move(POOL_INSURANCE_MS);await p.parts.refresh();
  assert.deepEqual([p.count('get_dashboard'),p.count('account')],[0,0]);
  // Without the line: everything each time, the sync by the pool's word.
  p.state.route='energy';p.parts.link(false);p.clear();
  for (let n=0;n<2;n++) { await p.clock.move(15000);await p.parts.refresh(); }
  assert.deepEqual(counts(p),[2,0,2,2]);
  const guest=page({owner:null});
  for (let n=0;n<2;n++) { await guest.clock.move(15000);await guest.parts.refresh(); }
  assert.deepEqual(counts(guest),[2,0,2,0]);
  // A page nobody sees reads nothing; what is told meanwhile is read when it is seen.
  p.parts.link(true);p.hidden=true;p.clear();
  p.parts.topics(['pool','market','sync','account']);await p.clock.move(15000);await p.parts.refresh();
  assert.deepEqual(counts(p),[0,0,0,0]);
  p.hidden=false;await p.parts.refresh();
  assert.deepEqual(counts(p),[1,1,1,1]);
});

test('a section opened under a live line reads the account at once where it shows it, and of the rest what is owed',async()=>{
  const p=page({route:'stake'});
  p.parts.link(true);
  await p.parts.refresh(true);
  p.clear();
  p.parts.topics(['market']);await settle();
  assert.equal(p.count('market'),0,'not shown: marked');
  await p.clock.move(HEAVY_APART_MS);
  p.state.route='energy';p.parts.shown();await settle();
  assert.deepEqual(counts(p),[0,0,1,1]);
  // Gone over there and back within the distance: one reading more, at its end.
  p.parts.shown();p.parts.shown();await settle();
  assert.deepEqual(counts(p),[0,0,1,1]);
  await p.clock.move(HEAVY_APART_MS);
  assert.deepEqual(counts(p),[0,0,1,2]);
  // A section that shows nothing of it reads what is owed only.
  await p.clock.move(HEAVY_APART_MS);p.state.route='wiki';p.parts.shown();await settle();
  assert.deepEqual(counts(p),[0,0,1,2]);
  p.state.route='energy';p.parts.link(false);p.parts.shown();await settle();
  assert.deepEqual(counts(p),[0,0,1,2],'without the line the timer reads, as before');
});

test('continuous changes of the account: a reading each three seconds, and one after the last',async()=>{
  const p=page();
  p.parts.link(true);await p.parts.refresh(true);await p.clock.move(HEAVY_APART_MS);p.clear();
  for (let n=0;n<30;n++) { p.parts.topics(['account']);await p.clock.move(500); }
  assert.ok(p.count('account')>=5&&p.count('account')<=6,'15 s of changes: '+p.count('account'));
  await p.clock.move(HEAVY_APART_MS);const last=p.count('account');
  await p.clock.move(HEAVY_APART_MS*3);
  assert.equal(p.count('account'),last,'nothing is owed');
  assert.deepEqual([p.count('panels'),p.count('get_dashboard')],[0,0]);
});

test('what was sent and has no outcome is asked about every 15 seconds under a live line that tells nothing, and by itself',async()=>{
  const p=page();
  p.waits=true;p.parts.link(true);await p.parts.refresh(true);p.clear();
  for (let n=0;n<3;n++) { await p.clock.move(15000);await p.parts.refresh(); }
  assert.deepEqual([p.count('waiting'),p.count('account')],[3,0]);
  // The account's own reading asks about it too: not twice in one turn.
  await p.clock.move(15000);await p.parts.refresh();
  assert.deepEqual([p.count('waiting'),p.count('account')],[3,1]);
  // It has an outcome: nothing more is asked.
  p.waits=false;
  for (let n=0;n<2;n++) { await p.clock.move(15000);await p.parts.refresh(); }
  assert.deepEqual([p.count('waiting'),p.count('account')],[3,1]);
  // Without the line the account is read every time, and that is all.
  p.waits=true;p.parts.link(false);p.clear();
  for (let n=0;n<2;n++) { await p.clock.move(15000);await p.parts.refresh(); }
  assert.deepEqual([p.count('waiting'),p.count('account'),p.count('panels')],[0,2,2]);
  // Nobody signed in, or a page nobody sees: nothing.
  p.parts.link(true);p.clear();p.hidden=true;await p.clock.move(15000);await p.parts.refresh();
  p.hidden=false;p.state.owner=null;await p.clock.move(15000);await p.parts.refresh();
  assert.deepEqual([p.count('waiting'),p.count('account'),p.count('panels')],[0,0,0]);
});

test('a late dashboard never covers a fresher one, nor the sync said after it was asked — in either order',async()=>{
  const p=page();
  p.parts.link(true);
  p.hold.add('get_dashboard');p.hold.add('describe');
  // Asked by the page in the background; then the calculation asks its own.
  p.parts.pool.changed();
  const fresh=p.parts.fresh();
  p.held[1].answer(()=>dashboard(200));
  assert.equal((await fresh).head.number,200);
  p.held[0].answer(()=>dashboard(100));await settle();
  assert.equal(p.state.dashboard.head.number,200,'the older answer is dropped');
  // And the other way: a calculation whose answer came after a fresher one is given the fresher.
  await p.clock.move(HEAVY_APART_MS);p.held.length=0;
  const slow=p.parts.fresh();
  p.parts.pool.changed();
  p.held[1].answer(()=>dashboard(400));await settle();
  p.held[0].answer(()=>dashboard(300));
  assert.equal((await slow).head.number,400);
  // The dashboard's ready, asked before a syncing was told: it does not cover it.
  for (const [older,newer] of [['ready','syncing'],['syncing','ready']]) {
    await p.clock.move(HEAVY_APART_MS);p.held.length=0;
    p.parts.pool.changed();p.parts.topics(['sync']);
    p.held[1].answer(()=>({sync:word(newer)}));await settle();
    assert.equal(p.state.sync.state,newer);
    p.held[0].answer(()=>dashboard(500,older));await settle();
    assert.equal(p.state.sync.state,newer,older+' asked before');
    // A describe asked before the dashboard, answered after it, is as late.
    await p.clock.move(HEAVY_APART_MS);p.held.length=0;
    p.parts.topics(['sync']);p.parts.pool.changed();
    p.held[1].answer(()=>dashboard(600,newer));await settle();
    p.held[0].answer(()=>({sync:word(older)}));await settle();
    assert.equal(p.state.sync.state,newer);
    // Nor does one that fails, late: neither kind.
    await p.clock.move(HEAVY_APART_MS);p.held.length=0;
    p.parts.topics(['sync']);p.parts.pool.changed();
    p.held[1].answer(()=>dashboard(700,newer));await settle();
    await quietly(async()=>{ p.held[0].answer(()=>{ throw new Error('down'); });await settle(); });
    assert.equal(p.state.sync.state,newer);
  }
});

test('without a dashboard the word of before is dropped at once and describe is asked; of another scope nothing is taken',async()=>{
  const p=page({owner:null});
  await p.parts.refresh(true);
  assert.equal(inStep(p.state),true);
  p.says.get_dashboard=()=>new Error('no pool');p.hold.add('describe');
  await quietly(async()=>{
    const refreshed=p.parts.refresh(true);await settle();
    assert.deepEqual([p.count('describe'),p.state.sync,inStep(p.state)],[1,null,false],'not in step while describe is on its way');
    assert.equal(p.state.dashboard.head.number,100,'what was shown stays');
    p.held.pop().answer(()=>({sync:word('not_set_up')}));await refreshed;
  });
  assert.equal(p.state.sync.state,'not_set_up');
  // Describe fails too: not known.
  p.hold.clear();p.says.describe=()=>new Error('down');
  await quietly(()=>p.parts.refresh(true));
  assert.equal(p.state.sync,null);
  // An answer that is not whole is no answer.
  p.says.describe=()=>({sync:word('ready')});p.says.get_dashboard=()=>({...dashboard(900),open_orders:null});
  await quietly(()=>p.parts.refresh(true));
  assert.deepEqual([p.state.dashboard.head.number,p.state.sync.state],[100,'ready']);
  // The network or the pool changed while they were on their way.
  p.says.get_dashboard=()=>dashboard(1000);p.hold.add('get_dashboard');p.hold.add('describe');p.held.length=0;
  p.parts.refresh(true);await settle();
  const describe=p.parts.sync.asked();
  p.scope='other.pool';
  for (const call of p.held.splice(0)) call.answer();
  await describe;await settle();
  assert.equal(p.state.dashboard.head.number,100);
  assert.equal(p.state.sync,null,'of another scope: nothing is known');
});

test('a pool that cannot be read for a calculation leaves the sync not known, and it is asked of when the page is free',async()=>{
  const p=page();
  p.parts.link(true);await p.parts.refresh(true);p.clear();
  p.says.get_dashboard=()=>new Error('down');p.state.busy='Preparing the rental terms…';
  await assert.rejects(p.parts.fresh(),/down/);
  assert.deepEqual([p.state.sync,p.count('describe')],[null,0]);
  p.state.busy=null;p.parts.free();await settle();
  assert.deepEqual([p.state.sync.state,p.count('describe')],['ready',1]);
});

test('what is told while the page is busy is held, all of it, and read once when it is free; what the page asks itself is not',async()=>{
  const p=page();
  p.parts.link(true);
  await p.parts.refresh(true);
  await p.clock.move(HEAVY_APART_MS);p.clear();
  p.state.busy='Confirm the operation in the TronLink window…';
  for (let n=0;n<3;n++) p.parts.topics(['pool','market','sync']);
  p.parts.free();await settle();
  assert.deepEqual(counts(p),[0,0,0,0]);
  p.state.busy=null;p.parts.free();await settle();
  assert.deepEqual(counts(p),[1,1,1,0]);
  p.parts.free();await settle();
  assert.deepEqual(counts(p),[1,1,1,0]);
  // After an accepted action the page reads under its own busy sign, and nothing is owed then.
  await p.clock.move(HEAVY_APART_MS);p.clear();
  p.state.busy='…';p.parts.topics(['pool','market']);
  await p.parts.refresh(true);
  p.state.busy=null;p.parts.free();await settle();
  assert.deepEqual(counts(p),[1,0,1,1]);
});

test('a role that was not read is asked for by every turn until it is; one told of while nobody sees the page, when it is seen',async()=>{
  const p=page({route:'wiki'});
  p.fail='role';p.parts.link(true);p.parts.resync();await settle();
  assert.equal(p.count('role'),1);
  await p.clock.move(15000);await p.parts.refresh();await settle();
  assert.equal(p.count('role'),2);
  p.fail=null;
  for (let n=0;n<3;n++) { await p.clock.move(15000);await p.parts.refresh();await settle(); }
  assert.equal(p.count('role'),3);
  p.hidden=true;p.parts.resync();await settle();assert.equal(p.count('role'),3);
  p.hidden=false;await p.parts.refresh(true);await settle();assert.equal(p.count('role'),4);
  p.state.owner=null;p.parts.resync();await settle();assert.equal(p.count('role'),4,'a visitor has none');
});

test('the first answer fills the empty rental form once; a visitor\'s emptied field stays empty',async()=>{
  const p=page();
  p.says.get_dashboard=()=>({...dashboard(),minimum_price_sun_per_million_energy_day:'60000000',rental_terms:{...TERMS,recovery_seconds:'86400',min_lease_seconds:'86400',min_order_energy:'65000',min_part_energy:'32000'}});
  await p.parts.refresh(true);
  assert.deepEqual([p.state.forms.rent.energy,p.state.forms.rent.price],['65000','60']);
  p.state.forms.rent={...p.state.forms.rent,energy:''};
  await p.parts.refresh(true);
  assert.equal(p.state.forms.rent.energy,'');
});

/// The parts and the events as app.mjs joins them, before a server whose
/// answers about events are let go by hand.
function joined() {
  const p=page(),asked=[];
  p.api={events:(cursor,choice,signal)=>new Promise((answer,fail)=>{ const call={cursor,choice,answer,ended:false};signal.addEventListener('abort',()=>{ call.ended=true; });asked.push(call); })};
  const pauses=[];
  const events=createEvents({api:p.api,now:(()=>{ let ms=0;return ()=>(ms+=2000); })(),random:()=>0,later:work=>{ pauses.push(work);return ()=>{}; },
    onLink:p.parts.link,onResync:p.parts.resync,onTopics:p.parts.topics});
  return Object.assign(p,{events,asked,wake:async()=>{ pauses.pop()();await settle(); }});
}
const at=n=>n.toString(16).padStart(2,'0').repeat(44),ok=body=>({status:200,body,retryAfterMs:null});
const told=(cursor,...topics)=>ok({cursor,events:topics.map(topic=>({topic,at_ms:1})),more:false});

test('503, the same cursor again, resync: every part of the page is read anew for the session it is under',async()=>{
  const p=joined();
  p.events.follow(A);await settle();
  p.asked[0].answer(ok({cursor:at(1),resync:true}));await settle();
  assert.deepEqual([counts(p),p.count('panels.changed'),p.count('sessions.changed'),p.count('role')],[[1,1,1,1],1,1,1]);
  await p.clock.move(HEAVY_APART_MS);p.clear();
  // The operator restarts: the server cannot say, and the page is back on its timer.
  p.asked[1].answer({status:503,body:{ok:false,error:'events_unavailable'},retryAfterMs:null});await settle();
  assert.deepEqual([counts(p),p.asked.length],[[0,0,0,0],2]);
  await p.parts.refresh();
  assert.deepEqual([counts(p),p.count('role')],[[1,0,1,1],0],'the role is asked for when the page is told to read anew');
  await p.clock.move(HEAVY_APART_MS);p.clear();
  await p.wake();
  assert.equal(p.asked[2].cursor,at(1),'the cursor it had');
  p.asked[2].answer(ok({cursor:at(9),resync:true}));await settle();
  assert.deepEqual([counts(p),p.count('sessions.changed')],[[1,1,1,1],1]);
  assert.equal(p.asked[3].cursor,at(9));
  p.events.follow(null);
});

test('the page goes over to another session while an answer waits: the late one reads nothing, and the readings of before are not the new one\'s',async()=>{
  const p=joined();
  p.events.follow(A);await settle();
  p.asked[0].answer(ok({cursor:at(1),resync:true}));await settle();
  await p.clock.move(HEAVY_APART_MS);
  // A reading of A's is on its way, and one more is owed.
  p.hold.add('get_dashboard');
  p.parts.topics(['pool']);p.parts.topics(['pool']);
  p.events.follow(null);p.parts.reset();p.state.owner=B.owner;p.events.follow(B);await settle();
  p.clear();
  p.asked[1].answer(told(at(2),'market','pool','sync','sessions','account'));await settle();
  assert.deepEqual([counts(p),p.count('sessions.changed')],[[0,0,0,0],0],'A\'s answer, late');
  p.asked[2].answer(ok({cursor:at(3),resync:true}));await settle();
  assert.deepEqual(counts(p),[1,1,1,1],'B\'s are read at once, not after A\'s');
  const [old,mine]=p.held;
  mine.answer(()=>dashboard(200));await settle();
  old.answer(()=>dashboard(150));await settle();
  assert.equal(p.state.dashboard.head.number,200);
  await p.clock.move(HEAVY_APART_MS);
  assert.equal(p.count('get_dashboard'),1,'what A owed is nobody\'s');
  p.events.follow(null);
});

test('an event during a reading is read after it, by the cursor that told of it',async()=>{
  const p=joined();
  p.events.follow(A);await settle();
  p.asked[0].answer(ok({cursor:at(1),resync:true}));await settle();
  await p.clock.move(HEAVY_APART_MS);p.clear();p.hold.add('get_dashboard');
  p.asked[1].answer(told(at(2),'pool'));await settle();
  p.asked[2].answer(told(at(3),'pool'));await settle();
  assert.equal(p.count('get_dashboard'),1);
  p.held.pop().answer(()=>dashboard(101));await settle();
  assert.deepEqual([p.state.dashboard.head.number,p.count('get_dashboard')],[101,1]);
  await p.clock.move(HEAVY_APART_MS);
  assert.equal(p.count('get_dashboard'),2);
  p.held.pop().answer(()=>dashboard(102));await settle();
  await p.clock.move(HEAVY_APART_MS*2);
  assert.deepEqual([p.state.dashboard.head.number,p.count('get_dashboard')],[102,2]);
  p.events.follow(null);
});

test('the market counts its open orders by its own page, and the footer names the block of the pool\'s snapshot',()=>{
  const rows=[{energy:'65000',lease_seconds:'86400',price_sun_per_million_energy_day:'60000000'}];
  const pages=total=>({stack:[null],limit:20,data:total===null?null:{schema:1,rows:total?rows:[],total,limit:20,next:null},loading:false,asked:0,asks:null,shown:null});
  const shown=total=>renderApp({route:'energy',orderView:'market',owner:null,config,dashboard:dashboard(1234),portfolio:null,tep:null,active:null,pending:[],busy:null,toast:null,error:null,
    networkDialog:false,marketOpen:pages(total),marketDone:pages(0),forms:{rent:{...RENT_DEFAULTS}}});
  const count=text=>/>Pending <span>(\d+)<\/span>/.exec(text)?.[1];
  assert.equal(count(shown(3)),'3','not the dashboard\'s 7');
  assert.equal(count(shown(null)),'7','before the page has come');
  assert.match(shown(3),/Pool as of block 1,234 · /);
  assert.ok(!shown(3).includes('live-dot'));
  assert.match(shown(3),/<footer class="footer">.*<a class="footer-link" href="https:\/\/t\.me\/teptron" target="_blank" rel="noopener noreferrer" aria-label="Teptron on Telegram"[^>]*><svg.*<a class="footer-link" href="https:\/\/github\.com\/teptron" target="_blank" rel="noopener noreferrer" aria-label="Teptron on GitHub"[^>]*><svg.*<\/footer>/s);
});

test('the page is wired by these parts, and by nothing beside them',()=>{
  const app=readFileSync(new URL('../public/app.mjs',import.meta.url),'utf8');
  assert.ok(app.includes('const events=createEvents({api,onLink:live=>{ lists.link(live);parts.link(live); },onResync:parts.resync,onTopics:parts.topics,places:()=>lists.places(),onLists:toldOfLists});'));
  assert.ok(app.includes('api.choose(null);events.follow(null);parts.reset();'));
  assert.ok(app.includes('if (!state.busy) parts.free();'));
  assert.ok(app.includes('setInterval(()=>{if(!state.busy)readAgain();},15000);'));
  assert.equal(app.split('setInterval(').length,2);
  // The pool and the sync are set in one place each.
  assert.ok(!app.includes('state.dashboard=')&&!app.includes('state.sync=')&&!app.includes("rpc('get_dashboard')")&&!app.includes("rpc('describe')"));
});
