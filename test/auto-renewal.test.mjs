// The automatic renewal of a rental: with a new order, by one box and how many times, and for a
// rental that runs. What it costs, what is held for it, and the texts that are signed.
import test from 'node:test';
import fs from 'node:fs';
import assert from 'node:assert/strict';
import {RENT_DEFAULTS,rentQuote,rentTerms,orderRenewals,orderReserve,quoteReserve,rentalFeeCaps,fillCost,editForm,validatePreparedOrder} from '../public/forms.mjs';
import {orderSigningMessage,seriesSigningMessage,ORDER_SIGNATURE_SCHEME} from '../public/signing.mjs';
import {autoQuote,validatePreparedSeries,checkRenewal} from '../public/renewal.mjs';
import {describeOperation} from '../public/operations.mjs';
import {dateTime,tronAddress} from '../public/format.mjs';
import {cost} from './whole-fixture.mjs';
import {openPage,dashboard,openOrder,settle,OWNER,NET,POOL,DEPOSIT} from './page-fixture.mjs';

const read=name=>JSON.parse(fs.readFileSync(new URL('./fixtures/'+name,import.meta.url),'utf8'));
const SIGNATURE='0x'+'11'.repeat(65),RECEIVER='41'+'44'.repeat(20),LEASE='cd'.repeat(32),DIGEST='ef'.repeat(32),DAY=86400000;
const COST=cost();
const OFF={discount_amount_permille:'10',discount_full_amount_sun:'1000000000',discount_term_permille:'10',discount_full_term_seconds:'2592000'};
const pool=(over={})=>{ const of=dashboard();return {...of,minimum_price_sun_per_million_energy_day:'5000000',rental_terms:{...of.rental_terms,...OFF},fill_cost:COST,...over}; };
const form=(over={})=>({...RENT_DEFAULTS,energy:'300000',duration:'3',price:'100',renew:'on',renew_times:'4',...over});
const config={network_id:NET,pool:POOL};

test('both texts are the ones the signer makes of the same terms, and every field of them is needed',()=>{
  for (const [name,text] of [['order-grant-text-v5.json',orderSigningMessage],['series-grant-utf8-v1.json',seriesSigningMessage]]) {
    const {grant,signing_message}=read(name);
    assert.equal(text(grant),signing_message);
    for (const key of Object.keys(grant)) {
      const {[key]:gone,...less}=grant;
      assert.throws(()=>text(less),undefined,name+' without '+key);
    }
    assert.throws(()=>text({...grant,more:'1'}),/unknown fields/);
  }
  const {grant}=read('series-grant-utf8-v1.json');
  assert.ok(seriesSigningMessage({...grant,replaces:'none'}).includes('\nreplaces: none\n'));
  for (const change of [{replaces:'x'},{times:3},{rental:'AB'.repeat(32)},{added_days:'030'}]) assert.throws(()=>seriesSigningMessage({...grant,...change}),undefined,JSON.stringify(change));
});

test('an order with renewals comes whole, and holds the payment and the fee of each',()=>{
  const at=pool(),terms=rentTerms(form({max_fills:'3'}),at,config,OWNER);
  assert.deepEqual([terms.renewal_times,terms.renewal_days,terms.min_part_energy],['4','3','300000']);
  // 300,000 Energy, three days at 100 SUN: 90 TRX with no day of recovery; less 90 of 1,000 TRX and 3 of 30 days, a hundredth each.
  const off=90000000n*(90n+100n)/100000n,each=90000000n-off;
  const of=orderRenewals({...terms,renewal_fee_budget_sun:'8120000'});
  assert.deepEqual(of,{times:'4',days:'3',payment_sun:each.toString(),fee_budget_sun:'8120000',reserve_sun:((each+8120000n)*4n).toString()});
  const quote=rentQuote(form(),null,{recovery_seconds:'86400',min_lease_seconds:'1',min_order_energy:'1',min_part_energy:'1'}),cost=fillCost(at),fees=rentalFeeCaps(form(),1n,cost);
  // The order itself: four days with the day of recovery, one execution, the release.
  assert.equal(quoteReserve(quote,fees,cost,at),(120000000n+11310000n+2400000n+(each+8120000n)*4n).toString());
  assert.equal(quoteReserve(quote,fees,cost,at),orderReserve({...terms,renewal_fee_budget_sun:'8120000'}));
  // Without the box nothing of it is asked for, whatever stands in the field.
  const plain=rentTerms(form({renew:'',renew_times:'x'}),at,config,OWNER);
  assert.deepEqual([Object.hasOwn(plain,'renewal_times'),orderRenewals(plain)],[false,null]);
  // Ninety days in all.
  for (const [days,most] of [['1',90],['3',30],['7',12],['30',3]]) {
    assert.equal(rentTerms(form({duration:days,renew_times:String(most)}),at,config,OWNER).renewal_times,String(most));
    for (const times of [String(most+1),'0','','1.5','-1','x']) assert.throws(()=>rentTerms(form({duration:days,renew_times:times}),at,config,OWNER),error=>error.field==='renew_times'&&error.message.includes('1 to '+most+' times'),days+' '+times);
  }
});

test('only the renewals asked for are signed with the order',()=>{
  const terms=rentTerms(form(),pool(),config,OWNER);
  const grant=(over={})=>({...terms,order_id:'o',network_id:NET,pool:POOL,owner:OWNER,deposit:DEPOSIT,deposit_root:'02'+'ee'.repeat(32),operator:'41'+'ff'.repeat(20),operator_epoch:1,receiver:OWNER,resource:1,
    renewal_fee_budget_sun:'8120000',renewal_max_target_sun:'2000000',renewal_expires_at_ms:1900000000000,...over});
  const prepared=g=>({grant:g,signature_scheme:ORDER_SIGNATURE_SCHEME,signing_mode:'utf8',signing_message:orderSigningMessage(g)});
  assert.ok(validatePreparedOrder(prepared(grant()),terms,config,OWNER,'o'));
  for (const change of [{renewal_times:'5'},{renewal_days:'4'}]) assert.throws(()=>validatePreparedOrder(prepared(grant(change)),terms,config,OWNER,'o'),/changed a term/);
  const plain=rentTerms(form({renew:''}),pool(),config,OWNER);
  assert.throws(()=>validatePreparedOrder(prepared(grant()),plain,config,OWNER,'o'),/changed a term/);
  const less=Object.fromEntries(Object.entries(grant()).filter(([key])=>!key.startsWith('renewal_')));
  assert.throws(()=>validatePreparedOrder(prepared(less),terms,config,OWNER,'o'),/changed a term/);
});

test('the change of a waiting order keeps its renewals',()=>{
  const order={...openOrder('o'),auto_renewal:{state:'on',left:'5',reserved_sun:'1'}};
  assert.deepEqual((({renew,renew_times})=>[renew,renew_times])(editForm(order,OWNER)),['on','5']);
  for (const auto_renewal of [null,undefined,{state:'over',left:'5',reserved_sun:'0'}]) assert.equal(editForm({...order,auto_renewal},OWNER).renew,'');
  const op={type:'renew',summary:{automatic:true,added_days:'3',new_end_ms:1800000000000,payment_sun:'45200000',fee_sun:null}};
  assert.equal(describeOperation(op),'Automatic · +3 days · until '+dateTime(1800000000000)+' · 45.2 TRX');
});

test('the order: a box and how many times, the whole cost, the review',async t=>{
  const now=Date.now(),at=pool({head:{number:101,time:now},solid:{number:99,time:now-3000},sync:{state:'ready',head_time_ms:now,allowed_ms:30000}});
  const p=await openPage({hash:'#/energy',answers:{get_dashboard:()=>at,prepare_order:({id,params})=>{
    const {replaces,...terms}=params,grant={...terms,order_id:id,network_id:NET,pool:POOL,owner:OWNER,deposit:DEPOSIT,deposit_root:'ee'.repeat(32),operator:'41'+'ff'.repeat(20),operator_epoch:1,receiver:OWNER,resource:1,
      ...(terms.renewal_times?{renewal_fee_budget_sun:'8120000',renewal_max_target_sun:'2000000',renewal_expires_at_ms:1900000000000}:{})};
    return {grant,signature_scheme:ORDER_SIGNATURE_SCHEME,signing_mode:'utf8',signing_message:orderSigningMessage(grant)};
  }}});
  t.after(()=>p.close());
  for (const [name,value] of [['energy','300000'],['duration','3'],['price','100']]) await p.type('rent',name,value);
  await p.turn();
  const rent=()=>/<form data-form="rent">[^]*?<\/form>/.exec(p.html)[0],sum=name=>new RegExp(name+'>([^<]*) TRX').exec(rent())[1].replaceAll(',','');
  assert.ok(rent().includes('name="renew" value="on"><span>Renew automatically</span>')&&!rent().includes('name="renew_times"')&&rent().includes('name="max_fills"')&&!rent().includes('data-renewals'));
  const [total,final]=[sum('data-rent-total'),sum('data-rent-final')].map(Number);
  await p.tick_('rent','renew',true);
  await p.turn();
  assert.ok(rent().includes('name="renew" value="on" checked>')&&/name="renew_times"[^>]*value="1"/.test(rent())&&rent().includes('placeholder="1 to 30"')&&!rent().includes('name="max_fills"'));
  assert.ok(rent().includes('Such an order is delivered whole: a large one waits until the pool has all of its Energy.'));
  await p.type('rent','renew_times','4');await p.turn();
  // 89.829 and 8.12 four times held; 89.829, 6.8 and 0.64 four times expected.
  assert.equal(Math.round((Number(sum('data-rent-total'))-total)*1e6),(89829000+8120000)*4);
  assert.equal(Math.round((Number(sum('data-rent-final'))-final)*1e6),(89829000+7440000)*4);
  assert.ok(rent().includes('Automatic renewals, 4 × 89.829 TRX and the network fee'));
  await p.type('rent','renew_times','31');await p.turn();
  assert.ok(rent().includes('1 to 30 times'));
  await p.submit('rent',{energy:'300000',duration:'3',price:'100',renew:'on',renew_times:'4'});
  const asked=p.requests.find(call=>call.method==='prepare_order').params;
  assert.deepEqual([asked.renewal_times,asked.renewal_days,asked.min_part_energy],['4','3','300000']);
  const dialog=p.html.slice(p.html.indexOf('role="dialog"'));
  for (const said of ['<span>Automatic renewals</span><strong>4 × 3 days</strong>','<span>Each renewal</span><strong>89.829 TRX and a network fee up to 8.12 TRX</strong>','<span>Reserved for the renewals</span><strong>391.796 TRX</strong>','<span>Delivered</span><strong>whole</strong>',
    '<span>Total reserved on the deposit</span><strong>525.506 TRX</strong>']) assert.ok(dialog.includes(said),said);
  assert.ok(!dialog.includes('partial execution')&&!dialog.includes('delivery in parts')&&dialog.includes('The order is delivered whole, and the renewals shown'));
  await p.click('close-dialog');await p.tick_('rent','renew',false);
  await p.turn();
  assert.ok(!rent().includes('name="renew_times"')&&Number(sum('data-rent-total'))===total);
});

// ---- A rental that runs ----
const RENTAL=read('series-grant-utf8-v1.json').grant.rental;
const offered=(over={})=>({rental:RENTAL,energy:'100000',receiver:RECEIVER,deposit:DEPOSIT,ends_at_ms:1800000000000,added_days:'2',most_times:'45',price_sun_per_million_energy_day:'60000000',payment_sun:'12000000',fee_budget_sun:'6000000',...over});
const series=(over={})=>({digest:DIGEST,series_id:'s',order_id:'o',state:'on',why:null,added_days:'2',times:'3',left:'3',payment_sun:'12000000',fee_budget_sun:'6000000',reserved_sun:'54000000',at_ms:1,expires_at_ms:2,...over});
const seriesGrant=(over={})=>({...read('series-grant-utf8-v1.json').grant,series_id:'s',network_id:NET,pool:POOL,owner:OWNER,deposit:DEPOSIT,receiver:RECEIVER,energy:'100000',added_days:'2',times:'3',replaces:'none',
  price_sun_per_million_energy_day:'60000000',payment_sun:'12000000',fee_budget_sun:'6000000',...over});
const signable=(g,over={})=>({grant:g,digest:DIGEST,signing_message:seriesSigningMessage(g),signing_mode:'utf8',signature_scheme:'tip191_utf8_v1',reserved_sun:'0',...over});

test('what is signed for a running rental is what was asked and shown',()=>{
  const offer=offered(),quote=autoQuote({renew_times:'3'},offer),scope={series_id:'s',network_id:NET,pool:POOL,owner:OWNER,offer,quote,replaces:'none'};
  assert.equal(quote.most_sun,'54000000');
  for (const times of ['0','46','','x']) assert.throws(()=>autoQuote({renew_times:times},offer),error=>error.field==='renew_times',times);
  assert.ok(validatePreparedSeries(signable(seriesGrant()),scope,1));
  const other='41'+'99'.repeat(20);
  for (const change of [{series_id:'t'},{rental:'9'.repeat(64)},{network_id:'9'.repeat(64)},{pool:other},{owner:other},{deposit:other},{receiver:other},{resource:'0'},{energy:'1'},{added_days:'3'},{times:'4'},{replaces:DIGEST},{price_sun_per_million_energy_day:'1'},{payment_sun:'1'},{fee_budget_sun:'1'},{expires_at_ms:'1'}])
    assert.throws(()=>validatePreparedSeries(signable(seriesGrant(change)),scope,1),undefined,JSON.stringify(change));
  assert.throws(()=>validatePreparedSeries({...signable(seriesGrant()),grant:seriesGrant({max_target_sun:'1'})},scope,1),/does not match/);
  const answer={schema:1,renewable:false,reason:'x',last:null};
  for (const over of [{},{auto:null,auto_offer:null},{auto:series(),auto_offer:offer}]) assert.ok(checkRenewal({...answer,...over},{lease:LEASE}));
  for (const over of [{auto:{}},{auto:series({left:3})},{auto:series({state:'x'})},{auto_offer:{}},{auto_offer:offered({most_times:'0'})},{auto_offer:offered({rental:undefined})}]) assert.throws(()=>checkRenewal({...answer,...over},{lease:LEASE}),undefined,JSON.stringify(over));
});

async function page(t) {
  const now=Date.now(),said={auto:null,offer:offered(),refuse:null,manual:null,ended:null};
  const p=await openPage({hash:'#/account',answers:{
    get_active_delegations:()=>({rows:[{order:LEASE,receiver:RECEIVER,resource:1,amount_sun:'1000000',expiry:Math.floor(now/1000)+4*DAY/1000,status:'leased',match:{account:OWNER,role:'any'}}]}),
    get_renewal:()=>({schema:1,renewable:false,reason:'Later.',last:null,...said.manual,auto:said.auto,auto_offer:said.offer}),
    prepare_auto_renewal:({id,params})=>(assert.deepEqual(Object.keys(params),['lease','added_days','times']),signable(seriesGrant({series_id:id,times:params.times,replaces:said.auto?.state==='on'?said.auto.digest:'none'}))),
    place_auto_renewal:({params})=>{ if (said.refuse) throw said.refuse;const {times}=params.grant;return said.auto=series({times,left:times,reserved_sun:String(18000000*Number(times))}); },
    cancel_auto_renewal:({params,authorization})=>{ if (said.refuse) throw said.refuse;assert.deepEqual([params,authorization?.signature],[{digest:DIGEST},SIGNATURE]);if (said.ended) return said.ended;return said.auto=series({state:'over',why:'cancelled',reserved_sun:'0'}); }}});
  t.after(()=>p.close());
  p.dashboard=dashboard({head:{number:101,time:now},solid:{number:99,time:now-3000}});
  return Object.assign(p,{said,form:()=>/<form class="account-form renew-form" data-form="auto-renew"[^]*?<\/form>/.exec(p.html)?.[0]??null});
}
test('a running rental: switched on, changed and switched off',async t=>{
  const p=await page(t);
  await p.click('renew',{id:LEASE});
  assert.ok(p.form().includes('Renew automatically')&&!p.form().includes('type="submit"')&&!p.form().includes('auto-off'));
  await p.tick_('auto-renew','renew',true);
  assert.ok(/name="renew_times"[^>]*value="1"/.test(p.form())&&p.form().includes('Each renewal, 2 days</span><strong>12 TRX')&&p.form().includes('Reservation required</span><strong>18 TRX'));
  await p.type('auto-renew','renew_times','46');
  assert.ok(p.form().includes('1 to 45 times')&&p.form().includes('type="submit" disabled'));
  await p.submit('auto-renew',{renew:'on',renew_times:'3'});
  assert.equal(p.dialog(),'Automatic renewal of the rental');
  const dialog=p.html.slice(p.html.indexOf('role="dialog"'));
  for (const said of ['<strong>3 × 2 days</strong>',tronAddress(RECEIVER),'<strong>12 TRX and a network fee up to 6 TRX</strong>','<span>Total reserved on the deposit</span><strong>54 TRX</strong>']) assert.ok(dialog.includes(said),said);
  await p.click('confirm-action');
  assert.match(p.signs[0].what,/^TEP energy rental automatic renewal UTF-8 v1\n/);
  p.signs[0].resolve(SIGNATURE);await settle();
  assert.deepEqual([p.dialog(),p.toast(),p.count('place_auto_renewal'),p.rows()],[null,'The automatic renewal is on.',1,[]]);
  assert.ok(p.form().includes('Renews automatically: 3 times more, 2 days each. 54 TRX are held for it.')&&/name="renew_times"[^>]*value="3"/.test(p.form())&&p.form().includes('type="submit" disabled>Change<'));
  // Another number takes the place of the one that is on.
  await p.submit('auto-renew',{renew_times:'5'});await p.click('confirm-action');p.signs[1].resolve(SIGNATURE);await settle();
  assert.equal(p.requests.filter(call=>call.method==='place_auto_renewal')[1].params.grant.replaces,DIGEST);
  assert.ok(p.form().includes('5 times more'));
  await p.click('auto-off',{id:/data-action="auto-off" data-id="([0-9a-f]+)"/.exec(p.form())[1]});
  assert.deepEqual([p.dialog(),p.count('cancel_auto_renewal')],['Switch off the automatic renewal?',0]);
  const off=p.html.slice(p.html.indexOf('role="dialog"'));
  for (const said of ['<span>Renewals left now</span><strong>5</strong>','<span>Held for them now</span><strong>90 TRX</strong>','one begun before that is still paid']) assert.ok(off.includes(said),said);
  await p.click('confirm-action');
  assert.ok(p.signs[2].what.includes('\nMethod: cancel_auto_renewal\n')&&p.signs[2].what.includes('\nParameters: {"digest":"'+DIGEST+'"}\n'));
  p.signs[2].resolve(SIGNATURE);await settle();
  assert.deepEqual([p.dialog(),p.rows()],[null,[]]);
  assert.ok(p.toast().startsWith('The renewals you chose are off.')&&!p.form().includes('auto-off')&&!p.form().includes('name="renew_times"'));
  assert.ok(!/signer|nonce|series|digest/i.test(p.form().replace(/<[^>]*>/g,'')));
});
test('a rental that may be renewed by hand only says so',async t=>{
  const none='This rental cannot be renewed automatically. A new order can.';
  const manual={renewable:true,reason:null,energy:'100000',receiver:RECEIVER,ends_at_ms:Date.now()+4*DAY,most_days:'27',price_sun_per_million_energy_day:'60000000',added_stake_sun:'0',max_fee_limit_sun:'5000000',fee_budget_sun:'6000000',deposit:DEPOSIT};
  // Not renewable now: its reason is said, and nothing of what may be later.
  for (const [by,offer,auto,said,form] of [[manual,null,null,true,false],[manual,null,series({state:'over',why:'done',left:'0',reserved_sun:'0'}),true,false],[manual,null,series(),false,true],[manual,offered(),null,false,true],[null,null,null,false,false]]) {
    const p=await page(t);
    Object.assign(p.said,{manual:by,offer,auto});
    await p.click('renew',{id:LEASE});
    assert.deepEqual([p.html.includes(none),p.form()!==null],[said,form]);
  }
});
test('what is on is switched off at its order, waiting or over, by a signature only',async t=>{
  const {operationsGroup,initOperations}=await import('../public/operations.mjs');
  const row=(status,actions)=>({id:'ab'.repeat(32),type:'rent',owner:OWNER,started_at_ms:1,status,summary:{order_id:'o',energy:'100000',lease_seconds:'86400',editable:status==='pending'},steps:[],actions,history:[]});
  const off={type:'cancel_auto_renewal',id:DIGEST};
  for (const [status,actions,said] of [['pending',[{type:'cancel_order',id:'o'},off],true],['success',[off],true],['success',[],false]]) {
    const state={owner:OWNER,busy:null,portfolio:{orders:[],named_orders:[]}};
    initOperations(state);
    const key=status==='pending'?'orders':'ordersDone',one=row(status,actions);
    operationsGroup(state,key);
    state.ops.lists.get(key).data={rows:[one],total:1};
    state.ops.expanded.set(key+'|'+one.id,{data:one});
    const html=operationsGroup(state,key);
    assert.equal(html.includes('data-action="auto-off" data-id="'+DIGEST+'">Stop renewing<'),said,status);
  }
  const p=await page(t);
  p.said.auto=series();
  const asked=()=>[p.count('cancel_auto_renewal'),p.signs.length];
  // Left before it is signed, or while the wallet is asked: nothing is sent.
  await p.click('auto-off',{id:DIGEST});await p.click('close-dialog');
  assert.deepEqual([p.dialog(),...asked()],[null,0,0]);
  await p.click('auto-off',{id:DIGEST});await p.click('confirm-action');await p.click('close-dialog');
  p.signs[0].resolve(SIGNATURE);await settle();
  assert.deepEqual([p.dialog(),...asked()],[null,0,1]);
  // Declined, it may be signed again; refused, the reason is said in its window.
  await p.click('auto-off',{id:DIGEST});await p.click('confirm-action');
  p.signs[1].reject(new Error('declined'));await settle();
  assert.deepEqual([p.dialog(),...asked()],['Switch off the automatic renewal?',0,2]);
  p.said.refuse=new Error('There is no such automatic renewal.');
  await p.click('confirm-action');p.signs[2].resolve(SIGNATURE);await settle();
  assert.ok(p.html.includes('no such automatic renewal')&&!p.html.includes('data-action="confirm-action"'));
  p.said.refuse=null;
  await p.click('close-dialog');await p.click('auto-off',{id:DIGEST});await p.click('confirm-action');p.signs[3].resolve(SIGNATURE);await settle();
  assert.deepEqual([p.dialog(),p.rows(),...asked(),p.toast().startsWith('The renewals you chose are off.')],[null,[],2,4,true]);
});
test('what had ended before it was signed for is not told as switched off',async t=>{
  for (const [why,left,said] of [['replaced','3','were replaced. If you want to stop the current renewals, check the rental and switch them off separately.'],['done','0','had already ended. Nothing was switched off.'],['failed','2','had already ended. Nothing was switched off.']]) {
    const p=await page(t),next='ab'.repeat(32);
    p.said.auto=series();
    await p.click('renew',{id:LEASE});await p.click('auto-off',{id:DIGEST});await p.click('confirm-action');
    // Another tab, or the operator, was first.
    p.said.ended=series({state:'over',why,left,reserved_sun:'0'});
    p.said.auto=why==='replaced'?series({digest:next,times:'5',left:'5',reserved_sun:'90000000'}):p.said.ended;
    p.signs[0].resolve(SIGNATURE);await settle();
    assert.ok(p.toast().includes(said)&&!p.toast().includes('are off'),p.toast());
    assert.deepEqual([p.dialog(),p.requests.filter(call=>call.method==='cancel_auto_renewal').map(call=>call.params.digest),p.signs.length],[null,[DIGEST],1]);
    assert.equal(p.form().includes('5 times more')&&p.form().includes('data-id="'+next+'">Switch off<'),why==='replaced');
  }
});
test('a refusal is said in its window, a lost answer is looked for at the rental, and nothing is left',async t=>{
  const p=await page(t);
  await p.click('renew',{id:LEASE});await p.tick_('auto-renew','renew',true);
  p.said.refuse=new Error('The rental or the pool has changed meanwhile.');
  await p.submit('auto-renew',{renew:'on',renew_times:'3'});await p.click('confirm-action');p.signs[0].resolve(SIGNATURE);await settle();
  assert.ok(p.html.includes('has changed meanwhile')&&!p.html.includes('data-action="confirm-action"'));
  await p.click('close-dialog');
  assert.deepEqual([p.dialog(),p.rows(),p.count('place_auto_renewal')],[null,[],1]);
  // Closed while the wallet is asked: what it signs then is sent nowhere.
  p.said.refuse=null;
  await p.submit('auto-renew',{renew:'on',renew_times:'3'});await p.click('confirm-action');await p.click('close-dialog');
  p.signs[1].resolve(SIGNATURE);await settle();
  assert.equal(p.count('place_auto_renewal'),1);
});
