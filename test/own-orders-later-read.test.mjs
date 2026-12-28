// Only the last chosen cancellation opens; of two reads of an order the one begun later stands,
// whatever came first; a refusal by the node is followed further.
import {ownOrder as orderOf,wallet as walletOf} from './whole-fixture.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import {IntentLedger,operationOutcome} from '../public/api.mjs';
import {createOrderReads,acceptPortfolio,readStarted,ownOrder} from '../public/own-orders.mjs';
const owner='41'+'11'.repeat(20);
function memory() { const items=new Map();return {getItem:k=>items.get(k)??null,setItem:(k,v)=>items.set(k,String(v))}; }
const portfolio=(more={})=>({owner,orders:[],operations:[],named_orders:[],named_operations:[],orders_next:null,wallet:walletOf(),
  account:{balance:'0',related_deposit:null,deposits:{},deposit_energy:null},...more});
const order=(id,patch={})=>orderOf(id,{status:'active',remaining_budget_sun:'5',remaining_fee_sun:'1',fills_used:0,max_fills:2,min_part_energy:'10',paid_sun:'0',...patch});
function page(start=portfolio()) {
  const asked=[],toasts=[],filled=[];
  const state={owner,editOrder:null,editLoading:false,portfolio:start,forms:{}};
  const api={rpc:(method,params)=>new Promise((resolve,reject)=>asked.push({params,resolve,reject}))};
  const ledger=new IntentLedger(memory(),'k');
  const reads=createOrderReads({state,api,ledger,getEpoch:()=>0,render:()=>{},
    toast:(text,kind)=>toasts.push([kind,text]),friendly:error=>String(error.message),fillEdit:o=>filled.push(o.id)});
  return {state,asked,toasts,filled,reads,ledger,tick:()=>new Promise(done=>setImmediate(done))};
}

test('Cancel A read by name, then Cancel B the page has: only B opens, whatever A ends in',async()=>{
  for (const ending of ['answer','error']) {
    const p=page(portfolio({orders:[order('B')]}));
    const a=p.reads.cancelTarget('A');
    const b=await p.reads.cancelTarget('B');
    assert.equal(b.id,'B');
    if (ending==='answer') p.asked[0].resolve(portfolio({orders:[order('B')],named_orders:[order('A')]}));
    else p.asked[0].reject(new Error('lost'));
    assert.equal(await a,null,ending);
    assert.deepEqual(p.toasts,[],ending);
  }
});

test('an earlier answer does not make active again an order a later one said is filled, in either order and on a refresh',async()=>{
  // Edit A, then Cancel B, whose read names A too and finds it filled; then Edit's answer, older, says active.
  let p=page();
  const editing=p.reads.openEdit('A');
  const cancelling=p.reads.cancelTarget('B');await p.tick();
  assert.ok(p.asked[1].params.named.orders.includes('A'));
  p.asked[1].resolve(portfolio({named_orders:[order('A',{status:'filled'}),order('B')]}));
  assert.equal((await cancelling).id,'B');
  p.asked[0].resolve(portfolio({named_orders:[order('A')]}));await editing;
  assert.equal(ownOrder(p.state,'A').status,'filled');
  assert.deepEqual([p.filled,p.state.editOrder,p.toasts.map(t=>t[0])],[[],null,['warning']]);
  // The other order of ending: Edit's answer first fills the change, the later read then says filled.
  p=page();
  const second=p.reads.openEdit('A');
  const other=p.reads.cancelTarget('B');await p.tick();
  p.asked[0].resolve(portfolio({named_orders:[order('A')]}));await second;
  assert.deepEqual(p.filled,['A']);
  p.asked[1].resolve(portfolio({named_orders:[order('A',{status:'filled'}),order('B')]}));await other;
  assert.equal(ownOrder(p.state,'A').status,'filled');
  // A refresh begun before ends after: the order stays as the later read told it, also if the later one is gone from the page.
  p=page();
  const older=readStarted(p.state),newer=readStarted(p.state);
  acceptPortfolio(p.state,p.ledger,owner,portfolio({named_orders:[order('A',{status:'filled'})]}),{orders:['A'],operations:[]},newer);
  acceptPortfolio(p.state,p.ledger,owner,portfolio(),{orders:[],operations:[]},readStarted(p.state));
  acceptPortfolio(p.state,p.ledger,owner,portfolio({orders:[order('A')]}),{orders:[],operations:[]},older);
  assert.equal(ownOrder(p.state,'A').status,'filled');
  // A later read's own word stands over an earlier one's.
  acceptPortfolio(p.state,p.ledger,owner,portfolio({named_orders:[order('A',{status:'cancelled'})]}),{orders:['A'],operations:[]},readStarted(p.state));
  assert.equal(ownOrder(p.state,'A').status,'cancelled');
});

test('a refusal by the node is followed further, as a failure not final is; the answer to the sending goes by the same rule',()=>{
  assert.deepEqual(operationOutcome({status:'rejected',solid:false}),{status:'rejected',final:false});
  assert.deepEqual(operationOutcome({status:'failed',solid:false}),{status:'failed',final:false});
  assert.deepEqual(operationOutcome({status:'failed',solid:true}),{status:'failed',final:true});
  assert.deepEqual(operationOutcome({status:'included',solid:true}),{status:'solid',final:true});
  assert.deepEqual(operationOutcome({status:'expired',solid:false}),{status:'expired',final:true});
  const storage=memory();let ledger=new IntentLedger(storage,'k');
  const answer=(id,status,solid)=>portfolio({named_operations:[{id,status,solid,txid:'t'}]});
  for (const [id,last,want] of [['x1','expired','expired'],['x2','solid','solid']]) {
    // The sending's answer is written as app.mjs writes it.
    ledger.save({id,owner,kind:'wallet',operationId:id,stage:'observed',...operationOutcome({status:'rejected',solid:false}),createdAt:1});
    ledger.reconcile(owner,answer(id,'rejected',false));
    ledger=new IntentLedger(storage,'k');
    assert.ok(ledger.pendingNames(owner).operations.includes(id),id+' still asked for after a reload');
    ledger.reconcile(owner,answer(id,last,last==='solid'));
    const row=ledger.all().find(r=>r.id===id);
    assert.deepEqual([row.status,row.final,ledger.pendingNames(owner).operations.includes(id)],[want,true,false]);
  }
  // Refused here before anything was sent: final as it was.
  ledger.save({id:'x3',owner,kind:'wallet',operationId:'x3',stage:'observed',status:'rejected',createdAt:2});
  assert.ok(!ledger.pendingNames(owner).operations.includes('x3'));
});

test('an answer asked before the one shown moves nothing back but tells of an order not known yet',()=>{
  const p=page(null),none={orders:[],operations:[]},held=balance=>({account:{balance,deposits:{},deposit_energy:null}});
  const older=readStarted(p.state),newer=readStarted(p.state);
  acceptPortfolio(p.state,p.ledger,owner,portfolio({...held('7'),orders:[order('A')]}),none,newer);
  acceptPortfolio(p.state,p.ledger,owner,portfolio({...held('5'),orders:[order('A'),order('C')],named_orders:[order('B')]}),none,older);
  assert.equal(p.state.portfolio.account.balance,'7');
  assert.deepEqual(p.state.portfolio.orders.map(o=>o.id),['A']);
  assert.deepEqual(['B','C'].map(id=>ownOrder(p.state,id)?.id),['B','C']);
  // One asked later is taken whole; a page gone over to another owner begins anew.
  acceptPortfolio(p.state,p.ledger,owner,portfolio(held('9')),none,readStarted(p.state));
  assert.equal(p.state.portfolio.account.balance,'9');
  p.state.portfolio=null;
  acceptPortfolio(p.state,p.ledger,owner,portfolio(held('3')),none,older);
  assert.equal(p.state.portfolio.account.balance,'3');
});
