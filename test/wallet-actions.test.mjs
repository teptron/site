import test from 'node:test';
import assert from 'node:assert/strict';
import {IntentLedger} from '../public/api.mjs';
import {createWalletActions,settledAnswer} from '../public/wallet-actions.mjs';
import {OWNER,CONFIG} from './operator-fixture.mjs';

const OTHER='41'+'77'.repeat(20);
const REWARDS='41'+'99'.repeat(20);
const TXID='ab'.repeat(32);

/// A page with the wallet's actions on fake pieces: what the operator answers is `answer(method,
/// id)`; `during(method)` runs while the call is out (a sign-in, another window's work).
function fixture({answer,during=()=>{}}) {
  const data=new Map(),storage={getItem:key=>data.get(key),setItem:(key,value)=>data.set(key,value)};
  const ledger=new IntentLedger(storage);ledger.setScope(CONFIG);
  const state={owner:OWNER,config:{...CONFIG},tep:{rewards:{contract:REWARDS}},forms:{claim:{amount:'5'}},accountForm:'claim',confirm:null};
  const calls=[],toasts=[];let epoch=0,ids=0,refreshed=0;
  const api={rpc:async(method,params,options)=>{
    calls.push({method,params,options});
    await during(method,{state,setEpoch:v=>epoch=v,epoch:()=>epoch});
    return answer(method,options.id);
  }};
  const actions=createWalletActions({state,api,ledger,working:(_label,work)=>work(),requireWallet:async()=>{},
    getEpoch:()=>epoch,scope:()=>ledger.assertScope(state.config),
    newIntent:(kind,summary,id)=>ledger.save({id,owner:state.owner,kind,summary,stage:'prepared',status:'prepared_only',createdAt:1}),
    requestId:kind=>'web-'+kind+'-'+(++ids),refresh:async()=>{refreshed++;},toast:(text,type)=>toasts.push({text,type}),
    titles:{mint:'TEP mint'},details:()=>[['I deposit','5 TRX']],notes:()=>undefined});
  // The ledger as a reload of the page reads it.
  const reread=()=>{const l=new IntentLedger(storage);l.setScope(CONFIG);return l;};
  return {state,ledger,calls,toasts,actions,reread,refreshed:()=>refreshed};
}
const operation=(id,more={})=>({id,owner:OWNER,kind:'mint',txid:TXID,status:'success',solid:true,...more});
const done=(id,more={},top={})=>({operation_id:id,transaction:null,operation:operation(id,more),...top});
const signable=id=>({operation_id:id,transaction:{txID:TXID,raw_data_hex:'00'},operation:{id,owner:OWNER,kind:'mint',status:'awaiting_signature'}});
const MINT={type:'mint',assets_sun:'5000000'};

/// Nothing was written, opened or sent: the only call was the preparation.
function nothing(f,method='prepare_wallet') {
  assert.deepEqual(f.reread().all(),[]);
  assert.equal(f.state.confirm,null);
  assert.deepEqual(f.calls.map(c=>c.method),[method]);
}

test('a done operation answered again is recorded as it ended, in one record, and nothing is signed or sent',async()=>{
  for (const [more,status] of [[{},'solid'],[{status:'failed',solid:true},'failed'],[{status:'expired',solid:false},'expired']]) {
    const f=fixture({answer:(_m,id)=>done(id,more)});
    await f.actions.prepareWallet(MINT);
    const rows=f.reread().all();
    assert.equal(rows.length,1,status);
    assert.deepEqual({...rows[0],createdAt:0},{id:'web-mint-1',owner:OWNER,kind:'mint',summary:'TEP mint',stage:'observed',status,final:true,
      operationId:'web-mint-1',txid:TXID,createdAt:0},status);
    assert.equal(f.state.confirm,null,status);
    assert.deepEqual(f.calls.map(c=>c.method),['prepare_wallet'],status);
    // Not asked after any more: it is final, and blocks nothing.
    assert.deepEqual(f.reread().pendingNames(OWNER).operations,[],status);
    assert.deepEqual(f.reread().unresolved(OWNER),[],status);
    assert.equal(f.refreshed(),1);
    assert.equal(f.toasts.length,1);
    assert.equal(f.toasts[0].type,status==='solid'?'success':'danger',status);
    assert.ok(f.toasts[0].text.includes('already finished'),f.toasts[0].text);
  }
});

test('a null transaction is taken only for this id twice over, this wallet, this kind, a transaction id and a final operation',async()=>{
  const cases={
    'the answer names another id':id=>done(id,{},{operation_id:'web-mint-9'}),
    'the record names another id':id=>done(id,{id:'web-mint-9'}),
    'another owner':id=>done(id,{owner:OTHER}),
    'another kind':id=>done(id,{kind:'unmint'}),
    'no transaction id':id=>done(id,{txid:null}),
    'a transaction id that is not one':id=>done(id,{txid:'xyz'}),
    'failed, not final':id=>done(id,{status:'failed',solid:false}),
    'rejected':id=>done(id,{status:'rejected',solid:false}),
    'no transaction field at all':id=>{const a=done(id);delete a.transaction;return a;},
    'an empty transaction':id=>({...done(id),transaction:{}}),
  };
  for (const [name,answer] of Object.entries(cases)) {
    const f=fixture({answer:(_m,id)=>answer(id)});
    await assert.rejects(f.actions.prepareWallet(MINT),Error,name);
    nothing(f);
  }
  assert.equal(settledAnswer(signable('a'),{id:'a',owner:OWNER,kind:'mint'}),null);
});

test('an answer that comes after a new sign-in, or for another account, is dropped and leaves what is open',async()=>{
  const changes={
    'a new sign-in by the same wallet':({setEpoch,epoch})=>setEpoch(epoch()+1),
    'another account':({state})=>{state.owner=OTHER;},
  };
  for (const [name,change] of Object.entries(changes)) {
    for (const answer of [done,signable]) {
      const opened={kind:'order',title:'opened meanwhile'};
      const f=fixture({answer:(_m,id)=>answer(id),during:(_m,ctx)=>{change(ctx);ctx.state.confirm=opened;}});
      await assert.rejects(f.actions.prepareWallet(MINT),/changed/,name);
      assert.deepEqual(f.reread().all(),[],name);
      assert.equal(f.state.confirm,opened,name);
    }
  }
});

test('an answer with a transaction still opens the confirmation to sign it',async()=>{
  const f=fixture({answer:(_m,id)=>signable(id)});
  await f.actions.prepareWallet(MINT);
  assert.equal(f.state.confirm.kind,'wallet');
  assert.equal(f.state.confirm.prepared.transaction.txID,TXID);
  // Known to this page while it is reviewed; written nowhere: nothing exists before the
  // signed action.
  const [row]=f.ledger.all();
  assert.equal(row.stage,'prepared');assert.equal(row.txid,TXID);assert.equal(row.operationId,row.id);
  assert.deepEqual(f.reread().all(),[]);
  assert.equal(f.refreshed(),0);
});

test('a claim answered for a done operation is the claim asked for, and is recorded as it ended',async()=>{
  const claim={holder:OWNER,amount_sun:'5000000',rewards:REWARDS};
  const answer=(id,more={},top={})=>done(id,{kind:'claim_rewards',...more},{claim,...top});
  const f=fixture({answer:(_m,id)=>answer(id)});
  await f.actions.prepareRewardClaim('5000000');
  const rows=f.reread().all();
  assert.equal(rows.length,1);
  assert.deepEqual([rows[0].kind,rows[0].stage,rows[0].status,rows[0].final,rows[0].txid],['claim_rewards','observed','solid',true,TXID]);
  assert.equal(f.state.confirm,null);
  assert.deepEqual(f.state.forms.claim,{amount:''});
  assert.deepEqual(f.calls.map(c=>c.method),['prepare_reward_claim']);
  // Not the claim asked for — or no contract known to compare with: nothing is touched.
  const wrong={
    'another holder':{...claim,holder:OTHER},
    'another amount':{...claim,amount_sun:'5000001'},
    'another contract':{...claim,rewards:OTHER},
    'no claim':undefined,
  };
  for (const [name,bad] of Object.entries(wrong)) {
    for (const shape of [id=>answer(id,{},{claim:bad}),id=>({...signable(id),claim:bad})]) {
      const g=fixture({answer:(_m,id)=>shape(id)});
      await assert.rejects(g.actions.prepareRewardClaim('5000000'),/does not match/,name);
      nothing(g,'prepare_reward_claim');
      assert.deepEqual(g.state.forms.claim,{amount:'5'},name);
    }
  }
  const unknown=fixture({answer:(_m,id)=>done(id,{kind:'claim_rewards'},{claim:{holder:OWNER,amount_sun:'5000000'}})});
  unknown.state.tep={rewards:{}};
  await assert.rejects(unknown.actions.prepareRewardClaim('5000000'),/does not match/);
  nothing(unknown,'prepare_reward_claim');
  // A done claim of another kind, or one not final, is refused as for any operation.
  for (const more of [{kind:'mint'},{status:'failed',solid:false}]) {
    const h=fixture({answer:(_m,id)=>answer(id,more)});
    await assert.rejects(h.actions.prepareRewardClaim('5000000'));
    nothing(h,'prepare_reward_claim');
  }
});

test('a claim with a transaction opens the confirmation as before',async()=>{
  const claim={holder:OWNER,amount_sun:'5000000',rewards:REWARDS};
  const f=fixture({answer:(_m,id)=>({...signable(id),claim})});
  await f.actions.prepareRewardClaim('5000000');
  assert.equal(f.state.confirm.title,'Rewards claim');
  assert.deepEqual(f.state.forms.claim,{amount:''});
  assert.deepEqual(f.ledger.all().map(row=>[row.stage,row.txid]),[['prepared',TXID]]);
  assert.deepEqual(f.reread().all(),[]);
});
test('a changed pool drops a late answer for wallet or claim', async()=>{
  for (const kind of ['mint','claim_rewards']) for (const full of [false,true]) {
    const f=fixture({during:(_m,{state})=>{state.config.pool=OTHER;},answer:(_m,id)=>({
      ...(full?signable(id):done(id,{kind})),claim:{holder:OWNER,amount_sun:'5000000',rewards:REWARDS}
    })});
    const claim=kind==='claim_rewards';
    await assert.rejects(claim?f.actions.prepareRewardClaim('5000000'):f.actions.prepareWallet(MINT));
    nothing(f,claim?'prepare_reward_claim':'prepare_wallet');
    assert.equal(f.state.forms.claim.amount,'5');
  }
});
test('expiration does not prove that a transaction was never sent',async()=>{
  for (const kind of ['mint','claim_rewards']) {
    const f=fixture({answer:(_m,id)=>done(id,{kind,status:'expired',solid:false,error:'refused, and expired'},{claim:{holder:OWNER,amount_sun:'5000000',rewards:REWARDS}})});
    if(kind==='mint')await f.actions.prepareWallet(MINT);else await f.actions.prepareRewardClaim('5000000');
    assert.equal(f.reread().all()[0].status,'expired');
    assert.match(f.toasts[0].text,/expired/i);
    assert.doesNotMatch(f.toasts[0].text,/unsent|never sent|not sent/i);
  }
});
