import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {RENT_DEFAULTS,NO_RENTAL_TERMS,editForm,orderEditable,rentDuration,rentQuote,rentalPayment,rentalTerms,chargedTime,rentStart,rentalFeeCaps,fillCost,rentalDiscount,discountOf,feesEstimate,rentTerms,validatePreparedOrder} from '../public/forms.mjs';
import {renderApp,renderRentQuote,releaseChart,orderPayment,sliderDays,depositShortfall,rentShortfall,POOL_CALL} from '../public/views.mjs';
import {ORDER_SIGNATURE_SCHEME,orderSigningMessage} from '../public/signing.mjs';
import {checkCompletedBook} from '../public/data.mjs';
import {SAID,TERMS as FREE,cost} from './whole-fixture.mjs';

const owner='41'+'11'.repeat(20),pool='41'+'22'.repeat(20),network='ab'.repeat(32);
const config={pool,network_id:network};
const dashboard={...SAID,head:{number:100,time:1794828000000},solid:{number:80,time:1794827940000},
  energy:{total_energy_limit:'180000000000',total_energy_weight:'12000000000'},
  open_orders:0,tep:{nav:{numerator_sun:'1',denominator_units:'1000000000000'}}};
const form=(patch={})=>({...RENT_DEFAULTS,energy:'65000',price:'100',...patch});
function state(patch={}) {
  return {route:'energy',config,dashboard,owner:null,portfolio:null,tep:null,active:null,
    pending:[],busy:null,toast:null,forms:{rent:form(),mint:{},unmint:{},deposit:{},faucet:{}},...patch};
}

test('a rental is a whole number of days, from one to thirty',()=>{
  assert.equal(rentDuration(form({duration:'1'})),'86400');
  assert.equal(rentDuration(form({duration:'30'})),'2592000');
  // A unit left in the form by an older page changes nothing: the number is days.
  assert.equal(rentDuration(form({duration:'2',duration_unit:'minutes'})),'172800');
  for(const change of [{duration:'31'},{duration:'0'},{duration:'1.5'},{duration:'0.5'},{duration:'1e3'},{duration:''},{duration:'-1'}])
    assert.throws(()=>rentDuration(form(change)),JSON.stringify(change));
});

test('SUN per Energy price retains exact canonical per-million wire semantics',()=>{
  const quote=rentQuote(form({price:'0.5'}));
  assert.equal(quote.price_sun_per_million_energy_day,'500000');
  assert.equal(quote.estimated_payment_sun,'32500');
  // One day is one execution: nothing is added for the rounding of parts.
  assert.equal(quote.max_fills,1);
  assert.equal(quote.payment_rounding_allowance_sun,'0');
  assert.equal(quote.payment_budget_sun,'32500');
  const split=rentQuote(form({price:'0.5',max_fills:'16'}));
  assert.equal(split.payment_rounding_allowance_sun,'15');
  assert.equal(split.payment_budget_sun,'32515');
  assert.equal(rentQuote(form({price:'100'})).estimated_payment_sun,'6500000');
  assert.equal(rentQuote(form({price:'0.000001',energy:'1'})).price_sun_per_million_energy_day,'1');
  for(const price of ['0','0.0000001','1e3','-1','NaN'])
    assert.throws(()=>rentQuote(form({price})));
});

test('cost uses one ceil, as the operator does, and exact integers beyond Number precision',()=>{
  // An hour is no longer ordered, but a later part of an order is still paid for the time left.
  const hour=rentalPayment('65000','3600','100000000','16');
  assert.equal(hour.estimated_payment_sun,'270834');
  assert.equal(hour.payment_budget_sun,'270849');
  // Unless told otherwise the payment is for one execution.
  assert.equal(rentalPayment('65000','3600','100000000').payment_budget_sun,'270834');
  const huge=rentQuote(form({energy:'9007199254740993',price:'0.000001',max_fills:'16'}));
  assert.equal(huge.estimated_payment_sun,'9007199255');
  assert.equal(huge.payment_budget_sun,'9007199270');
  const tiny=rentalPayment('1','60','1');
  assert.equal(tiny.estimated_payment_sun,'1');
  assert.equal(tiny.payment_rounding_allowance_sun,'0');
});

test('explicit partial-fill rounding allowance covers each independent ceil',()=>{
  const quote=rentalPayment('17','60','1','16');
  const split=[2n,...Array(15).fill(1n)];
  const denominator=1000000n*86400n;
  const cost=split.reduce((sum,energy)=>sum+(energy*60n+denominator-1n)/denominator,0n);
  assert.equal(cost,16n);assert.equal(quote.estimated_payment_sun,'1');
  assert.equal(quote.payment_budget_sun,'16');
  for(const energy of [1n,7n,16n,17n,65000n]) {
    const fills=energy<16n?energy:16n;
    const pieces=Array(Number(fills)).fill(energy/fills);
    pieces[0]+=energy%fills;
    for(const rate of [1n,500000n,100000000n]) {
      const cap=rentalPayment(String(energy),'3600',String(rate),'16');
      const actual=pieces.reduce((sum,piece)=>sum+(piece*rate*3600n+denominator-1n)/denominator,0n);
      assert.ok(actual<=BigInt(cap.payment_budget_sun));
    }
  }
});

// The terms most tests here use charge a rental its time alone, so their sums are plain;
// CHARGED are the terms of the pool as it runs: the time and one day of recovery more.
const TERMS={...FREE,recovery_seconds:'0',min_lease_seconds:'300',min_order_energy:'30000',min_part_energy:'30000'};
const CHARGED={...TERMS,recovery_seconds:'86400'};
test('a rental is charged its days and one day more',()=>{
  // The Energy is the tenant's in full at once and comes back over a day:
  // one day lets him spend it twice, thirty days thirty-one times.
  const cost=days=>rentalPayment('1000000',String(days*86400),'35000000','1','86400').estimated_payment_sun;
  assert.equal(cost(1),'70000000');assert.equal(cost(7),'280000000');assert.equal(cost(30),'1085000000');
  assert.equal(chargedTime('86400','86400'),172800n);assert.equal(chargedTime('2592000','86400'),31n*86400n);
  // A part delivered late is still one whole spending of the Energy and the time left, rounded up.
  assert.equal(rentalPayment('1000000','300','35000000','1','86400').estimated_payment_sun,'35121528');
  // A pool without a recovery time, and the default of the function, charge time alone.
  assert.equal(rentalPayment('1000000','43200','35000000','1','0').estimated_payment_sun,'17500000');
  assert.equal(rentalPayment('1000000','43200','35000000','1').estimated_payment_sun,'17500000');
  // The price never falls as the rental grows; per day the longest costs least.
  let last=0n;
  for(const seconds of [300,3600,43200,86399,86400,86401,172800,2592000]) {
    const sum=BigInt(rentalPayment('65000',String(seconds),'35000000','1','86400').estimated_payment_sun);
    assert.ok(sum>=last,String(seconds));last=sum;
  }
  assert.ok(BigInt(cost(30))/30n<BigInt(cost(1))*6n/10n);
  // 100 000 Energy for 30 days at 45.16 SUN is 140 TRX, and one day 9.03.
  assert.equal(rentalPayment('100000','2592000','45160000','1','86400').estimated_payment_sun,'139996000');
  assert.equal(rentalPayment('100000','86400','45160000','1','86400').estimated_payment_sun,'9032000');
  // The order says what its payment is reckoned for, and the form says it under the cost.
  const quote=rentQuote(form({duration:'7'}),null,CHARGED);
  assert.equal(quote.charged_seconds,String(8*86400));assert.equal(quote.estimated_payment_sun,String(8*6500000));
  const html=renderRentQuote(state({dashboard:{...dashboard,rental_terms:CHARGED},forms:{rent:form({duration:'7'})}}));
  // The rental is one line, without a note on how the network gives Energy back.
  assert.match(html,/Rental without network fees<\/span><strong data-rent-cap>52 TRX/);
  assert.ok(!html.includes('data-charged')&&!html.includes('data-rent-estimate')&&!html.includes('Maximum rental payment'));
});

test('the terms of the pool bound the order and price the budget it signs',()=>{
  // Until the dashboard has come nothing is bounded; one that came tells every term.
  assert.deepEqual(rentalTerms(null),NO_RENTAL_TERMS);
  const bounds=terms=>Object.fromEntries(Object.keys(NO_RENTAL_TERMS).map(key=>[key,terms[key]]));
  assert.deepEqual(rentalTerms({rental_terms:TERMS}),bounds(TERMS));
  assert.deepEqual(rentalTerms({rental_terms:CHARGED}),bounds(CHARGED));
  for(const bad of [{...TERMS,recovery_seconds:'86401'},{min_lease_seconds:'300',min_order_energy:'30000',min_part_energy:'30000'},{...TERMS,min_lease_seconds:'0'},{...TERMS,min_order_energy:'x'}])
    assert.throws(()=>rentalTerms({rental_terms:bad}));
  assert.throws(()=>rentQuote(form({energy:'29999'}),null,TERMS),/below the minimum of the pool: 30,000 Energy/);
  // A pool whose shortest rental is two days refuses one; a day passes the usual five minutes.
  const TWO_DAYS={...TERMS,min_lease_seconds:'172800'};
  assert.throws(()=>rentQuote(form({duration:'1'}),null,TWO_DAYS),/below the minimum of the pool: 2 days/);
  assert.equal(rentQuote(form({duration:'1'}),null,TERMS).lease_seconds,'86400');
  // 65 000 Energy at 100 SUN: a day of time is 6.5 TRX; a part delivered with an hour left costs a day and an hour of it.
  const hour=rentalPayment('65000','3600','100000000','16','86400');
  assert.equal(hour.estimated_payment_sun,'6770834');
  assert.equal(hour.payment_budget_sun,'6770849');
  assert.equal(rentTerms(form(),{...dashboard,rental_terms:CHARGED},config,owner).payment_budget_sun,'13000000');
  const pool={...dashboard,rental_terms:TERMS};
  assert.equal(rentTerms(form(),pool,config,owner).payment_budget_sun,'6500000');
  // The order's limit of stake: what its Energy needs now, and the room the pool sets, in whole TRX.
  const exact=BigInt(rentTerms(form(),pool,config,owner).max_target_sun)/1000000n;
  const roomy=room=>BigInt(rentTerms(form(),{...pool,rental_terms:{...TERMS,stake_headroom_permille:room}},config,owner).max_target_sun)/1000000n;
  assert.equal(roomy('0'),exact);
  assert.equal(roomy('1000'),exact*2n);
  assert.equal(roomy('10'),exact+(exact*10n+999n)/1000n);
  assert.throws(()=>roomy('10001'),/invalid rental terms/);
  assert.throws(()=>rentTerms(form({energy:'100'}),pool,config,owner),/below the minimum/);
  const html=renderApp(state({dashboard:pool,forms:{rent:form({duration:''}),mint:{},unmint:{},deposit:{},faucet:{}}}));
  // The least that is accepted stands in the empty field, not in a line of text.
  assert.match(html,/<input id="field-energy"[^>]*placeholder="Min 30000"/);
  // A pool with no lowest price shows none, not a number of the page's own.
  assert.match(html,/<input id="field-price"[^>]*placeholder=""/);
  assert.match(renderApp(state({dashboard:{...pool,minimum_price_sun_per_million_energy_day:'35000000'}})),/<input id="field-price"[^>]*placeholder="Min 35"/);
  // The period is a number of days and nothing else: no choice of a unit.
  assert.match(html,/<input id="field-duration"[^>]*placeholder="Min 1"[^>]*><span>days<\/span>/);
  assert.ok(!html.includes('duration_unit')&&!html.includes('Period unit')&&!html.includes('shorter than a day'));
  assert.match(renderApp(state({dashboard:{...dashboard,rental_terms:TWO_DAYS},forms:{rent:form({duration:''}),mint:{},unmint:{},deposit:{},faucet:{}}})),
    /<input id="field-duration"[^>]*placeholder="Min 2"/);
  assert.match(renderApp(state({})),/<input id="field-duration"[^>]*placeholder="Min 1"/);
  assert.ok(!html.includes('An order is')&&!html.includes('Minimum price')&&!html.includes('decimal places are allowed'));
  assert.match(renderApp(state({})),/<input id="field-energy"[^>]*placeholder=""/);
  // Until the pool has answered, every field of the form stands empty: nothing flashes that the answer then replaces.
  const waiting=renderApp(state({dashboard:null,forms:{rent:form({energy:'',duration:'',price:''}),mint:{},unmint:{},deposit:{},faucet:{}}}));
  for(const name of ['energy','duration','price','max_fills'])
    assert.match(waiting,new RegExp('<input id="field-'+name+'"[^>]*placeholder=""'),name);
  assert.ok(!/placeholder="(Min [^"]*|65000|100|30|1)"/.test(waiting.match(/<form data-form="rent">.*?<\/form>/s)[0].replace(/<input id="field-(max_fee_limit|order_validity_hours|receiver)"[^>]*>/g,'')));
  assert.match(renderRentQuote(state({dashboard:pool,forms:{rent:form({duration:'2'})}})),/data-rent-cap>13 TRX/);
});

test('an order shows its price on one line and its payment in TRX',()=>{
  const order=(patch={})=>({id:'web-order-1',energy:'70000',remaining_energy:'70000',price_sun_per_million_energy_day:'35000000',
    lease_seconds:'86400',payment_budget_sun:'2450015',remaining_budget_sun:'2450015',status:'open',...patch});
  // 70 000 Energy for a day at 35 SUN is 2.45 TRX.
  assert.equal(orderPayment(order()),'2.45 TRX');
  // Where the pool charges a day more, an hour costs a day and an hour of time.
  assert.equal(orderPayment(order({lease_seconds:'3600'}),'86400'),'2.552084 TRX');
  assert.equal(orderPayment(order(),'86400'),'4.9 TRX');
  assert.equal(orderPayment({energy:'x'}),'—');
  const book=renderApp(state({orderView:'market',dashboard:{...dashboard,open_orders:1},
    marketOpen:{stack:[null],asked:0,limit:20,data:{schema:1,total:1,next:null,limit:20,rows:[order()]}}}));
  assert.ok(book.includes('<th>Price</th><th>Period</th><th>Payment</th><th>Participant</th>'));
  assert.ok(book.includes('<td>35 SUN</td>'));
  assert.ok(book.includes('<td>2.45 TRX</td><td class="muted">Anonymous order</td>'));
  assert.ok(!book.includes('Energy · day'));
  // One's own orders are the first choice, the public book the second.
  assert.match(book,/data-action="own-orders" class="">Private<\/button><button type="button" data-action="market-orders" class="active">Public<\/button>/);
  // The note about the public book stands under the public book, not under one's own orders.
  assert.ok(book.includes('The public book shows no addresses or owner IDs.'));
  assert.ok(!renderApp(state({owner,orderView:'own',portfolio:{orders:[]}})).includes('The public book shows no addresses'));
  assert.ok(!renderApp(state({orderView:undefined})).includes('The public book shows no addresses'));
  // Unless the public book was asked for, the box shows one's own orders.
  assert.match(renderApp(state({owner,orderView:undefined,portfolio:{orders:[]}})),/data-action="own-orders" class="active">Private</);
});

test('the public book has Pending and Completed, as one\'s own orders do, with the same anonymous terms',()=>{
  const open=(patch={})=>({energy:'70000',lease_seconds:'86400',price_sun_per_million_energy_day:'35000000',expires_at_ms:1,...patch});
  const done=(patch={})=>({energy:'70000',lease_seconds:'86400',price_sun_per_million_energy_day:'35000000',expires_at_ms:1,...patch});
  // A page and the cursors of the pages shown up to it: `depth` pages deep.
  const page=(rows,more={})=>({schema:1,total:rows.length,next:null,limit:20,rows,...more});
  const listed=(rows,{depth=1,...more}={})=>({stack:[null,...Array.from({length:depth-1},(_,i)=>String(i+1))],asked:0,limit:20,data:page(rows,more)});
  // Before the pages arrive, both lists say they are loading; how many orders are open is already known from the dashboard.
  const first=renderApp(state({orderView:'market',dashboard:{...dashboard,open_orders:6279}}));
  assert.ok(first.includes('<h3 class="order-group">Pending <span>6279</span></h3><p class="muted" role="status">Loading orders…</p>'));
  assert.ok(first.includes('<h3 class="order-group">Completed</h3><p class="muted" role="status">Loading orders…</p>'));
  // Thousands of open orders are one page of rows with Back and Next, never the whole list.
  const many=renderApp(state({orderView:'market',dashboard:{...dashboard,open_orders:6279},
    marketOpen:listed(Array.from({length:20},()=>open()),{total:6279,depth:2,next:'ab'.repeat(40)})}));
  assert.equal(many.match(/Anonymous order/g).length,20);
  assert.ok(many.includes('Pending <span>6279</span>')&&many.includes('Page 2 · 6279 in all'));
  assert.ok(many.includes('data-action="market-open-page" data-step="-1">')&&many.includes('data-action="market-open-page" data-step="1">'));
  assert.ok(!many.includes('data-action="market-page"'));
  // Back and Next stand in the line of the list's name, above its rows.
  assert.match(many,/<div class="group-head"><h3 class="order-group">Pending <span>6279<\/span><\/h3><div class="op-pager">/);
  assert.ok(many.indexOf('data-action="market-open-page"')<many.indexOf('<table'));
  const html=renderApp(state({orderView:'market',dashboard:{...dashboard,open_orders:1},marketOpen:listed([open()]),marketDone:listed([done(),done({energy:'30000'})])}));
  const at=mark=>{const i=html.indexOf(mark);assert.ok(i>=0,mark);return i;};
  assert.ok(at('Pending <span>1</span>')<at('Completed <span>2</span>'));
  // Both tables have the public columns only: no IDs, addresses, steps or time.
  assert.equal(html.match(/<th>Amount<\/th><th>Price<\/th><th>Period<\/th><th>Payment<\/th><th>Participant<\/th>/g).length,2);
  assert.ok(!html.includes('<th>ID</th>')&&!html.includes('<th>Steps</th>'));
  // An order that is over: just the Energy delivered and the payment for it — never "of" what was ordered.
  assert.ok(html.includes('<td><strong>70,000</strong><small>Energy</small></td><td>35 SUN</td><td>1 d</td><td>2.45 TRX</td><td class="muted">Anonymous order</td>'));
  assert.ok(html.includes('<td><strong>30,000</strong><small>Energy</small></td>'));
  assert.ok(!/<small>of [0-9,]+ Energy<\/small>/.test(html.slice(at('Completed <span>2</span>'))));
  // Delivered in a block that is not final yet: among the pending ones, and it says so.
  const waits=renderApp(state({orderView:'market',dashboard:{...dashboard,open_orders:2},marketOpen:listed([open(),done({confirming:true})]),marketDone:listed([])}));
  assert.equal(waits.split('<small>Delivered, confirming</small>').length,2);
  assert.ok(waits.indexOf('Delivered, confirming')<waits.indexOf('Completed <span>0</span>'));
  // One page needs no pager; more than a page has Back and Next.
  assert.ok(!html.includes('data-action="market-page"')&&!html.includes('data-action="market-open-page"'));
  const more=renderApp(state({orderView:'market',dashboard:{...dashboard,open_orders:0},marketOpen:listed([]),marketDone:listed([done()],{total:21,depth:2})}));
  assert.ok(more.includes('Page 2 · 21 in all')&&more.includes('data-action="market-page" data-step="-1">')&&more.includes('data-action="market-page" data-step="1" disabled'));
  const none=renderApp(state({orderView:'market',dashboard:{...dashboard,open_orders:0},marketOpen:listed([]),marketDone:listed([])}));
  assert.ok(none.includes('There are no open orders right now.')&&none.includes('No completed orders yet.'));
  // The answer is checked before it is shown; one that is not readable is refused.
  assert.deepEqual(checkCompletedBook(page([done()])).rows.length,1);
  // The next of the completed book is a place (decimal), of the open book a sealed token (hex).
  assert.equal(checkCompletedBook(page([done()],{next:'17'})).next,'17');
  assert.equal(checkCompletedBook(page([done({confirming:true})],{next:'0a'.repeat(80)}),true).next,'0a'.repeat(80));
  for(const bad of [null,{...page([]),schema:2},page([done({energy:'-1'})]),{...page([]),total:-1},{schema:1,rows:{},total:0,next:null,limit:20},
    page([],{next:17}),page([],{next:'017'}),page([],{next:'0a'}),page([],{next:undefined})])
    assert.throws(()=>checkCompletedBook(bad),String(bad?.next));
  assert.throws(()=>checkCompletedBook(page([],{next:'17'}),true),'a place is not a token');
  assert.throws(()=>checkCompletedBook(page([],{next:'zz'}),true));
  for(const confirming of [undefined,null,'true',1])assert.throws(()=>checkCompletedBook(page([done({confirming})]),true),String(confirming));
});

test('Edit fills the form with what is left of an open order, and the change is checked as a new order',()=>{
  const order=(patch={})=>({id:'web-order-1',receiver:owner,energy:'300000',remaining_energy:'200000',price_sun_per_million_energy_day:'35500000',
    lease_seconds:'604800',payment_budget_sun:'74550006',remaining_budget_sun:'49700004',status:'active',min_part_energy:'40000',max_fills:7,fills_used:2,...patch});
  // What is left, not what was ordered: 200 000 Energy, 5 parts of 40 000, the price and the days.
  assert.deepEqual(editForm(order(),owner,TERMS),{...RENT_DEFAULTS,energy:'200000',duration:'7',price:'35.5',max_fills:'5',receiver:''});
  // No more executions than the remainder holds of the least part, never less than one; a whole price has no fraction.
  assert.equal(editForm(order({remaining_energy:'80000'}),owner,TERMS).max_fills,'2');
  assert.equal(editForm(order({remaining_energy:'79999'}),owner,TERMS).max_fills,'1');
  // However many were used: the least part alone says it, and the pool's own where that is more.
  assert.equal(editForm(order({fills_used:7}),owner,TERMS).max_fills,'5');
  assert.equal(editForm(order({min_part_energy:'10000'}),owner,TERMS).max_fills,'6');
  assert.equal(editForm(order({price_sun_per_million_energy_day:'100000000'}),owner,TERMS).price,'100');
  assert.equal(editForm(order({price_sun_per_million_energy_day:'1'}),owner,TERMS).price,'0.000001');
  // An order whose executions are not known leaves the field to its usual value.
  assert.equal(editForm(order({min_part_energy:null,max_fills:null,fills_used:null}),owner,TERMS).max_fills,'');
  // The order goes on waiting until the moment its owner set: 48 hours set, edited minutes
  // later, is 48; a day and a half later, 12. Without the time of the chain the field is empty.
  const now=dashboard.head.time,placed=p=>order({expires_at_ms:now+p});
  assert.equal(editForm(placed(48*3600000-90000),owner,TERMS,now).order_validity_hours,'48');
  assert.equal(editForm(placed(12*3600000),owner,TERMS,now).order_validity_hours,'12');
  assert.equal(editForm(placed(1),owner,TERMS,now).order_validity_hours,'1');
  assert.equal(editForm(placed(720*3600000),owner,TERMS,now).order_validity_hours,'720');
  assert.equal(editForm(placed(-1),owner,TERMS,now).order_validity_hours,'');
  assert.equal(editForm(placed(48*3600000),owner,TERMS).order_validity_hours,'');
  // The form filled so keeps the moment the order waits until, to the hour.
  assert.equal(rentTerms({...editForm(placed(48*3600000-90000),owner,TERMS,now),price:'100'},dashboard,config,owner).expires_at_ms,now+48*3600000);
  // Energy sent to another address stays sent there; a part of a day is a day.
  assert.equal(editForm(order({receiver:pool}),owner,TERMS).receiver,pool);
  assert.equal(editForm(order({lease_seconds:'3600'}),owner,TERMS).duration,'1');
  // What is left of an order holds no more parts than an order may have.
  assert.equal(editForm(order({remaining_energy:'100000000',min_part_energy:'30000'}),owner,TERMS).max_fills,'255');
  // The filled form passes the checks of a new order, and a change that breaks them is refused the same way.
  const filled=editForm(order(),owner,TERMS);
  assert.equal(rentQuote(filled,null,TERMS).max_fills,5);
  assert.throws(()=>rentQuote({...filled,energy:'29999'},null,TERMS),/below the minimum of the pool/);
  assert.throws(()=>rentQuote({...filled,max_fills:'7'},null,TERMS),/At most 6 partial executions/);
  // Only an open order is offered Edit; one being settled or closed is not.
  assert.ok(orderEditable(order()));
  for(const status of ['reconciliation','filled','cancelled','expired','aborted'])assert.ok(!orderEditable(order({status})),status);
});

test('a prepared replacement is accepted only under the id asked for with the mark of the replaced order',()=>{
  const terms={...rentTerms(form(),dashboard,config,owner),replaces:'web-order-old'};
  const make=id=>{
    const {replaces,...signed}=terms;
    const raw={...signed,signature_scheme:ORDER_SIGNATURE_SCHEME,owner,receiver:owner,pool,network_id:network,order_id:id,resource:'1',deposit:'41'+'44'.repeat(20),
      deposit_root:'0279be667ef9dcbbac55a06295ce870b07029bfcdb2dce28d959f2815b16f81798',operator:'41'+'55'.repeat(20),operator_epoch:'1'};
    const grant=Object.fromEntries(Object.entries(raw).map(([key,value])=>[key,typeof value==='number'?String(value):value]));
    return {grant,signature_scheme:ORDER_SIGNATURE_SCHEME,signing_mode:'utf8',signing_message:orderSigningMessage(grant)};
  };
  const marked='web-order-new-replaces-0123456789abcdef';
  assert.equal(validatePreparedOrder(make(marked),terms,config,owner,'web-order-new').order_id,marked);
  for(const id of ['web-order-new','web-order-other-replaces-0123456789abcdef','web-order-new-replaces-xyz','web-order-new-replaces-0123456789abcdef0'])
    assert.throws(()=>validatePreparedOrder(make(id),terms,config,owner,'web-order-new'),/does not match/,id);
  // An ordinary order must come back under exactly the id asked for.
  const {replaces,...plain}=terms;
  assert.throws(()=>validatePreparedOrder(make(marked),plain,config,owner,'web-order-new'),/does not match/);
});

test('while the cost of an execution is not known the limit is the usual one, within a typed reserve',()=>{
  assert.deepEqual(rentalFeeCaps(form({fees:'30',max_fee_limit:''})),{fee_budget_sun:'30000000',max_fee_limit_sun:'30000000'});
  assert.deepEqual(rentalFeeCaps(form({fees:'40'})),{fee_budget_sun:'40000000',max_fee_limit_sun:'30000000'});
  assert.equal(rentalFeeCaps(form()).max_fee_limit_sun,'30000000');
  assert.equal(rentalFeeCaps(form({fees:'10'})).max_fee_limit_sun,'10000000');
});

// One set of numbers for the site, the server and the client for programs.
test('the reserve is counted for the parts the least part allows',()=>{
  const cases=JSON.parse(readFileSync(new URL('./fixtures/order-reserve.json',import.meta.url),'utf8'));
  assert.ok(cases.length>=8);
  for (const c of cases) {
    const typed=form({energy:c.energy,duration:c.lease_days,price:(Number(c.price)/1e6).toFixed(6),max_fills:String(c.max_fills)});
    const quote=rentQuote(typed,null,{recovery_seconds:c.recovery_seconds,min_lease_seconds:'1',min_order_energy:'1',min_part_energy:'1'});
    const paid=fillCost({fill_cost:{...c.fill_cost,release_cost_sun:'0',release_budget_sun:'0'}}),fees=rentalFeeCaps(typed,BigInt(quote.max_fills),paid);
    assert.deepEqual({least:quote.min_part_energy,parts:quote.max_fills,payment:quote.payment_budget_sun,...fees,
      discount:discountOf(rentalDiscount({rental_terms:c.discount}),quote.estimated_payment_sun,quote.lease_seconds,quote.max_fills)},
    {least:c.min_part_energy,parts:c.parts,payment:c.payment_budget_sun,fee_budget_sun:c.fee_budget_sun,
      max_fee_limit_sun:c.max_fee_limit_sun,discount:c.discount_sun},c.name);
  }
});
test('the discount grows with the payment and with the period, and each part has its own',()=>{
  const TRX=1000000,day=86400,off={discount_amount_permille:'10',discount_full_amount_sun:String(1000*TRX),discount_term_permille:'10',discount_full_term_seconds:String(30*day)};
  // The payment of a part and its days, by hand: 1% whole at 1000 TRX and 1% whole at thirty days.
  for (const [trx,days,parts,sun] of [[1000,30,1,20*TRX],[5000,30,1,100*TRX],[500,30,1,7500000],[1000,10,1,13333333],[66,1,1,65560],[0,30,1,0],
    // The same 1000 TRX in ten parts: the share for the period stays, that for the amount is a tenth.
    [1000,30,10,11*TRX]])
    assert.equal(discountOf(off,String(trx*TRX),String(days*day),parts),String(sun),[trx,days,parts].join(' '));
  assert.deepEqual(rentalDiscount({rental_terms:{...TERMS,...off}}),off);
  for (const bad of [{discount_amount_permille:'491'},{discount_full_amount_sun:'0'},{discount_full_term_seconds:'0'},{discount_term_permille:undefined}])
    assert.throws(()=>rentalDiscount({rental_terms:{...off,...bad}}),JSON.stringify(bad));
  // The order is signed with the four numbers as the pool has them.
  const terms=rentTerms(form(),{...dashboard,rental_terms:{...TERMS,...off}},config,owner);
  for (const key of Object.keys(off)) assert.equal(terms[key],off[key],key);
});
test('the fee reserve left empty is what the executions cost, as the pool says it',()=>{
  // 97 000 and 68 000 Energy at 100 SUN and a tenth more; 640 bytes of Bandwidth each.
  const COST={first_fee_limit_sun:'10670000',next_fee_limit_sun:'7480000',network_fee_sun:'640000',first_cost_sun:'9700000',next_cost_sun:'6800000',release_cost_sun:'2180000',release_budget_sun:'2400000'};
  // Not known: before the dashboard has come, and while the network's prices are not.
  assert.equal(fillCost(null),null);assert.equal(fillCost({fill_cost:null}),null);
  assert.deepEqual(fillCost({fill_cost:cost()}),COST);
  assert.throws(()=>fillCost({fill_cost:{...COST,first_cost_sun:'10670001'}}),/invalid cost/);
  assert.throws(()=>fillCost({fill_cost:{...COST,release_cost_sun:'2400001'}}),/invalid cost/);
  // The form says the discount: of 150 TRX for a day 1% by 150 of 1000 TRX and 1% by one day of thirty.
  const OFF={...TERMS,discount_amount_permille:'10',discount_full_amount_sun:'1000000000',discount_term_permille:'10',discount_full_term_seconds:'2592000'};
  const page=(cost,terms=OFF)=>renderApp(state({dashboard:{...dashboard,rental_terms:terms,fill_cost:cost},
    forms:{rent:form({energy:'300000',duration:'1',max_fills:'1',price:'500'}),mint:{},unmint:{},deposit:{},faucet:{}}}));
  // The fee reserve is in the reservation above; the details do not name it.
  assert.ok(!page(COST).includes('Separate fee reserve'));
  assert.ok(page(COST).includes('<span class="muted">Discount</span>')&&!page(COST).includes('Discount on fees'));
  // The quote says no more than that the unspent part comes back.
  assert.ok(page(COST).includes('<p class="small muted">Unspent funds will be released.</p>'));
  for (const gone of ['pays less by what it costs','for the rounding of partial','is a limit, not an estimate','is held on the payment deposit'])
    assert.ok(!page(COST).includes(gone),gone);
  // Two sums stand first: the cost expected — 150 TRX, 10.34 of fees and 2.18 of the release less 0.275 — and the whole reserve, 150 + 11.31 + 2.4, the discount not taken off.
  assert.equal(feesEstimate(COST,1),'10340000');assert.equal(feesEstimate(COST,3),'25220000');
  assert.equal(feesEstimate(null,1),null);
  assert.ok(page(COST).includes('<div class="quote-box rent-quote"><div><span class="muted">Estimated total cost</span><strong data-rent-final>162.245 TRX</strong></div><div><span class="muted">Reservation required</span><strong data-rent-total>163.71 TRX</strong></div><details class="bill" id="rent-bill"><summary>Details</summary>'));
  // The bill under them says each part: the rental, the fees expected, the release, the discount.
  const bill=page(COST).match(/<details class="bill" id="rent-bill">.*?<\/details>/s)[0];
  // The details are the parts only, in order: the rental, the fees expected, the release, the discount, and what comes back.
  const at=part=>{const i=bill.indexOf(part);assert.ok(i>=0,part);return i;};
  const order=['data-rent-cap>150 TRX','data-fees-expected>10.34 TRX','data-release-expected>2.18 TRX','data-discount>−0.275 TRX','Unspent funds will be released.'].map(at);
  assert.deepEqual([...order].sort((a,b)=>a-b),order);
  assert.ok(!bill.includes('Estimated total cost')&&!bill.includes('Reservation required'),'the two sums above are not said again');
  // The mark beside the fees opens, under that line, who pays them and how they are made less.
  assert.ok(bill.includes('Network fees, expected <button type="button" class="hint-mark" data-action="hint" data-hint="rent-fees" aria-expanded="false" aria-controls="rent-fees-hint" aria-label="About the network fees">!</button></span><strong data-fees-expected>10.34 TRX</strong></div><p class="small muted hint" id="rent-fees-hint" hidden>The network fees are paid from your payment deposit.'));
  const opened=renderRentQuote(state({hints:{'rent-fees':true},dashboard:{...dashboard,rental_terms:TERMS,fill_cost:COST}}));
  assert.ok(opened.includes('aria-expanded="true"')&&opened.includes('<p class="small muted hint" id="rent-fees-hint">The network fees are paid from your payment deposit. You can make them less: stake TRX for Energy on the deposit'));
  // The release has a mark of its own: who pays for it, what is held, and what a transaction that failed costs.
  assert.ok(bill.includes('Release after the rental <button type="button" class="hint-mark" data-action="hint" data-hint="rent-release" aria-expanded="false" aria-controls="rent-release-hint" aria-label="About the release after the rental">!</button></span><strong data-release-expected>2.18 TRX</strong></div><p class="small muted hint" id="rent-release-hint" hidden>One transaction after the rental ends, paid from your payment deposit. Up to 2.4 TRX are held for it until then, and what is not spent is free again. If the transaction fails, for example because somebody else released the rental first, its fee is still paid by you, never more than the amount held; nothing more is taken from you for the release.</p>'));
  const release=renderRentQuote(state({hints:{'rent-release':true},dashboard:{...dashboard,rental_terms:TERMS,fill_cost:COST}}));
  assert.ok(release.includes('<p class="small muted hint" id="rent-release-hint">')&&release.includes('id="rent-fees-hint" hidden>'));
  // While the costs are not known nothing is held for it, and nothing is said of it.
  assert.ok(!page(null).includes('Release after the rental'));
  // No discount: 150 TRX, 10.34 of fees and 2.18 of the release. While the cost is not known the reserve of 30 TRX is what is expected.
  assert.ok(page(COST,TERMS).includes('data-rent-final>162.52 TRX')&&!page(COST,TERMS).includes('data-discount'));
  assert.ok(page(null).includes('data-rent-final>179.725 TRX')&&page(null,TERMS).includes('data-rent-final>180 TRX'));
  // The cost stands last in the form: after More options, above the button.
  const formHtml=page(COST).match(/<form data-form="rent">.*?<\/form>/s)[0];
  assert.ok(formHtml.indexOf('id="rent-advanced"')<formHtml.indexOf('id="rent-quote"'));
  assert.match(formHtml,/<\/details><\/div><\/div><button class="button primary wide" type="submit"/);
  // Nothing typed yet: no sums are claimed.
  assert.match(renderRentQuote(state({forms:{rent:form({energy:''})}})),/data-rent-final>— TRX.*data-rent-total>— TRX/);
  assert.throws(()=>fillCost({fill_cost:{...COST,first_fee_limit_sun:'0'}}),/invalid cost/);
  for(const key of Object.keys(COST)) { const less={...COST};delete less[key];assert.throws(()=>fillCost({fill_cost:less}),key); }
  // One execution: its limit and its Bandwidth. Five: the first and four later ones.
  assert.deepEqual(rentalFeeCaps(form(),1n,COST),{fee_budget_sun:'11310000',max_fee_limit_sun:'10670000'});
  assert.deepEqual(rentalFeeCaps(form(),5n,COST),{fee_budget_sun:'43790000',max_fee_limit_sun:'10670000'});
  // A limit typed by hand is the limit of every execution, the Bandwidth beside it.
  assert.deepEqual(rentalFeeCaps(form({max_fee_limit:'30'}),2n,COST),{fee_budget_sun:'61280000',max_fee_limit_sun:'30000000'});
  // A reserve typed by hand stays what was typed; the limit beside it is the usual one, within the reserve.
  assert.deepEqual(rentalFeeCaps(form({fees:'50'}),5n,COST),{fee_budget_sun:'50000000',max_fee_limit_sun:'10670000'});
  assert.deepEqual(rentalFeeCaps(form({fees:'5'}),5n,COST),{fee_budget_sun:'5000000',max_fee_limit_sun:'5000000'});
  // The order carries them; the form has no field for either and says the reserve with the cost.
  const pool={...dashboard,rental_terms:TERMS,fill_cost:COST};
  const week=rentTerms(form({energy:'300000',duration:'7',max_fills:'7'}),pool,config,owner);
  assert.equal(week.min_part_energy,'42857');assert.equal(week.max_fee_limit_sun,'10670000');
  assert.equal(week.fee_budget_sun,String(10670000+6*7480000+7*640000));
  // One release however many parts: they all end together. Nothing is signed for it while its cost is not known.
  assert.equal(week.release_budget_sun,'2400000');assert.equal(rentTerms(form(),{...pool,fill_cost:null},config,owner).release_budget_sun,'0');
  const one=rentTerms(form({energy:'300000',duration:'7'}),pool,config,owner);
  assert.equal(one.min_part_energy,'300000');assert.equal(one.fee_budget_sun,'11310000');
  const html=renderApp(state({dashboard:pool,forms:{rent:form({energy:'300000',duration:'7'}),mint:{},unmint:{},deposit:{},faucet:{}}}));
  assert.ok(!html.includes('name="fees"')&&!html.includes('name="max_fee_limit"')&&!html.includes('Total network fee reserve'));
  // The fee reserve and what is held for the release are part of the reservation above.
  const cap=Number(html.match(/data-rent-cap>([\d.,]+) TRX/)[1].replaceAll(',','')),reserved=Number(html.match(/data-rent-total>([\d.,]+) TRX/)[1].replaceAll(',',''));
  assert.equal(Math.round((reserved-cap)*1e6),11310000+2400000);
  assert.ok(!html.includes('Separate fee reserve'));
  assert.ok(html.includes('Unspent funds will be released.')&&!html.includes('at the price of Energy in the network now'));
});

test('fee limits respect positive int64 rather than emitting undefined or oversized values',()=>{
  const max=form({fees:'9223372036854.775807',max_fee_limit:'9223372036854.775807'});
  assert.equal(rentalFeeCaps(max).max_fee_limit_sun,'9223372036854775807');
  assert.throws(()=>rentalFeeCaps({...max,fees:'9223372036854.775808',max_fee_limit:'9223372036854.775808'}),/int64/);
  assert.throws(()=>rentalFeeCaps(form({fees:'0'})));
});

test('auto caps and combined reserve reject unsigned64 overflow',()=>{
  assert.throws(()=>rentQuote(form({energy:'18446744073709551616'})));
  assert.throws(()=>rentQuote(form({price:'18446744073709.551616'})));
  assert.throws(()=>rentQuote(form({energy:'18446744073709551615',price:'1',max_fills:'2'})));
  assert.throws(()=>rentQuote(form({energy:'18446744073709551615',price:'1.000001'})));
  assert.throws(()=>rentTerms(form({fees:'18446744073709.551615'}),dashboard,config,owner),/Total order reserve/);
  // What is held for the release is in that sum too: without it this one still fits.
  const full=form({fees:'18446744073703.051615'}),priced=release=>({...dashboard,fill_cost:cost({release_cost_sun:release,release_budget_sun:release})});
  assert.equal(rentTerms(full,priced('0'),config,owner).fee_budget_sun,'18446744073703051615');
  assert.throws(()=>rentTerms(full,priced('1'),config,owner),/Total order reserve/);
});

test('new defaults are independent total and per-transaction caps, not estimated fees',()=>{
  // Empty: one execution, and the limit per transaction for it.
  assert.equal(RENT_DEFAULTS.fees,'');assert.equal(RENT_DEFAULTS.max_fills,'');
  assert.equal(RENT_DEFAULTS.max_fee_limit,'');
  // How long the order waits is empty too: left so, it is thirty days, the longest it may.
  assert.equal(RENT_DEFAULTS.order_validity_hours,'');
  assert.equal(rentTerms(form(),dashboard,config,owner).expires_at_ms,dashboard.head.time+720*3600000);
  assert.equal(rentTerms(form({order_validity_hours:' '}),dashboard,config,owner).expires_at_ms,dashboard.head.time+720*3600000);
  assert.equal(rentTerms(form({order_validity_hours:'24'}),dashboard,config,owner).expires_at_ms,dashboard.head.time+24*3600000);
  assert.match(renderApp(state()),/<input id="field-order_validity_hours"[^>]*value=""[^>]*placeholder="720"/);
  assert.ok(renderApp(state()).includes('Empty field — the order waits 30 days'));
  assert.ok(!/<input id="field-order_validity_hours"[^>]*required/.test(renderApp(state())));
  assert.equal(RENT_DEFAULTS.duration,'1');assert.equal(RENT_DEFAULTS.duration_unit,undefined);
  assert.equal(RENT_DEFAULTS.budget,undefined);
});

test('canonical grant terms use chain time and exact auto budget with explicit caps',()=>{
  const terms=rentTerms(form({receiver:owner,order_validity_hours:'6'}),dashboard,config,owner);
  assert.equal(terms.energy,'65000');assert.equal(terms.lease_seconds,'86400');
  assert.equal(terms.price_sun_per_million_energy_day,'100000000');
  assert.equal(terms.payment_budget_sun,'6500000');assert.equal(terms.min_part_energy,'65000');
  assert.equal(terms.fee_budget_sun,'30000000');assert.equal(terms.max_fee_limit_sun,'30000000');
  assert.equal(terms.expires_at_ms,dashboard.head.time+6*3600000);
  for(const key of ['energy','lease_seconds','price_sun_per_million_energy_day','payment_budget_sun','fee_budget_sun','max_fee_limit_sun'])
    assert.match(terms[key],/^[1-9]\d*$/);
  assert.throws(()=>rentTerms(form({receiver:pool}),dashboard,config,owner),/recipient/);
  assert.throws(()=>rentTerms(form({order_validity_hours:'721'}),dashboard,config,owner),/30 days/);
  assert.throws(()=>rentTerms(form(),{...dashboard,head:{time:1.2}},config,owner),/current state/);
});

test('readable grant validation rejects altered price, payment and fee caps',()=>{
  const terms=rentTerms(form(),dashboard,config,owner);
  const raw={...terms,signature_scheme:ORDER_SIGNATURE_SCHEME,owner,receiver:owner,pool,network_id:network,
    order_id:'stable-rent',resource:'1',deposit:'41'+'44'.repeat(20),
    deposit_root:'0279be667ef9dcbbac55a06295ce870b07029bfcdb2dce28d959f2815b16f81798',
    operator:'41'+'55'.repeat(20),operator_epoch:'1'};
  const grant=Object.fromEntries(Object.entries(raw).map(([key,value])=>[key,typeof value==='number'?String(value):value]));
  const prepared={grant,signature_scheme:ORDER_SIGNATURE_SCHEME,signing_mode:'utf8',signing_message:orderSigningMessage(grant)};
  assert.equal(validatePreparedOrder(prepared,terms,config,owner,'stable-rent'),grant);
  for(const key of ['price_sun_per_million_energy_day','payment_budget_sun','fee_budget_sun','max_fee_limit_sun','release_budget_sun']) {
    const changed={...grant,[key]:(BigInt(grant[key])+1n).toString()};
    assert.throws(()=>validatePreparedOrder({...prepared,grant:changed,signing_message:orderSigningMessage(changed)},terms,config,owner,'stable-rent'));
  }
});

test('live estimate and review show rental cost separately from all debit caps',()=>{
  const s=state(),html=renderApp(s),preview=renderRentQuote(s);
  assert.ok(!html.includes('name="duration_unit"'));
  assert.ok(html.includes('name="duration"'));assert.ok(!html.includes('name="budget"'));
  assert.ok(html.includes('unit')||html.includes('SUN'));
  assert.ok(!html.includes('TRX / 1 M'));
  assert.match(preview,/data-rent-cap>6\.5 TRX/);
  // One execution rounds once: nothing is said about the rounding of parts.
  assert.ok(!preview.includes('rounding'));
  assert.ok(preview.includes('36.5 TRX'));
  const parts=renderRentQuote(state({forms:{rent:form({max_fills:'16'})}}));
  // The rounding of parts is in the maximum, and not explained beside it.
  assert.ok(!parts.includes('rounding')&&parts.includes('486.500015 TRX'));
  assert.ok(html.includes('<details class="advanced" id="rent-advanced"><summary>More options'));
  const terms=rentTerms(form(),dashboard,config,owner);
  const modal=renderApp({...s,confirm:{title:'Rental',kind:'order',prepared:{grant:{...terms,receiver:owner}}}});
  assert.ok(modal.includes('Price per 1 Energy per day'));
  assert.ok(modal.includes('100 SUN'));
  assert.ok(modal.includes('Total fee reserve'));assert.ok(modal.includes('Energy fee limit / transaction'));
  assert.ok(modal.includes('36.5 TRX'));
  // Nothing is held for the release: nothing is said of it.
  assert.ok(!modal.includes('Reserved for the release')&&!modal.includes('releases it'));
  assert.ok(!renderApp({...s,confirm:{title:'Rental',kind:'order',prepared:{grant:{...terms,receiver:owner,release_budget_sun:0}}}}).includes('Reserved for the release'),'a number as well as a text');
  // Held: its own line, in the total, and before signing that a transaction that failed is paid too.
  const held=renderApp({...s,confirm:{title:'Rental',kind:'order',prepared:{grant:{...terms,receiver:owner,release_budget_sun:'2400000'}}}});
  assert.ok(held.includes('<div class="detail-row"><span>Reserved for the release</span><strong>2.4 TRX</strong></div><div class="detail-row"><span>Total reserved on the deposit</span><strong>38.9 TRX</strong></div>'));
  assert.ok(held.includes('<p class="small muted">When the rental is over, one transaction from your payment deposit releases it, for 2.4 TRX at the most. What is not spent is free again. If the transaction fails, for example because somebody else released the rental first, its fee is still paid by you, never more than the amount held; nothing more is taken from you for the release.</p>'));
  assert.ok(held.indexOf('its fee is still paid by you')<held.indexOf('Sign in TronLink'));
});

test('the form of a new order opens with the minimums of the pool, and says the Energy there is',()=>{
  const pool={...dashboard,rental_terms:{...TERMS,min_order_energy:'150000'},minimum_price_sun_per_million_energy_day:'45000000'};
  // Filled once the pool has answered: the least Energy, one day, the lowest price.
  assert.deepEqual(rentStart({...RENT_DEFAULTS},pool),{...RENT_DEFAULTS,energy:'150000',duration:'1',price:'45'});
  assert.equal(rentStart({...RENT_DEFAULTS},{...pool,minimum_price_sun_per_million_energy_day:'45160000'}).price,'45.16');
  // What is typed already stays; a pool without a lowest price leaves its field empty.
  assert.deepEqual(rentStart({...RENT_DEFAULTS,energy:'200000',price:'50'},pool),{...RENT_DEFAULTS,energy:'200000',price:'50'});
  assert.equal(rentStart({...RENT_DEFAULTS},{...pool,minimum_price_sun_per_million_energy_day:'0'}).price,'');
  assert.deepEqual(rentStart({...RENT_DEFAULTS},null),{...RENT_DEFAULTS});
  // The form so filled is a valid order and shows its cost at once: 150 000 Energy for a day at 45 SUN.
  const started=state({dashboard:pool,forms:{rent:rentStart({...RENT_DEFAULTS},pool),mint:{},unmint:{},deposit:{},faucet:{}}});
  assert.match(renderRentQuote(started),/data-rent-cap>6\.75 TRX/);
  // The Energy the pool has now stands in the name of the field, in the same line.
  const has=renderApp(state({dashboard:{...pool,energy:{...pool.energy,available_energy:'1234567'}}}));
  assert.ok(has.includes('<label class="field"><span>Energy amount (1,234,567 available)</span>'));
  assert.ok(renderApp(state()).includes('<label class="field"><span>Energy amount</span>'));
});

test('under the chart of the pool stands the call to mint TEP, and the chart names its own bars',()=>{
  const schedule={expired_pending_release_sun:'0',points:[{from_time_ms:1794787200000,to_time_ms:1794873600000,release_energy_estimate:'1000'}]};
  const html=renderApp(state({dashboard:{...dashboard,release_schedule:schedule}}));
  // The colour of the bars is named inside the chart; no lines of legend under it.
  assert.match(html,/<rect class="chart-bar chart-key"[^>]*\/><text class="chart-axis" text-anchor="start" x="74" y="8">Energy to be released<\/text><\/svg>/);
  assert.ok(!html.includes('chart-legend')&&!html.includes('Plan by the rentals in force'));
  // The call and the button that leads to the form that mints.
  assert.ok(html.includes('<div class="pool-call"><p>'+POOL_CALL+'</p><button type="button" class="button secondary" data-action="open-mint" >Mint</button></div></section>'));
  assert.equal(POOL_CALL,'Mint TEP to add energy to the pool and earn rewards from both staking and energy rentals.');
  // It stands there before the pool has answered, too.
  assert.ok(renderApp(state({dashboard:null})).includes('data-action="open-mint"'));
});

test('the axis of the pool chart is written short, so that no number loses its first digits at the edge',()=>{
  const chart=energy=>releaseChart({expired_pending_release_sun:'0',points:[{from_time_ms:1794787200000,to_time_ms:1794873600000,release_energy_estimate:energy}]});
  const axis=energy=>[...chart(energy).matchAll(/<text class="chart-axis"[^>]*text-anchor="end">([^<]*)</g)].map(m=>m[1]);
  assert.deepEqual(axis('41234567'),['0','20.6M','41.2M']);
  assert.deepEqual(axis('1234567890123'),['0','617.2B','1.2T']);
  assert.deepEqual(axis('65000'),['0','32.5K','65K']);
  assert.deepEqual(axis('900'),['0','450','900']);
  // The exact number stays with its bar.
  assert.ok(chart('41234567').includes(': 41,234,567 Energy to be released</title>'));
});

test('the period is typed or set by a slider with a minus and a plus at its ends',()=>{
  assert.equal(sliderDays('7'),'7');assert.equal(sliderDays(''),'1');assert.equal(sliderDays('x'),'1');
  assert.equal(sliderDays('45'),'30');assert.equal(sliderDays('0'),'1');assert.equal(sliderDays('1',2n),'2');assert.equal(sliderDays(' 30 '),'30');
  const html=renderApp(state({forms:{rent:form({duration:'7'}),mint:{},unmint:{},deposit:{},faucet:{}}}));
  // The field stays, to be typed in; the slider stands under it, inside the same label.
  assert.match(html,/<input id="field-duration" name="duration"[^>]*value="7"[^>]*><span>days<\/span><\/div><div class="days-range"><button type="button" data-action="range-step" data-step="-1" aria-label="One day less">−<\/button><input id="days-range" type="range" data-sets="duration" min="1" max="30" step="1" value="7"[^>]*><button type="button" data-action="range-step" data-step="1" aria-label="One day more">\+<\/button><\/div><\/label>/);
  // The slider has no name: nothing of it is sent, it only sets the period.
  assert.ok(!/<input id="days-range"[^>]*name=/.test(html));
  const two=renderApp(state({dashboard:{...dashboard,rental_terms:{...TERMS,min_lease_seconds:'172800'}}}));
  assert.match(two,/<input id="days-range" type="range" data-sets="duration" min="2" max="30" step="1" value="2"/);
});

test('a deposit that does not hold the order is said in red before anything is sent',()=>{
  const portfolio=(free,orders=[])=>({account:{deposits:{a:{balanceSun:free,available_sun:free,reserved_sun:'0',release_reserved_sun:'0',withdrawing_sun:'0'}}},orders});
  // 65 000 Energy for a day at 100 SUN: 6.5 TRX and 30 TRX of fee reserve.
  assert.equal(depositShortfall(state({owner,portfolio:portfolio('20000000')}),'rent','36500000'),'16500000');
  assert.equal(depositShortfall(state({owner,portfolio:portfolio('36500000')}),'rent','36500000'),'0');
  // Nothing is claimed without a wallet, a deposit that is known, or a valid order.
  assert.equal(depositShortfall(state({portfolio:portfolio('1')}),'rent','36500000'),null);
  assert.equal(depositShortfall(state({owner}),'rent','36500000'),null);
  assert.equal(depositShortfall(state({owner,portfolio:portfolio('1')}),'rent',null),null);
  const short=renderRentQuote(state({owner,portfolio:portfolio('20000000')}));
  assert.match(short,/^<div class="quote-box rent-quote short">/);
  assert.ok(short.includes('<p class="small danger-text" data-deposit-short role="alert">The deposit lacks 16.5 TRX for this order.'));
  const enough=renderRentQuote(state({owner,portfolio:portfolio('36500000')}));
  assert.match(enough,/^<div class="quote-box rent-quote">/);assert.ok(!enough.includes('data-deposit-short'));
  assert.ok(!renderRentQuote(state()).includes('data-deposit-short'));
  // An order being changed gives back what is still held for it: 10 + 6.5 TRX here.
  const held=[{id:'o1',remaining_budget_sun:'10000000',remaining_fee_sun:'6500000'}];
  const editing=patch=>state({owner,portfolio:portfolio('20000000',held),editOrder:'o1',forms:{rent:form(),edit:form(patch)}});
  assert.ok(!renderRentQuote(editing({}),'edit').includes('data-deposit-short'));
  assert.ok(renderRentQuote(editing({energy:'75000'}),'edit').includes('The deposit lacks 1 TRX for this order.'));
  // The form of a new order beside it counts the deposit alone.
  assert.ok(renderRentQuote(editing({}),'rent').includes('The deposit lacks 16.5 TRX'));
  // What is held for the release of an order of which nothing was delivered comes back with it; of one delivered in part it stays.
  const with_=(patch,edit={})=>{ const s=editing(edit);s.portfolio.orders[0]={...s.portfolio.orders[0],energy:'65000',remaining_energy:'65000',release_reserve_sun:'1000000',...patch};return s; };
  assert.equal(rentShortfall(with_({},{energy:'75000'}),'edit'),null);
  assert.equal(rentShortfall(with_({remaining_energy:'64999'},{energy:'75000'}),'edit'),'1000000');
  // A new order needs what is held for its own release beside the rest: 6.5, 11.31 and 2.4 TRX.
  assert.equal(rentShortfall(state({owner,portfolio:portfolio('20000000'),dashboard:{...dashboard,fill_cost:cost()}})),'210000');
  assert.ok(renderRentQuote(state({owner,portfolio:portfolio('20000000'),dashboard:{...dashboard,fill_cost:cost()}})).includes('The deposit lacks 0.21 TRX for this order.'));
  // An order the deposit cannot hold is not offered for signing: its button is disabled, and opens again with enough.
  assert.equal(rentShortfall(state({owner,portfolio:portfolio('20000000')})),'16500000');
  assert.equal(rentShortfall(state({owner,portfolio:portfolio('36500000')})),null);
  assert.equal(rentShortfall(state()),null,'without a known deposit the operator decides');
  const button=s=>renderApp(s).match(/<button class="button primary wide" type="submit" data-rent-submit[^>]*>/)[0];
  assert.ok(button(state({owner,portfolio:portfolio('20000000')})).includes(' disabled'));
  assert.ok(!button(state({owner,portfolio:portfolio('36500000')})).includes(' disabled'));
  assert.equal(rentShortfall(editing({}),'edit'),null);assert.equal(rentShortfall(editing({energy:'75000'}),'edit'),'1000000');
});

test('an order is delivered in one execution unless more are asked for',()=>{
  const fills=(patch,terms=TERMS)=>rentQuote(form(patch),null,terms).max_fills;
  // Each execution costs a network fee: left empty, the order is one execution whatever its period.
  assert.equal(fills({}),1);assert.equal(fills({duration:'2'}),1);assert.equal(fills({duration:'30'}),1);
  assert.equal(fills({energy:'300000',duration:'7'}),1);assert.equal(fills({energy:'300000',duration:'30'}),1);
  assert.equal(fills({energy:'30000',duration:'5'}),1);
  // A number that is typed is taken as it is, up to what fits.
  assert.equal(fills({energy:'300000',max_fills:'10'}),10);assert.equal(fills({max_fills:'2'}),2);
  assert.throws(()=>fills({max_fills:'3'}),/At most 2 partial executions for this order: one part is at least 30,000 Energy\./);
  assert.throws(()=>fills({energy:'30000',max_fills:'2'}),/At most 1 partial execution for this order/);
  for(const bad of ['0','1.5','x','-1'])assert.throws(()=>fills({max_fills:bad}),bad);
  // Never more than the contract counts of one order, however large it is; the refusal names that bound, not the least part.
  assert.equal(fills({energy:'7650000',max_fills:'255'}),255);assert.equal(fills({energy:'100000000',max_fills:'255'}),255);
  assert.throws(()=>fills({energy:'7650000',max_fills:'256'}),/^Error: At most 255 partial executions for this order: one part is at least 30,000 Energy\.$/);
  for(const energy of ['7680000','100000000'])assert.throws(()=>fills({energy,max_fills:'256'}),/^Error: An order can have at most 255 partial executions\.$/);
  assert.equal(rentQuote(form({energy:'300000',duration:'7',max_fills:'7'}),null,TERMS).min_part_energy,'42857');
  assert.equal(rentQuote(form({energy:'300000',duration:'7'}),null,TERMS).min_part_energy,'300000');
  // The fee reserve is the limit per transaction for each execution.
  const pool={...dashboard,rental_terms:TERMS};
  const week=rentTerms(form({energy:'300000',duration:'7',max_fills:'7'}),pool,config,owner);
  assert.equal(week.min_part_energy,'42857');assert.equal(week.fee_budget_sun,'210000000');assert.equal(week.max_fee_limit_sun,'30000000');
  assert.equal(rentTerms(form({energy:'300000',duration:'7'}),pool,config,owner).fee_budget_sun,'30000000');
  assert.equal(rentTerms(form({energy:'300000',duration:'7',max_fills:'2'}),pool,config,owner).fee_budget_sun,'60000000');
  // The form names the field, what it stands for when empty, and the least one execution delegates.
  const html=renderApp(state({dashboard:pool,forms:{rent:form({energy:'300000',duration:'7'}),mint:{},unmint:{},deposit:{},faucet:{}}}));
  assert.match(html,/<input id="field-max_fills"[^>]*placeholder="1"/);
  // Energy only: the stake behind it is not the visitor's concern.
  assert.match(html,/data-smallest-delegate>Smallest delegate: 300,000 Energy</);
  const seven=renderApp(state({dashboard:pool,forms:{rent:form({energy:'300000',duration:'7',max_fills:'7'}),mint:{},unmint:{},deposit:{},faucet:{}}}));
  assert.match(seven,/data-smallest-delegate>Smallest delegate: 42,857 Energy</);
  const typed=renderApp(state({dashboard:pool,forms:{rent:form({energy:'300000',duration:'7',max_fills:'2'}),mint:{},unmint:{},deposit:{},faucet:{}}}));
  assert.match(typed,/data-smallest-delegate>Smallest delegate: 150,000 Energy</);
  // Until the amount is entered nothing is claimed.
  assert.match(renderApp(state({dashboard:pool,forms:{rent:form({energy:''}),mint:{},unmint:{},deposit:{},faucet:{}}})),/data-smallest-delegate>Smallest delegate: —</);
});
