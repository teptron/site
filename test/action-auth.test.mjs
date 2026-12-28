import test from 'node:test';
import assert from 'node:assert/strict';
import {IntentLedger,RpcClient,ApiError} from '../public/api.mjs';
import {canonicalSortedJson,webActionSigningMessage,validateWebActionChallenge} from '../public/signing.mjs';
import {createWebActionAuthorizer} from '../public/action-auth.mjs';
const owner='41'+'11'.repeat(20),pool='41'+'22'.repeat(20),network='ab'.repeat(32),origin='http://localhost:19200',now=1795000000000;
const params={id:'web-order-12345678-90ab-4cde-8123-0123456789ab'},id='web-cancel-original';
const scope={owner,pool,network_id:network,origin,method:'cancel_order',request_id:id,params};
function challenge(overrides={}) {
  const result={...scope,signing_mode:'utf8',digest_hex:'cd'.repeat(32),
    authorization:{owner,origin,nonce:'action/'+'ef'.repeat(32),issued_at_ms:now,expires_at_ms:now+180000,signature:'',signature_scheme:'tip191_utf8_v1'},...overrides};
  result.message=webActionSigningMessage(result);return result;
}
function fixture() {
  const data=new Map(),ledger=new IntentLedger({getItem:key=>data.get(key),setItem:(key,value)=>data.set(key,value)});
  ledger.setScope({network_id:network,pool});ledger.save({id,owner,kind:'cancel_order',stage:'prepared',status:'prepared_only'});
  const state={owner,config:{network_id:network,pool},busy:null};let epoch=0,time=now,signatures=0;
  const calls=[],wallet={matches:value=>value===owner,verifyNetwork:async value=>assert.equal(value,network),signMessage:async message=>{
    signatures++;assert.equal(message,challenge().message);return 'ab'.repeat(65);
  }};
  const api={rpc:async(method,body)=>{calls.push({method,body});assert.equal(method,'prepare_web_action');return challenge();}};
  const authorize=createWebActionAuthorizer({state,api,wallet,ledger,getEpoch:()=>epoch,render:()=>{},origin,now:()=>time});
  return {state,ledger,wallet,api,calls,authorize,setEpoch:value=>epoch=value,setTime:value=>time=value,signatures:()=>signatures};
}
test('concrete action text contains exact method, full ID, money and canonical ordered parameters',()=>{
  const c=challenge();assert.equal(validateWebActionChallenge(c,scope,now),c.message);
  assert.match(c.message,/Method: cancel_order/);assert.ok(c.message.includes(params.id));
  assert.match(c.message,/Origin: http:\/\/localhost:19200/);assert.match(c.message,/Nonce: action\//);
  assert.equal(canonicalSortedJson({z:'9007199254740993',a:[{count:'2',sr:'first'},{sr:'second',count:'1'}]}),
    '{"a":[{"count":"2","sr":"first"},{"count":"1","sr":"second"}],"z":"9007199254740993"}');
  assert.throws(()=>canonicalSortedJson({count:9007199254740993}));assert.throws(()=>canonicalSortedJson({missing:undefined}));
});
test('wrong owner, origin, scope, method, request, body, nonce, TTL or changed text fails before signing',()=>{
  for(const mutate of [
    c=>c.authorization.owner=pool,c=>c.authorization.origin='https://other.example',c=>c.network_id='00'.repeat(32),
    c=>c.pool=owner,c=>c.method='request_test_trx',c=>c.request_id='another-id',c=>c.params={id:'another-order'},
    c=>c.authorization.nonce='weak-nonce',c=>c.authorization.expires_at_ms=now,
    c=>c.authorization.expires_at_ms=now+180001,c=>c.authorization.issued_at_ms=now+5001,
    c=>c.authorization.signature='already-signed',c=>c.signing_mode='hash',c=>c.message+=' hidden change'
  ]){
    const c=challenge();mutate(c);assert.throws(()=>validateWebActionChallenge(c,scope,now));
  }
});
test('one concrete prompt persists exact proof and original request before submission',async()=>{
  const f=fixture(),authorization=await f.authorize({method:'cancel_order',params,id});
  assert.equal(f.signatures(),1);assert.deepEqual(f.calls,[{method:'prepare_web_action',body:{method:'cancel_order',request_id:id,params}}]);
  assert.equal(authorization.signature,'ab'.repeat(65));
  assert.deepEqual(f.ledger.all()[0].actionRequest,{method:'cancel_order',id,params,authorization});
  assert.equal(f.ledger.all()[0].stage,'prepared','signing alone is not request submission');
});
test('declined action proof never mutates remotely or marks submission unknown',async()=>{
  const f=fixture();f.wallet.signMessage=async()=>{throw Error('declined');};
  await assert.rejects(f.authorize({method:'cancel_order',params,id}),/declined/);
  assert.equal(f.calls.length,1);assert.equal(f.ledger.all()[0].stage,'prepared');assert.equal(f.ledger.all()[0].actionRequest,undefined);
});
for(const change of ['owner','epoch','network','wallet','expired']){
  test('changed '+change+' while wallet prompt is open cannot dispatch or save proof',async()=>{
    const f=fixture();f.wallet.signMessage=async()=>{
      if(change==='owner')f.state.owner=pool;if(change==='epoch')f.setEpoch(1);
      if(change==='network')f.state.config.network_id='00'.repeat(32);
      if(change==='wallet')f.wallet.matches=()=>false;if(change==='expired')f.setTime(now+180001);
      return 'ab'.repeat(65);
    };
    await assert.rejects(f.authorize({method:'cancel_order',params,id}));
    assert.equal(f.calls.length,1);assert.equal(f.ledger.all()[0].actionRequest,undefined);
  });
}
test('RPC transports action proof at top level without changing concrete params or credentials',async()=>{
  let posted;
  const client=new RpcClient({fetchImpl:async(_url,options)=>{posted=options;return {ok:true,status:200,json:async()=>({result:{status:'cancelled'}})};}});
  client.config={csrf_token:'synthetic-csrf',pool,network_id:network};
  const authorization={...challenge().authorization,signature:'ab'.repeat(65)};
  await client.rpc('cancel_order',params,{id,mutation:true,authorization});
  assert.deepEqual(JSON.parse(posted.body),{id,method:'cancel_order',params,authorization});
  assert.equal(posted.credentials,'same-origin');assert.equal(posted.headers['X-CSRF-Token'],'synthetic-csrf');
});
test('unknown mutation retains original signed identity; passive reconciliation never signs again',async()=>{
  const f=fixture(),authorization=await f.authorize({method:'cancel_order',params,id});
  f.ledger.update(id,{stage:'unknown',status:'submission_unknown'});
  let reads=0;
  const client={rpc:async(method)=>{reads++;assert.equal(method,'get_order_history');throw new ApiError('offline');}};
  await assert.rejects(client.rpc('get_order_history',{id:params.id}));
  assert.equal(reads,1);assert.equal(f.signatures(),1);
  assert.deepEqual(f.ledger.unresolved(owner)[0].actionRequest.authorization,authorization);
  assert.equal(f.ledger.unresolved(owner)[0].actionRequest.id,id);
});
