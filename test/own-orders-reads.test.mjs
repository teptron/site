// Reads of an own order by its name: each belongs to the change or the cancellation it was begun
// for, a failure in a block not final stays asked for, and every name is asked within a few asks.
import {ownOrder as orderOf,wallet as walletOf} from './whole-fixture.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import {IntentLedger} from '../public/api.mjs';
import {createOrderReads} from '../public/own-orders.mjs';
const owner='41'+'11'.repeat(20);
function memory() { const items=new Map();return {getItem:k=>items.get(k)??null,setItem:(k,v)=>items.set(k,String(v))}; }
const portfolio=(more={})=>({owner,orders:[],operations:[],named_orders:[],named_operations:[],orders_next:null,wallet:walletOf(),
  account:{balance:'0',related_deposit:null,deposits:{},deposit_energy:null},...more});
const order=(id,patch={})=>orderOf(id,{status:'active',remaining_budget_sun:'5',remaining_fee_sun:'1',fills_used:0,max_fills:2,min_part_energy:'10',paid_sun:'0',...patch});
const save=(ledger,id,more)=>ledger.save({id,owner,kind:'wallet',operationId:'op-'+id,createdAt:Number(id.replace(/\D/g,''))||0,...more});

/// The page as the handlers see it, with each portfolio asked held until the test answers it.
function page() {
  const asked=[],toasts=[],filled=[];
  const state={owner,editOrder:null,editLoading:false,portfolio:portfolio(),forms:{}};
  const api={rpc:(method,params)=>new Promise((resolve,reject)=>asked.push({params,resolve,reject}))};
  let epoch=0;
  const reads=createOrderReads({state,api,ledger:new IntentLedger(memory(),'k'),getEpoch:()=>epoch,render:()=>{},
    toast:(text,kind)=>toasts.push([kind,text]),friendly:error=>String(error.message),fillEdit:o=>filled.push(o.id)});
  const tick=()=>new Promise(done=>setImmediate(done));
  return {state,asked,toasts,filled,reads,tick,newEpoch:()=>epoch++};
}

test('a cancellation read meanwhile leaves the change being read alone, and a late error closes no later change',async()=>{
  // Edit A, then before its answer Cancel B, an order beyond the page, which is not found.
  let p=page();
  const editing=p.reads.openEdit('A');
  assert.deepEqual([p.state.editOrder,p.state.editLoading],['A',true]);
  const cancelling=p.reads.cancelTarget('B');await p.tick();
  assert.equal(p.asked.length,2);
  assert.deepEqual(p.asked[1].params.named.orders.slice(0,2),['B','A'],'the order being changed stays asked for');
  p.asked[1].resolve(portfolio());
  assert.equal(await cancelling,null);
  assert.deepEqual(p.toasts.map(t=>t[0]),['warning']);
  p.asked[0].resolve(portfolio({named_orders:[order('A')]}));await editing;
  assert.deepEqual([p.state.editOrder,p.state.editLoading,p.filled],['A',false,['A']],'the change of A is filled, not left reading');
  // Open A, close it, open A again: the first read's error says nothing and closes nothing.
  p=page();
  const first=p.reads.openEdit('A');p.reads.closeEdit();
  const second=p.reads.openEdit('A');await p.tick();
  p.asked[0].reject(new Error('lost'));await first;
  assert.deepEqual([p.state.editOrder,p.state.editLoading,p.toasts],['A',true,[]]);
  p.asked[1].resolve(portfolio({named_orders:[order('A')]}));await second;
  assert.deepEqual([p.state.editOrder,p.state.editLoading,p.filled],['A',false,['A']]);
  // The current read's error closes its change and says so; a new sign-in drops an old answer whole.
  p=page();
  const failing=p.reads.openEdit('A');await p.tick();
  p.asked[0].reject(new Error('offline'));await failing;
  assert.deepEqual([p.state.editOrder,p.state.editLoading,p.toasts],[null,false,[['danger','offline']]]);
  const old=p.reads.openEdit('A');await p.tick();p.newEpoch();
  const before=p.state.portfolio;
  p.asked[1].resolve(portfolio({named_orders:[order('A')]}));await old;
  assert.deepEqual([p.state.portfolio===before,p.filled],[true,[]]);
  // An order that closed before the answer: its change closes and says why.
  p=page();
  const closed=p.reads.openEdit('A');await p.tick();
  p.asked[0].resolve(portfolio({named_orders:[order('A',{status:'filled'})]}));await closed;
  assert.deepEqual([p.state.editOrder,p.toasts.map(t=>t[0])],[null,['warning']]);
});

test('a failure in a block not final is asked for again, across a reload, until the operator says it is final',()=>{
  const storage=memory();let ledger=new IntentLedger(storage,'k');
  save(ledger,'a1',{stage:'observed',status:'submitted'});
  save(ledger,'a2',{stage:'observed',status:'submitted'});
  const answer=(id,status,solid)=>portfolio({named_operations:[{id:'op-'+id,status,solid,txid:'t'+id}]});
  const asked=()=>ledger.pendingNames(owner).operations;
  ledger.reconcile(owner,answer('a1','failed',false));
  ledger=new IntentLedger(storage,'k');
  assert.deepEqual(ledger.all().find(r=>r.id==='a1').final,false);
  assert.ok(asked().includes('op-a1'),'failed in a block not final: still asked for after a reload');
  ledger.reconcile(owner,answer('a1','reorged',false));
  assert.ok(asked().includes('op-a1'));
  ledger.reconcile(owner,answer('a1','solid',true));
  assert.deepEqual([ledger.all().find(r=>r.id==='a1').status,asked().includes('op-a1')],['solid',false]);
  // Failed, then failed in a final block: final, and failed (not solid).
  ledger.reconcile(owner,answer('a2','failed',false));
  ledger.reconcile(owner,answer('a2','failed',true));
  const a2=ledger.all().find(r=>r.id==='a2');
  assert.deepEqual([a2.status,a2.final,asked().includes('op-a2')],['failed',true,false]);
  // Expired: final though no block holds it.
  save(ledger,'a3',{stage:'observed',status:'submitted'});
  ledger.reconcile(owner,answer('a3','expired',false));
  assert.ok(!asked().includes('op-a3'));
  // What went wrong here, before anything was sent, is final as it was.
  save(ledger,'a4',{stage:'observed',status:'signature_declined'});
  save(ledger,'a5',{stage:'observed',status:'rejected'});
  assert.deepEqual(asked(),[]);
});

test('whatever blocks, every name is asked within a few asks, separately for orders and operations, never more than 20',()=>{
  // 21 sent with an unknown result, none ever answered.
  let ledger=new IntentLedger(memory(),'k');
  for (let i=0;i<21;i++) save(ledger,'u'+i,{stage:'unknown',status:'unknown'});
  let seen=new Set();
  for (let ask=0;ask<2;ask++) { const names=ledger.pendingNames(owner).operations;assert.equal(names.length,20);names.forEach(n=>seen.add(n)); }
  assert.equal(seen.size,21);
  // 20 blocking and 5 observed, answers empty: the observed are asked at once, the blocking within two asks.
  ledger=new IntentLedger(memory(),'k');
  for (let i=0;i<20;i++) save(ledger,'b'+i,{stage:'submitting',status:'unknown'});
  for (let i=0;i<5;i++) save(ledger,'o'+(100+i),{stage:'observed',status:'submitted'});
  const first=ledger.pendingNames(owner).operations;
  assert.equal(first.length,20);
  assert.ok(['o100','o101','o102','o103','o104'].every(id=>first.includes('op-'+id)));
  seen=new Set(first);
  ledger.reconcile(owner,portfolio());
  for (const n of ledger.pendingNames(owner).operations) seen.add(n);
  assert.equal(seen.size,25);
  // Orders go in turns of their own, beside the order being changed.
  for (let i=0;i<30;i++) ledger.save({id:'r'+i,owner,kind:'order',stage:'observed',status:'open',orderId:'ord-'+i,createdAt:200+i});
  seen=new Set();
  for (let ask=0;ask<2;ask++) {
    const names=ledger.pendingNames(owner,{orders:['ord-edit']});
    assert.equal(names.orders[0],'ord-edit');assert.equal(names.orders.length,20);assert.equal(names.operations.length,20);
    names.orders.forEach(n=>seen.add(n));
  }
  assert.equal(seen.size,31);
});
