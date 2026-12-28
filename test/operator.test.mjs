import test from 'node:test';
import assert from 'node:assert/strict';
import {IntentLedger,ApiError} from '../public/api.mjs';
import {canViewOperator,clearOperatorRole,acceptOperatorRole,checkOperatorDashboard,refreshOperator} from '../public/operator.mjs';
import {voteTerms,checkOperatorJob,operatorJobEnded,hasPendingOperatorVote,reconcileOperatorVotes,createOperatorVoteActions,operatorVoteStatus,refreshOperatorVotes,operatorVoteReason} from '../public/operator-vote.mjs';
import {renderApp} from '../public/views.mjs';
import {renderOperatorPage} from '../public/operator-view.mjs';
import {dateTime,tronAddress} from '../public/format.mjs';
import {OWNER,POOL,SR,SR2,NETWORK,CONFIG,dashboard,job,authorizing,NONCE} from './operator-fixture.mjs';
const form=()=>({votes:[{sr:SR,count:'900000'}],fee:'30'});
const state=()=>({owner:OWNER,isAdmin:true,operator:dashboard(),operatorError:null,route:'operator',config:{...CONFIG},forms:{'operator-vote':form()},operatorIntents:[]});
function ledger() {
  const values=new Map();const result=new IntentLedger({getItem:k=>values.get(k),setItem:(k,v)=>values.set(k,v)});
  result.setScope(CONFIG);return result;
}
function fixture(){
  const s=state(),l=ledger(),calls=[];let epoch=0,id=0;
  // The page is under a session of the administrator; the wallet's proof names the action's nonce.
  const api={chosen:{owner:OWNER,tag:'ab'.repeat(8)},rpc:async(method,params,options)=>{
    calls.push({method,params,options});
    if(method==='get_operator_dashboard')return dashboard();
    return job(options.id,'submitted');
  }};
  const wallet={matches:owner=>owner===s.owner,verifyNetwork:async()=>{}};
  const deps={state:s,api,wallet,ledger:l,authorizeAction:authorizing(l),working:(_label,work)=>work(),requireWallet:async()=>{
    if(l.unresolved(s.owner).length)throw new Error('First check the result');
  },getEpoch:()=>epoch,newIntent:(kind,summary,requestId)=>l.save({id:requestId,owner:s.owner,kind,summary,stage:'prepared',status:'prepared_only'}),
  requestId:()=>('vote-fixture-'+(++id)),canonicalAddress:value=>value,refresh:async()=>{},render:()=>{},toast:()=>{}};
  return {s,l,calls,api,wallet,deps,actions:createOperatorVoteActions(deps),setEpoch:value=>epoch=value};
}
test('admin role requires the verified owner and strict server boolean',()=>{
  const s=state();assert.equal(canViewOperator(s),true);
  for(const flag of [undefined,false,'true',1]){
    assert.equal(acceptOperatorRole(s,{owner:OWNER,is_admin:flag}),false);assert.equal(s.operator,null);
  }
  assert.equal(acceptOperatorRole(s,{owner:SR,is_admin:true}),false);
  assert.equal(acceptOperatorRole(s,{owner:OWNER,is_admin:true}),true);
  s.confirm={kind:'operator-vote'};clearOperatorRole(s);
  assert.equal(s.confirm,null);assert.equal(canViewOperator(s),false);
});
test('dashboard verifies scope, owner, role and integer strings without inventing unavailable values',()=>{
  const d=dashboard();assert.equal(checkOperatorDashboard(d,OWNER,CONFIG),d);
  for(const change of [{schema:2},{owner:SR},{pool:SR},{network_id:'bb'.repeat(32)},{is_admin:false}]){
    assert.throws(()=>checkOperatorDashboard({...d,...change},OWNER,CONFIG));
  }
  d.voting.total_votes=null;assert.equal(checkOperatorDashboard(d,OWNER,CONFIG).voting.total_votes,null);
  d.voting.total_votes=900000;assert.throws(()=>checkOperatorDashboard(d,OWNER,CONFIG));
});
test("the pool's exit window is shown in blocks, and as unknown when it was not told",()=>{
  const s=state();
  assert.match(renderOperatorPage(s),/Exit window<\/[a-z]+>\s*<[^>]+>30 blocks</);
  delete s.operator.resources.state.exit_window_blocks;
  assert.match(renderOperatorPage(s),/Exit window<\/[a-z]+>\s*<[^>]+>—</);
  const d=dashboard();d.resources.state.exit_window_blocks=30;
  assert.throws(()=>checkOperatorDashboard(d,OWNER,CONFIG));
});
test('the stake behind Energy that renters used is shown, and as unknown when it was not told',()=>{
  const s=state();
  assert.match(renderOperatorPage(s),/Recovering after rentals<\/[a-z]+>\s*<[^>]+>12\.5 TRX</);
  delete s.operator.resources.state.used_stake_sun;
  assert.match(renderOperatorPage(s),/Recovering after rentals<\/[a-z]+>\s*<[^>]+>— TRX</);
});
test('nonadmin and ordinary routes never request the privileged getter',async()=>{
  for(const change of [{isAdmin:false},{owner:null},{route:'energy'}]){
    let calls=0;const s={...state(),...change};
    assert.deepEqual(await refreshOperator({state:s,api:{rpc:async()=>{calls++;}},getEpoch:()=>0}),{skipped:true});
    assert.equal(calls,0);
  }
});
test('pending Vote can force passive reconciliation away from the Operator tab',async()=>{
  const s={...state(),route:'energy'};
  assert.deepEqual(await refreshOperator({state:s,api:{rpc:async()=>dashboard()},getEpoch:()=>0,force:true}),{updated:true});
});
test('401,403 and typed admin denial erase privileged cache and role',async()=>{
  for(const error of [new ApiError('expired',{status:401}),new ApiError('forbidden',{status:403}),new ApiError('denied',{code:'admin_required',status:400})]){
    const s=state();s.confirm={kind:'operator-vote'};
    assert.deepEqual(await refreshOperator({state:s,api:{rpc:async()=>{throw error;}},getEpoch:()=>0}),{revoked:true});
    assert.equal(s.isAdmin,false);assert.equal(s.operator,null);assert.equal(s.confirm,null);
  }
});
test('a failed read of the panel keeps the last panel and tells nothing on the page',async()=>{
  const errors=[];const original=console.error;console.error=e=>errors.push(e);
  try {
    for(const error of [new ApiError('No connection',{code:'transport_unavailable'}),new ApiError('NAV history does not match solid anchor',{code:'request_rejected'}),new Error('broken')]){
      const s=state(),before=s.operator;
      assert.deepEqual(await refreshOperator({state:s,api:{rpc:async()=>{throw error;}},getEpoch:()=>0}),{failed:true});
      assert.equal(s.operator,before);assert.equal(s.operatorError,null);assert.equal(s.isAdmin,true);
    }
  } finally {console.error=original;}
  // The lost connection is the account line's; the other two go to the console.
  assert.equal(errors.length,2);
});
test('a panel whose tasks are not whole is not taken: the last one stays, and the next whole one is taken',async()=>{
  const job=(group,more={})=>({group,id:'keeper-'+group,kind:'unstake',status:'submitted',txid:null,indexed:false,solid:false,...more});
  const errors=[];const original=console.error;console.error=e=>errors.push(e);
  const s=state(),before=s.operator;
  const take=maintenance=>refreshOperator({state:s,api:{rpc:async()=>({...dashboard(),maintenance})},getEpoch:()=>0});
  try{
    const wrong=[{},null,undefined,'',[null],[[]],['leases'],[{}],[job('other')],[job('toString')],[job('vote'),job('vote',{id:'keeper-2'})],
      ...['group','id','kind','status','txid','indexed','solid'].map(key=>{const broken=job('vote');delete broken[key];return [broken];}),
      [job('vote',{txid:'xx'})],[job('vote',{solid:'false'})],[job('vote',{indexed:null})],[job('vote',{kind:''})],[job('vote',{status:1})]];
    for(const jobs of wrong){
      assert.deepEqual(await take({...dashboard().maintenance,jobs}),{failed:true},JSON.stringify(jobs));assert.equal(s.operator,before);
    }
    for(const maintenance of [undefined,null,[]]){assert.deepEqual(await take(maintenance),{failed:true});assert.equal(s.operator,before);}
    assert.equal(errors.length,wrong.length+3);
  }finally{console.error=original;}
  for(const jobs of [[],['leases','exits','vote','claim','exclusion'].map(group=>job(group)),[job('exits',{txid:'ab'.repeat(32),indexed:true,solid:true})]]){
    assert.deepEqual(await take({...dashboard().maintenance,jobs}),{updated:true});assert.deepEqual(s.operator.maintenance.jobs,jobs);
    renderOperatorPage(s);
  }
});
for(const kind of ['owner','epoch','network','role']){
  test('stale '+kind+' getter result cannot repopulate operator data',async()=>{
    const s=state();s.operator=null;let epoch=0;
    const api={rpc:async()=>{if(kind==='owner')s.owner=SR;if(kind==='epoch')epoch++;
      if(kind==='network')s.config.network_id='bb'.repeat(32);if(kind==='role')s.isAdmin=false;return dashboard();}};
    assert.deepEqual(await refreshOperator({state:s,api,getEpoch:()=>epoch}),{discarded:true});
    assert.equal(s.operator,null);
  });
}
test('full replacement may reuse used votes, with exact integer strings and standby SR',()=>{
  const d=dashboard(),terms=voteTerms({votes:[{sr:SR,count:'899999'},{sr:SR2,count:'1'}],fee:'0.000001'},d,v=>v);
  assert.deepEqual(terms,{votes:[{sr:SR,count:'899999'},{sr:SR2,count:'1'}],fee_limit_sun:'1'});
  d.voting.total_votes='9007199254740993';
  assert.equal(voteTerms({votes:[{sr:SR,count:'9007199254740993'}],fee:'30'},d,v=>v).votes[0].count,'9007199254740993');
});
test('Vote rejects duplicate SRs, noncanonical counts, excessive sum and fee caps',()=>{
  const d=dashboard();
  for(const f of [{votes:[],fee:'30'},{votes:[{sr:SR,count:'1'},{sr:SR,count:'1'}],fee:'30'},
    {votes:[{sr:SR,count:'01'}],fee:'30'},{votes:[{sr:SR,count:'0'}],fee:'30'},
    {votes:[{sr:SR,count:'900001'}],fee:'30'}, {...form(),fee:'1000.000001'}, {...form(),fee:'0'}]){
    assert.throws(()=>voteTerms(f,d,v=>v));
  }
});
test('Vote fails closed on unknown capacity, unavailable source, reorg and unavailable signer',()=>{
  for(const change of ['capacity','source','reorg','signer']){
    const d=dashboard();
    if(change==='capacity')d.voting.total_votes=null;
    if(change==='source')d.health.source_available=false;
    if(change==='reorg')d.health.reorg_pending=true;
    if(change==='signer')d.health.signer_available=false;
    assert.throws(()=>voteTerms(form(),d,v=>v));
  }
});
test('review only reads, preserves exact SR/count/fee and requires a separate explicit confirmation',async()=>{
  const f=fixture();await f.actions.prepare();
  assert.deepEqual(f.calls.map(c=>c.method),['get_operator_dashboard']);
  assert.equal(f.s.confirm.kind,'operator-vote');
  assert.deepEqual(f.s.confirm.terms,{votes:[{sr:SR,count:'900000'}],fee_limit_sun:'30000000'});
  assert.match(f.s.confirm.note,/complete new list/);assert.equal(f.l.all()[0].status,'prepared_only');
});
test('scope change during preflight cannot create a Vote intent',async()=>{
  const f=fixture();f.api.rpc=async()=>{f.s.config.pool=SR;return dashboard();};
  await assert.rejects(()=>f.actions.prepare(),/changed/);assert.equal(f.l.all().length,0);
});
test('explicit Vote sends once with the persisted exact request identity with concrete wallet authorization',async()=>{
  const f=fixture();await f.actions.prepare();const c=f.s.confirm;
  await f.actions.confirm(c);
  const writes=f.calls.filter(c=>c.method==='request_operator_vote');
  assert.equal(writes.length,1);assert.equal(writes[0].options.id,c.intentId);
  assert.deepEqual(writes[0].params,c.terms);assert.equal(writes[0].options.mutation,true);
  assert.equal(f.l.all()[0].operationId,c.intentId);assert.equal(f.l.all()[0].status,'submitted');
  assert.equal(hasPendingOperatorVote(f.l,OWNER),true);
});
for(const kind of ['owner','role','epoch','network']){
  test('changed '+kind+' before explicit confirmation prevents Vote dispatch',async()=>{
    const f=fixture();await f.actions.prepare();const c=f.s.confirm;
    if(kind==='owner')f.s.owner=SR;if(kind==='role')f.s.isAdmin=false;
    if(kind==='epoch')f.setEpoch(1);if(kind==='network')f.s.config.pool=SR;
    await assert.rejects(()=>f.actions.confirm(c));assert.equal(f.calls.filter(c=>c.method==='request_operator_vote').length,0);
  });
}
test('unknown submission is retained and reconciled with its original ID; a new request is blocked',async()=>{
  const f=fixture();await f.actions.prepare();const c=f.s.confirm;
  f.api.rpc=async(method)=>{if(method==='get_operator_dashboard')return dashboard();throw new ApiError('connection lost',{unknown:true});};
  await f.actions.confirm(c);assert.equal(f.l.all()[0].stage,'unknown');
  await assert.rejects(()=>f.actions.prepare());assert.equal(f.l.all().length,1);
  const told=job(c.intentId,'included');
  // A job told under its id is no word of the admission of what was signed: the row waits
  // (it is settled by get_action_submission, admin-submission.test.mjs).
  reconcileOperatorVotes(f.l,OWNER,[told]);assert.equal(f.l.all()[0].stage,'unknown');assert.equal(f.l.all()[0].status,'submission_unknown');
  // Known to be taken, it is the operator's job and is followed as one.
  f.l.update(c.intentId,{stage:'observed',status:'prepared',admitted:true});
  reconcileOperatorVotes(f.l,OWNER,[told]);assert.equal(f.l.all()[0].stage,'observed');assert.equal(f.l.all()[0].status,'included');
  assert.equal(hasPendingOperatorVote(f.l,OWNER),true);
  reconcileOperatorVotes(f.l,OWNER,[job(c.intentId,'solid')]);assert.equal(f.l.all()[0].status,'solid');
  assert.equal(hasPendingOperatorVote(f.l,OWNER),false);
});
test('the job of an action is taken only whole: both its names, a state the operator has, a transaction and a block that agree with it',()=>{
  for(const status of ['prepared','not_found','signer_rejected','superseded','signed','broadcasting','unknown','submitted','rejected_waiting_expiry','reorged','expired','included','solid','failed'])
    assert.equal(checkOperatorJob(job('x',status),'x').status,status);
  assert.equal(checkOperatorJob(job('x','failed',{solid:true}),'x').solid,true);
  const wrong={
    'not a record':null,'a list':[job('x','prepared')],
    'another job':job('y','prepared'),'another request':job('x','prepared',{request_id:'y'}),'no request':job('x','prepared',{request_id:undefined}),
    'a state the operator has not':job('x','bogus'),'the panel\'s word':job('x','confirmed',{txid:'ab'.repeat(32),indexed:true}),'no state':job('x','prepared',{status:''}),
    'final without a transaction':job('x','solid',{txid:null,indexed:false,solid:false}),'solid not final':job('x','solid',{solid:false}),
    'included and final':job('x','included',{solid:true}),'prepared with a transaction':job('x','prepared',{txid:'ab'.repeat(32)}),
    'not found in a block':job('x','not_found',{indexed:true}),'submitted without a transaction':job('x','submitted',{txid:null}),
    'submitted in a block':job('x','submitted',{indexed:true}),'failed in no block':job('x','failed',{indexed:false}),
    'expired and final':job('x','expired',{solid:true}),'a transaction that is none':job('x','submitted',{txid:'zz'}),
    'no word of the block':job('x','prepared',{indexed:undefined}),'no word of finality':job('x','prepared',{solid:null})
  };
  for(const [name,answer] of Object.entries(wrong))assert.throws(()=>checkOperatorJob(answer,'x'),/verifiable/,name);
  assert.throws(()=>checkOperatorJob(job('','prepared'),''),/verifiable/);
  // Over for good: final in a block, or never to be in one. A failure in a block not final is not.
  const ended=status=>operatorJobEnded(job('x',status));
  assert.deepEqual(['solid','signer_rejected','superseded','expired'].map(ended),[true,true,true,true]);
  assert.deepEqual(['prepared','signed','submitted','unknown','reorged','included','failed','rejected_waiting_expiry'].map(ended),Array(8).fill(false));
  assert.equal(operatorJobEnded(job('x','failed',{solid:true})),true);
});
test('malformed Vote response is an unknown outcome, never a successful admission',async()=>{
  const f=fixture();await f.actions.prepare();const c=f.s.confirm;
  f.api.rpc=async(method)=>method==='get_operator_dashboard'?dashboard():{operation_id:'different',status:'submitted',txid:null,indexed:false,solid:false};
  await f.actions.confirm(c);
  assert.equal(f.l.all()[0].status,'submission_unknown');assert.equal(f.l.all()[0].stage,'unknown');assert.equal(f.l.all()[0].admitted,undefined);
});
test('Operator view separates pool capacity and fee wallet, escapes untrusted metadata and gates direct hashes',()=>{
  const s=state();s.forms['operator-vote'].votes[0].sr='<img onerror=alert(1)>';
  s.operatorWitnesses={schema:1,read_at_ms:1,cycle_ends_at_ms:2,total:1,shown:30,rows:[{address:'41'+'ab'.repeat(20),url:'<script>alert(1)</script>',vote_count:'5',is_active:true,place:'paid',kept_percent:20,estimated_apr_bps:'400'}]};
  const html=renderOperatorPage(s);
  assert.match(html,/Resources in use/);assert.match(html,/<h2>Operator wallet<\/h2>/);
  // Both addresses stand whole, as they are pasted elsewhere, and a click copies the same text.
  for(const shown of [s.operator.operator_wallet.address,s.operator.pool].map(tronAddress))
    assert.ok(html.includes('data-value="'+shown+'"><code>'+shown+'</code>'),shown);
  assert.match(html,/Operator maximum/);assert.match(html,/fully replaces/);
  // The list read by its own button is what the form offers.
  assert.match(html,/<datalist id="operator-witnesses"><option value="T/);
  assert(!html.includes('<script>'));assert(!html.includes('<img onerror'));
  s.isAdmin=false;assert.match(renderOperatorPage(s),/Administrator access is not confirmed/);
  assert(!renderOperatorPage(s).includes('8350000'));
});
test('navigation is derived from trusted role only and never a browser admin address list',()=>{
  const s={...state(),pending:[],dashboard:null,toast:null,confirm:null,networkDialog:false,portfolio:null,faucet:null};
  assert.match(renderApp(s),/href="#\/operator"/);
  s.isAdmin=false;assert(!renderApp(s).includes('href="#/operator"'));
});

test('nullable failed native voting DTO preserves other metrics without claiming an empty vote list',()=>{
  const s=state();s.operator.voting={total_votes:null,used_votes:null,available_votes:null,current_votes:null,
    unclaimed_rewards_sun:null,source:'native_tron_power',source_available:false,coherent:false,error:{category:'native_read_failed'}};
  checkOperatorDashboard(s.operator,OWNER,CONFIG);
  const html=renderOperatorPage(s);assert.match(html,/Current votes are not available yet/);
  assert(!html.includes('The pool has not voted for an SR yet.'));assert.match(html,/Operator wallet/);
});

test('UI describes principal collection and login signing without implying all Vote signatures belong to the user',()=>{
  const s={...state(),pending:[],dashboard:null,toast:null,confirm:null,networkDialog:false};
  const html=renderApp(s);
  assert.match(html,/Last claim of unstaked funds/);
  assert.match(html,/Sign-in is confirmed by your wallet/);
  assert(!html.includes('Signatures — only in your wallet'));
});

for(const failure of ['failed','rejected','expired','signer_rejected']){
  test('definitive '+failure+' remains a failure even when its block is indexed and solid',async()=>{
    const f=fixture();await f.actions.prepare();const c=f.s.confirm;const messages=[];
    // As the panel lists it among the recent tasks (another record than the job's own).
    const listed={operation_id:c.intentId,status:failure,txid:'ab'.repeat(32),indexed:true,solid:true};
    assert.equal(operatorVoteStatus(listed),failure);
    // As the operator answers of the job itself; `rejected` is no state of such a job.
    if(failure!=='rejected'){
      f.api.rpc=async method=>method==='get_operator_dashboard'?dashboard():job(c.intentId,failure,failure==='failed'?{solid:true}:{});
      const actions=createOperatorVoteActions({...f.deps,toast:(text,type)=>messages.push({text,type})});
      await actions.confirm(c);
      assert.equal(f.l.all()[0].status,failure);assert.equal(f.l.all()[0].final,true);assert.equal(hasPendingOperatorVote(f.l,OWNER),false);
      assert.equal(messages[0].type,'danger');assert(!messages[0].text.includes('confirmed as final'));
    }
    f.s.operator.recent_actions=[listed];
    const html=renderOperatorPage(f.s);
    assert(!html.includes('<span class="status success">Confirmed as final</span>'));
    assert.match(html,/The block is confirmed as final/);
  });
}
test('the state shows what the rewards contract holds, unknown as a dash, and no card without a contract',()=>{
  const s=state();
  checkOperatorDashboard(s.operator,OWNER,CONFIG);
  const card=html=>html.match(/<[^>]*>Staking rewards<[\s\S]*?Balance of the rewards contract/)?.[0];
  assert.match(card(renderOperatorPage(s)),/4\.5/);
  assert.match(renderOperatorPage(s),/class="stats-grid four five"/);
  const contract='41'+'77'.repeat(20),failure={category:'source_unavailable',fingerprint:'ab'};
  // A contract that holds nothing shows a zero; a balance the node did not
  // tell is a dash and no zero.
  s.operator.holder_rewards={contract,balance_sun:'0',error:null};
  checkOperatorDashboard(s.operator,OWNER,CONFIG);
  const empty=card(renderOperatorPage(s));
  assert.match(empty,/>0</);assert.ok(!empty.includes('—'));
  s.operator.holder_rewards={contract,balance_sun:null,error:failure};
  checkOperatorDashboard(s.operator,OWNER,CONFIG);
  const unknown=card(renderOperatorPage(s));
  assert.ok(unknown.includes('—'));assert.doesNotMatch(unknown,/>0</);
  s.operator.holder_rewards={contract:null,balance_sun:null,error:null};
  checkOperatorDashboard(s.operator,OWNER,CONFIG);
  assert.equal(card(renderOperatorPage(s)),undefined);assert.match(renderOperatorPage(s),/class="stats-grid four"/);
  // It is one of the three, whole.
  for(const [why,bad] of [
    ['not a number of SUN',{contract,balance_sun:'4.5',error:null}],
    ['a list',[]],['nothing',null],['not told',undefined],
    ['a field gone',{contract,error:null}],
    ['no word of the failure',{contract,balance_sun:'0'}],
    ['a field more',{contract,balance_sun:'0',error:null,other:1}],
    ['no address',{contract:'bad',balance_sun:'0',error:null}],
    ['a base58 address',{contract:'T'+'1'.repeat(33),balance_sun:'0',error:null}],
    ['a balance and a failure',{contract,balance_sun:'0',error:failure}],
    ['a bad address with a failure',{contract:'bad',balance_sun:'0',error:failure}],
    ['a balance without a contract',{contract:null,balance_sun:'0',error:null}],
    ['a failure without a contract',{contract:null,balance_sun:null,error:failure}],
    ['neither a balance nor a failure',{contract,balance_sun:null,error:null}],
    ['a failure of no category',{contract,balance_sun:null,error:{}}],
    ['a failure that is a list',{contract,balance_sun:null,error:[]}],
  ]){
    s.operator.holder_rewards=bad;
    assert.throws(()=>checkOperatorDashboard(s.operator,OWNER,CONFIG),/holder_rewards/,why);
  }
});
test('a recent task shows when it was made',()=>{
  const s=state(),at=1797757200000;
  s.operator.recent_actions=[{operation_id:'keeper-1',kind:'maintenance.vote_for_srs',status:'solid',txid:'ab'.repeat(32),block_number:'7',indexed:true,solid:true,created_at_ms:at}];
  const html=renderOperatorPage(s);
  assert.match(html,/<th>Time<\/th><th>Action<\/th>/);
  assert.ok(html.includes('<td class="nowrap">'+dateTime(at)+'</td>'));
  // A task the operator gives no time for shows a dash.
  s.operator.recent_actions=[{operation_id:'keeper-2',kind:'maintenance.vote_for_srs',status:'solid',txid:null}];
  assert.ok(renderOperatorPage(s).includes('<td class="nowrap">—</td>'));
});
test('exact passive lookup resolves a signer rejection without Operation or recent-history row',async()=>{
  // A vote the operator took, whose sending it had not settled when the page last looked.
  const f=fixture();f.l.save({id:'old-vote',owner:OWNER,kind:'operator_vote',status:'submission_unknown',stage:'unknown',admitted:true});
  f.s.route='account';let requests=[];
  const api={rpc:async(method,params)=>{requests.push({method,params});return job('old-vote','signer_rejected');}};
  // One that only waits for its admission is no job yet: its id is not read as one.
  const waiting=fixture();waiting.l.save({id:'old-vote',owner:OWNER,kind:'operator_vote',status:'submission_unknown',stage:'unknown'});
  assert.deepEqual(await refreshOperatorVotes({state:waiting.s,api,ledger:waiting.l,getEpoch:()=>0}),{updated:0});
  assert.deepEqual(requests,[]);assert.equal(waiting.l.all()[0].status,'submission_unknown');
  await refreshOperatorVotes({state:f.s,api,ledger:f.l,getEpoch:()=>0});
  assert.deepEqual(requests,[{method:'get_operator_vote',params:{request_id:'old-vote'}}]);
  assert.equal(f.l.all()[0].status,'signer_rejected');assert.equal(hasPendingOperatorVote(f.l,OWNER),false);
});
test('not_found keeps the link and the last state the operator told of a taken Vote, and blocks a fresh one',async()=>{
  const f=fixture();f.l.save({id:'unknown-vote',owner:OWNER,kind:'operator_vote',status:'prepared',stage:'observed'});
  const api={rpc:async()=>job('unknown-vote','not_found')};
  await refreshOperatorVotes({state:f.s,api,ledger:f.l,getEpoch:()=>0});
  // It was taken: a reading that does not find it does not make it wait for its admission again.
  assert.equal(f.l.all()[0].id,'unknown-vote');assert.equal(f.l.all()[0].status,'prepared');
  assert.equal(f.l.all()[0].stage,'observed');assert.equal(hasPendingOperatorVote(f.l,OWNER),true);
  await assert.rejects(()=>f.actions.prepare());assert.equal(f.l.all().length,1);
});
test('exact status replies from a stale owner/auth generation cannot rewrite the ledger',async()=>{
  const f=fixture();f.l.save({id:'pending-vote',owner:OWNER,kind:'operator_vote',status:'prepared',stage:'observed'});
  let epoch=0;
  const api={rpc:async()=>{epoch++;return job('pending-vote','expired');}};
  assert.deepEqual(await refreshOperatorVotes({state:f.s,api,ledger:f.l,getEpoch:()=>epoch}),{discarded:true});
  assert.equal(f.l.all()[0].status,'prepared');
});
test('exact status getter is never sent for ordinary role or an already terminal request',async()=>{
  const f=fixture();let count=0;const api={rpc:async()=>{count++;}};
  f.l.save({id:'ended-vote',owner:OWNER,kind:'operator_vote',status:'expired',stage:'observed'});
  await refreshOperatorVotes({state:f.s,api,ledger:f.l,getEpoch:()=>0});
  f.s.isAdmin=false;await refreshOperatorVotes({state:f.s,api,ledger:f.l,getEpoch:()=>0});
  assert.equal(count,0);
});

test('a Vote the node\'s check refused leaves no row, and its window says the page\'s own words, not the raw server details',async()=>{
  const f=fixture();await f.actions.prepare();const c=f.s.confirm;
  const raw='native vote preflight failed: REVERT /private/operator/path secret-token';
  // Refused by the operator itself; of the signed action no admission is recorded.
  f.api.rpc=async(method,params)=>{if(method==='get_operator_dashboard')return dashboard();
    if(method==='get_action_submission')return {request_id:params.request_id,state:'closed',nonce:NONCE};
    throw new ApiError(raw,{code:'request_rejected',status:200});};
  await f.actions.confirm(c);
  // Nothing exists of a refused Vote, here or on a page opened again.
  const reopened=new IntentLedger(f.l.storage);reopened.setScope(CONFIG);
  assert.deepEqual(reopened.all(),[]);assert.deepEqual(f.l.all(),[]);assert.equal(hasPendingOperatorVote(f.l,OWNER),false);
  assert.equal(f.s.confirm,c);assert.equal(c.refused,true);
  assert.match(c.error,/The node check of the Vote failed before the transaction was sent/);
  assert(!c.error.includes('secret-token'));assert(!c.error.includes('REVERT'));assert(!c.error.includes('/private'));
  // A row an earlier page kept of such a refusal is still told in the page's words.
  f.s.operatorIntents=[{id:'old',owner:OWNER,kind:'operator_vote',status:'rejected',reasonCode:'native_vote_preflight_failed'}];
  const html=renderOperatorPage(f.s);
  assert.match(html,/The node check of the Vote failed before the transaction was sent/);
  assert(!html.includes('secret-token'));assert(!html.includes('REVERT'));
});
test('ledger ignores raw or malicious reasons and restricts reason metadata to operator Vote',()=>{
  const l=ledger();
  for(const code of ['<img onerror=alert(1)>','__proto__','constructor','x'.repeat(10000)]){
    const saved=l.save({id:code,kind:'operator_vote',owner:OWNER,status:'rejected',reasonCode:code,reason:'raw-secret'});
    assert(!Object.hasOwn(saved,'reasonCode'));assert(!Object.hasOwn(saved,'reason'));
  }
  const saved=l.save({id:'wallet',owner:OWNER,kind:'mint',reasonCode:'native_vote_preflight_failed'});
  assert(!Object.hasOwn(saved,'reasonCode'));
  const safe=operatorVoteReason({status:'rejected',reasonCode:'<script>raw-secret</script>'});
  assert.equal(safe,'The request was rejected before sending.');
});
test('old rejected Vote rows get generic explanation rather than invented native preflight details',()=>{
  const s=state();s.operatorIntents=[{id:'old-rejected',owner:OWNER,kind:'operator_vote',status:'rejected'}];
  const html=renderOperatorPage(s);
  assert.match(html,/The request was rejected before sending/);
  assert(!html.includes('The node check of the Vote'));
});
test('unknown Vote transport outcomes keep their fence without a definitive rejection reason',async()=>{
  const f=fixture();await f.actions.prepare();const c=f.s.confirm;
  f.api.rpc=async method=>{if(method==='get_operator_dashboard')return dashboard();throw new ApiError('secret raw',{unknown:true});};
  await f.actions.confirm(c);
  const saved=f.l.all()[0];assert.equal(saved.status,'submission_unknown');assert.equal(saved.stage,'unknown');
  assert(!Object.hasOwn(saved,'reasonCode'));assert.equal(saved.id,c.intentId);
});
