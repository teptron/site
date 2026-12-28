// The page run whole (page-fixture.mjs): what is prepared, reviewed, signed
// and handed in, and what is not when the visitor leaves meanwhile.
import test from 'node:test';
import assert from 'node:assert/strict';
import {openPage,openOrder,dashboard,settle} from './page-fixture.mjs';
import {TERMS_CHANGED,ESTIMATE_CHANGED,NO_ESTIMATE} from '../public/review.mjs';

const SIGNATURE='0x'+'11'.repeat(65),ORDER={energy:'1000000',duration:'3',price:'60',max_fills:'2',receiver:'',order_validity_hours:''};
const dearer=()=>dashboard({fill_cost:{...dashboard().fill_cost,first_fee_limit_sun:'40000000'}});
const nav=numerator_sun=>{ const d=dashboard();d.tep.nav={...d.tep.nav,numerator_sun};return d; };
async function page(t,options) { const p=await openPage(options);t.after(()=>p.close());return p; }
const signed=p=>p.signs.length,handed=p=>p.count('place_order')+p.count('submit_wallet');

test('an order is reckoned, reviewed, read again, signed and handed in: once each',async t=>{
  const p=await page(t);
  const before=p.count('get_dashboard');
  await p.submit('rent',ORDER);
  assert.equal(p.dialog(),'Energy rental order');
  assert.deepEqual([p.count('get_dashboard')-before,p.count('prepare_order'),signed(p)],[1,1,0]);
  await p.click('confirm-action');
  assert.deepEqual([p.count('get_dashboard')-before,signed(p),handed(p)],[2,1,0]);
  assert.deepEqual(p.rows(),[],'nothing is kept before it is handed in');
  p.signs[0].resolve(SIGNATURE);await settle();
  assert.deepEqual([signed(p),p.count('place_order'),p.dialog()],[1,1,null]);
  assert.match(p.toast(),/The order was accepted/);
  assert.deepEqual(p.rows().map(row=>[row.kind,row.status]),[['order','active']]);
});

test('terms changed before the signature: back to the form with what was typed, and nothing signed',async t=>{
  const p=await page(t);
  await p.submit('rent',ORDER);
  p.dashboard=dearer();
  await p.click('confirm-action');
  assert.deepEqual([signed(p),handed(p),p.dialog()],[0,0,null]);
  assert.deepEqual(p.formError,{form:'rent',message:TERMS_CHANGED});
  assert.match(p.html,/name="energy"[^>]*value="1000000"/);
  // Prepared again, at the terms of now, it is signed.
  await p.submit('rent',ORDER);
  assert.equal(p.dialog(),'Energy rental order');
  await p.click('confirm-action');
  assert.equal(signed(p),1);
  assert.match(p.signs[0].what,/max_fee_limit_sun: 40000000/);
});

test('a pool that cannot be read signs nothing, and the review stays to be confirmed again',async t=>{
  const p=await page(t);
  await p.submit('rent',ORDER);
  p.dashboard=new Error('operator is not available');
  await p.click('confirm-action');
  assert.deepEqual([signed(p),handed(p),p.dialog()],[0,0,'Energy rental order']);
  p.dashboard=dashboard();
  await p.click('confirm-action');
  assert.equal(signed(p),1);
  // Nor is anything prepared without it.
  const q=await page(t);
  q.dashboard=new Error('operator is not available');
  await q.submit('rent',ORDER);
  assert.deepEqual([q.count('prepare_order'),q.dialog()],[0,null]);
});

// Every way of leaving while an answer is waited for: the section, there and back, the window closed.
const LEAVE={
  'another section':async p=>{ await p.go('#/stake'); },
  'there and back':async p=>{ await p.go('#/stake');await p.go('#/energy'); },
  'the window closed':async p=>{ await p.key('Escape'); },
};
for (const [how,leave] of Object.entries(LEAVE)) test('left while the pool is read before the signature ('+how+'): nothing is signed',async t=>{
  const p=await page(t,{hash:'#/energy'});
  await p.submit('rent',ORDER);
  p.hold.add('get_dashboard');
  await p.click('confirm-action');
  assert.equal(p.held.length,1);
  await leave(p);
  assert.equal(p.dialog(),null,'the review is closed at once');
  await p.release('get_dashboard');
  assert.deepEqual([signed(p),handed(p),p.dialog()],[0,0,null]);
  assert.deepEqual(p.rows(),[]);
  // The page is free, and a new order goes its whole way.
  await p.go('#/energy');
  await p.submit('rent',ORDER);
  await p.click('confirm-action');
  assert.equal(signed(p),1);
});

for (const held of ['get_dashboard','prepare_order']) for (const how of ['another section','there and back']) test('left while an order is prepared ('+held+', '+how+'): no window opens, and nothing is said of it',async t=>{
  const p=await page(t,{hash:'#/energy'});
  p.hold.add(held);
  await p.submit('rent',ORDER);
  await LEAVE[how](p);
  await p.release(held);
  assert.deepEqual([p.dialog(),p.toast(),p.formError,signed(p)],[null,null,null,0]);
  assert.equal(p.count('prepare_order'),held==='prepare_order'?1:0);
  await p.go('#/energy');await p.submit('rent',ORDER);
  assert.equal(p.dialog(),'Energy rental order');
});

for (const held of ['get_dashboard','prepare_wallet']) test('left while a mint is prepared ('+held+'): no window opens in the other section',async t=>{
  const p=await page(t,{hash:'#/stake'});
  p.hold.add(held);
  await p.submit('mint',{amount:'100'});
  await p.go('#/energy');
  await p.release(held);
  assert.deepEqual([p.dialog(),p.toast(),p.count('prepare_wallet')],[null,null,held==='prepare_wallet'?1:0]);
  // Another form opened in the same section is another visit too.
  await p.go('#/stake');p.hold.add(held);
  await p.submit('mint',{amount:'100'});
  await p.click('account-form',{name:'unmint'});
  await p.release(held);
  assert.equal(p.dialog(),null);
});

test('left while a withdrawal is prepared: no window opens; not left, it opens and is signed',async t=>{
  const p=await page(t,{hash:'#/account'});
  p.hold.add('prepare_deposit_withdrawal');
  await p.submit('withdraw',{amount:'10'});
  assert.equal(p.count('prepare_deposit_withdrawal'),1);
  await p.go('#/energy');await p.release('prepare_deposit_withdrawal');
  assert.deepEqual([p.dialog(),p.toast(),p.rows()],[null,null,[]]);
  await p.go('#/account');await p.submit('withdraw',{amount:'10'});
  assert.equal(p.dialog(),'TRX withdrawal from the payment deposit');
  await p.click('confirm-action');
  assert.equal(signed(p),1);
});

for (const held of ['prepare_web_action',null]) test('an action signed by a proof'+(held?', left while its text is on the way: not signed':': signed and handed in once'),async t=>{
  const p=await page(t,{hash:'#/energy'});
  p.orders=[openOrder('web-order-1')];
  await p.click('cancel-order',{id:'web-order-1'});
  assert.match(p.dialog(),/^Cancel the rest of order/);
  if (held) p.hold.add(held);
  const read=p.count('get_dashboard');
  await p.click('confirm-action');
  assert.deepEqual([p.count('prepare_web_action'),p.count('get_dashboard')],[1,read],'a cancellation waits for no pool');
  if (held) {
    await p.go('#/stake');await p.release(held);
    assert.deepEqual([signed(p),p.count('cancel_order'),p.dialog(),p.toast(),p.rows()],[0,0,null,null,[]]);
    return;
  }
  p.signs[0].resolve(SIGNATURE);await settle();
  assert.deepEqual([signed(p),p.count('cancel_order'),p.dialog()],[1,1,null]);
  assert.match(p.toast(),/The rest of the order is cancelled/);
});

test('left while the wallet waits for the signature: given up, and one given later is not sent',async t=>{
  const p=await page(t);
  await p.submit('rent',ORDER);await p.click('confirm-action');
  assert.equal(signed(p),1);
  await p.go('#/stake');
  p.signs[0].resolve(SIGNATURE);await settle();
  assert.deepEqual([handed(p),p.dialog(),p.rows()],[0,null,[]]);
});

test('what was handed in is followed to its end wherever the visitor went',async t=>{
  const p=await page(t);
  await p.submit('rent',ORDER);await p.click('confirm-action');
  p.hold.add('place_order');
  p.signs[0].resolve(SIGNATURE);await settle();
  assert.deepEqual(p.rows().map(row=>row.stage),['submitting']);
  await p.go('#/stake');await p.key('Escape');
  assert.deepEqual(p.rows().map(row=>row.stage),['submitting'],'leaving forgets nothing that left the page');
  await p.release('place_order');
  assert.deepEqual([p.count('place_order'),p.rows().map(row=>[row.stage,row.status])],[1,[['observed','active']]]);
  assert.match(p.toast(),/The order was accepted/);
});

test('a mint whose estimate moved is shown anew and signed only when confirmed again; with none it is not signed at all',async t=>{
  const p=await page(t,{hash:'#/stake'});
  await p.submit('mint',{amount:'100'});
  assert.match(p.html,/≈ 50 TEP/);
  p.dashboard=nav('2200000');
  await p.click('confirm-action');
  assert.equal(signed(p),0);
  assert.ok(p.html.includes(ESTIMATE_CHANGED)&&/≈ 45\.45/.test(p.html));
  // An estimate of nothing: however often it is confirmed.
  p.dashboard=nav('9'.repeat(40));
  for (let n=0;n<3;n++) { await p.click('confirm-action');assert.deepEqual([signed(p),p.html.includes(NO_ESTIMATE)],[0,true]); }
  p.dashboard=nav('2200000');
  await p.click('confirm-action');
  assert.equal(signed(p),0,'the estimate is back: shown first');
  await p.click('confirm-action');
  assert.equal(signed(p),1);
});

test('a pool that lost its rate while a mint was prepared: the pool is read before the signature all the same, and nothing is signed for an estimate not known',async t=>{
  const p=await page(t,{hash:'#/stake'});
  p.hold.add('prepare_wallet');
  await p.submit('mint',{amount:'100'});
  p.dashboard=nav('0');
  await p.click('refresh');await p.release('prepare_wallet');
  assert.equal(p.dialog(),'TEP mint');
  assert.match(p.html,/≈ 50 TEP/,'what is shown is of the pool the mint was reckoned from');
  for (let n=1;n<=2;n++) {
    const read=p.count('get_dashboard');
    await p.click('confirm-action');
    assert.deepEqual([p.count('get_dashboard')-read,signed(p),handed(p),p.dialog(),p.html.includes(NO_ESTIMATE)],[1,0,0,'TEP mint',true]);
  }
  assert.doesNotMatch(p.html,/≈ 50 TEP/);
  // The rate is back: said first, signed when confirmed again.
  p.dashboard=dashboard();
  await p.click('confirm-action');
  assert.deepEqual([signed(p),p.html.includes(ESTIMATE_CHANGED),/≈ 50 TEP/.test(p.html)],[0,true,true]);
  await p.click('confirm-action');
  assert.deepEqual([signed(p),handed(p)],[1,0]);
});

/// Whether the cross of the review can be pressed, as the page drew it.
const cross=p=>{ const found=/modal-close" data-action="close-dialog"( disabled)?/.exec(p.html);return found?!found[1]:null; };
test('the cross closes a review while it is checked, and is shut once it is signed',async t=>{
  const p=await page(t);
  await p.submit('rent',ORDER);
  assert.equal(cross(p),true);
  p.hold.add('get_dashboard');
  await p.click('confirm-action');
  assert.deepEqual([p.held.length,cross(p)],[1,true]);
  await p.click('close-dialog');
  assert.equal(p.dialog(),null);
  await p.release('get_dashboard');
  assert.deepEqual([signed(p),handed(p),p.dialog(),p.rows()],[0,0,null,[]]);
  // The whole way: open to the cross until the wallet has answered, and not from then on.
  await p.submit('rent',ORDER);await p.click('confirm-action');
  assert.deepEqual([signed(p),cross(p)],[1,true],'the wallet can be given up');
  p.hold.add('place_order');p.signs[0].resolve(SIGNATURE);await settle();
  assert.deepEqual([p.count('place_order'),cross(p)],[1,false]);
  await p.click('close-dialog');
  assert.deepEqual([p.dialog(),p.rows().map(row=>row.stage)],['Energy rental order',['submitting']]);
  await p.release('place_order');
  assert.deepEqual([p.dialog(),p.rows().map(row=>row.status)],[null,['active']]);
});

test('the cross while the text of a proof is on the way: open, and shut while the signed action is handed in',async t=>{
  const p=await page(t);
  p.orders=[openOrder('web-order-1')];
  await p.click('cancel-order',{id:'web-order-1'});
  p.hold.add('prepare_web_action');
  await p.click('confirm-action');
  assert.equal(cross(p),true);
  await p.click('close-dialog');await p.release('prepare_web_action');
  assert.deepEqual([signed(p),p.count('cancel_order'),p.dialog()],[0,0,null]);
  await p.click('cancel-order',{id:'web-order-1'});await p.click('confirm-action');
  p.hold.add('cancel_order');p.signs[0].resolve(SIGNATURE);await settle();
  assert.deepEqual([p.count('cancel_order'),cross(p)],[1,false]);
  await p.release('cancel_order');
  assert.equal(p.dialog(),null);
});
