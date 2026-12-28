import test from 'node:test';
import assert from 'node:assert/strict';
import {cancelNotice,createOrderWindow} from '../public/own-orders.mjs';
import {orderWindowView,initOperations} from '../public/operations.mjs';
import {RpcClient} from '../public/api.mjs';
import {toastView} from '../public/views.mjs';

const DONE='The rest of the order is cancelled. Related obligations are still accounted for.';

test('a cancellation is told by what the order came to',()=>{
  assert.deepEqual(cancelNotice({status:'cancelled'}),{text:DONE,type:'success',order:null});
  const replaced=cancelNotice({status:'cancelled',replaced_by:'web-order-2'});
  assert.equal(replaced.order,'web-order-2');
  assert.match(replaced.text,/already been replaced.*did not affect the new order/);
  assert.match(cancelNotice({status:'filled'}).text,/already filled/);
  for (const status of ['expired','aborted']) assert.match(cancelNotice({status}).text,/already closed/);
  const waiting=cancelNotice({status:'reconciliation',cancel_requested:true});
  assert.match(waiting.text,/still being delivered/);
  for (const answer of [{status:'filled'},{status:'expired'},{status:'reconciliation',cancel_requested:true},{status:'active'},{}])
    assert.ok(!/is cancelled/.test(cancelNotice(answer).text),JSON.stringify(answer));
});
test('a mark of a cancel asked that outlived the order changes nothing of what is said',()=>{
  for (const status of ['filled','cancelled','expired','aborted'])
    assert.deepEqual(cancelNotice({status,cancel_requested:true}),cancelNotice({status}),status);
  assert.deepEqual(cancelNotice({status:'cancelled',cancel_requested:true,replaced_by:'b'}),cancelNotice({status:'cancelled',replaced_by:'b'}));
  assert.deepEqual(cancelNotice({status:'filled',replaced_by:'b'}),cancelNotice({status:'cancelled',replaced_by:'b'}));
});
test('only an order name is taken for the one in its place',()=>{
  for (const replaced_by of [null,'',7,{}]) assert.equal(cancelNotice({status:'cancelled',replaced_by}).order,null);
});
test('the notice leads to the new order and escapes its name',()=>{
  assert.equal(toastView(null),'');
  assert.ok(!toastView({text:'x',type:'success'}).includes('order-open'));
  const html=toastView({text:'x',type:'warning',floating:true,order:'a"<b'});
  assert.match(html,/data-action="order-open" data-id="a&quot;&lt;b"/);
  assert.ok(!/cancel-order|confirm-action/.test(html));
});

// The button pressed, as the page does it: the id is taken from the notice drawn, the window is the
// page's own and the client its own; only the server is ours.
const OWNER='41'+'11'.repeat(20),OTHER='41'+'22'.repeat(20);
function page(answer) {
  const state={owner:OWNER,portfolio:null,config:{}},sent=[];initOperations(state);
  let epoch=0;
  const api=new RpcClient({fetchImpl:async(url,init)=>{
    const body=JSON.parse(init.body);sent.push(body);
    return answer(body);
  }});
  api.config={csrf_token:'c',network_id:'n',pool:'p'};
  const window=createOrderWindow({state,api,getEpoch:()=>epoch,render:()=>{}});
  const notice=cancelNotice({status:'cancelled',replaced_by:'web-order-b'});
  state.toast={text:notice.text,type:notice.type,order:notice.order};
  const press=()=>{
    const found=/data-action="order-open" data-id="([^"]+)"/.exec(state.toast?toastView(state.toast):orderWindowView(state));
    return window.open(found[1]);
  };
  return {state,sent,window,press,html:()=>orderWindowView(state),switchTo:owner=>{epoch++;state.owner=owner;}};
}
const reply=(status,body)=>({ok:status<300,status,json:async()=>body});
const history=(id,more={})=>({owner:OWNER,order_id:id,status:'active',terminal:false,reconciliation_required:false,events:[
  {id:'book:1',at_ms:'1700000000000',stage:'admission',status:'active',message:'Order accepted <b>',error:null,txid:null,block_number:null,solid:false}],...more});
const onlyReads=sent=>sent.every(r=>r.method==='get_order_history'&&!Object.hasOwn(r,'authorization'));

test('the button opens the very order by its id, whatever the tables show, and sends nothing else',async()=>{
  const shown=[[],[{id:'row',type:'rent',summary:{order_id:'web-order-b'}}]];
  for (const rows of shown) {
    const p=page(body=>reply(200,{ok:true,result:history(body.params.id)}));
    p.state.ops.lists.set('orders',{data:{rows,total:rows.length}});
    p.state.editOrder='web-order-b';
    await p.press();
    assert.deepEqual(p.sent.map(r=>[r.method,r.params]),[['get_order_history',{id:'web-order-b'}]]);
    assert.ok(onlyReads(p.sent));
    const html=p.html();
    assert.match(html,/web-order-b/);assert.match(html,/<strong>Open<\/strong>/);assert.match(html,/Order accepted &lt;b&gt;/);
    assert.ok(!/confirm-action|cancel-order|edit-order/.test(html));
    assert.equal(p.state.toast,null);assert.equal(p.state.editOrder,'web-order-b');
    p.window.close();assert.equal(p.html(),'');
  }
});
test('an order replaced in its turn is shown as it ended, the next is not followed',async()=>{
  const p=page(body=>reply(200,{ok:true,result:history(body.params.id,{status:'cancelled',events:[
    {id:'book:2',at_ms:null,stage:'closure',status:'cancelled',message:'The order was changed: an order with the new terms took its place.',error:null,txid:null,block_number:null}]})}));
  await p.press();
  assert.equal(p.sent.length,1);assert.match(p.html(),/<strong>Cancelled<\/strong>/);assert.match(p.html(),/took its place/);
});
test('an order that is not there and one that could not be read are told apart',async()=>{
  const none=page(()=>reply(200,{ok:false,error:'order not found',kind:'rejected'}));
  await none.press();
  assert.match(none.html(),/no such order/);assert.ok(!none.html().includes('Try again'));
  const failed=console.error;console.error=()=>{};
  try {
    for (const bad of [()=>{throw new Error('down');},()=>reply(200,{ok:true,result:history('another')}),()=>reply(200,{ok:true,result:history('web-order-b',{owner:OTHER})})]) {
      let answer=bad;
      const p=page(body=>answer(body));
      await p.press();
      assert.match(p.html(),/could not be read/);assert.ok(!p.html().includes('no such order'));
      answer=body=>reply(200,{ok:true,result:history(body.params.id)});
      await p.press();
      assert.match(p.html(),/<strong>Open<\/strong>/);assert.ok(onlyReads(p.sent));
    }
  } finally {console.error=failed;}
});
test('an answer after the owner changed, or the window closed, shows nothing',async()=>{
  for (const leave of [p=>p.switchTo(OTHER),p=>p.switchTo(OWNER),p=>p.window.close()]) {
    for (const end of [body=>reply(200,{ok:true,result:history(body.params.id)}),()=>reply(200,{ok:false,error:'order not found',kind:'rejected'})]) {
      let go;const wait=new Promise(resolve=>{go=resolve;});
      const p=page(async body=>{await wait;return end(body);});
      const pressed=p.press();
      assert.match(p.html(),/Reading the order/);
      leave(p);const before=p.state.orderWindow;
      go();await pressed;
      assert.equal(p.state.orderWindow,before);assert.ok(!/Order accepted|no such order/.test(p.html()));
      assert.ok(onlyReads(p.sent));
    }
  }
});
