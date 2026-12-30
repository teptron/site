// The signed-in owner's part of the page, run whole (page-fixture.mjs): read when the
// operator says the account changed, seldom otherwise; what was sent and has no outcome is
// asked about by the timer all the same; the operator's panels apart from it (operator-watch.test.mjs).
import test from 'node:test';
import assert from 'node:assert/strict';
import {openPage,settle,OWNER,NET,POOL} from './page-fixture.mjs';
import * as panel from './operator-fixture.mjs';
import {tepRate,tepValue} from '../public/tep-value.mjs';
import {ownOrder,status,ticket,wallet as walletOf} from './whole-fixture.mjs';

async function page(t,options) { const p=await openPage(options);t.after(()=>p.close());return p; }
const OWN=['get_portfolio','get_tep_status','get_active_delegations','get_operation_list'];
const since=p=>{ const from=p.requests.length;return method=>p.requests.slice(from).filter(call=>call.method===method).length; };
const TXID='ab'.repeat(32),NONCE='action/'+'ef'.repeat(32);
const sent=(id,kind,more={})=>({id,owner:OWNER,kind,stage:'unknown',status:'unknown',summary:'A thing sent',createdAt:1,...more});
const SIGNED='0x'+'11'.repeat(65);
const wallet=id=>sent(id,'mint',{operationId:id,txid:TXID});
const signed=(id,kind,method,params)=>sent(id,kind,{status:'submission_unknown',actionRequest:{method,id,params,
  authorization:{owner:OWNER,origin:'https://pool.test',nonce:NONCE,issued_at_ms:1000,expires_at_ms:181000,signature:'0x'+'11'.repeat(65),signature_scheme:'tip191_utf8_v1'}}});

test('the account is read when it is told of, once, and by the timer in a minute only',async t=>{
  const p=await page(t,{hash:'#/account'});
  await p.link();
  let asked=since(p);
  for (let n=0;n<3;n++) await p.turn();
  assert.deepEqual(OWN.map(asked),[0,0,0,0],'the line lives and tells nothing');
  asked=since(p);
  await p.told('account');
  assert.deepEqual([...OWN,'get_dashboard'].map(asked),[1,1,1,0,0],'the lists are told of by their changes');
  // Two tables, and they are the bell's two readings too: once for the lists and the account.
  p.move(5000);asked=since(p);
  await p.say({topics:['account'],anew:['mine']});
  assert.deepEqual([...OWN,'get_dashboard'].map(asked),[1,1,1,2,0]);
  asked=since(p);
  for (let n=0;n<4;n++) await p.turn();
  assert.equal(asked('get_portfolio'),1,'the insurance');
});

test('coming back to the tab, opening a section and the page\'s own action read the account at once',async t=>{
  const p=await page(t,{hash:'#/energy'});
  await p.link();
  await p.seen(false);
  let asked=since(p);
  await p.told('account');await p.turn();
  assert.equal(asked('get_portfolio'),0,'nobody sees it');
  await p.seen(true);
  assert.equal(asked('get_portfolio'),1);
  p.move(5000);asked=since(p);
  await p.go('#/stake');
  assert.deepEqual([asked('get_portfolio'),asked('get_tep_status')],[1,1]);
  asked=since(p);
  await p.click('refresh');
  assert.equal(asked('get_portfolio'),1,'asked for: no distance is kept');
});

test('a reading of the account that failed in part is not taken for one: read again by the next turn',async t=>{
  // Of the lists: a table alone, and the bell alone (the page of one's orders reads other lists than it).
  const table=call=>call.params.types&&call.params.sort==='ended',bell=call=>!call.params.types&&call.params.sort==='ended';
  for (const [method,fails] of [['get_portfolio'],['get_tep_status'],['get_active_delegations'],['get_operation_list',table],['get_operation_list',bell]]) {
    const p=await page(t,{hash:'#/energy'});
    await p.link();
    let failed=0;
    p.answers[method]=call=>{
      if (!fails||fails(call)) { failed++;throw new Error('not now'); }
      return {schema:1,scope:call.params.scope,rows:[],total:0,limit:call.params.limit,next:null};
    };
    // The lists are read as they are told of, and by the account's reading once more what failed.
    await p.say({topics:['account'],anew:fails?['mine']:[]});
    assert.equal(failed,fails?2:1,method);
    delete p.answers[method];
    const asked=since(p);
    await p.turn();
    // Of the lists they alone are owed.
    const again=fails?0:1;
    assert.ok(asked('get_portfolio')===again&&asked(method)>=1,method);
    const read=asked(method);
    await p.turn();
    assert.deepEqual([asked('get_portfolio'),asked(method)],[again,read],method+': read whole, nothing is owed');
    p.close();
  }
});

test('a wallet\'s transaction with no outcome is asked about every 15 seconds under a line that tells nothing, after a reload too, and never sent again',async t=>{
  let said={state:'open'};
  const p=await page(t,{rows:[wallet('web-mint-1')],answers:{get_wallet_submission:call=>({operation_id:call.params.operation_id,...said})}});
  await p.link();
  let asked=since(p);
  for (let n=1;n<=3;n++) { await p.turn();assert.deepEqual([asked('get_wallet_submission'),asked('get_portfolio')],[n,0]); }
  said={state:'taken',operation:{id:'web-mint-1',owner:OWNER,txid:TXID,status:'solid',solid:true}};
  await p.turn();
  assert.deepEqual(p.rows().map(row=>[row.stage,row.status]),[['observed','solid']]);
  asked=since(p);
  await p.turn();
  assert.equal(asked('get_wallet_submission'),0,'it has its outcome');
  assert.deepEqual([p.count('submit_wallet'),p.signs.length],[0,0]);
  // One never taken: forgotten, and said once.
  said={state:'open'};
  const q=await page(t,{rows:[wallet('web-mint-2')],answers:{get_wallet_submission:call=>({operation_id:call.params.operation_id,...said})}});
  await q.link();said={state:'closed'};await q.turn();
  assert.deepEqual([q.rows(),q.toast()],[[],'A thing sent: the operator did not accept it. Prepare it again.']);
});

test('an order, a withdrawal and an administrator\'s action with no outcome are asked about each in its own way',async t=>{
  const p=await page(t,{rows:[sent('web-order-1','order',{orderId:'web-order-1'}),sent('web-withdraw-1','deposit_withdraw')]});
  await p.link();
  let from=p.requests.length;
  await p.turn();
  const named=p.requests.slice(from).filter(call=>call.method==='get_portfolio').map(call=>call.params.named);
  assert.deepEqual(named,[{orders:['web-order-1'],operations:['web-withdraw-1']}]);
  assert.equal(p.requests.slice(from).filter(call=>call.method==='get_tep_status').length,0,'they alone are asked about');
  p.answers.get_action_submission=call=>({request_id:call.params.request_id,state:'closed',nonce:NONCE});
  p.close();
  const q=await page(t,{rows:[signed('web-setting-1','operator_setting','set_operator_setting',{setting:'x',value:'1'})],answers:{get_action_submission:call=>({request_id:call.params.request_id,state:'open',nonce:NONCE})}});
  await q.link();
  const asked=since(q);
  for (let n=0;n<2;n++) await q.turn();
  assert.deepEqual([asked('get_action_submission'),asked('get_portfolio')],[2,0]);
});

test('a request for test TRX with no outcome is asked about every 15 seconds until the operator says it took it',async t=>{
  let state='open';
  const request=status=>({request_id:'web-test-trx-1',owner:OWNER,amount_sun:'5000000',status,txid:status==='queued'?null:TXID,block_number:null,block_hash:null,solid:false});
  let own={state:'none'},active=null;
  const info=()=>({enabled:true,test_only:true,owner:OWNER,network_id:NET,max_request_sun:'100000000',treasury_available_sun:'900000000',fee_reserve_sun:'1',wallet_balance_sun:'5',active_request:active});
  const p=await page(t,{rows:[signed('web-test-trx-1','test_trx','request_test_trx',{amount_sun:'5000000'})],network:{test_only:true,network:'private'},
    answers:{get_test_faucet:info,get_test_trx_submission:call=>({request_id:call.params.request_id,...own}),get_test_trx_request:()=>own.request,
      get_action_submission:call=>({request_id:call.params.request_id,state,nonce:NONCE})}});
  await p.link();
  const asked=since(p);
  for (let n=0;n<2;n++) await p.turn();
  assert.deepEqual([asked('get_test_trx_submission'),asked('get_portfolio')],[2,0]);
  // Taken: its row says so from then on.
  own={state:'taken',request:request('submitted')};active=own.request;state='taken';
  await p.turn();
  assert.deepEqual(p.rows().map(row=>[row.admitted,row.status]),[[true,'submitted']]);
  assert.equal(p.count('request_test_trx'),0);
});

test('the operator\'s panel and tables are not the account\'s: neither is read for the other',async t=>{
  const dashboard=()=>({...panel.dashboard(),owner:OWNER,network_id:NET,pool:POOL});
  const p=await page(t,{hash:'#/operator',admin:true,answers:{get_operator_dashboard:dashboard}});
  await p.link();
  let asked=since(p);
  for (let n=1;n<=3;n++) { await p.turn();assert.deepEqual([asked('get_operator_dashboard'),asked('get_portfolio')],[n,0]); }
  await p.click('operator-tab',{tab:'users'});
  p.move(5000);asked=since(p);
  await p.told('users');
  assert.deepEqual([p.requests.slice(-2).map(call=>call.params.scope),asked('get_portfolio')],[['users','users'],0]);
  // The account told of: it is read, and the panel is not for it.
  p.move(5000);asked=since(p);
  await p.told('account');
  assert.deepEqual([asked('get_portfolio'),asked('get_operator_dashboard')],[1,0]);
});

test('another session, or the same signed out: what was asked for the one before is not shown, and nothing more is asked for it',async t=>{
  const p=await page(t,{hash:'#/stake',rows:[wallet('web-mint-1')],answers:{get_wallet_submission:call=>({operation_id:call.params.operation_id,state:'closed'}),logout:()=>({authenticated:false,closed:[]})}});
  p.answers.get_wallet_submission=call=>({operation_id:call.params.operation_id,state:'open'});
  await p.link();
  p.hold.add('get_tep_status');
  await p.told('account');
  await p.click('disconnect');
  assert.match(p.html,/Connect TronLink/);
  await p.release('get_tep_status');
  const asked=since(p);
  p.move(5000);
  for (let n=0;n<2;n++) await p.turn();
  assert.deepEqual([...OWN,'get_wallet_submission'].map(asked),[0,0,0,0,0]);
});

test('what TEP are worth is reckoned by the later of the two readings of the pool, in whole numbers, whichever came first',()=>{
  const nav=(numerator_sun,one_tep_sun)=>({numerator_sun,denominator_units:'3',one_tep_units:'1',one_tep_sun});
  const tep=(revision,balance='10')=>({revision,balance,estimated_value_sun:'33',tep:{nav:nav('10','3')}});
  const pool=revision=>({revision,tep:{nav:nav('20','6')}});
  // The pool read later: by its rate, rounded down as the operator does.
  assert.deepEqual([tepValue({tep:tep(5),dashboard:pool(6)}),tepRate({tep:tep(5),dashboard:pool(6)})],['66','6']);
  // The pool read earlier, though its answer came last: the operator's own word stands, with its rate.
  assert.deepEqual([tepValue({tep:tep(7),dashboard:pool(6)}),tepRate({tep:tep(7),dashboard:pool(6)})],['33','3']);
  assert.deepEqual([tepValue({tep:tep(6),dashboard:pool(6)}),tepRate({tep:tep(6),dashboard:pool(6)})],['33','3'],'the same moment');
  // Beyond what a number holds.
  const whole='123456789012345678901234567890';
  assert.equal(tepValue({tep:tep(5,whole),dashboard:{revision:6,tep:{nav:{...nav('1','1'),denominator_units:'1'}}}}),whole);
  // One that does not say its moment, or no rate, changes nothing of the operator's word.
  assert.equal(tepValue({tep:tep(5),dashboard:{tep:{nav:nav('20','6')}}}),'33');
  assert.equal(tepValue({tep:tep(5),dashboard:{revision:6,tep:{nav:{...nav('20','6'),denominator_units:'0'}}}}),'33');
  assert.deepEqual([tepValue({tep:null,dashboard:pool(6)}),tepRate({tep:null,dashboard:pool(6)}),tepRate({tep:null,dashboard:null})],[undefined,'6',undefined]);
});

test('the pool told of alone moves what the stake is shown to be worth, and an older pool does not move it back',async t=>{
  const worth=(revision,rate)=>status(OWNER,{revision,balance:'1000000000000000000',estimated_value_sun:rate,tep:{nav:{numerator_sun:rate,denominator_units:'1000000000000000000',one_tep_units:'1000000000000000000',one_tep_sun:rate}}});
  const p=await page(t,{hash:'#/stake',answers:{get_tep_status:()=>worth(10,'2000000')}});
  const pool=(revision,rate)=>({...p.dashboard,revision,tep:{...p.dashboard.tep,nav:{...p.dashboard.tep.nav,numerator_sun:rate,one_tep_sun:rate}}});
  await p.link();
  p.dashboard=pool(12,'3000000');
  const asked=since(p);
  await p.told('pool');
  assert.equal(asked('get_tep_status'),0);
  assert.match(p.html,/<span class="small muted">3 TRX · 1 TEP = 3 TRX/);
  p.answers.get_tep_status=()=>worth(14,'4000000');
  p.move(5000);await p.told('account');
  assert.match(p.html,/<span class="small muted">4 TRX · 1 TEP = 4 TRX/);
  p.dashboard=pool(13,'3000000');
  p.move(5000);await p.told('pool');
  assert.match(p.html,/<span class="small muted">4 TRX · 1 TEP = 4 TRX/);
});

test('an answer that is not whole changes nothing on the page, and is asked for again until it is',async t=>{
  const UNIT='1000000000000000000',nav=rate=>({numerator_sun:rate,denominator_units:UNIT,one_tep_units:UNIT,one_tep_sun:rate});
  const told=(revision,rate,over={})=>status(OWNER,{revision,balance:UNIT,estimated_value_sun:rate,tep:{nav:nav(rate)},exit_tickets:[ticket({id:'7',stage:'ready',can_cancel:false,can_withdraw:true})],...over});
  const less=(value,path)=>{ const out=structuredClone(value),keys=path.split('.'),last=keys.pop();let at=out;for (const key of keys) at=at[key];delete at[last];return out; };
  const worth=n=>new RegExp('<span class="small muted">'+n+' TRX · 1 TEP = '+n+' TRX');
  const p=await page(t,{hash:'#/stake',answers:{get_tep_status:()=>told(10,'2000000')}});
  p.dashboard={...p.dashboard,revision:9,tep:{...p.dashboard.tep,nav:nav('2000000')}};
  await p.link();
  assert.match(p.html,worth(2));
  // The status, later and of another rate, but with a part missing: the worth and the rate stay as they were, both.
  for (const path of ['revision','tep.nav','tep.nav.one_tep_sun','exit_tickets.0.can_cancel','exit_tickets.0.can_withdraw','rewards.source_available']) {
    p.answers.get_tep_status=()=>less(told(20,'5000000'),path);
    p.move(5000);await p.told('account');
    assert.match(p.html,worth(2),path);
    const asked=since(p);
    await p.turn();
    assert.ok(asked('get_tep_status')>=1,path+': asked again');
    assert.match(p.html,worth(2),path);
  }
  // The dashboard the same.
  for (const path of ['revision','tep.nav.numerator_sun','rental_terms.discount_amount_permille']) {
    const whole=p.dashboard;
    p.dashboard=less({...whole,revision:15,tep:{...whole.tep,nav:nav('3000000')}},path);
    p.move(5000);await p.told('pool');
    assert.match(p.html,worth(2),path);
    const asked=since(p);
    await p.turn();
    assert.ok(asked('get_dashboard')>=1,path+': asked again');
    p.dashboard=whole;
  }
  // Whole again, the pool the later one, then the status.
  p.answers.get_tep_status=()=>told(10,'2000000');
  p.dashboard={...p.dashboard,revision:15,tep:{...p.dashboard.tep,nav:nav('3000000')}};
  p.move(5000);await p.told('pool','account');await p.turn();
  assert.match(p.html,worth(3));
  p.answers.get_tep_status=()=>told(20,'5000000');
  p.move(5000);await p.told('account');
  assert.match(p.html,worth(5));
});

test('a portfolio without its wallet leaves the one the page has',async t=>{
  const own=over=>({owner:OWNER,orders:[ownOrder('web-order-1')],operations:[],named_orders:[],named_operations:[],orders_next:null,wallet:walletOf({trx_balance_sun:'8000000'}),
    account:{balance:'3000000000000000000',related_deposit:null,deposits:{},deposit_energy:null},...over});
  const p=await page(t,{hash:'#/stake',answers:{get_portfolio:()=>own()}});
  await p.link();
  assert.match(p.html,/<strong>3 <small class="unit">TEP/);
  for (const over of [{wallet:undefined},{wallet:{source:'unavailable'}},{wallet:walletOf({trx_balance_sun:null})}]) {
    p.answers.get_portfolio=()=>own({...over,account:{balance:'9000000000000000000',related_deposit:null,deposits:{},deposit_energy:null}});
    p.move(5000);await p.told('account');
    assert.match(p.html,/<strong>3 <small class="unit">TEP/,JSON.stringify(over));
    const asked=since(p);
    await p.turn();
    assert.ok(asked('get_portfolio')>=1,'asked again');
  }
  p.answers.get_portfolio=()=>own({account:{balance:'9000000000000000000',related_deposit:null,deposits:{},deposit_energy:null}});
  await p.turn();
  assert.match(p.html,/<strong>9 <small class="unit">TEP/);
});

test('two readings of the faucet under way at once: the one asked last is shown, whichever answer comes last',async t=>{
  let balance='1000000';
  const p=await page(t,{hash:'#/test-trx',rows:[signed('web-test-trx-1','test_trx','request_test_trx',{amount_sun:'5000000'})],network:{test_only:true,network:'private'},
    answers:{get_test_faucet:()=>({enabled:true,test_only:true,owner:OWNER,network_id:NET,max_request_sun:'100000000',treasury_available_sun:'900000000',fee_reserve_sun:'1',wallet_balance_sun:balance,active_request:null}),
      get_test_trx_submission:call=>({request_id:call.params.request_id,state:'none'}),get_action_submission:call=>({request_id:call.params.request_id,state:'open',nonce:NONCE})}});
  await p.link();
  const shown=()=>/<div class="stat-value">([0-9.]+)<span>TRX/.exec(p.html)?.[1];
  assert.equal(shown(),'1');
  p.hold.add('get_test_faucet');
  // The timer asks about what waits; the account is told of before that is answered.
  await p.turn();await p.told('account');
  const [older,newer]=p.held;
  assert.equal(p.held.length,2);
  balance='3000000';newer.go();await settle();
  assert.equal(shown(),'3');
  balance='2000000';older.go();await settle();
  assert.equal(shown(),'3');
});


test('the tables of the operator\'s panel are read by one path: a pair when they are to be read anew, and none else while the link lives',async t=>{
  const dashboard=()=>({...panel.dashboard(),owner:OWNER,network_id:NET,pool:POOL});
  const p=await page(t,{hash:'#/operator',admin:true,answers:{get_operator_dashboard:dashboard}});
  await p.link();
  for (const [tab,scope] of [['users','users'],['service','operator']]) {
    await p.click('operator-tab',{tab});
    const pairs=async work=>{ p.move(5000);const from=p.requests.length;await work();return p.requests.slice(from).filter(call=>call.method==='get_operation_list'&&call.params.scope===scope).length; };
    assert.equal(await pairs(()=>p.told('account')),0,tab+': the account');
    assert.equal(await pairs(()=>p.say({resync:true,topics:[],anew:[scope]})),2,tab+': to read anew');
    assert.equal(await pairs(()=>p.told('operator','users')),0,tab+': the topics');
    assert.equal(await pairs(()=>p.click('refresh')),0,tab+': asked for, it is as it was told');
    const turns=[];for (let n=0;n<9;n++) turns.push(await pairs(()=>p.turn()));
    assert.equal(turns.reduce((all,one)=>all+one),0,tab+': by the timer: '+turns);
  }
  // Signed out and in again on the tab: the role comes with the session, and the tables are read.
  await p.click('disconnect');
  const from=p.requests.length,scope=()=>p.requests.slice(from).filter(call=>call.method==='get_operation_list'&&call.params.scope==='operator').length;
  await p.turn();assert.equal(scope(),0);
  await p.click('connect');
  p.signs.at(-1).resolve(SIGNED);await settle();
  assert.equal(scope(),2,'the first reading under the role');
});
test('the tables of the operator\'s panel with no link: a pair each turn',async t=>{
  const p=await page(t,{hash:'#/operator',admin:true,answers:{get_operator_dashboard:()=>({...panel.dashboard(),owner:OWNER,network_id:NET,pool:POOL})}});
  await p.click('operator-tab',{tab:'users'});
  for (let n=0;n<3;n++) { const from=p.requests.length;await p.turn();assert.equal(p.requests.slice(from).filter(call=>call.params?.scope==='users').length,2); }
});

test('an answer that is not whole is no answer: of the bell, either half of it, and of the delegations',async t=>{
  const latest=call=>call.params.limit===50&&call.params.sort==='ended'&&!call.params.types,pending=call=>call.params.limit===100&&!call.params.types&&call.params.statuses?.join()==='pending';
  const page_=(call,rows=[])=>({schema:1,scope:call.params.scope,rows,total:rows.length,limit:call.params.limit,next:null});
  const done={id:'web-faucet-1',type:'faucet',status:'success',started_at_ms:5,summary:{amount_sun:'1000000'},steps:[{key:'transfer',state:'solid',at_ms:8.6e15}],actions:[]};
  for (const [what,half] of [['those that ended',latest],['those in progress',pending]]) {
    const p=await page(t,{hash:'#/energy',answers:{get_operation_list:call=>page_(call,latest(call)?[done]:[])}});
    await p.link();
    const bell=()=>/note-count">([^<]*)/.exec(p.html)?.[1]??'';
    assert.equal(bell(),'1');
    // Without its rows, and with rows that are no list though they can be gone through.
    for (const bad of [{},{rows:''}]) {
      p.answers.get_operation_list=call=>half(call)?bad:page_(call);
      await p.say({topics:['account'],anew:['mine']});
      assert.equal(bell(),'1',what+': the bell of before stays');
    }
    p.answers.get_operation_list=call=>page_(call);
    const asked=since(p);
    await p.turn();
    assert.equal(asked('get_operation_list'),1,what+': it alone is read again by the next turn, the other half is held');
    assert.equal(bell(),'','an empty list is a whole answer');
    const later=since(p);await p.turn();
    assert.equal(later('get_operation_list'),0,what+': nothing is owed');
    p.close();
  }
  const p=await page(t,{answers:{get_active_delegations:()=>({})}});
  await p.link();
  const asked=since(p);
  await p.turn();assert.equal(asked('get_active_delegations'),1);
  p.answers.get_active_delegations=()=>({rows:[]});
  await p.turn();await p.turn();assert.equal(asked('get_active_delegations'),2);
});

// ---- One request of the bell and of a table that ask the same ----

const saidOf=calls=>calls.filter(call=>call.method==='get_operation_list').map(({params:q})=>q.id?'history '+q.id:[q.limit,q.types?.join('+'),q.statuses.length===1?'pending':'ended',q.after&&'after '+q.after.id].filter(Boolean).join(' ')).sort();
const BOTH=['100 pending','50 ended'];
const DEPOSIT_=(id,more={})=>({id,type:'deposit',owner:OWNER,status:'success',started_at_ms:1000,summary:{assets_sun:'1000000'},steps:[],actions:[],...more});
const listed=(call,rows=[],more={})=>({schema:1,scope:call.params.scope,rows,total:rows.length,limit:call.params.limit,next:null,...more});
/// What the lists were asked with while `work` was done.
const during=async(p,work)=>{ const from=p.requests.length;await work();return saidOf(p.requests.slice(from)); };

test('the bell shares the requests of the Activity as it opens, and of nothing else',async t=>{
  const p=await page(t,{hash:'#/account'});
  await p.link();
  const anew=page=>()=>page.say({topics:['account'],anew:['mine']});
  for (const read of [()=>p.told('account'),()=>p.told(),()=>p.click('refresh')]) assert.deepEqual(await during(p,read),[],'held, and nothing told of it');
  assert.deepEqual(await during(p,anew(p)),BOTH);
  const other=await page(t,{hash:'#/energy'});await other.link();
  assert.deepEqual(await during(other,anew(other)),[...BOTH,'100 rent pending','20 rent ended'].sort());
  await other.go('#/stake');
  assert.deepEqual(await during(other,anew(other)),[...BOTH,'100 mint+redeem+rewards pending','20 mint+redeem+rewards ended'].sort());
});
test('the bell hangs on no page and no open history of the Activity',async t=>{
  const next={key:7,id:'op-1'};let history=[];
  const lost={...DEPOSIT_('w1'),type:'withdraw',status:'failed',steps:[{key:'transaction',state:'failed',at_ms:8.6e15}]};
  const p=await page(t,{hash:'#/account',answers:{get_operation_list:call=>{
    const {id,after,types,statuses}=call.params;
    if (id) return {schema:1,scope:'mine',operation:DEPOSIT_(id,{history})};
    if (types||statuses.length===1) return listed(call);
    return after?listed(call,[DEPOSIT_('op-0')],{total:2}):listed(call,[lost,DEPOSIT_('op-1',{history})],{total:3,next});
  }}});
  await p.link();
  const bell=()=>/note-count">([^<]*)/.exec(p.html)?.[1]??'';
  assert.equal(bell(),'1');
  // The second page of what is over: the table asks for it, the bell for its own first.
  await p.click('op-page',{list:'historyDone',step:'1'});
  assert.deepEqual(await during(p,()=>p.say({topics:['account'],anew:['mine']})),[...BOTH,'50 ended after op-1'].sort());
  assert.equal(bell(),'1');
  await p.click('op-page',{list:'historyDone',step:'-1'});
  // A history open in it: read for the table alone, once.
  await p.click('op-toggle',{list:'historyDone',id:'op-1'});
  history=[{step:'wait',status:'done',text:'more',at_ms:1000,txid:null,block:null}];
  assert.deepEqual(await during(p,()=>p.say({topics:['account'],anew:['mine']})),[...BOTH,'history op-1'].sort());
  assert.equal(bell(),'1');
});
