// Nothing exists before the signed action: the page keeps no row of what was only
// prepared, reviewed or declined; a row is written when what was signed leaves for the
// operator. From then on it is taken, refused or unknown, and the page never guesses:
// a row is forgotten only where the operator is known not to have taken it.
// The hand-in runs here through the real RpcClient and the real ledger, against an
// operator played by `fetch`.
import {wallet as walletOf} from './whole-fixture.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {RpcClient,IntentLedger,handlingEnded,friendlyError,SESSION_HEADER} from '../public/api.mjs';
import {handIn,settleWalletIntents,toldNotTaken,walletIntent} from '../public/signed-actions.mjs';
import {workWithFeedback} from '../public/feedback.mjs';
import {checkPortfolio} from '../public/data.mjs';
import {acceptPortfolio,readStarted} from '../public/own-orders.mjs';

const owner='41'+'11'.repeat(20),other='41'+'22'.repeat(20),pool='41'+'33'.repeat(20),network='ab'.repeat(32);
const TX='c'.repeat(64);
function storage() {const map=new Map();return {map,getItem:k=>map.get(k)||null,setItem:(k,v)=>map.set(k,v)};}
const written=store=>[...store.map.values()].flatMap(text=>JSON.parse(text));
const prepared=(id,more={})=>({id,owner,kind:'mint',summary:'TEP mint',stage:'prepared',status:'prepared_only',createdAt:1,...more});

/// A page: the real client and ledger over one browser storage. `operator(call)` plays the
/// operator for each call: returns {result} | {refused:text,kind} | {http:status,body} | a
/// body as it is ({raw}), or throws for an answer that never comes.
const A={owner,tag:'a'.repeat(16)},B={owner:other,tag:'b'.repeat(16)};
const under=pair=>pair.owner+'.'+pair.tag;
function page(operator,store=storage()) {
  const calls=[];
  const fetchImpl=async(url,init)=>{
    if (url==='/api/config') return {ok:true,status:200,json:async()=>({csrf_token:'c',network_id:network,pool})};
    // Each call with the session it was made under, as the request's header names it.
    const body=JSON.parse(init.body),session=init.headers[SESSION_HEADER];
    if (Array.isArray(body)) {
      // Reads asked in one turn leave together; each is answered in its place. One the
      // operator could not be reached for is told so by the web server, in its place.
      const items=[];
      for (const one of body) {
        const call={...one,session};calls.push(call);
        let said;
        try { said=await operator(call); } catch { said={http:503,body:{error:'operator_unavailable'}}; }
        items.push(said.http?{id:one.id,status:said.http,...said.body}:Object.hasOwn(said,'raw')?said.raw
          :said.refused?{id:one.id,ok:false,error:said.refused,kind:said.kind||'rejected'}:{id:one.id,ok:true,result:said.result});
      }
      return {ok:true,status:200,json:async()=>items};
    }
    const call={...body,session};calls.push(call);
    const said=await operator(call);
    if (said.http) return {ok:false,status:said.http,json:async()=>said.body};
    if (Object.hasOwn(said,'raw')) return {ok:true,status:200,json:async()=>said.raw};
    if (said.refused) return {ok:true,status:200,json:async()=>({id:call.id,ok:false,error:said.refused,kind:said.kind||'rejected'})};
    return {ok:true,status:200,json:async()=>({id:call.id,ok:true,result:said.result})};
  };
  const api=new RpcClient({fetchImpl,locks:null}),ledger=new IntentLedger(store,'scope');
  api.choose(A);
  return {api,ledger,store,calls,sent:method=>calls.filter(call=>call.method===method).length};
}
const settle=(p,session=A)=>settleWalletIntents({api:p.api,ledger:p.ledger,owner,session});
/// A wallet transaction under review on a page, then handed in.
const reviewed=p=>{p.ledger.save(prepared('a'));p.ledger.update('a',{operationId:'a',txid:TX});};
/// The page's one call that carries what was signed, as app.mjs makes it.
const sending=(p,method,parameters,id)=>()=>p.api.rpc(method,parameters,{id,mutation:true,session:A});
const wallet=p=>handIn({api:p.api,ledger:p.ledger,kind:'wallet',intentId:'a',owner,session:A,
  send:sending(p,'submit_wallet',{operation_id:'a',transaction:{txID:TX,signature:['11']}},'a-submit'),operationId:'a',txid:TX});
const record=(more={})=>({id:'a',owner,kind:'mint',txid:TX,status:'submitted',solid:false,...more});
const state=(word,more={})=>({result:{operation_id:'a',state:word,...more}});
const lost=()=>{throw new Error('network');};

test('what is prepared, reviewed or declined is written nowhere',()=>{
  const store=storage(),ledger=new IntentLedger(store);
  ledger.save(prepared('a'));
  ledger.update('a',{operationId:'a',txid:TX});
  assert.equal(store.map.size,0,'no write at all');
  assert.deepEqual(ledger.forOwner(owner).map(row=>[row.id,row.stage,row.txid]),[['a','prepared',TX]]);
  assert.equal(ledger.unresolved(owner).length,0);
  // Another page of the same browser sees nothing of it.
  assert.equal(new IntentLedger(store).all().length,0);
  // The signature declined, the review closed: nothing is left, and still no write.
  ledger.update('a',{stage:'observed',status:'signature_declined'});
  assert.equal(ledger.all().length,0);
  ledger.save(prepared('b'));ledger.update('b',{stage:'observed',status:'prepared_only'});
  ledger.save(prepared('c'));assert.equal(ledger.drop('c'),false);
  assert.equal(ledger.all().length,0);assert.equal(store.map.size,0);
  // A draft belongs to the network and pool it was prepared for.
  ledger.save(prepared('d'));ledger.key='two';assert.equal(ledger.all().length,0);
});
test('only what waits for an outcome can be forgotten, never what the operator took',()=>{
  const store=storage(),ledger=new IntentLedger(store);
  for (const [id,stage,status,goes] of [['sending','submitting','unknown',true],['lost','unknown','unknown',true],
    ['taken','observed','submitted',false],['done','observed','solid',false],['old','observed','rejected',false]]) {
    ledger.save({...prepared(id),stage,status});
    assert.equal(ledger.drop(id),goes,id);
  }
  assert.deepEqual(written(store).map(row=>row.id),['taken','done','old']);
});
test('taken: the row is written when it leaves and says what the operator answered',async()=>{
  const p=page(call=>call.method==='submit_wallet'?{result:record()}:lost());
  reviewed(p);
  assert.equal(p.store.map.size,0);
  const done=await wallet(p);
  assert.equal(done.outcome,'taken');
  assert.deepEqual(written(p.store).map(row=>[row.id,row.stage,row.status,row.txid]),[['a','observed','submitted',TX]]);
  assert.deepEqual(p.calls.map(call=>call.method),['submit_wallet']);
});
test('refused: the operator is asked what stands under the id, and only then is the row forgotten',async()=>{
  for (const word of ['closed','open']) {
    const p=page(call=>call.method==='submit_wallet'?{refused:'This preparation is no longer available. Prepare the transaction again.'}:state(word));
    reviewed(p);
    const done=await wallet(p);
    assert.equal(done.outcome,'refused',word);
    assert.match(done.error.message,/no longer available/);
    assert.deepEqual(written(p.store),[],word);assert.equal(p.ledger.all().length,0);
    assert.deepEqual(p.calls.map(call=>call.method),['submit_wallet','get_wallet_submission']);
    assert.deepEqual(p.calls[1].params,{operation_id:'a'});
  }
});
test('an error after the record was written is not a refusal: internal, unavailable, even rejected',async()=>{
  for (const kind of ['internal','unavailable','rejected']) {
    const p=page(call=>call.method==='submit_wallet'?{refused:'err',kind}:state('taken',{operation:record({status:'signed'})}));
    reviewed(p);
    const done=await wallet(p);
    assert.equal(done.outcome,'taken',kind);assert.equal(done.recovered,true);
    assert.deepEqual(written(p.store).map(row=>[row.id,row.stage,row.status]),[['a','observed','signed']],kind);
    assert.equal(p.sent('submit_wallet'),1,'handed in once');
  }
  // Not taken, as the operator says: then it is a refusal, whatever kind the error was.
  for (const kind of ['internal','unavailable']) {
    const p=page(call=>call.method==='submit_wallet'?{refused:'err',kind}:state('closed'));
    reviewed(p);
    assert.equal((await wallet(p)).outcome,'refused',kind);
    assert.deepEqual(written(p.store),[]);
  }
});
test('unknown: whatever does not say what became of it keeps the row under its id',async()=>{
  const cases={
    'no answer':()=>lost(),
    'the web server could not reach the operator':()=>({http:503,body:{error:'operator_unavailable'}}),
    'the web server lost the answer':()=>({http:502,body:{error:'operator_outcome_unknown'}}),
    'a web server refusal of its own':()=>({http:429,body:{error:'too_many_requests'}}),
    'a success with no result':call=>({raw:{id:call.id,ok:true}}),
    'a success that is not a record':()=>({result:null}),
    'a success that is a list':()=>({result:[record()]}),
    'refused, and the state is not told':call=>call.method==='submit_wallet'?{refused:'err',kind:'internal'}:lost(),
    'refused, and the state is another id\'s':call=>call.method==='submit_wallet'?{refused:'err'}:{result:{operation_id:'b',state:'closed'}},
    'refused, and the state is no word':call=>call.method==='submit_wallet'?{refused:'err'}:{result:{operation_id:'a',state:'gone'}},
    'refused, and the record told is another owner\'s':call=>call.method==='submit_wallet'?{refused:'err'}:state('taken',{operation:record({owner:other})}),
  };
  for (const [name,operator] of Object.entries(cases)) {
    const p=page(operator);
    reviewed(p);
    const done=await wallet(p);
    assert.equal(done.outcome,'unknown',name);
    assert.deepEqual(written(p.store).map(row=>[row.id,row.stage,row.status,row.operationId,row.txid]),[['a','unknown','unknown','a',TX]],name);
    assert.equal(p.ledger.unresolved(owner).length,1,name);
    assert.equal(p.sent('submit_wallet'),1,name);
  }
});
test('an answer lost after the operator took it is settled by its id, nothing signed or sent again',async()=>{
  let took=false;
  const p=page(call=>{
    if (call.method==='submit_wallet') { took=true;return lost(); }
    return took?state('taken',{operation:record({status:'included',solid:true})}):state('closed');
  });
  reviewed(p);
  assert.equal((await wallet(p)).outcome,'unknown');
  assert.deepEqual(await settle(p),[]);
  assert.deepEqual(written(p.store).map(row=>[row.id,row.stage,row.status,row.final]),[['a','observed','solid',true]]);
  assert.equal(p.sent('submit_wallet'),1);
  // Settled: it is asked no more.
  const asked=p.calls.length;
  await settle(p);
  assert.equal(p.calls.length,asked);
});
test('two pages and a hand-in on its way: the row goes only when the operator says closed',async()=>{
  // Page A sends; the operator has not seen it yet. Page B, with a clock of its own that is
  // of no account, sees the row and asks: open. Then A's hand-in is taken.
  const store=storage();
  let step='on its way',release;
  const held=new Promise(resolve=>{release=resolve;});
  const operator=async call=>{
    if (call.method==='submit_wallet') { await held;step='taken';return {result:record()}; }
    return step==='taken'?state('taken',{operation:record()}):state('open');
  };
  const a=page(operator,store),b=page(operator,store);
  reviewed(a);
  const sending=wallet(a);
  await new Promise(resolve=>setImmediate(resolve));
  assert.deepEqual(b.ledger.unresolved(owner).map(row=>row.stage),['submitting']);
  const realNow=Date.now;Date.now=()=>realNow()+3_600_000;
  try { assert.deepEqual(await settle(b),[]); } finally { Date.now=realNow; }
  assert.equal(b.ledger.unresolved(owner).length,1,'open: nothing is concluded');
  release();
  assert.equal((await sending).outcome,'taken');
  assert.deepEqual(written(store).map(row=>[row.id,row.status]),[['a','submitted']]);
  // The other end: no answer came, the preparation is gone, and the operator says closed.
  const c=page(call=>call.method==='submit_wallet'?lost():state('closed'));
  reviewed(c);
  assert.equal((await wallet(c)).outcome,'unknown');
  const other_page=page(()=>state('closed'),c.store);
  const gone=await settle(other_page);
  assert.deepEqual(gone.map(row=>[row.id,row.summary]),[['a','TEP mint']]);
  assert.deepEqual(written(c.store),[]);
  // A row of no more than its ids is settled the same way; one that
  // is no wallet transaction is not asked about at all.
  const old=page(()=>state('closed'));
  old.ledger.save({id:'a',owner,kind:'mint',operationId:'a',txid:TX,stage:'unknown',status:'unknown'});
  old.ledger.save({id:'o',owner,kind:'order',orderId:'o',stage:'unknown',status:'unknown'});
  old.ledger.save({id:'w',owner,kind:'deposit_withdraw',stage:'unknown',status:'unknown'});
  assert.equal(walletIntent(old.ledger.all()[1]),false);
  assert.deepEqual((await settle(old)).map(row=>row.id),['a']);
  assert.deepEqual(written(old.store).map(row=>row.id),['o','w']);
  assert.equal(old.calls.length,1);
});
test('an order or a withdrawal answered with an error is looked up by its name before it is called refused',async()=>{
  const whole=more=>({result:{owner,orders:[],operations:[],named_orders:[],named_operations:[],...more}});
  const order=(p)=>handIn({api:p.api,ledger:p.ledger,kind:'order',intentId:'a',owner,session:A,send:sending(p,'place_order',{grant:{order_id:'o'}},'a-admit'),orderId:'o'});
  const begin=p=>{p.ledger.save({...prepared('a'),kind:'order'});p.ledger.update('a',{orderId:'o'});};
  // Not there, by a whole answer: refused.
  let p=page(call=>call.method==='place_order'?{refused:'syncing',kind:'unavailable'}:whole());
  begin(p);
  assert.equal((await order(p)).outcome,'refused');
  assert.deepEqual(written(p.store),[]);
  assert.deepEqual(p.calls[1].params,{named:{orders:['o'],operations:[]}});
  // There: taken, though the call answered an error.
  p=page(call=>call.method==='place_order'?{refused:'err',kind:'internal'}:whole({named_orders:[{id:'o',status:'active'}]}));
  begin(p);
  assert.equal((await order(p)).outcome,'taken');
  assert.deepEqual(written(p.store).map(row=>[row.stage,row.status]),[['observed','active']]);
  // An answer without the list of what was asked by name, or of another owner, proves nothing.
  for (const answer of [{result:{owner,orders:[],operations:[]}},{result:{owner,orders:[],operations:[],named_orders:null}},whole({owner:other})]) {
    p=page(call=>call.method==='place_order'?{refused:'err'}:answer);
    begin(p);
    assert.equal((await order(p)).outcome,'unknown');
    assert.equal(p.ledger.unresolved(owner).length,1);
  }
  // A withdrawal from the deposit is named by its request.
  p=page(call=>call.method==='submit_deposit_withdrawal'?{refused:'err',kind:'internal'}:whole({named_operations:[{id:'a',status:'submitted',txid:TX}]}));
  p.ledger.save({...prepared('a'),kind:'deposit_withdraw'});
  const done=await handIn({api:p.api,ledger:p.ledger,kind:'deposit-withdraw',intentId:'a',owner,session:A,send:sending(p,'submit_deposit_withdrawal',{},'a-submit')});
  assert.equal(done.outcome,'taken');
  assert.deepEqual(p.calls[1].params,{named:{orders:[],operations:['a']}});
});
test('a cancellation is refused only where the operator never admitted it; one admitted is followed by its order',async()=>{
  const cancel=p=>{
    p.ledger.save({...prepared('a'),kind:'cancel_order',orderId:'o'});
    return handIn({api:p.api,ledger:p.ledger,kind:'cancel-order',intentId:'a',owner,session:A,send:sending(p,'cancel_order',{id:'o'},'a'),orderId:'o'});
  };
  const none={result:{request_id:'a',state:'none'}},admitted=done=>({result:{request_id:'a',state:'admitted',order_id:'o',done}});
  // Taken: the order as the operator answers it.
  let p=page(()=>({result:{status:'cancelled',spec:{id:'o'}}}));
  assert.equal((await cancel(p)).outcome,'taken');
  assert.deepEqual(written(p.store).map(row=>[row.stage,row.status]),[['observed','cancelled']]);
  // Refused before it was admitted: nothing stands under the request, the row is forgotten.
  p=page(call=>call.method==='cancel_order'?{refused:'order owner mismatch'}:none);
  assert.equal((await cancel(p)).outcome,'refused');
  assert.deepEqual(p.calls.map(call=>[call.method,call.params,call.session]),[['cancel_order',{id:'o'},under(A)],['get_cancel_submission',{request_id:'a'},under(A)]]);
  assert.deepEqual(written(p.store),[]);
  // Failed after it was admitted — the operator finishes it itself: not a refusal, whatever
  // the error's kind. The row waits, nothing is sent again, and the order's end settles it.
  for (const [kind,done] of [['internal',false],['rejected',false],['unavailable',true]]) {
    p=page(call=>call.method==='cancel_order'?{refused:'err',kind}:admitted(done));
    assert.equal((await cancel(p)).outcome,'unknown',kind);
    assert.deepEqual(written(p.store).map(row=>[row.id,row.stage,row.orderId]),[['a','unknown','o']],kind);
    p.ledger.reconcile(owner,{orders:[{id:'o',status:'active'}]});
    assert.equal(p.ledger.unresolved(owner).length,1,'still open: it waits');
    p.ledger.reconcile(owner,{orders:[],named_orders:[{id:'o',status:'cancelled'}]});
    assert.deepEqual(written(p.store).map(row=>[row.stage,row.status]),[['observed','cancelled']],kind);
    assert.equal(p.sent('cancel_order'),1,kind);
  }
  // No word, or a word about something else: nothing is concluded.
  for (const [name,answer] of [['not told',null],['another request',{result:{request_id:'b',state:'none'}}],['none, with more',{result:{request_id:'a',state:'none',order_id:'o'}}],
    ['another order',{result:{request_id:'a',state:'admitted',order_id:'x',done:false}}],['done is no yes or no',{result:{request_id:'a',state:'admitted',order_id:'o',done:1}}],
    ['no state',{result:{request_id:'a',state:'refused'}}]]) {
    p=page(call=>call.method==='cancel_order'?{refused:'err'}:(answer||lost()));
    assert.equal((await cancel(p)).outcome,'unknown',name);
    assert.equal(p.ledger.unresolved(owner).length,1,name);
  }
});
test('taken is only this very thing: an answer about anything else, or not whole, keeps the row unknown',async()=>{
  // The hand-in's own answer.
  const answers={
    'an empty record':{},
    'another id':record({id:'b',solid:true}),
    'another owner':record({owner:other}),
    'another transaction':record({txid:'d'.repeat(64)}),
    'no state':record({status:''}),
    'not signed yet':record({status:'awaiting_signature'}),
  };
  for (const [name,result] of Object.entries(answers)) {
    const p=page(()=>({result}));
    reviewed(p);
    assert.equal((await wallet(p)).outcome,'unknown',name);
    assert.deepEqual(written(p.store).map(row=>[row.id,row.stage,row.status]),[['a','unknown','unknown']],name);
    assert.equal(p.calls.length,1,name);
  }
  // What the operator says stands under the id, after an error.
  const states={
    'closed, with an operation':{operation_id:'a',state:'closed',operation:record()},
    'open, with more':{operation_id:'a',state:'open',more:1},
    'taken, of another transaction':{operation_id:'a',state:'taken',operation:record({txid:'d'.repeat(64)})},
    'taken, of another id':{operation_id:'a',state:'taken',operation:record({id:'b'})},
    'taken, with no record':{operation_id:'a',state:'taken'},
    'taken, never signed':{operation_id:'a',state:'taken',operation:record({status:'awaiting_signature'})},
  };
  for (const [name,result] of Object.entries(states)) {
    const p=page(call=>call.method==='submit_wallet'?{refused:'err',kind:'internal'}:{result});
    reviewed(p);
    assert.equal((await wallet(p)).outcome,'unknown',name);
    assert.equal(p.ledger.unresolved(owner).length,1,name);
    // And the same word later, when the row is settled: nothing is concluded from it.
    assert.deepEqual(await settle(p),[],name);
    assert.deepEqual(written(p.store).map(row=>[row.id,row.stage]),[['a','unknown']],name);
  }
  // An order: its own answer, and the lists of the portfolio, row by row.
  const whole=more=>({result:{owner,orders:[],operations:[],named_orders:[],named_operations:[],...more}});
  const order=p=>{
    p.ledger.save({...prepared('a'),kind:'order'});p.ledger.update('a',{orderId:'o'});
    return handIn({api:p.api,ledger:p.ledger,kind:'order',intentId:'a',owner,session:A,send:sending(p,'place_order',{grant:{order_id:'o'}},'a-admit'),orderId:'o'});
  };
  for (const [name,result] of [['empty',{}],['another order',{status:'active',spec:{id:'x'}}],['no state',{spec:{id:'o'}}]]) {
    const p=page(()=>({result}));
    assert.equal((await order(p)).outcome,'unknown',name);
  }
  let p=page(()=>({result:{status:'active',spec:{id:'o'}}}));
  assert.equal((await order(p)).outcome,'taken');
  assert.deepEqual(written(p.store).map(row=>[row.stage,row.status]),[['observed','active']]);
  for (const [name,more] of [['a row that is no record',{named_orders:[null]}],['a row with no id',{orders:[{status:'active'}]}],
    ['a row with a broken id',{named_orders:[{id:7,status:'active'}]}],['the order, saying no state',{named_orders:[{id:'o'}]}]]) {
    p=page(call=>call.method==='place_order'?{refused:'err'}:whole(more));
    assert.equal((await order(p)).outcome,'unknown',name);
    assert.equal(p.ledger.unresolved(owner).length,1,name);
  }
});
test('what became of a hand-in is asked under the session it was made under, whatever is chosen by then',async()=>{
  // Wallet A hands in; while the call is out the page is switched to wallet B. The call
  // ends with an error, though the operator took it. Asked under B the operator would
  // truthfully say closed; under A it says taken.
  const operator=call=>{
    if (call.method==='submit_wallet') return {refused:'err',kind:'internal'};
    return call.session===under(A)?state('taken',{operation:record()}):state('closed');
  };
  let p=page(operator);
  reviewed(p);
  const switched=()=>{const sent=sending(p,'submit_wallet',{operation_id:'a',transaction:{txID:TX,signature:['11']}},'a-submit')();p.api.choose(B);return sent;};
  let done=await handIn({api:p.api,ledger:p.ledger,kind:'wallet',intentId:'a',owner,session:A,send:switched,operationId:'a',txid:TX});
  assert.deepEqual(p.calls.map(call=>[call.method,call.session]),[['submit_wallet',under(A)],['get_wallet_submission',under(A)]]);
  assert.equal(done.outcome,'taken');
  assert.deepEqual(written(p.store).map(row=>[row.id,row.owner,row.stage,row.status]),[['a',owner,'observed','submitted']]);
  // A's session is no more by then: nothing is asked under B, the row stays A's and
  // unknown, and is settled when A is back — with no second hand-in.
  let back=false;
  p=page(call=>{
    if (call.method==='submit_wallet') return {refused:'err',kind:'internal'};
    if (call.session!==under(A)) return state('closed');
    return back?state('taken',{operation:record()}):{http:401,body:{error:'unauthorized'}};
  });
  reviewed(p);
  done=await handIn({api:p.api,ledger:p.ledger,kind:'wallet',intentId:'a',owner,session:A,send:switched,operationId:'a',txid:TX});
  assert.equal(done.outcome,'unknown');
  assert.deepEqual(written(p.store).map(row=>[row.id,row.owner,row.stage]),[['a',owner,'unknown']]);
  const asked=p.calls.length;
  // The page is B's now: A's rows are not asked about under B's session, nor B's owner's.
  assert.deepEqual(await settleWalletIntents({api:p.api,ledger:p.ledger,owner,session:B}),[]);
  assert.deepEqual(await settleWalletIntents({api:p.api,ledger:p.ledger,owner:other,session:B}),[]);
  assert.deepEqual(await settleWalletIntents({api:p.api,ledger:p.ledger,owner,session:null}),[]);
  assert.equal(p.calls.length,asked,'nothing asked');
  assert.equal(p.ledger.unresolved(owner).length,1);
  back=true;
  assert.deepEqual(await settle(p),[]);
  assert.equal(p.calls.at(-1).session,under(A),'asked under A though B is chosen');
  assert.deepEqual(written(p.store).map(row=>[row.id,row.stage,row.status]),[['a','observed','submitted']]);
  assert.equal(p.sent('submit_wallet'),1);
  // Handed in under a session that is not the intent's owner's: nothing is concluded.
  p=page(call=>call.method==='submit_wallet'?{refused:'err'}:state('closed'));
  reviewed(p);
  done=await handIn({api:p.api,ledger:p.ledger,kind:'wallet',intentId:'a',owner,session:B,send:sending(p,'submit_wallet',{},'a-submit'),operationId:'a',txid:TX});
  assert.equal(done.outcome,'unknown');assert.equal(p.calls.length,1);
});
test('taken and refused by the node when sent: recorded, followed to its end, never signed again',async()=>{
  const refusedByNode=record({status:'rejected_waiting_expiry',solid:false,error:'the node rejected the transaction'});
  // The hand-in's own answer.
  let p=page(()=>({result:refusedByNode}));
  reviewed(p);
  assert.equal((await wallet(p)).outcome,'taken');
  assert.deepEqual(written(p.store).map(row=>[row.id,row.stage,row.status,row.final]),[['a','observed','rejected_waiting_expiry',false]]);
  assert.equal(p.ledger.unresolved(owner).length,0,'it is no waiting for an answer');
  // The same told after an error of the call, and again when a lost answer is settled.
  p=page(call=>call.method==='submit_wallet'?{refused:'err',kind:'internal'}:state('taken',{operation:refusedByNode}));
  reviewed(p);
  const done=await wallet(p);
  assert.equal(done.outcome,'taken');assert.equal(done.recovered,true);
  assert.deepEqual(written(p.store).map(row=>[row.stage,row.status]),[['observed','rejected_waiting_expiry']]);
  p=page(call=>call.method==='submit_wallet'?lost():state('taken',{operation:refusedByNode}));
  reviewed(p);
  assert.equal((await wallet(p)).outcome,'unknown');
  assert.deepEqual(await settle(p),[]);
  assert.deepEqual(written(p.store).map(row=>[row.stage,row.status,row.final]),[['observed','rejected_waiting_expiry',false]]);
  // From there it is followed by the portfolio, as any taken operation: to its
  // expiration, or into a block after all (another node had it).
  for (const [next,status,final] of [[{status:'expired'},'expired',true],[{status:'included',solid:false},'included',false],[{status:'included',solid:true},'solid',true]]) {
    const l=new IntentLedger(storage());
    l.save({...prepared('a'),operationId:'a',txid:TX,stage:'observed',status:'rejected_waiting_expiry',final:false});
    l.reconcile(owner,{operations:[{id:'a',txid:TX,status:'rejected_waiting_expiry',solid:false}]});
    assert.deepEqual(l.all().map(row=>[row.status,row.final]),[['rejected_waiting_expiry',false]]);
    assert.deepEqual(l.pendingNames(owner).operations,['a'],'still asked for by name');
    l.reconcile(owner,{named_operations:[{id:'a',txid:TX,...next}]});
    assert.deepEqual(l.all().map(row=>[row.status,row.final]),[[status,final]]);
  }
  assert.equal(p.sent('submit_wallet'),1);
});
test('where more wait than are asked at once, they are asked in turns and none is passed over',async()=>{
  // Six wait; the first five stay open (or are not answered), the sixth is closed.
  const asked=[];
  const p=page(call=>{
    const id=call.params.operation_id;asked.push(id);
    if (id==='a5') return state2(id,'closed');
    return id==='a1'?lost():state2(id,'open');
  });
  const state2=(id,word)=>({result:{operation_id:id,state:word}});
  for (let n=0;n<6;n++) p.ledger.save({...prepared('a'+n),createdAt:n,operationId:'a'+n,txid:TX,stage:'unknown',status:'unknown'});
  const first=await settle(p);
  assert.equal(asked.length,5,'five at once at most');
  assert.deepEqual(first,[]);
  const second=await settle(p);
  assert.equal(asked.length,10);
  assert.deepEqual(second.map(row=>row.id),['a5'],'the sixth is reached in the next turn');
  assert.deepEqual(written(p.store).map(row=>row.id).sort(),['a0','a1','a2','a3','a4']);
  // Each of the six was asked, none more than twice in two turns.
  for (let n=0;n<6;n++) { const times=asked.filter(id=>id==='a'+n).length;assert.ok(times>=1&&times<=2,'a'+n+': '+times); }
  // Five are left: each next turn asks them all, and no more.
  const before=asked.length;
  await settle(p);
  assert.equal(asked.length,before+5);
  // And a taken one beyond the first five is found the same way.
  const q=page(call=>call.params.operation_id==='b5'
    ?{result:{operation_id:'b5',state:'taken',operation:record({id:'b5',status:'included',solid:true})}}:{result:{operation_id:call.params.operation_id,state:'open'}});
  for (let n=0;n<6;n++) q.ledger.save({...prepared('b'+n),createdAt:n,operationId:'b'+n,txid:TX,stage:'unknown',status:'unknown'});
  await settle(q);await settle(q);
  assert.deepEqual(written(q.store).filter(row=>row.stage==='observed').map(row=>[row.id,row.status]),[['b5','solid']]);
});
test('which failed calls are over, and which say nothing of what became of them',async()=>{
  const failure=async(operator,mutation=true)=>{
    const p=page(operator);
    try { await p.api.rpc('submit_wallet',{},{id:'x',mutation}); } catch(error) { return error; }
    throw new Error('no failure');
  };
  for (const kind of ['rejected','unavailable','internal']) assert.equal(handlingEnded(await failure(()=>({refused:'err',kind}))),true,kind);
  assert.equal(handlingEnded(await failure(()=>({http:401,body:{error:'unauthorized'}}))),true);
  for (const [name,operator] of [['lost',lost],['502',()=>({http:502,body:{error:'operator_outcome_unknown'}})],['503',()=>({http:503,body:{error:'operator_unavailable'}})],
    ['500',()=>({http:500,body:{error:'failed'}})],['429',()=>({http:429,body:{error:'too_many_requests'}})],['no result',call=>({raw:{id:call.id,ok:true}})]])
    assert.equal(handlingEnded(await failure(operator)),false,name);
  assert.equal(handlingEnded(new Error('local')),false);
});
test('a portfolio that is silent about a name changes nothing, and an operation is the intent\'s by its id first',()=>{
  const store=storage(),ledger=new IntentLedger(store),view={owner,portfolio:null,editOrder:null};
  ledger.save({...prepared('a'),operationId:'a',txid:TX,stage:'unknown',status:'unknown'});
  const answer=more=>checkPortfolio({owner,orders:[],operations:[],named_orders:[],named_operations:[],orders_next:null,wallet:walletOf(),account:{balance:'0',related_deposit:null,deposits:{},deposit_energy:null},...more},owner);
  const named={orders:[],operations:['a']};
  // No record under the name asked for: the row stays.
  acceptPortfolio(view,ledger,owner,answer({}),named,readStarted(view));
  assert.deepEqual(written(store).map(row=>[row.id,row.stage]),[['a','unknown']]);
  // Once it is known taken, it is followed by the portfolio. Two records of one
  // transaction: the one under the intent's id is its outcome, wherever it stands.
  ledger.update('a',{stage:'observed',status:'submitted',final:false});
  acceptPortfolio(view,ledger,owner,answer({named_operations:[{id:'b',txid:TX,status:'failed',solid:true},{id:'a',txid:TX,status:'included',solid:true}]}),named,readStarted(view));
  assert.deepEqual(written(store).map(row=>[row.id,row.status]),[['a','solid']]);
});
test('a wallet hand-in that waits leaves the waiting only by the operator\'s own word of it',async()=>{
  let says=state('open');
  const p=page(()=>says),view={owner,portfolio:null,editOrder:null};
  p.ledger.save({...prepared('a'),operationId:'a',txid:TX,stage:'unknown',status:'unknown'});
  const answer=more=>checkPortfolio({owner,orders:[],operations:[],named_orders:[],named_operations:[],orders_next:null,wallet:walletOf(),account:{balance:'0',related_deposit:null,deposits:{},deposit_energy:null},...more},owner);
  // Whatever the portfolio shows under its id — nothing but the id, a state with no
  // transaction, a word that is no state, even a whole and true record — it waits.
  for (const row of [{id:'a'},{id:'a',status:'expired'},{id:'a',txid:TX,status:'bogus'},{id:'a',txid:TX,status:'solid',solid:false},
    {id:'a',txid:TX,status:'included',solid:true}]) {
    acceptPortfolio(view,p.ledger,owner,answer({named_operations:[row]}),{orders:[],operations:['a']},readStarted(view));
    assert.deepEqual(written(p.store).map(r=>[r.id,r.stage,r.status]),[['a','unknown','unknown']],JSON.stringify(row));
  }
  assert.equal(p.calls.length,0);
  // The operator's word: a record that says no state of an operation is no word.
  says=state('taken',{operation:record({status:'bogus'})});
  assert.deepEqual(await settle(p),[]);
  assert.equal(p.ledger.unresolved(owner).length,1);
  // Taken, and the operator itself does not know yet what became of the sending: it is
  // recorded, and the intent goes on waiting — from the hand-in's answer and here alike.
  says=state('taken',{operation:record({status:'unknown'})});
  assert.deepEqual(await settle(p),[]);
  assert.deepEqual(written(p.store).map(r=>[r.id,r.stage,r.status]),[['a','unknown','unknown']]);
  const direct=page(()=>({result:record({status:'unknown'})}));
  reviewed(direct);
  assert.equal((await wallet(direct)).outcome,'taken');
  assert.deepEqual(written(direct.store).map(r=>[r.id,r.stage,r.status]),[['a','unknown','unknown']]);
  const odd=page(()=>({result:record({status:'bogus'})}));
  reviewed(odd);
  assert.equal((await wallet(odd)).outcome,'unknown');
  // Then its true outcome, by the operator's word: one request, and it is settled.
  says=state('taken',{operation:record({status:'included',solid:true})});
  const asked=p.calls.length;
  assert.deepEqual(await settle(p),[]);
  assert.equal(p.calls.length,asked+1);
  assert.deepEqual(written(p.store).map(r=>[r.id,r.stage,r.status,r.final]),[['a','observed','solid',true]]);
  // A row that is followed, not waiting, takes from the portfolio only a whole record of
  // its own transaction.
  const l=new IntentLedger(storage());
  l.save({...prepared('a'),operationId:'a',txid:TX,stage:'observed',status:'submitted',final:false});
  for (const row of [{id:'a'},{id:'a',status:'expired'},{id:'a',txid:'d'.repeat(64),status:'expired'},{id:'a',txid:TX,status:'bogus'},{id:'a',txid:TX,status:'submitted',solid:'yes'}]) {
    l.reconcile(owner,{operations:[row]});
    assert.deepEqual(l.all().map(r=>[r.status,r.final]),[['submitted',false]],JSON.stringify(row));
  }
  l.reconcile(owner,{operations:[{id:'a',txid:TX,status:'expired'}]});
  assert.deepEqual(l.all().map(r=>[r.status,r.final]),[['expired',true]]);
});
test('another operation of the same transaction is not the intent\'s outcome: the row waits for its own id',async()=>{
  let says='open';
  const p=page(()=>says==='open'?state('open'):state('taken',{operation:record({status:'included',solid:true})}));
  const view={owner,portfolio:null,editOrder:null};
  p.ledger.save({...prepared('a'),operationId:'a',txid:TX,stage:'unknown',status:'unknown'});
  const answer=more=>checkPortfolio({owner,orders:[],operations:[],named_orders:[],named_operations:[],orders_next:null,wallet:walletOf(),account:{balance:'0',related_deposit:null,deposits:{},deposit_energy:null},...more},owner);
  // Only `b` is told, expired, of the same transaction — in flight and by name alike.
  for (const more of [{named_operations:[{id:'b',txid:TX,status:'expired'}]},{operations:[{id:'b',txid:TX,status:'expired'}]}]) {
    acceptPortfolio(view,p.ledger,owner,answer(more),{orders:[],operations:['a']},readStarted(view));
    assert.deepEqual(written(p.store).map(row=>[row.id,row.stage,row.status]),[['a','unknown','unknown']]);
  }
  // Its own id told with another transaction is not it either.
  acceptPortfolio(view,p.ledger,owner,answer({named_operations:[{id:'a',txid:'d'.repeat(64),status:'expired'}]}),{orders:[],operations:['a']},readStarted(view));
  assert.equal(p.ledger.unresolved(owner).length,1);
  // So the operator is still asked about `a`: open — it waits; taken — its outcome.
  assert.deepEqual(await settle(p),[]);
  assert.deepEqual(p.calls.map(call=>[call.method,call.params.operation_id]),[['get_wallet_submission','a']]);
  assert.equal(p.ledger.unresolved(owner).length,1);
  says='taken';
  assert.deepEqual(await settle(p),[]);
  assert.deepEqual(written(p.store).map(row=>[row.id,row.stage,row.status]),[['a','observed','solid']]);
  // A row that names no operation (a withdrawal, a row of long ago) is still told by its
  // own id, or by its transaction.
  const old=new IntentLedger(storage());
  old.save({id:'w',owner,kind:'deposit_withdraw',stage:'unknown',status:'unknown'});
  old.save({id:'t',owner,kind:'mint',txid:TX,stage:'unknown',status:'unknown'});
  old.reconcile(owner,{operations:[{id:'w',status:'submitted'},{id:'z',txid:TX,status:'expired'}]});
  assert.deepEqual(old.all().map(row=>[row.id,row.status]),[['w','submitted'],['t','expired']]);
});
// What the page says of a hand-in that did not come back as taken (app.mjs, after handIn):
// run here as the page runs it — under its own way of telling an error (feedback.mjs),
// the page still the review's when the hand-in returns, its refresh after the telling.
test('an outcome that is not known is said as being checked, never as the refusal it was worded as; a proven refusal stays in its window',async()=>{
  const REASON='This preparation is no longer available. Prepare the transaction again.';
  const run=async(operator,{refresh=async()=>{}}={})=>{
    const p=page(operator),toasts=[];
    const view={owner,busy:null,confirm:{kind:'wallet',title:'A review',details:[]}};
    const confirmation=view.confirm,toast=(text,type)=>toasts.push([text,type]);
    reviewed(p);
    await workWithFeedback(view,'Passing…',async()=>{
      const done=await wallet(p);
      if (view.confirm!==confirmation||view.owner!==owner) return;
      if (toldNotTaken(done,{state:view,confirmation,toast})) { await refresh(view);return; }
      view.confirm=null;
    },{render:()=>{},toast,log:{error(){}}});
    return {p,view,confirmation,toasts};
  };
  // Refused in words, and what stands under the id is not told: not known.
  for (const reading of [()=>lost(),()=>({result:{operation_id:'b',state:'closed'}}),()=>({result:{operation_id:'a',state:'gone'}})]) {
    const r=await run(call=>call.method==='submit_wallet'?{refused:REASON}:reading());
    assert.equal(r.p.ledger.unresolved(owner).length,1);
    assert.equal(r.view.confirm,null);
    assert.equal(r.confirmation.refused,undefined);assert.equal(r.confirmation.error??null,null);
    assert.deepEqual(r.toasts.map(t=>t[1]),['warning']);
    assert.ok(!r.toasts[0][0].includes(REASON)&&!/no longer available/.test(r.toasts[0][0]));
  }
  // The same when the account is changed while the page reads anew: the new one is told nothing.
  const changed=await run(call=>call.method==='submit_wallet'?{refused:REASON}:lost(),{refresh:async view=>{view.owner=other;view.confirm=null;}});
  assert.deepEqual(changed.toasts.map(t=>t[1]),['warning']);
  // A proven refusal: in the window it was signed from, which stays; no notice.
  for (const refresh of [async()=>{},async view=>{view.owner=other;view.confirm=null;}]) {
    const r=await run(call=>call.method==='submit_wallet'?{refused:REASON}:state('closed'),{refresh});
    assert.deepEqual(written(r.p.store),[]);
    assert.equal(r.confirmation.refused,true);assert.equal(r.confirmation.error,friendlyError(new Error(REASON)));
    assert.deepEqual(r.toasts,[]);
  }
  const stays=await run(call=>call.method==='submit_wallet'?{refused:REASON}:state('closed'));
  assert.equal(stays.view.confirm,stays.confirmation);
  // Taken: neither.
  const taken=await run(call=>call.method==='submit_wallet'?{result:record()}:lost());
  assert.equal(taken.view.confirm,null);assert.deepEqual(taken.toasts,[]);assert.equal(taken.confirmation.refused,undefined);
  // The page does it this way, and throws nothing of the error afterwards.
  const app=readFileSync(new URL('../public/app.mjs',import.meta.url),'utf8');
  assert.ok(app.includes("if (toldNotTaken(done,{state,confirmation,toast})) { await refresh(true);return; }"));
  assert.ok(!app.includes('throw done.error'));
});
