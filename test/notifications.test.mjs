import test from 'node:test';
import assert from 'node:assert/strict';
import {NOTE_LIMIT,operationEvents,noteEvents,seenAt,markSeen,unread,noteBell,createNoteActions,requiredMark} from '../public/notifications.mjs';
import {tronAddress,hexAddress,addressText,short} from '../public/format.mjs';

const owner='41'+'11'.repeat(20);
const rent=(status,steps,summary={})=>({id:'r'.repeat(64),type:'rent',status,started_at_ms:1000,
  summary:{order_id:'o1',energy:'100000',delivered_energy:'50000',cancel_requested:false,...summary},
  steps:[{key:'request',state:'solid',at_ms:1000},{key:'accepted',label:'Accepted',state:'solid',at_ms:1000},...steps],actions:[]});
const memory=()=>{const data=new Map();return {getItem:k=>data.has(k)?data.get(k):null,setItem:(k,v)=>data.set(k,String(v))};};

test('an order tells its executions, its end and what closed it without the owner',()=>{
  const row=(delivery,summary)=>rent('pending',[{key:'delivery',state:'pending',parts:2,at_ms:5000,...delivery},{key:'closed',label:'Completed',state:'not_reached'}],summary);
  const pending=(delivery,summary)=>operationEvents(row(delivery,summary));
  const part=pending({parts_done:1,parts_final:1,final_at_ms:4000},{final_energy:'50000'});
  assert.deepEqual(part.map(x=>[x.text,x.at,x.list]),[['Order of 100,000 Energy executed in part: 50,000 Energy delivered',4000,'history']]);
  // A delivery that is not final yet is no event: neither a first part in
  // its block, nor a whole order whose last part may still be replaced.
  assert.deepEqual(pending({parts_done:1,parts_final:0,final_at_ms:null},{final_energy:'0'}),[]);
  assert.deepEqual(pending({parts_done:1}),[]);
  assert.deepEqual(pending({parts_done:1,parts_final:'1',final_at_ms:4000},{final_energy:'50000'}),[]);
  // Final, and nothing gives the time it became so: no line with a time made up.
  assert.deepEqual(pending({parts_done:1,parts_final:1,final_at_ms:null},{final_energy:'50000'}),[]);
  assert.deepEqual(pending({parts_done:1,parts_final:1},{final_energy:'50000'}),[]);
  // Energy the operator does not tell (a payment only the chain knows of) is not made up.
  for (const untold of [null,undefined,'',0,'1e5'])
    assert.deepEqual(pending({parts_done:1,parts_final:1,final_at_ms:4000},{final_energy:untold}).map(x=>x.text),['Order of 100,000 Energy executed in part']);
  // The first part final and read; then the second is planned, is in a
  // block, its block is replaced: the same line — id, time, text — and
  // nothing unread, whatever the step's own time moves to.
  const seen=4000,first=part[0];
  for (const [what,delivery,summary] of [
    ['planned',{parts_done:1,parts_final:1,final_at_ms:4000,at_ms:6000},{final_energy:'50000'}],
    ['in a block',{parts_done:2,parts_final:1,final_at_ms:4000,at_ms:7000},{delivered_energy:'100000',final_energy:'50000'}],
    ['undone',{parts_done:1,parts_final:1,final_at_ms:4000,at_ms:8000},{final_energy:'50000'}]]) {
    const again=pending(delivery,summary);
    assert.deepEqual(again,[first],what);
    assert.equal(unread(noteEvents([row(delivery,summary)]),seen),0,what);
  }
  // The second final, the order not closed yet: exactly one new line.
  const two=row({parts_done:2,parts_final:2,final_at_ms:9000,at_ms:9500},{delivered_energy:'100000',final_energy:'100000'});
  assert.deepEqual(operationEvents(two).map(x=>[x.id.split('|')[1],x.at,x.text]),[['part-2',9000,'Order of 100,000 Energy executed in part: 100,000 Energy delivered']]);
  assert.equal(unread(noteEvents([two]),seen),1);
  // Executed in full: that line alone, none of a part.
  const full=rent('success',[{key:'delivery',state:'solid',parts_done:2,parts_final:2,final_at_ms:9000,parts:2,at_ms:9000},{key:'closed',label:'Completed',state:'solid',at_ms:9000}],{delivered_energy:'100000',final_energy:'100000'});
  assert.deepEqual(operationEvents(full).map(x=>x.id.split('|')[1]),['done']);
  const done=operationEvents(rent('success',[{key:'delivery',state:'solid',parts_done:2,parts:2,at_ms:6000},{key:'closed',label:'Completed',state:'solid',at_ms:7000}],{delivered_energy:'100000'}));
  assert.deepEqual(done.map(x=>[x.text,x.at,x.list,x.tone]),[['Order of 100,000 Energy executed in full',7000,'historyDone','good']]);
  const expired=operationEvents(rent('cancelled',[{key:'delivery',state:'done',parts_done:1,parts:2,at_ms:5000},{key:'closed',label:'Expired',state:'cancelled',at_ms:9000}]));
  assert.equal(expired[0].text,'Order of 100,000 Energy expired with 50,000 Energy delivered');
  // A cancellation the owner asked for is his own doing: nothing is told.
  assert.deepEqual(operationEvents(rent('cancelled',[{key:'closed',label:'Cancelled',state:'cancelled',at_ms:9000}],{cancel_requested:true})),[]);
  assert.equal(operationEvents(rent('cancelled',[{key:'closed',label:'Cancelled',state:'cancelled',at_ms:9000}]))[0].text,'Order of 100,000 Energy closed by the operator');
  // Accepted at creation is the owner's own step: no event; nor before anything was delivered.
  assert.deepEqual(operationEvents(rent('pending',[{key:'delivery',state:'pending',parts_done:0,parts:0},{key:'closed',state:'not_reached'}])),[]);
});
test('a rental known only from its payments tells that they are final, never that the order was executed',()=>{
  const chain=(status,state,summary)=>({id:'c'.repeat(64),type:'rent',status,started_at_ms:1000,actions:[],
    summary:{chain_only:true,outcome_known:false,order_id:null,receiver:null,chain_payments:2,final_payments:2,chain_paid_sun:'10000000',...summary},
    steps:[{key:'payments',label:'Payments',state,parts:2,parts_done:2,at_ms:8000}]});
  const told=operationEvents(chain('success','solid',{}));
  assert.deepEqual(told.map(x=>[x.text,x.at,x.list,x.tone]),[['Rental payments confirmed: 2, 10 TRX; the order\'s outcome is unknown',8000,'historyDone','info']]);
  assert.ok(!told[0].text.includes('executed'));
  assert.deepEqual(operationEvents(chain('pending','done',{final_payments:1})),[]);
  // One payment, its sum missing: told without a number made up.
  assert.equal(operationEvents(chain('success','solid',{chain_payments:1,chain_paid_sun:null}))[0].text,'Rental payment confirmed: 1, — TRX; the order\'s outcome is unknown');
});
test('failures, what is ready to claim and test TRX received are told; addresses in them as T…',()=>{
  const failed=operationEvents({id:'w1',type:'withdraw',status:'failed',started_at_ms:100,summary:{},steps:[{key:'transaction',state:'failed',at_ms:200,error:'Refused for '+owner}],actions:[]});
  assert.equal(failed[0].text,'Withdrawal failed: Refused for '+owner);assert.equal(failed[0].tone,'bad');
  const release=operationEvents({id:'r1',type:'release',status:'failed',started_at_ms:100,summary:{order:'ab'.repeat(32),fee_sun:'412345'},steps:[{key:'transfer',state:'failed',final:true,at_ms:200,error:'Refused'}],actions:[]});
  assert.equal(release[0].text,'Release of a rental failed: Refused');
  const payout=operationEvents({id:'x1',type:'redeem',status:'pending',started_at_ms:100,summary:{assets_sun:'3000000'},steps:[{key:'unstake',state:'solid',at_ms:400}],actions:[{type:'withdraw',id:'e1'}]});
  assert.equal(payout[0].text,'3 TRX ready to collect from the redeem');
  // A failed execution in a block that may still be replaced is not told;
  // its block replaced, nothing is left of it; final, it is told once, by
  // the time it became so. A step of an order closed by the book is no
  // transaction and has no such word: it is told.
  const tried=(status,step)=>({id:'w2',type:'withdraw',status,started_at_ms:100,summary:{},steps:[{key:'transfer',at_ms:200,...step}],actions:[]});
  assert.deepEqual(operationEvents(tried('failed',{state:'failed',final:false,error:'x'})),[]);
  assert.deepEqual(operationEvents(tried('pending',{state:'pending'})),[]);
  const stands=operationEvents(tried('failed',{state:'failed',final:true,at_ms:900,error:'The transaction was included in a block, but its execution failed.'}));
  assert.deepEqual(stands.map(x=>[x.id,x.at,x.tone]),[['w2|failed',900,'bad']]);
  assert.equal(unread(noteEvents([tried('failed',{state:'failed',final:false})]),0),0);
  assert.equal(unread(noteEvents([tried('failed',{state:'failed',final:true,at_ms:900})]),200),1);
  // A failed execution in a block, as the operator's own service
  // transaction is kept: its block and transaction named: said not to stand,
  // silent; said to stand, one line.
  const inBlock=step=>({id:'s1',type:'service',status:'failed',started_at_ms:100,summary:{kind:'end_leases'},actions:[],
    steps:[{key:'transaction',label:'Transaction',state:'failed',at_ms:300,txid:'ab'.repeat(32),block:77,error:'The transaction was included in a block, but its execution failed.',...step}]});
  assert.deepEqual(operationEvents(inBlock({final:false})),[]);
  assert.deepEqual(operationEvents(inBlock({final:true,at_ms:950})).map(x=>[x.id,x.at]),[['s1|failed',950]]);
  // Never in a block — expired, rejected, closed by the book: told; not when
  // it is said not to stand.
  assert.equal(operationEvents(tried('failed',{state:'failed'})).length,1);
  assert.equal(operationEvents(tried('failed',{state:'failed',block:null,txid:'cd'.repeat(32)})).length,1);
  assert.equal(operationEvents(tried('failed',{state:'failed',block:null,final:true})).length,1);
  assert.deepEqual(operationEvents(tried('failed',{state:'failed',block:null,final:false})),[]);
  // Test TRX: nothing while its transfer is only in a block. The operator
  // gives a faucet row no time at all (transfer.at_ms and started_at_ms are
  // null), so as it is now no line is made of it even when final — a gap
  // of its own, not closed here; a time is never taken from the browser.
  const faucet=(state,at)=>operationEvents({id:'f1',type:'faucet',status:'success',started_at_ms:null,summary:{amount_sun:'5000000'},steps:[{key:'transfer',state,at_ms:at}],actions:[]});
  assert.deepEqual(faucet('solid',null),[]);
  assert.deepEqual(faucet('done',null),[]);
  assert.deepEqual(faucet('done',500),[]);
  assert.deepEqual(faucet('solid',500).map(x=>[x.text,x.at]),[['+5 test TRX received',500]]);
  const list=noteEvents([{id:'w1',type:'withdraw',status:'failed',started_at_ms:100,summary:{},steps:[{key:'transaction',state:'failed',at_ms:200,error:'Refused for '+owner}],actions:[]},
    {id:'m1',type:'redeem',status:'pending',started_at_ms:100,summary:{assets_sun:'2000000'},steps:[{key:'unstake',state:'solid',at_ms:300}],actions:[{type:'withdraw',id:'t1'}]}]);
  assert.deepEqual(list.map(x=>x.at),[300,200]);
  const html=noteBell({owner,notesOpen:true,notes:{owner,events:list,seen:250}});
  assert.ok(html.includes('aria-label="1 action required"')&&html.includes('<span class="note-count">1</span>'));
  assert.ok(html.includes('Refused for '+tronAddress(owner))&&!html.includes(owner));
  assert.ok(html.includes('class="note t-good required" data-action="note-open" data-list="history" data-id="m1"'));
  assert.ok(noteBell({owner:null})==='');
});
test('what waits for the owner stays at the top of the bell, bold and counted, until it is done',()=>{
  const claim=(id,at)=>({id,type:'redeem',status:'pending',started_at_ms:100,summary:{assets_sun:'2000000'},steps:[{key:'unstake',state:'solid',at_ms:at}],actions:[{type:'withdraw',id:'t'+id}]});
  const fail={id:'w1',type:'withdraw',status:'failed',started_at_ms:100,summary:{},steps:[{key:'transaction',state:'failed',at_ms:900}],actions:[]};
  const order={...rent('pending',[{key:'delivery',state:'pending',parts_done:0,parts:0}]),actions:[{type:'cancel_order',id:'o1'}]};
  // The same operation from both pages is told once; the required ones lead even when older.
  const events=noteEvents([claim('m1',300),fail,claim('m1',300),order]);
  assert.deepEqual(events.map(x=>[x.op,!!x.required]),[['m1',true],['w1',false]]);
  const store=memory(),config={network_id:'n'};
  const state={owner,config,notesOpen:false,notes:{owner,events,seen:800}};
  assert.ok(noteBell(state).includes('aria-label="1 action required, 1 new event"'));
  assert.ok(noteBell(state).includes('class="note-bell required"'),'the bell blinks while something waits');
  const actions=createNoteActions({state,api:null,storage:store,getEpoch:()=>0,render:()=>{}});
  actions.toggle();actions.toggle();
  // Seen, the failure is no longer counted; the claim still is.
  assert.equal(state.notes.seen,900);
  assert.ok(noteBell(state).includes('<span class="note-count">1</span>')&&noteBell(state).includes('aria-label="1 action required"'));
  // Done, it is gone.
  state.notes.events=noteEvents([{...claim('m1',300),status:'success',actions:[]},fail]);
  assert.ok(!noteBell(state).includes('note-count')&&!noteBell(state).includes('required'));
  // A small bell beside the id only where something waits: not for an order's Edit or Cancel.
  assert.ok(requiredMark(claim('m1',300)).includes('title="Action required"'));
  assert.ok(requiredMark({actions:[{type:'withdraw',id:'1'}]}).includes('op-required'));
  assert.equal(requiredMark(order),'');assert.equal(requiredMark({actions:[{type:'cancel_unmint',id:'1'}]}),'');
});
// An operation as the operator lists it: `ended` is when its last step was.
const REDEEM=(id,at,more={})=>({id,type:'redeem',status:'pending',started_at_ms:at,summary:{assets_sun:'3000000'},steps:[{key:'unstake',state:'solid',at_ms:at}],actions:[{type:'withdraw',id:'e'+id}],...more});
const LOST=(id,ended,started=100)=>({id,type:'withdraw',status:'failed',started_at_ms:started,ended,summary:{},steps:[{key:'transaction',state:'failed',at_ms:ended}],actions:[]});
const ORDER=(id,ended,started=100)=>({...rent(ended?'success':'pending',[{key:'delivery',state:ended?'solid':'pending',parts_done:ended?2:0,parts:2},{key:'closed',label:'Completed',state:ended?'solid':'not_reached',at_ms:ended}]),id,ended,started_at_ms:started});
const whole=(q,rows)=>({schema:1,scope:q.scope,rows,total:rows.length,limit:q.limit,next:null});
/// An operator's list over `f.ops`, by its own rules of choice, order and size.
function bell(ops=[]) {
  const f={ops,calls:[],state:{owner,config:{network_id:'n'}},epoch:0,refuse:()=>false};
  f.list=q=>{
    const by=q.sort==='ended'?'ended':'started_at_ms';
    return whole(q,f.ops.filter(op=>!q.statuses||q.statuses.includes(op.status)).sort((a,b)=>b[by]-a[by]||(a.id<b.id?1:-1)).slice(0,q.limit));
  };
  f.api={rpc:async(method,params)=>{ f.calls.push(params);if (f.refuse(params)) throw new Error('not now');return f.list(params); }};
  const store=memory();store.setItem('tep-notes-seen:n:'+owner,'1');
  f.actions=createNoteActions({state:f.state,api:f.api,storage:store,getEpoch:()=>f.epoch,render:()=>{}});
  f.told=()=>f.state.notes.events.map(x=>x.id);
  return f;
}
const DONE=q=>q.sort==='ended';
test('the bell asks for the first hundred in progress and the fifty that ended last',async()=>{
  const f=bell();
  assert.equal(await f.actions.load(),true);
  assert.deepEqual(f.calls,[{scope:'mine',limit:100,statuses:['pending']},{scope:'mine',limit:50,statuses:['failed','success','cancelled'],sort:'ended'}]);
  assert.deepEqual(f.state.notes.events,[]);
});
test('an order placed long ago that ended now is told first, whatever was begun since',async()=>{
  // More operations begun since than any reading of the latest holds, each over long ago.
  const since=Array.from({length:120},(_,i)=>LOST('w'+String(i).padStart(3,'0'),2000+i,2000+i)),f=bell([...since,ORDER('old',0)]);
  await f.actions.load();
  assert.ok(!f.told().some(id=>id.startsWith('old')));
  f.ops=[...since,ORDER('old',9000)];
  await f.actions.load();
  assert.equal(f.told()[0],'old|done');assert.equal(f.state.notes.events.length,NOTE_LIMIT);
  assert.deepEqual(f.told().slice(1),since.slice(-NOTE_LIMIT+1).reverse().map(op=>op.id+'|failed'),'then those that ended last');
});
test('events of one time stand in one order at every reading, wherever the operator puts them',async()=>{
  const ops=['c','a','d','b'].map(id=>LOST(id,5000)),f=bell(ops);
  await f.actions.load();const first=f.told();
  assert.deepEqual(first,['d|failed','c|failed','b|failed','a|failed']);
  f.list=q=>whole(q,DONE(q)?[...ops]:[]);await f.actions.load();
  assert.deepEqual(f.told(),first);
  f.list=q=>whole(q,DONE(q)?[...ops].reverse():[]);await f.actions.load();
  assert.deepEqual(f.told(),first);
  assert.deepEqual(noteEvents(ops.slice(2)).map(x=>x.id),noteEvents(ops.slice(2).reverse()).map(x=>x.id));
});
test('an operation that ends, or goes back into progress with its block, has one line and is told as it is',async()=>{
  const going=REDEEM('m1',300),over=REDEEM('m1',300,{status:'success',ended:900,actions:[]}),f=bell([going]);
  await f.actions.load();assert.deepEqual(f.told(),['m1|payout']);
  // Ended between the two readings of one refresh: in both of them, and over by the later.
  f.list=q=>whole(q,DONE(q)?[over]:[going]);await f.actions.load();
  assert.deepEqual(f.told(),[],'nothing is left to claim');
  f.list=q=>whole(q,DONE(q)?[LOST('m1',900)]:[going]);await f.actions.load();
  assert.deepEqual(f.told(),['m1|failed'],'one line, of what it came to');
  // Its block replaced: in progress again, and once.
  f.list=q=>whole(q,DONE(q)?[]:[going]);await f.actions.load();
  assert.deepEqual(f.told(),['m1|payout']);
});
test('what waits for a claim or a withdrawal leads the bell, though begun before all that ended since',async()=>{
  const since=Array.from({length:120},(_,i)=>LOST('w'+String(i).padStart(3,'0'),2000+i,2000+i)),f=bell([...since,REDEEM('m1',300),REDEEM('x1',400)]);
  await f.actions.load();
  assert.deepEqual(f.told().slice(0,3),['x1|payout','m1|payout','w119|failed']);
  assert.deepEqual(f.state.notes.events.map(x=>Boolean(x.required)),[true,true,...Array(NOTE_LIMIT-2).fill(false)]);
  // Two of one time that both wait: in one order too.
  f.ops=[REDEEM('m1',300),REDEEM('x1',300)];await f.actions.load();const first=f.told();
  f.list=q=>whole(q,DONE(q)?[]:[REDEEM('x1',300),REDEEM('m1',300)]);await f.actions.load();
  assert.deepEqual(f.told(),first);
});
test('one half refused, or no list: the other is not put beside the bell of before',async()=>{
  for (const half of [DONE,q=>!DONE(q)]) for (const how of ['refused','no list','another visit']) {
    const f=bell([REDEEM('m1',300),LOST('w1',500)]);
    await f.actions.load();const before=f.state.notes;
    f.ops=[REDEEM('m2',600),LOST('w2',700)];
    const list=f.list;
    if (how==='refused') f.refuse=half;
    else if (how==='no list') f.list=q=>half(q)?{rows:'none'}:list(q);
    else f.list=q=>{ if (half(q)) f.epoch++;return list(q); };
    assert.equal(await f.actions.load(),false,how);
    assert.equal(f.state.notes,before,how+': the very bell of before');
    f.refuse=()=>false;f.list=list;
    assert.equal(await f.actions.load(),true);assert.deepEqual(f.told(),['m2|payout','w2|failed']);
  }
});
test('what is seen is one time per wallet; the first visit starts from now',()=>{
  const store=memory(),config={network_id:'n'};
  assert.equal(seenAt(store,config,owner,500),500);
  assert.equal(seenAt(store,config,owner,900),500);
  markSeen(store,config,owner,800);assert.equal(seenAt(store,config,owner,900),800);
  assert.equal(unread([{at:900},{at:800},{at:700}],800),1);
  // Opening the list marks all seen, and the lines new at that moment stay marked while it is open.
  const state={owner,config,notesOpen:false,notes:{owner,events:[{at:900,text:'x',list:'history',op:'a',tone:'info'}],seen:800}};
  const actions=createNoteActions({state,api:null,storage:store,getEpoch:()=>0,render:()=>{}});
  actions.toggle();
  assert.equal(state.notesOpen,true);assert.equal(state.notes.seen,900);assert.equal(seenAt(store,config,owner),900);
  assert.ok(noteBell(state).includes('class="note t-info new"'));
  actions.toggle();assert.equal(state.notesOpen,false);assert.ok(!noteBell(state).includes('note-count'));
});
test('addresses go both ways and hex is never shown',()=>{
  const t=tronAddress(owner);
  assert.equal(hexAddress(t),owner);
  assert.equal(hexAddress(t.slice(0,-1)+(t.endsWith('1')?'2':'1')),null);
  assert.equal(hexAddress('41'+'AB'.repeat(20)),'41'+'ab'.repeat(20));
  assert.equal(addressText('to '+owner+' and '+'ff'.repeat(32)),'to '+t+' and '+'ff'.repeat(32));
  assert.ok(short(owner,6).startsWith(t.slice(0,6)));
});
