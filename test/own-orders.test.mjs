import test from 'node:test';
import {ownOrder as orderOf,wallet as walletOf} from './whole-fixture.mjs';
import assert from 'node:assert/strict';
import {IntentLedger} from '../public/api.mjs';
import {ownOrder,portfolioNames,loadPortfolio,keepEdited,createOrderReads} from '../public/own-orders.mjs';
import {depositShortfall} from '../public/views.mjs';
const owner='41'+'11'.repeat(20);
function memory() { const items=new Map();return {getItem:k=>items.get(k)??null,setItem:(k,v)=>items.set(k,String(v))}; }
const portfolio=(more={})=>({owner,orders:[],operations:[],named_orders:[],named_operations:[],orders_next:null,wallet:walletOf(),
  account:{balance:'0',related_deposit:null,deposits:{d:{balanceSun:'0',available_sun:'1000',reserved_sun:'0',release_reserved_sun:'0',withdrawing_sun:'0',reconciliation_required:false}},deposit_energy:null},...more});
const order=(id,patch={})=>orderOf(id,{status:'active',remaining_budget_sun:'500',remaining_fee_sun:'20',fills_used:3,max_fills:7,min_part_energy:'10',paid_sun:'0',...patch});

test('what the ledger waits for is asked by name twenty at a time, the blocking first, the rest in turns',()=>{
  const storage=memory(),ledger=new IntentLedger(storage,'k');
  for (let i=0;i<21;i++) ledger.save({id:'w'+i,owner,kind:'wallet',stage:'observed',status:'submitted',operationId:'op-'+i,createdAt:i});
  // Another owner's and final ones are never asked for.
  ledger.save({id:'x',owner:'41'+'99'.repeat(20),kind:'wallet',stage:'observed',status:'submitted',operationId:'op-x',createdAt:0});
  ledger.save({id:'done',owner,kind:'wallet',stage:'observed',status:'solid',operationId:'op-done',createdAt:0});
  const first=ledger.pendingNames(owner);
  assert.deepEqual(first,{orders:[],operations:Array.from({length:20},(_,i)=>'op-'+i)});
  // The 21st is not left behind: the next ask begins with it.
  const second=ledger.pendingNames(owner);
  assert.equal(second.operations[0],'op-20');assert.equal(second.operations.length,20);
  // One sent with an unknown result goes first, whatever the turn.
  ledger.save({id:'blk',owner,kind:'wallet',stage:'unknown',status:'unknown',operationId:'op-blk',createdAt:99});
  const third=ledger.pendingNames(owner);
  assert.equal(third.operations[0],'op-blk');assert.equal(third.operations.length,20);assert.equal(new Set(third.operations).size,20);
  // After a reload (a new ledger on the same storage) it is asked for again.
  const reloaded=new IntentLedger(storage,'k');
  assert.equal(reloaded.pendingNames(owner).operations[0],'op-blk');
  // An answer that does not tell of it (lost, or not asked this time) leaves it unknown.
  reloaded.reconcile(owner,portfolio());
  assert.equal(reloaded.unresolved(owner).length,1);
  // The answer that names it settles it.
  reloaded.reconcile(owner,portfolio({named_operations:[{id:'op-blk',status:'included',solid:false,txid:'aa'}]}));
  assert.deepEqual(reloaded.unresolved(owner),[]);
  const row=reloaded.all().find(r=>r.id==='blk');
  assert.deepEqual([row.stage,row.status,row.txid],['observed','included','aa']);
  // Not final yet: still asked for, until a later answer says it is final.
  assert.ok(reloaded.pendingNames(owner).operations.includes('op-blk'));
  reloaded.reconcile(owner,portfolio({named_operations:[{id:'op-blk',status:'solid',solid:true,txid:'aa'}]}));
  assert.equal(reloaded.all().find(r=>r.id==='blk').status,'solid');
  for (let i=0;i<3;i++) assert.ok(!reloaded.pendingNames(owner).operations.includes('op-blk'));
});
test('a withdrawal from the deposit is named by its request, an order by the order its grant names, and a transaction is matched by its txid',()=>{
  const ledger=new IntentLedger(memory(),'k');
  ledger.save({id:'web-withdraw-1',owner,kind:'deposit_withdraw',stage:'submitting',status:'unknown',createdAt:1});
  ledger.save({id:'web-order-a',owner,kind:'order',stage:'observed',status:'open',orderId:'web-order-a-replaces-0123456789abcdef',createdAt:2});
  ledger.save({id:'wallet-t',owner,kind:'wallet',stage:'observed',status:'submitted',txid:'cc',createdAt:3});
  // The order being changed is asked for too, once.
  const names=ledger.pendingNames(owner,{orders:['web-order-z','web-order-z']});
  assert.deepEqual(names,{orders:['web-order-z','web-order-a-replaces-0123456789abcdef'],operations:['web-withdraw-1','wallet-t']});
  ledger.reconcile(owner,portfolio({
    named_operations:[{id:'web-withdraw-1',status:'solid',solid:true,txid:'bb'}],
    operations:[{id:'some-other-name',status:'included',txid:'cc'}],
    named_orders:[order('web-order-a-replaces-0123456789abcdef',{status:'filled'})]}));
  const by=id=>ledger.all().find(r=>r.id===id);
  assert.deepEqual([by('web-withdraw-1').status,by('web-withdraw-1').txid],['solid','bb']);
  assert.equal(by('web-order-a').status,'filled');
  assert.equal(by('wallet-t').status,'included');
  // Admin actions keep their own getters: never asked for here.
  ledger.save({id:'vote',owner,kind:'operator_vote',stage:'unknown',status:'unknown',createdAt:4});
  assert.ok(!ledger.pendingNames(owner).operations.includes('vote'));
});
test('the 51st open order is found by its name; an answer that comes too late, or does not name it, does not lose it',async()=>{
  const ledger=new IntentLedger(memory(),'k');
  const many=Array.from({length:50},(_,i)=>order('o'+i));
  const state={owner,editOrder:null,portfolio:portfolio({orders:many,orders_next:'o49'})};
  assert.equal(ownOrder(state,'o50'),null);
  const calls=[];
  const api={rpc:async(method,params)=>{calls.push([method,params]);
    return portfolio({orders:many,orders_next:'o49',named_orders:params.named.orders.includes('o50')?[order('o50')]:[]});}};
  state.editOrder='o50';
  const named=portfolioNames(state,ledger,owner);
  assert.deepEqual(named.orders,['o50']);
  assert.ok(await loadPortfolio({state,api,ledger},owner,named));
  assert.deepEqual(calls[0],['get_portfolio',{named:{orders:['o50'],operations:[]}}]);
  const found=ownOrder(state,'o50');
  assert.equal(found.fills_used,3);
  // What the change asks of the deposit counts what is still held for that order.
  assert.equal(depositShortfall(state,'edit','1600'),'80');
  assert.equal(depositShortfall(state,'rent','1600'),'600');
  // A refresh asked before the change began names it not: the page keeps it.
  const old=portfolio({orders:many});
  keepEdited(state.portfolio,old,{orders:[],operations:[]},'o50');
  assert.equal(old.named_orders[0].id,'o50');
  // An answer that asked for it and did not find it (closed and gone, or another owner's) does not bring it back.
  const asked=portfolio({orders:many});
  keepEdited(state.portfolio,asked,{orders:['o50'],operations:[]},'o50');
  assert.deepEqual(asked.named_orders,[]);
  // An answer for a page that moved on (another owner, a later ask) is dropped whole.
  const before=state.portfolio;
  assert.equal(await loadPortfolio({state,api,ledger},owner,named,()=>false),null);
  state.owner='41'+'99'.repeat(20);
  assert.equal(await loadPortfolio({state,api,ledger},owner,named),null);
  assert.equal(state.portfolio,before);
});
