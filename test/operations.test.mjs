import test from 'node:test';
import assert from 'node:assert/strict';
import {endedAt,initOperations,createOperationActions,operationsCard,operationSteps,redeemWait,describeOperation,visibleLists,operationOrder,closeOrderHistories} from '../public/operations.mjs';
import {sharedReads} from '../public/api.mjs';
import {checkOperationPage} from '../public/pages.mjs';
import {createNoteActions} from '../public/notifications.mjs';
import {RENT_DEFAULTS,editForm} from '../public/forms.mjs';
import {renderApp} from '../public/views.mjs';
const owner='41'+'11'.repeat(20),pool='41'+'22'.repeat(20),network='ab'.repeat(32);
const tx=n=>String(n).repeat(64).slice(0,64);
const step=(key,label,state,more={})=>({key,label,state,at_ms:null,txid:null,block:null,error:null,...more});
const leaving=(more={})=>({id:tx(1),type:'redeem',owner,started_at_ms:1795000000000,status:'pending',partial:false,
  summary:{assets_sun:'100000000',shares:'99000000000000000000',exit_id:'7'},
  steps:[step('request','Order','solid',{at_ms:1795000000000,txid:tx(1),block:20}),step('unstake','Unstaking','solid',{at_ms:1795000060000}),step('payout','TRX claim','not_reached')],
  actions:[{type:'withdraw',id:'7'}],...more});
const page=(rows,more={})=>({schema:1,scope:'mine',source:{missing:[]},total:rows.length,next:null,limit:20,status_counts:{},rows,...more});
function state(route='account') {
  const s={route,owner,isAdmin:false,busy:null,config:{network_id:network,pool},dashboard:null,portfolio:null,tep:null,active:null,pending:[],
    toast:null,error:null,orderView:'market',tepView:'mint',
    forms:{rent:{},deposit:{amount:''},mint:{amount:''},unmint:{amount:''},faucet:{amount:''},'operator-vote':{votes:[{sr:'',count:''}],fee:'30'},'operator-claim-stake':{fee:'30'}}};
  initOperations(s);return s;
}
const marks=html=>[...html.matchAll(/class="op-step s-([a-z_]+)"/g)].map(m=>m[1]);

test('a row is the operation: copyable id, time with seconds, what it is, and one mark per step',()=>{
  const s=state();
  s.ops.lists.set('history',{statuses:new Set(['failed','pending','success','cancelled']),types:new Set(),stack:[null],asked:0,limit:20,loading:false,error:null,data:page([leaving()])});
  const html=operationsCard(s,'history');
  assert.ok(html.includes('data-action="copy" data-value="'+tx(1)+'"'),'the whole id is what is copied');
  assert.ok(html.includes('<code>'+tx(1).slice(0,8)+'</code>'),'the short id is what is shown');
  assert.match(html,/\d\d:\d\d:\d\d/);
  assert.ok(html.includes('99 TEP → 100 TRX'));
  assert.deepEqual(marks(html),['solid','solid','not_reached']);
  // The whole row opens its history; there is no separate plus, and a closed row shows no buttons.
  assert.ok(html.includes('<tr class="op-row st-pending" data-action="op-toggle" data-list="history" data-id="'+tx(1)+'" tabindex="0" aria-expanded="false"'));
  assert.ok(!html.includes('icon-button op-toggle')&&html.match(/data-action="op-toggle"/g).length===1);
  assert.ok(!html.includes('data-action="withdraw"')&&!html.includes('<th></th>'));
  // But a small bell beside its id says that it waits for its owner.
  assert.match(html,/<span class="op-id"><button[^>]*data-value="1{64}"[^>]*>.*?<\/button><span class="op-required" title="Action required"/);
  // Opened, what can be done next stands at the foot of the history, green as the confirming buttons are.
  s.ops.expanded.set('history|'+tx(1),{loading:false,data:{...leaving(),history:[]},error:null});
  let opened=operationsCard(s,'history');
  assert.ok(opened.includes('aria-expanded="true"')&&opened.includes('<tr class="op-row st-pending open"'));
  assert.match(opened,/<tr class="op-history-row"><td colspan="5">.*<div class="button-row op-buttons"><button type="button" class="button primary op-action" data-action="withdraw" data-id="7">Get TRX<\/button><\/div><\/td><\/tr>/s);
  assert.ok(!/<tr class="op-row[^>]*>(?:(?!<\/tr>).)*data-action="withdraw"/s.test(opened),'not on the row itself');
  // A line of the bell that led here makes them blink, for a while.
  s.noteFlash={list:'history',id:tx(1),until:Date.now()+2000};
  assert.ok(operationsCard(s,'history').includes('<div class="button-row op-buttons flash">'));
  s.noteFlash={list:'history',id:tx(1),until:Date.now()-1};
  assert.ok(!operationsCard(s,'history').includes('flash'));
  s.noteFlash=null;s.ops.expanded.clear();
  // Activity is two tables, what is in progress above what is over; the only choice left is the type.
  assert.ok(html.includes('>Pending <span>1</span>')&&html.indexOf('>Pending <span>')<html.indexOf('>Completed</h3>'));
  assert.ok(!html.includes('data-op-filter="status"')&&html.includes('data-op-list="history" data-op-filter="type" value="rent"'));
  assert.ok(!html.includes('data-op-list="historyDone" data-op-filter'),'one choice of types serves both tables');
  // One's own operations of every kind: the kind is told, the owner is not.
  assert.ok(html.includes('<th>Type</th>')&&!html.includes('<th>Owner</th>'));
});
test('every step state has its own mark and says its time and error when pointed at',()=>{
  const steps=[step('a','Order','done',{at_ms:1795000000000}),step('b','Release','pending',{until_ms:1795000600000}),
    step('c','Unstaking','failed',{error:'The transaction was included in a block, but its execution failed.'}),step('d','Claim','skipped'),
    step('e','Cancellation','cancelled'),step('f','Waiting','unknown'),step('g','New','from_the_future'),step('delivery','Delivery','pending',{parts:3,parts_done:1})];
  const html=operationSteps({steps});
  assert.deepEqual(marks(html),['done','pending','failed','skipped','cancelled','unknown','unknown','pending']);
  assert.match(html,/Order: included in a block\n[^"]*\d\d:\d\d:\d\d/);
  assert.match(html,/Release: waiting\nuntil /);
  assert.ok(html.includes('execution failed'));
  assert.ok(html.includes('Unstaking: error\ntime not recorded'),'a time that was not kept is said to be missing');
  assert.ok(html.includes('<span>Delivery 1/3</span>'));
});
test('what is not known is drawn as not known, and hostile text is escaped',()=>{
  assert.equal(describeOperation({type:'mint',summary:{assets_sun:'5000000',shares:null}}),'5 TRX → — TEP');
  assert.equal(describeOperation({type:'service',summary:{kind:'vote_for_srs'}}),'Voting');
  // Ending leases tells what it gave back; an older record tells only how many, the oldest nothing.
  assert.equal(describeOperation({type:'service',summary:{kind:'end_leases',leases:37,energy:'43928714',stake_sun:'4568781000000'}}),
    'Energy release · 37 delegations · 43,928,714 Energy · 4,568,781 TRX of stake');
  assert.equal(describeOperation({type:'service',summary:{kind:'end_leases',leases:1}}),'Energy release · 1 delegation');
  assert.equal(describeOperation({type:'service',summary:{kind:'end_leases'}}),'Energy release');
  // Every other service call tells what the contract answered to its trial, and why it was made.
  assert.equal(describeOperation({type:'service',summary:{kind:'unstake',unstaked_sun:'1250000000',reason:'unstake_schedule'}}),
    'Unstake · 1,250 TRX unstaked · redeem requests wait for TRX');
  assert.equal(describeOperation({type:'service',summary:{kind:'collect_unfrozen',collected_sun:'70000000',reason:'mature_principal'}}),
    'TRX withdrawal after unstaking · 70 TRX collected · unstaked TRX is ready');
  assert.equal(describeOperation({type:'service',summary:{kind:'claim_voting_rewards',collected_sun:'1500000',staked_sun:'57984535',reason:'hourly_claim_stake'}}),
    'Reward claim and stake · 1.5 TRX collected · 57.984535 TRX staked · on schedule');
  assert.equal(describeOperation({type:'service',summary:{kind:'settle_epochs',epochs:'2',reason:'fundable_exit_epoch'}}),
    'Processing of redeem requests · 2 groups funded · TRX is ready for redeem requests');
  assert.equal(describeOperation({type:'service',summary:{kind:'withdraw',exit_id:7,assets_sun:'3000000',reason:'ready_exit_ticket'}}),
    'Redeem request payout · request 7 · 3 TRX · a redeem request is ready');
  assert.equal(describeOperation({type:'service',summary:{kind:'vote_for_srs',srs:2,votes:'5000',reason:'manual_vote'}}),
    'Voting · 2 SR · 5,000 votes · by an administrator');
  assert.equal(describeOperation({type:'service',summary:{kind:'end_leases',leases:2,reason:'some_new_reason'}}),'Energy release · 2 delegations');
  // The pages keep themselves up to date; there is no button to ask for it.
  for (const route of ['account']) {
    const s=state(route);s.forms.withdraw={amount:''};
    assert.ok(!renderApp(s).includes('data-action="refresh"'),route);
  }
  // A rental says how much of the order is delivered, of how much.
  assert.equal(describeOperation({type:'rent',summary:{energy:'50000',delivered_energy:'9899',lease_seconds:'86400'}}),'9,899 / 50,000 Energy · 1 d');
  assert.equal(describeOperation({type:'rent',summary:{energy:'50000',delivered_energy:'0',lease_seconds:'86400'}}),'0 / 50,000 Energy · 1 d');
  // A rental known only from its payments: how many, what they paid, how many wait, the outcome unknown.
  const chainOnly=more=>({type:'rent',summary:{chain_only:true,outcome_known:false,order_id:null,receiver:null,chain_payments:2,final_payments:1,chain_paid_sun:'10000000',...more}});
  assert.equal(describeOperation(chainOnly()),'Rental 2 payments · 10 TRX · 1 not yet final · order outcome unknown');
  assert.equal(describeOperation(chainOnly({chain_payments:1,final_payments:1,chain_paid_sun:'7000001'})),'Rental 1 payment · 7.000001 TRX · order outcome unknown');
  assert.equal(describeOperation(chainOnly({chain_payments:null,final_payments:null,chain_paid_sun:null})),'Rental Payments · — TRX · order outcome unknown');
  const s=state();
  const odd=leaving({id:'<img src=x>',partial:true,started_at_ms:null,summary:{},steps:[step('request','<b>x</b>','unknown')],actions:[{type:'made_up',id:'1'}]});
  s.ops.lists.set('history',{statuses:new Set(['pending']),types:new Set(),stack:[null],asked:0,limit:20,loading:false,error:'<offline>',data:page([odd],{source:{missing:['order_book']}})});
  const html=operationsCard(s,'history');
  assert.ok(!html.includes('<img')&&!html.includes('<b>x</b>')&&html.includes('&lt;offline&gt;'));
  assert.ok(html.includes('history incomplete')&&html.includes('Part of the data is unavailable right now'));
  assert.ok(!html.includes('made_up'),'an action the page does not know is not offered');
  assert.throws(()=>checkOperationPage({schema:1,scope:'users',rows:[],total:0},{scope:'mine'}));
  assert.throws(()=>checkOperationPage(page([{id:'',type:'mint',status:'pending',steps:[]}]),{scope:'mine'}));
});
test('the release of a rental is an operation of its own: its type, the rental it is of, its one step',()=>{
  const release={id:tx(5),type:'release',owner:'41'+'11'.repeat(20),started_at_ms:1795000000000,status:'success',summary:{order:'0a4de4'.repeat(10)+'0a4d',fee_sun:'1870000'},steps:[step('transfer','Release of the rental','solid')],actions:[]};
  assert.equal(describeOperation(release),'Rental 0a4de40a · Network fee 1.87 TRX');
  // One that failed took its fee as well; one that never got into a block took none; on its way, none is known yet.
  const told=(status,fee_sun)=>describeOperation({...release,status,summary:{...release.summary,fee_sun}});
  assert.equal(told('failed','412345'),'Rental 0a4de40a · Network fee 0.412345 TRX');
  assert.equal(told('failed','0'),'Rental 0a4de40a · Network fee 0 TRX');
  assert.equal(told('pending',null),'Rental 0a4de40a');
  const s=state('account');
  s.ops.lists.set('historyDone',{statuses:new Set(),types:new Set(),stack:[null],asked:0,limit:50,loading:false,error:null,data:page([release,{...release,id:tx(6),status:'failed',summary:{...release.summary,fee_sun:'412345'},steps:[step('transfer','Release of the rental','failed',{final:true})]}])});
  const html=operationsCard(s,'history');
  assert.ok(html.includes('<td>Release of a rental</td><td><strong>Rental 0a4de40a · Network fee 1.87 TRX</strong></td>')&&html.includes('<strong>Rental 0a4de40a · Network fee 0.412345 TRX</strong>')&&html.includes('<span>Release of the rental</span>'));
  assert.ok(html.includes('value="release"')&&html.includes('<span>Release of a rental</span></label>'));
});
test('filters and paging ask the operator again; an opened row brings its whole history',async()=>{
  const s=state('account'),calls=[];
  const full={...leaving(),history:[{step:'request',status:'done',text:'TRX contribution: included in block 20',at_ms:1795000000000,txid:tx(1),block:20},
    {step:'request',status:'solid',text:'TRX contribution: confirmed as final',at_ms:null,txid:tx(1),block:20}]};
  // Each page's next is the place of its last row: the key and id of a page asked after it.
  const api={rpc:async(method,params)=>{calls.push(params);return params.id?{schema:1,scope:'mine',operation:full}:
    page([leaving({status:params.statuses[0]})],{total:130,limit:params.limit,next:{key:(params.after?.key??1000)-1,id:'n'}});}};
  const actions=createOperationActions({state:s,api,getEpoch:()=>0,render:()=>{}});
  assert.deepEqual(visibleLists(s),['history','historyDone']);
  await actions.refreshVisible();
  // What is in progress, the newest first; what is over, by when it ended.
  assert.deepEqual(calls.slice(0,2),[{scope:'mine',limit:100,statuses:['pending']},
    {scope:'mine',limit:50,statuses:['failed','success','cancelled'],sort:'ended'}]);
  // The one choice of types is asked of both tables.
  await actions.filter('history','type','rent',false);
  // No test TRX outside the private network: the type is neither offered nor asked for.
  assert.deepEqual([calls[2].types,calls[3].types],[['mint','redeem','rewards','renew','release','deposit','withdraw','energy'],['mint','redeem','rewards','renew','release','deposit','withdraw','energy']]);
  assert.deepEqual([calls[2].statuses,calls[3].sort],[['pending'],'ended']);
  // Next asks after the page's next; Next again after that one's; Back the one before; no offset ever.
  await actions.page('historyDone',1);
  assert.deepEqual(calls[4].after,{key:999,id:'n'});
  await actions.page('historyDone',1);
  assert.deepEqual(calls[5].after,{key:998,id:'n'});
  assert.match(renderApp(s),/Page 3 · 130 in all/);
  await actions.page('historyDone',-1);
  assert.deepEqual(calls[6].after,{key:999,id:'n'});
  await actions.page('historyDone',-1);
  assert.equal(calls[7].after,undefined,'the first page is asked with no cursor');
  await actions.page('historyDone',-1);
  assert.equal(calls.length,8,'no page before the first');
  await actions.page('historyDone',1);
  // Another size is another list: from its first page.
  await actions.limit('historyDone','100');
  assert.deepEqual([calls[9].after,calls[9].limit],[undefined,100]);
  await actions.limit('historyDone','1000');
  assert.equal(calls.length,10,'no more than a hundred rows are asked for');
  assert.ok(calls.every(c=>!('offset' in c)));
  await actions.toggle('history',tx(1));
  assert.deepEqual(calls[10],{scope:'mine',id:tx(1),tag:true});
  const html=renderApp(s);
  assert.ok(html.includes('<th>Type</th>')&&html.includes('TEP purchase'));
  assert.ok(html.includes('confirmed as final')&&html.includes('time not recorded'));
  assert.ok(html.includes('data-action="copy" data-value="'+tx(1)+'" title="'+tx(1)+'">tx'),'without an explorer the transaction id is copied');
  assert.match(html,/Page 1 · 130 in all/);
  s.config.explorer_tx_url='https://tronscan.org/#/transaction/';
  assert.ok(renderApp(s).includes('href="https://tronscan.org/#/transaction/'+tx(1)+'"'));
  await actions.toggle('history',tx(1));
  assert.ok(!renderApp(s).includes('op-history-row'));
});
const rent=(more={})=>({id:tx(5),type:'rent',owner,started_at_ms:1795000000000,status:'pending',partial:false,
  summary:{order_id:'web-order-1',energy:'300000',delivered_energy:'100000',lease_seconds:'604800',price_sun_per_million_energy_day:'35500000',editable:true},
  steps:[step('request','Order','solid'),step('accepted','Accepted','solid'),step('delivery','Delivery','pending',{parts:2,parts_done:1}),step('closed','Completed','not_reached')],
  actions:[{type:'cancel_order',id:'web-order-1'}],...more});
const closedRent=()=>rent({id:tx(6),status:'cancelled',actions:[],summary:{...rent().summary,order_id:'web-order-0'}});
const held=(patch={})=>({id:'web-order-1',receiver:owner,energy:'300000',remaining_energy:'200000',price_sun_per_million_energy_day:'35500000',
  lease_seconds:'604800',payment_budget_sun:'74550006',remaining_budget_sun:'49700004',status:'active',max_fills:7,min_part_energy:'10',paid_sun:'0',fills_used:2,...patch});
test('own orders on the Energy tab are the rows of Activity: those in work above those that are over, with what can be done under the steps',async()=>{
  const s=state('energy');s.orderView='own';s.forms.rent={...RENT_DEFAULTS,energy:'123456'};
  const calls=[],api={rpc:async(method,params)=>{
    calls.push(params);
    if(params.id)return {schema:1,scope:'mine',operation:{...rent(),history:[{step:'request',status:'solid',text:'The order was accepted.',at_ms:1795000000000,txid:null,block:null}]}};
    return page(params.statuses.includes('pending')?[rent()]:[closedRent()],{limit:params.limit});
  }};
  const actions=createOperationActions({state:s,api,getEpoch:()=>0,render:()=>{}});
  assert.deepEqual(visibleLists(s),['orders','ordersDone']);
  await actions.refreshVisible();
  // Rentals only: those in work, and those that are over by when they ended.
  assert.deepEqual(calls,[{scope:'mine',limit:100,types:['rent'],statuses:['pending']},
    {scope:'mine',limit:20,types:['rent'],statuses:['failed','success','cancelled'],sort:'ended'}]);
  s.orderView='market';assert.deepEqual(visibleLists(s),[]);s.orderView='own';
  s.portfolio={orders:[held()]};
  let html=renderApp(s);
  const places=marks=>marks.map(mark=>{const index=html.indexOf(mark);assert.ok(index>=0,mark);return index;});
  const inOrder=marks=>{const found=places(marks);assert.deepEqual([...found].sort((a,b)=>a-b),found);};
  inOrder(['>Pending <span>1</span>','data-value="'+tx(5)+'"','>Completed <span>1</span>','data-value="'+tx(6)+'"']);
  // The same rows as Activity without the type, and without filters: the two tables are the filter.
  // What is in work tells when it was created; what is over, when it ended.
  assert.ok(html.includes('<th>ID</th><th>Created</th><th>Operation</th><th>Steps</th>')&&html.includes('<th>ID</th><th>Ended</th><th>Operation</th><th>Steps</th>'));
  assert.ok(!html.includes('<th>Type</th>')&&!html.includes('data-op-filter'));
  assert.equal(endedAt({started_at_ms:5,steps:[{at_ms:7},{at_ms:null},{at_ms:6}]}),7);
  assert.equal(endedAt({started_at_ms:5,steps:[{at_ms:null}]}),5);
  assert.ok(html.includes('100,000 / 300,000 Energy · 7 d · 35.5 SUN'));
  assert.ok(html.includes('<span>Delivery 1/2</span>'));
  // No legend of the marks under the tables: a step says its own state when it is pointed at.
  assert.ok(!html.includes('A yellow mark means'));
  // A closed row offers nothing; its buttons are in its history. Edit and Cancel wait for no one: no bell.
  assert.ok(!html.includes('data-action="edit-order"')&&!html.includes('data-action="cancel-order"')&&!html.includes('op-required'));
  await actions.toggle('orders',tx(5));
  html=renderApp(s);
  assert.ok(html.includes('op-history-row')&&html.includes('The order was accepted.')&&!html.includes('op-edit-row'));
  // At the foot of the history of an order in work: Edit while it can be changed, and Cancel. An order that is over has neither.
  assert.match(html,/The order was accepted\..*<div class="button-row op-buttons"><button[^>]*data-action="edit-order" data-id="web-order-1" aria-expanded="false">Edit<\/button><button type="button" class="button text op-action" data-action="cancel-order" data-id="web-order-1">Cancel order<\/button><\/div><\/td><\/tr>/s);
  assert.equal(html.match(/data-action="(edit|cancel)-order"/g).length,2);
  assert.ok(!/<td class="op-progress">(?:(?!<\/td>).)*data-action=/s.test(html));
  // Edit is offered by what the row says, not by the portfolio: an order held for reconciliation is offered none,
  // and an open one beyond the first page of the portfolio is offered it.
  const listed=s.ops.lists.get('orders').data;
  s.ops.lists.get('orders').data=page([rent({summary:{...rent().summary,editable:false}})]);html=renderApp(s);
  assert.ok(!html.includes('data-action="edit-order"')&&html.includes('data-action="cancel-order"'));
  s.ops.lists.get('orders').data=listed;
  s.portfolio={orders:[],named_orders:[]};html=renderApp(s);
  assert.match(html,/data-action="edit-order" data-id="web-order-1" aria-expanded="false">Edit</);
  // The change opens under the row of its order, in the place of its history, and the form of a new order stays as typed.
  s.portfolio={orders:[held()]};s.forms.edit=editForm(held(),owner);
  html=renderApp(s);
  assert.equal(operationOrder(s,'orders',tx(5)),'web-order-1');
  assert.equal(operationOrder(s,'ordersDone',tx(5)),null);
  s.editOrder='web-order-1';html=renderApp(s);
  assert.ok(html.includes('op-edit-row')&&!html.includes('op-history-row'));
  // The buttons stay at the foot of the change, Edit there closes it again.
  inOrder(['data-value="'+tx(5)+'"','class="op-edit-row"','<h3>Change order web-order-1</h3>',
    'data-action="edit-cancel"','<form data-form="edit">','Review the change','data-action="edit-order" data-id="web-order-1" aria-expanded="true"','>Completed <span>1</span>']);
  assert.match(html,/<input id="edit-field-energy"[^>]*value="200000"/);
  assert.match(html,/<input id="field-energy"[^>]*value="123456"/);
  const ids=[...html.matchAll(/ id="([^"]+)"/g)].map(found=>found[1]);
  assert.equal(new Set(ids).size,ids.length);
  // Closing the change shows the history again unless it was closed for the change.
  closeOrderHistories(s,'web-order-1');s.editOrder=null;html=renderApp(s);
  assert.ok(!html.includes('op-edit-row')&&!html.includes('op-history-row'));
  // An order that closed meanwhile takes its change with it.
  s.editOrder='web-order-1';s.portfolio={orders:[held({status:'filled'})]};
  assert.ok(!renderApp(s).includes('op-edit-row'));
});
test('a rental known only from its payments says so in its row and its history, and offers nothing',()=>{
  const s=state('energy');s.orderView='own';s.portfolio={orders:[]};
  const alone={id:tx(7),type:'rent',owner,started_at_ms:1795000000000,status:'success',partial:false,actions:[],
    summary:{chain_only:true,outcome_known:false,order_id:null,receiver:null,chain_payments:2,final_payments:2,chain_paid_sun:'10000000',
      first_paid_at_ms:1795000000000,last_paid_at_ms:1795000090000,parts:[]},
    steps:[step('payments','Payments','solid',{parts:2,parts_done:2,at_ms:1795000090000})]};
  const lists=(rows,done)=>{for(const [key,data] of [['orders',rows],['ordersDone',done]])s.ops.lists.set(key,{statuses:new Set(),types:new Set(),stack:[null],asked:0,limit:20,loading:false,error:null,data:page(data)});};
  lists([],[alone]);
  s.ops.expanded.set('ordersDone|'+tx(7),{loading:false,data:{...alone,history:[{step:'payments',status:'solid',text:'Rental payment: confirmed as final',at_ms:1795000090000,txid:tx(7),block:30}]},error:null});
  const html=renderApp(s);
  assert.ok(html.includes('Rental 2 payments · 10 TRX · order outcome unknown'),'the row');
  assert.ok(html.includes('<span>Payments 2/2</span>'));
  assert.ok(html.includes('Known only from its payments on the network: Rental 2 payments · 10 TRX · order outcome unknown. What was ordered and how the order ended are not known here.'),'the history');
  assert.ok(!html.includes('data-action="edit-order"')&&!html.includes('data-action="cancel-order"'));
  for(const absent of ['Energy ·','SUN','Accepted','Completed</span>','web-order'])assert.ok(!html.includes('<strong>'+absent),absent);
  assert.equal(operationOrder(s,'ordersDone',tx(7)),null,'no local order stands for it');
});
test('a rental in Activity has the same Edit and Cancel, and its change opens under its row there too; another owner\'s order is offered nothing',()=>{
  const s=state();s.portfolio={orders:[held()]};s.forms.edit=editForm(held(),owner);s.forms.withdraw={amount:''};
  const rows={statuses:new Set(['failed','pending','success','cancelled']),types:new Set(),stack:[null],asked:0,limit:20,loading:false,error:null,data:page([rent(),leaving()])};
  s.ops.lists.set('history',rows);
  s.ops.expanded.set('history|'+tx(5),{loading:false,data:{...rent(),history:[]},error:null});
  let html=renderApp(s);
  assert.match(html,/data-action="edit-order" data-id="web-order-1" aria-expanded="false">Edit<\/button><button type="button" class="button text op-action" data-action="cancel-order"/);
  assert.equal(html.match(/data-action="edit-order"/g).length,1);
  s.editOrder='web-order-1';html=renderApp(s);
  assert.match(html,/<tr class="op-edit-row"><td colspan="5"><section class="order-edit"/);
  assert.ok(html.indexOf('class="op-edit-row"')<html.indexOf('data-value="'+tx(1)+'"'),'under its own row, before the next operation');
  // A table drawn without the change — the operator's view of all users — offers no Edit.
  s.ops.lists.set('users',{...rows,data:page([rent()],{scope:'users'})});
  assert.ok(!operationsCard(s,'users').includes('edit-order'));
});
test('an exit whose unstake has not begun is turned back with one button; nothing else about cancelling is offered',()=>{
  const s=state();
  const exit=leaving({type:'redeem',summary:{shares:'50000000000000000000000',assets_sun:'50000000000',exit_id:'1',epoch:'1'},
    steps:[step('request','Order','solid'),step('release','Payout queue','pending')],actions:[{type:'cancel_unmint',id:'1'},{type:'finish_cancel',id:'1'}]});
  s.ops.lists.set('history',{statuses:new Set(['pending']),types:new Set(),stack:[null],asked:0,limit:20,loading:false,error:null,data:page([exit])});
  s.ops.expanded.set('history|'+exit.id,{loading:false,data:{...exit,history:[]},error:null});
  const html=operationsCard(s,'history');
  assert.match(html,/data-action="cancel-unmint" data-id="1">Cancel withdrawal</);
  assert.ok(!html.includes('finish-cancel')&&!html.includes('Finish the cancellation'));
});
test('the operator sees users and his own work in the same rows, each under its own tab',async()=>{
  const s=state('operator');s.isAdmin=true;s.operator=null;
  assert.deepEqual(visibleLists(s),[]);
  s.operatorTab='users';
  const calls=[],api={rpc:async(method,params)=>{calls.push(params);return page([leaving({status:params.statuses[0]})],{scope:params.scope});}};
  const actions=createOperationActions({state:s,api,getEpoch:()=>0,render:()=>{}});
  await actions.refreshVisible();
  // What is in progress and what is over are asked apart, a page of each: never the whole list.
  assert.deepEqual(calls.map(c=>[c.scope,c.statuses.join(),c.sort||'',c.after,c.limit]),
    [['users','pending','',undefined,20],['users','failed,success,cancelled','ended',undefined,20]]);
  const html=renderApp(s);
  assert.ok(html.includes('<th>Owner</th>')&&html.includes('data-tab="service"')&&html.includes('aria-selected="true" data-action="operator-tab" data-tab="users"'));
  assert.ok(!html.includes('data-action="withdraw"'),'another owner\'s action is not offered to the administrator');
  // Two tables under their names, each with its own Back and Next above its rows; no choice of status.
  assert.match(html,/<div class="group-head"><h3 class="order-group">Pending <span>1<\/span><\/h3><div class="op-pager">/);
  assert.match(html,/<div class="group-head"><h3 class="order-group">Completed <span>1<\/span><\/h3><div class="op-pager">/);
  assert.ok(html.includes('data-action="op-page" data-list="usersDone"')&&!html.includes('aria-label="Status"'));
  s.operatorTab='service';await actions.refreshVisible();
  assert.deepEqual(calls.slice(2).map(c=>[c.scope,c.statuses.join(),c.limit]),[['operator','pending',20],['operator','failed,success,cancelled',20]]);
  s.isAdmin=false;
  assert.deepEqual(visibleLists(s),[]);
});
test('the Test TRX filter of Activity is offered only on the private network that hands them out',async()=>{
  const filters=config=>{const s=state('account');s.config={...s.config,...config};s.ops.lists.set('history',{statuses:new Set(['failed','pending','success','cancelled']),types:new Set(['mint','redeem','rewards','rent','renew','release','deposit','withdraw','energy','faucet']),stack:[null],asked:0,limit:100,loading:false,error:null,data:page([])});return {s,html:operationsCard(s,'history')};};
  const stand=filters({network:'private',test_only:true}),nile=filters({network:'nile',test_only:false}),main=filters({network:'mainnet'});
  assert.ok(stand.html.includes('value="faucet"')&&stand.html.includes('Test TRX'));
  for(const other of [nile,main]){
assert.ok(!other.html.includes('value="faucet"')&&!other.html.includes('Test TRX'));
// Every offered type chosen is the table's own list of types, and its empty text is the plain one.
assert.ok(other.html.includes('Nothing in progress.'));
  }
  // Unchecking a type asks for the others only, never for test TRX where they are not given.
  for(const [{s},want] of [[stand,['mint','redeem','rewards','renew','release','deposit','withdraw','energy','faucet']],[nile,['mint','redeem','rewards','renew','release','deposit','withdraw','energy']]]){
const calls=[],api={rpc:async(method,params)=>{calls.push(params);return page([]);}};
const actions=createOperationActions({state:s,api,getEpoch:()=>0,render:()=>{}});
await actions.filter('history','type','rent',false);
assert.deepEqual(calls[0].types,want);
  }
});

// ---- One refresh's reads shared ----

test('one refresh asks what is asked twice once: the same method and parameters, in the same visit, while the first is waited for',async()=>{
  const sent=[],api={rpc:(method,params,...more)=>new Promise((resolve,reject)=>sent.push({method,params,more,resolve,reject}))};
  let same=true;
  const reads=sharedReads(api,()=>same),asks={scope:'mine',limit:50,statuses:['failed','success'],sort:'ended'};
  const one=reads.rpc('get_operation_list',asks),two=reads.rpc('get_operation_list',{sort:'ended',statuses:['failed','success'],limit:50,scope:'mine'});
  assert.equal(sent.length,1,'whatever the order of the names');
  const answer={rows:[]};sent[0].resolve(answer);
  assert.deepEqual([await one===answer,await two===answer],[true,true]);
  // Another method, scope, choice, order, size, place or name is another request.
  sent.length=0;
  const others=[{scope:'users'},{limit:20},{statuses:['failed']},{statuses:['success','failed']},{sort:'started'},{types:['mint']},{after:{key:1,id:'a'}},{after:{key:2,id:'a'}},{id:'a'}].map(more=>({...asks,...more}));
  for (const params of [asks,...others]) reads.rpc('get_operation_list',params);
  reads.rpc('get_book',asks);
  assert.equal(sent.length,others.length+2);
  // Refused, it is refused to both; asked again after, it is a request again.
  sent.length=0;
  const again={...asks,limit:7},refused=[reads.rpc('get_operation_list',again),reads.rpc('get_operation_list',again)];
  sent[0].reject(new Error('lost'));
  assert.deepEqual((await Promise.allSettled(refused)).map(x=>x.reason?.message),['lost','lost']);
  reads.rpc('get_operation_list',again);assert.equal(sent.length,2);
  // Another refresh, or another visit during this one, shares nothing of it.
  sharedReads(api,()=>true).rpc('get_operation_list',again);assert.equal(sent.length,3);
  same=false;reads.rpc('get_operation_list',again);reads.rpc('get_operation_list',again);assert.equal(sent.length,5);
});
test('a choice of types or a size of the Activity is no choice of the bell: what differs is asked apart',async()=>{
  const calls=[],s=state(),done=leaving({status:'failed',steps:[step('request','TRX contribution','failed',{at_ms:1795000090000})],actions:[]});
  const api={rpc:async(method,params)=>{ calls.push(params);return page(params.sort&&!params.types?[done]:[],{limit:params.limit}); }};
  const actions=createOperationActions({state:s,api,getEpoch:()=>0,render:()=>{}}),bell=createNoteActions({state:s,api,storage:null,getEpoch:()=>0,render:()=>{}});
  const refresh=async()=>{ calls.length=0;const reads=sharedReads(api,()=>true),[tables,rung]=await Promise.all([actions.refreshVisible(reads),bell.load(reads)]);
    assert.ok(rung&&tables.every(one=>one.value===true));assert.deepEqual(s.notes.events.map(x=>x.kind),['failed']);
    return calls.map(q=>q.limit+(q.types?' '+q.types.length+' types':'')); };
  assert.deepEqual(await refresh(),['100','50']);
  await actions.limit('historyDone',20);
  assert.deepEqual(await refresh(),['100','20','50'],'the pending of both, the ended of each');
  await actions.limit('historyDone',50);await actions.filter('history','type','mint',false);
  const chosen=await refresh();
  assert.equal(chosen.length,4);assert.deepEqual(chosen.slice(2),['100','50']);assert.ok(chosen.slice(0,2).every(one=>one.endsWith(' types')));
});
test('a page that is not the one asked for is no answer to the bell either, shared with a table or asked alone; read whole again, it is taken',async()=>{
  const waits=leaving(),over=leaving({id:tx(2),status:'failed',steps:[step('request','TRX contribution','failed',{at_ms:1795000090000})],actions:[]});
  const spoiled=(own,other)=>({'another scope':{scope:'users'},'a row that is none':{rows:[null]},'a row with no steps':{rows:[{...own,steps:undefined}],total:1},'a row with no name':{rows:[{...own,id:''}],total:1},'a place that is none':{next:{}},
    'no count':{total:undefined},'another form':{schema:2},'no list':{rows:'none'},'a row of the other half':{rows:[other],total:1}});
  const quiet=console.error;console.error=()=>{};
  try {
    for (const shared of [true,false]) for (const half of ['pending','ended']) for (const [what,bad] of Object.entries(half==='pending'?spoiled(waits,over):spoiled(over,waits))) {
      const s=state(shared?'account':'energy'),calls=[],name=(shared?'shared, ':'alone, ')+half+': '+what;let spoil=null,rows={pending:[waits],ended:[]};
      const api={rpc:async(method,params)=>{ const which=params.sort?'ended':'pending';calls.push(which);return page(rows[which],{limit:params.limit,...(which===spoil?bad:{})}); }};
      const actions=createOperationActions({state:s,api,getEpoch:()=>0,render:()=>{}}),bell=createNoteActions({state:s,api,storage:null,getEpoch:()=>0,render:()=>{}});
      const refresh=async()=>{ calls.length=0;const reads=sharedReads(api,()=>true),[tables,rung]=await Promise.all([actions.refreshVisible(reads),bell.load(reads)]);
        assert.deepEqual([...calls].sort(),['ended','pending'],name);return [tables.map(one=>one.value),rung]; };
      const both=shared?[true,true]:[];
      assert.deepEqual(await refresh(),[both,true],name);
      const before=s.notes;assert.deepEqual(before.events.map(x=>[x.kind,x.required]),[['payout',true]]);
      // The other half has changed meanwhile, and is a whole answer: it is not put in alone.
      spoil=half;rows={pending:[],ended:[over]};
      assert.deepEqual(await refresh(),[shared?[half!=='pending',half!=='ended']:[],false],name);
      assert.equal(s.notes,before,name+': the very bell of before');
      spoil=null;
      assert.deepEqual(await refresh(),[both,true],name);
      assert.deepEqual(s.notes.events.map(x=>x.kind),['failed'],name);
    }
  } finally { console.error=quiet; }
});
test('a redeem on its way says what it still waits for and until when, and nothing once there is nothing to wait for',()=>{
  const now=1798294269000,op=leaving({summary:{assets_sun:'1000000000000',shares:'1',exit_id:'6',epoch:'4'}});
  const board=waiting=>({head:{time:now},exit_schedule:{steps:[],waiting}});
  const wait={epoch:'4',missing_sun:'84307000000',ready_at_ms:now+9*3600000};
  assert.match(redeemWait(board([wait]),op),/^Waiting for 84,307 TRX more to come back from stake\. Expected in ≈ 9 hours \(.+\), sooner if new TRX are staked\.$/);
  assert.match(redeemWait(board([{...wait,ready_at_ms:null}]),op),/The time is not known yet\.$/);
  for(const [dashboard,row] of [[null,op],[{head:{time:now},exit_schedule:null},op],[board([]),op],[board([{...wait,epoch:'5'}]),op],[board([{...wait,missing_sun:'0'}]),op],
    [board([wait]),{...op,status:'success'}],[board([wait]),{...op,type:'mint'}]]) assert.equal(redeemWait(dashboard,row),null);
  // It stands in the opened history of the request.
  const s=state();s.dashboard=board([wait]);
  s.ops.lists.set('history',{statuses:new Set(['pending']),types:new Set(),stack:[null],asked:0,limit:20,loading:false,error:null,data:page([op])});
  s.ops.expanded.set('history|'+op.id,{loading:false,data:{...op,history:[]},error:null});
  assert.ok(operationsCard(s,'history').includes('Waiting for 84,307 TRX more'));
});
test('a redeem kept with the old names of its steps is shown with those of now, in its row and its history',()=>{
  // As a row written before the names changed stands in the list until its next event.
  const old=leaving({steps:[step('request','Order','solid'),step('release','Resource release','solid',{at_ms:1795000060000,txid:tx(2),block:21}),
    step('unstake','Unstaking','pending'),step('payout','TRX claim','not_reached')],actions:[]});
  const line=(key,text)=>({step:key,status:'done',text,at_ms:1795000060000,txid:tx(2),block:21});
  const lines=[line('request','Order: included in block 20'),line('release','Resource release: included in block 21'),
    line('unstake','Unstaking: confirmed as final')];
  const s=state();
  s.ops.lists.set('history',{statuses:new Set(['pending']),types:new Set(),stack:[null],asked:0,limit:20,loading:false,error:null,data:page([old])});
  s.ops.expanded.set('history|'+old.id,{loading:false,data:{...old,history:lines},error:null});
  const html=operationsCard(s,'history');
  assert.ok(!/Resource release|Unstaking/.test(html),'no old name is left');
  for(const text of ['<span>Payout queue</span>','<span>TRX ready</span>','<span>TRX claim</span>','<span>Order: included in block 20</span>',
    '<span>Payout queue: included in block 21</span>','<span>TRX ready: confirmed as final</span>']) assert.ok(html.includes(text),text);
  // The names are of a redeem alone.
  assert.ok(operationSteps({...old,type:'rent'}).includes('<span>Resource release</span>'));
});
