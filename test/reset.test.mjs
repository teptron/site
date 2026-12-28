import test from 'node:test';
import assert from 'node:assert/strict';
import {IntentLedger,intentLedgerKey} from '../public/api.mjs';
import {loadTestFaucet} from '../public/faucet.mjs';

const owner='41'+'11'.repeat(20),txid='cc'.repeat(32),blockHash='dd'.repeat(32);
const oldConfig={network_id:'aa'.repeat(32),pool:'41'+'33'.repeat(20)};
const newConfig={network_id:'bb'.repeat(32),pool:'41'+'44'.repeat(20)};
const config=(changes={})=>({...oldConfig,...changes});
function memory(entries=[]) {
  const values=new Map(entries),writes=[];
  return {values,writes,getItem:key=>values.get(key)??null,setItem:(key,value)=>{writes.push(key);values.set(key,value);}};
}
const oldRequest=(status='solid')=>({request_id:'old-faucet-id',owner,amount_sun:'1000000',status,
  txid,block_number:10,block_hash:blockHash,solid:status==='solid'});
const record=(status='solid')=>({id:'old-faucet-id',owner,kind:'test_trx',operationId:'old-faucet-id',
  stage:status==='submission_unknown'?'unknown':'observed',status,txid,summary:'Test TRX'});
const faucetInfo=scope=>({enabled:true,test_only:true,network_id:scope.network_id,owner,wallet_balance_sun:'0',
  max_request_sun:'1000000000',treasury_available_sun:'1002000000',fee_reserve_sun:'2000000',active_request:null});
const apiFor=(scope,request=null)=>{
  const calls=[];
  return {calls,rpc:async(method,params={})=>{
    calls.push({method,params});
    if (method==='get_test_faucet') return faucetInfo(scope);
    if (method==='get_test_trx_request'&&request) return request;
    throw new Error('Unexpected RPC: '+method);
  }};
};

test('fresh scope ignores legacy completed and unknown faucet IDs without touching their history',async()=>{
  for (const status of ['solid','submission_unknown']) {
    const legacy=JSON.stringify([record(status)]),storage=memory([['teptron.pending.v1',legacy]]);
    const ledger=new IntentLedger(storage);
    assert.equal(ledger.forOwner(owner).length,1);
    ledger.setScope(newConfig);
    assert.equal(ledger.key,intentLedgerKey(newConfig));
    assert.deepEqual(ledger.forOwner(owner),[]);
    assert.deepEqual(ledger.unresolved(owner),[]);
    const api=apiFor(newConfig);
    assert.deepEqual(await loadTestFaucet(api,ledger,owner,newConfig),{info:faucetInfo(newConfig),request:null});
    assert.deepEqual(api.calls,[{method:'get_test_faucet',params:{}}]);
    assert.equal(storage.values.get('teptron.pending.v1'),legacy);
    assert.deepEqual(storage.writes,[]);
  }
});

test('both genesis and pool isolate same-owner records; selecting a scope does not migrate or delete',()=>{
  const oldBytes=JSON.stringify([record('submission_unknown')]);
  const storage=memory([[intentLedgerKey(oldConfig),oldBytes],['teptron.pending.v1','[]']]);
  const ledger=new IntentLedger(storage);
  for (const scope of [config({network_id:newConfig.network_id}),config({pool:newConfig.pool}),newConfig]) {
    ledger.setScope(scope);
    assert.deepEqual(ledger.forOwner(owner),[]);
    assert.deepEqual(ledger.unresolved(owner),[]);
  }
  assert.equal(storage.values.get(intentLedgerKey(oldConfig)),oldBytes);
  assert.equal(storage.values.get('teptron.pending.v1'),'[]');
  assert.deepEqual(storage.writes,[]);
});

test('same-scope reload preserves exact IDs, transaction identity and unresolved fence',()=>{
  const storage=memory(),first=new IntentLedger(storage);
  first.setScope(newConfig);
  const intent=first.save({...record('submission_unknown'),id:'stable-submit-id',operationId:'stable-operation-id'});
  const bytes=storage.values.get(first.key),writes=storage.writes.length;
  const reload=new IntentLedger(storage);
  reload.setScope({...newConfig});
  assert.deepEqual(reload.forOwner(owner),[intent]);
  assert.deepEqual(reload.unresolved(owner),[intent]);
  assert.equal(reload.forOwner(owner)[0].operationId,'stable-operation-id');
  assert.equal(reload.forOwner(owner)[0].txid,txid);
  assert.equal(storage.values.get(first.key),bytes);
  assert.equal(storage.writes.length,writes);
});

test('same-scope faucet restore only reconciles the existing exact request ID',async()=>{
  const storage=memory(),ledger=new IntentLedger(storage);
  // A request the operator took, whose sending it had not settled when the page last looked.
  ledger.setScope(oldConfig);ledger.save({...record('submission_unknown'),admitted:true});
  const api=apiFor(oldConfig,oldRequest('solid'));
  const {request}=await loadTestFaucet(api,ledger,owner,oldConfig);
  assert.equal(request.request_id,'old-faucet-id');
  assert.deepEqual(api.calls,[
    {method:'get_test_faucet',params:{}},
    {method:'get_test_trx_request',params:{request_id:'old-faucet-id'}}
  ]);
  assert.equal(ledger.forOwner(owner)[0].operationId,'old-faucet-id');
  assert.equal(ledger.forOwner(owner)[0].txid,txid);
  assert.deepEqual(ledger.unresolved(owner),[]);
});

test('new-network faucet status never reads an old scoped request, including completed requests',async()=>{
  for (const status of ['solid','submission_unknown']) {
    const storage=memory(),ledger=new IntentLedger(storage);
    ledger.setScope(oldConfig);ledger.save(record(status));
    const before=storage.values.get(ledger.key);
    ledger.setScope(newConfig);
    const api=apiFor(newConfig);
    await loadTestFaucet(api,ledger,owner,newConfig);
    assert.deepEqual(api.calls,[{method:'get_test_faucet',params:{}}]);
    assert.equal(storage.values.get(intentLedgerKey(oldConfig)),before);
  }
});

test('invalid config cannot select or silently switch an existing scope',()=>{
  const storage=memory(),ledger=new IntentLedger(storage);
  ledger.setScope(oldConfig);ledger.save(record('submission_unknown'));
  const key=ledger.key,bytes=storage.values.get(key),writes=storage.writes.length;
  for (const scope of [null,{},config({network_id:'not-a-genesis'}),config({network_id:'a'.repeat(63)}),
    config({pool:'TBase58IsNotThePinnedPool'}),config({pool:'00'+'11'.repeat(20)})]) {
    assert.throws(()=>intentLedgerKey(scope));
    assert.throws(()=>ledger.setScope(scope));
    assert.equal(ledger.key,key);
  }
  assert.equal(storage.values.get(key),bytes);
  assert.equal(storage.writes.length,writes);
});

test('changed server config fails the current scope check and retains old unknown identity',()=>{
  const storage=memory(),ledger=new IntentLedger(storage);
  ledger.setScope(oldConfig);ledger.save(record('submission_unknown'));
  assert.equal(ledger.assertScope({...oldConfig}),intentLedgerKey(oldConfig));
  assert.throws(()=>ledger.assertScope(newConfig),/The network or the pool changed/);
  assert.throws(()=>ledger.assertScope(config({pool:newConfig.pool})),/The network or the pool changed/);
  assert.equal(ledger.key,intentLedgerKey(oldConfig));
  assert.equal(ledger.unresolved(owner)[0].operationId,'old-faucet-id');
  assert.equal(storage.values.has(intentLedgerKey(newConfig)),false);
});
