// Nothing exists before the signed action — for what an administrator signs.
// A setting (the minimum price among them), a vote, Claim & Stake, an exclusion, the release
// of rentals: each is
// sent once, and what became of it is never guessed from an error. The operator is asked
// what stands of this very admission (get_action_submission: taken | open | closed, with
// the nonce it computes itself); only an exact answer lets the page forget a row or tell
// a refusal, and a row that waits is let go by "closed" alone. What was taken as a job is
// then followed as that job, by its own reading.
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {IntentLedger,ApiError} from '../public/api.mjs';
import {workWithFeedback} from '../public/feedback.mjs';
import {renderApp} from '../public/views.mjs';
import {createOperatorSettingActions,SETTING_METHOD} from '../public/operator-settings.mjs';
import {createOperatorVoteActions,hasPendingOperatorVote,refreshOperatorVotes,OPERATOR_VOTE_TERMINAL} from '../public/operator-vote.mjs';
import {hasPendingOperatorClaim,createOperatorClaimActions,refreshOperatorClaims} from '../public/operator-claim.mjs';
import {createOperatorExclusionActions,EXCLUSION_METHOD} from '../public/operator-rewards.mjs';
import {createOperatorReleaseActions,RELEASE_METHOD} from '../public/operator-releases.mjs';
import {OWNER,SR,CONFIG,dashboard,job} from './operator-fixture.mjs';

const READ='get_action_submission';
const NONCE='action/'+'ab'.repeat(32),OTHER_NONCE='action/'+'cd'.repeat(32);
const PAIR={owner:OWNER,tag:'ab'.repeat(8)};
const ENERGY='min_order_energy',PRICE='minimum_price_sun_per_million_energy_day';
const TERMS={recovery_seconds:'86400',min_lease_seconds:'86400',min_order_energy:'30000',min_part_energy:'20000',first_fill_energy:'97000',next_fill_energy:'68000',discount_amount_permille:'10',discount_full_amount_sun:'1000000000',discount_term_permille:'10',discount_full_term_seconds:'2592000'};
const REASON='The operator refused it: not now.';
function panel() { const d=dashboard();d.limits={...d.limits,[PRICE]:'35000000',rental_terms:{...d.limits.rental_terms,...TERMS}};return d; }
const RENTAL='5a'.repeat(32);
const releases=()=>({schema:1,total:1,rows:[{rental:RENTAL,owner:'41'+'77'.repeat(20),receiver:'41'+'77'.repeat(20),energy:'65000',stake_sun:'1',ended_at_ms:1798000000000,reason:'failed',fee_sun:'0',requested:false}]});
/// A job as the operator tells of it: admitted and not sent yet, or final.
const jobAt=(id,final=false)=>job(id,final?'solid':'prepared');
// The reading that follows an exclusion's job is to come with the fix (the operator has it).
async function refreshExclusions(deps) {
  const {refreshOperatorExclusions}=await import('../public/operator-rewards.mjs');
  assert.equal(typeof refreshOperatorExclusions,'function','an exclusion taken is followed as its job');
  return refreshOperatorExclusions(deps);
}
// Each thing an administrator signs: its kind in the ledger, its method, how it is
// prepared, what the operator answers when it took it, and the reading of its job, if any.
const ACTIONS=[
  {name:'a setting',kind:'operator_setting',method:SETTING_METHOD,create:createOperatorSettingActions,
    fill:state=>{state.forms['operator-settings'][ENERGY]='65000';},prepare:a=>a.prepare(ENERGY),
    params:{setting:ENERGY,value:'65000'},took:(id,params)=>({setting:params.setting,value:params.value})},
  {name:'the minimum price',kind:'operator_setting',method:SETTING_METHOD,create:createOperatorSettingActions,
    fill:state=>{state.forms['operator-settings'][PRICE]='60';},prepare:a=>a.prepare(PRICE),
    params:{setting:PRICE,value:'60000000'},took:(id,params)=>({setting:params.setting,value:params.value})},
  {name:'a vote',kind:'operator_vote',method:'request_operator_vote',jobRead:'get_operator_vote',follow:refreshOperatorVotes,create:createOperatorVoteActions,
    fill:()=>{},prepare:a=>a.prepare(),params:{votes:[{sr:SR,count:'900000'}],fee_limit_sun:'30000000'},took:id=>jobAt(id)},
  {name:'Claim & Stake',kind:'operator_claim_stake',method:'request_operator_claim_stake',jobRead:'get_operator_claim_stake',follow:refreshOperatorClaims,create:createOperatorClaimActions,
    fill:()=>{},prepare:a=>a.prepare(),params:{fee_limit_sun:'30000000'},took:id=>jobAt(id)},
  {name:'an exclusion',kind:'operator_exclusion',method:EXCLUSION_METHOD,jobRead:'get_operator_exclusion',follow:refreshExclusions,create:createOperatorExclusionActions,
    fill:()=>{},prepare:a=>a.prepare('41'+'88'.repeat(20),true),params:{account:'41'+'88'.repeat(20),excluded:true},took:id=>jobAt(id)},
  {name:'the release of rentals',kind:'operator_release',method:RELEASE_METHOD,create:createOperatorReleaseActions,
    fill:state=>{state.releaseTicks=new Set([RENTAL]);},prepare:a=>a.prepare(),params:{rentals:[RENTAL]},took:(id,params)=>({requested:params.rentals.length}),
    done:'The request was accepted. The operator releases the rentals.'}
];
const refusal=()=>new ApiError(REASON,{code:'request_rejected',status:200});
const lost=()=>new ApiError('No answer.',{code:'network',unknown:true});
const badGateway=()=>new ApiError('Bad gateway.',{code:'operator_unreachable',status:502});

/// One administrator's page over `store`, with the page's own way of telling an error
/// (feedback.mjs). `send`: what the one hand-in does (returns the operator's answer or
/// throws). `standing`: what the operator says of the admission. `job`: what it says of
/// the job under an id (throws where the reading fails). `refresh`: the page's refresh.
function fixture(action,{store=new Map(),send,standing,job,chosen=PAIR,shown=panel,refresh=async()=>{}}={}) {
  const state={owner:OWNER,isAdmin:true,route:'operator',operator:panel(),operatorRewards:{excluded:[]},config:{...CONFIG},operatorIntents:[],busy:null,
    forms:{'operator-vote':{votes:[{sr:SR,count:'900000'}],fee:'30'},'operator-claim-stake':{fee:'30'},'operator-exclusion':{account:''},
      'operator-settings':{[ENERGY]:'',[PRICE]:''}}};
  const l=new IntentLedger({getItem:key=>store.get(key),setItem:(key,value)=>store.set(key,value)});l.setScope(CONFIG);
  const calls=[],toasts=[];let ids=0;
  const f={state,l,store,calls,toasts,job};
  const api={chosen,rpc:async(method,params,options)=>{
    calls.push({method,params,options});
    if(method==='get_operator_dashboard')return shown();
    if(method==='get_operator_releases'){shown();return releases();}
    if(method==='get_operator_rewards')return {schema:1,contract:'41'+'33'.repeat(20),excluded:[],holders:[],source_available:true};
    if(method===READ){
      if(!standing)throw new Error('the operator was not to be asked');
      return standing(params,options);
    }
    if(method===action.jobRead){
      if(!f.job)throw new Error('the job was not to be read');
      return f.job(params.request_id);
    }
    if(method===action.method)return send?send(options.id,params,f):action.took(options.id,params);
    throw new Error('unexpected call '+method);
  }};
  // As action-auth.mjs does it: the exact signed request is kept with the row.
  const authorizeAction=async({method,params,id})=>{
    const authorization={owner:OWNER,origin:'https://site.example',nonce:NONCE,issued_at_ms:1000,expires_at_ms:181000,
      signature:'0x'+'11'.repeat(65),signature_scheme:'tip191_utf8_v1'};
    const saved=l.update(id,{actionRequest:{method,id,params:structuredClone(params),authorization}});
    if(!saved?.actionRequest)throw new Error('The action ID no longer belongs to the current confirmation.');
    return authorization;
  };
  const toast=(text,type)=>toasts.push({text,type});
  const deps={state,api,wallet:{matches:owner=>owner===state.owner,verifyNetwork:async()=>{}},ledger:l,authorizeAction,
    working:(label,work)=>workWithFeedback(state,label,work,{render:()=>{},toast,log:{error(){}}}),
    requireWallet:async()=>{},getEpoch:()=>f.epoch||0,newIntent:(kind,summary,id)=>l.save({id,owner:state.owner,kind,summary,stage:'prepared',status:'prepared_only'}),
    requestId:()=>('admin-fixture-'+(++ids)),canonicalAddress:value=>value,refresh,render:()=>{},toast};
  action.fill(state);
  return Object.assign(f,{api,actions:action.create(deps),
    sent:()=>calls.filter(call=>call.method===action.method),asked:()=>calls.filter(call=>call.method===READ),
    jobsRead:()=>calls.filter(call=>call.method===action.jobRead),
    rows:()=>l.forOwner(OWNER),kept:()=>JSON.parse(store.get(l.key)||'[]'),
    follow:()=>action.follow({state,api,ledger:l,getEpoch:()=>0}),
    said:()=>toasts.filter(t=>t.type==='danger'||t.text.includes(REASON))});
}
/// Prepares and confirms, as the page does; returns the review that was confirmed.
async function go(f,action) {
  await action.prepare(f.actions);
  const confirmation=f.state.confirm;
  assert.deepEqual(confirmation?.terms,action.params);
  await f.actions.confirm(confirmation);
  return confirmation;
}
/// The window drawn for what the page shows now.
function windowOf(state) {
  const html=renderApp({route:'test-trx',owner:OWNER,displayAddress:'T-selected-wallet',config:CONFIG,dashboard:null,portfolio:null,tep:null,active:null,
    pending:[],busy:null,toast:null,error:null,networkDialog:false,forms:{rent:{},deposit:{},mint:{},unmint:{},faucet:{amount:'1'}},
    faucet:null,faucetRequest:null,faucetError:null,confirm:state.confirm});
  const at=html.indexOf('class="modal-backdrop"');
  return at<0?'':html.slice(at);
}
const says=(state,nonce=NONCE)=>params=>({request_id:params.request_id,state,nonce});
/// The row of a job the operator took and has not finished: this id, the job's own
/// state, neither a refusal nor a final, and not left as "being sent".
function followed(f,id,name) {
  assert.deepEqual(f.rows().map(row=>row.id),[id],name);
  const row=f.rows()[0];
  assert.equal(row.status,'prepared',name);assert.equal(row.stage,'observed',name);
  assert.equal(row.operationId||row.id,id,name);
  assert.ok(!OPERATOR_VOTE_TERMINAL.has(row.status),name);
}
/// A setting the operator took, or a request that is no job: nothing waits, nothing is told as refused.
function settingTaken(f,name,said='The setting is changed.') {
  assert.ok(f.rows().every(row=>row.status!=='rejected'&&row.stage!=='submitting'),name);
  assert.equal(f.l.unresolved(OWNER).length,0,name);
  assert.equal(f.state.confirm,null,name);
  assert.deepEqual(f.said(),[],name);
  assert.deepEqual(f.toasts,[{text:said,type:'success'}],name);
}

for(const action of ACTIONS){
  test(action.name+': refused by the operator and said not taken — no row is left, the reason stands in the window it was signed from, which only closes',async()=>{
    for(const state of ['closed','open']){
      const f=fixture(action,{send:()=>{throw refusal();},standing:says(state)});
      const confirmation=await go(f,action);
      assert.equal(f.sent().length,1,state);
      // Asked once, of this very request, by what was signed — never with the signature.
      assert.equal(f.asked().length,1,state);
      assert.deepEqual(f.asked()[0].params,{method:action.method,request_id:f.sent()[0].options.id,params:action.params},state);
      assert.equal(f.asked()[0].options?.authorization,undefined,state);
      assert.ok(!JSON.stringify(f.asked()[0]).includes('11'.repeat(65)),state);
      // Under the session it was handed in under.
      assert.deepEqual(f.asked()[0].options?.session,PAIR,state);
      assert.deepEqual(f.sent()[0].options.session,PAIR,state);
      assert.deepEqual(f.rows(),[],state);assert.deepEqual(f.kept(),[],state);
      assert.equal(hasPendingOperatorVote(f.l,OWNER),false,state);
      // The same window, with the reason, and nothing to press but Close.
      assert.equal(f.state.confirm,confirmation,state);
      assert.equal(confirmation.refused,true,state);assert.equal(confirmation.error,REASON,state);
      assert.deepEqual(f.toasts,[],state);
      const html=windowOf(f.state);
      assert.ok(html.includes(REASON)&&html.includes('data-action="close-dialog">Close</button>'),state);
      assert.ok(!html.includes('data-action="confirm-action"'),state);
      // Pressed again by whatever means, nothing leaves.
      await f.actions.confirm(confirmation);
      assert.equal(f.sent().length,1,state);assert.deepEqual(f.rows(),[],state);
    }
  });

  test(action.name+': a refusal that comes back to another window or another account is not told there',async()=>{
    // Another review was opened while it was on its way.
    const other={kind:'wallet',title:'Another review',details:[]};
    let f=fixture(action,{send:(_id,_params,f)=>{f.state.confirm=other;throw refusal();},standing:says('closed')});
    await go(f,action);
    assert.equal(f.sent().length,1);assert.deepEqual(f.rows(),[]);
    assert.equal(f.state.confirm,other);assert.equal(other.error??null,null);assert.equal(other.refused,undefined);
    assert.deepEqual(f.said(),[]);assert.ok(!windowOf(f.state).includes(REASON));
    // Another account was chosen while it was on its way.
    const next='41'+'99'.repeat(20);
    f=fixture(action,{send:(_id,_params,f)=>{f.state.owner=next;f.state.confirm=null;throw refusal();},standing:says('closed')});
    await go(f,action);
    assert.equal(f.sent().length,1);
    assert.equal(f.state.confirm,null);assert.deepEqual(f.said(),[]);
    assert.deepEqual(f.l.forOwner(next),[]);
  });

  test(action.name+': refused in words but taken by the operator all the same — it is taken, and followed as what it is',async()=>{
    for(const fail of [refusal,lost,badGateway]){
      const name=fail().message;
      const f=fixture(action,{send:()=>{throw fail();},standing:says('taken'),job:id=>jobAt(id)});
      const confirmation=await go(f,action);
      const id=f.sent()[0].options.id;
      assert.equal(f.sent().length,1,name);
      // "Taken" was really read, of this very request.
      assert.deepEqual(f.asked().map(call=>call.params),[{method:action.method,request_id:id,params:action.params}],name);
      // No refusal is told anywhere: not in the window, not in a notice.
      assert.equal(f.state.confirm,null,name);assert.equal(confirmation.error??null,null,name);assert.equal(confirmation.refused,undefined,name);
      assert.deepEqual(f.said(),[],name);
      if(!action.jobRead){settingTaken(f,name,action.done);continue;}
      // The job it left is read by its id and the row says the job's own state.
      assert.deepEqual(f.jobsRead().map(call=>call.params),[{request_id:id}],name);
      followed(f,id,name);
      // Then by what the operator confirms as final, with nothing sent again.
      f.job=id=>jobAt(id,true);
      await f.follow();
      assert.deepEqual(f.rows().map(row=>[row.id,row.status]),[[id,'solid']],name);
      assert.equal(f.sent().length,1,name);
    }
  });

  if(action.jobRead)test(action.name+': taken, and its job cannot be read just now — the link is kept and a later reading tells its state',async()=>{
    for(const fail of [refusal,lost]){
      const name=fail().message;
      const f=fixture(action,{send:()=>{throw fail();},standing:says('taken'),job:()=>{throw lost();}});
      await go(f,action);
      const id=f.sent()[0].options.id;
      assert.deepEqual(f.rows().map(row=>row.id),[id],name);assert.deepEqual(f.kept().map(row=>row.id),[id],name);
      assert.ok(!OPERATOR_VOTE_TERMINAL.has(f.rows()[0].status),name);
      assert.deepEqual(f.said(),[],name);
      f.job=id=>jobAt(id);
      await f.follow();
      followed(f,id,name);
      f.job=id=>jobAt(id,true);
      await f.follow();
      assert.deepEqual(f.rows().map(row=>[row.id,row.status]),[[id,'solid']],name);
      assert.equal(f.sent().length,1,name);assert.equal(f.asked().length,1,name);
    }
  });

  if(action.jobRead)test(action.name+': the operator\'s own answer is the job as it stands, not a final',async()=>{
    const f=fixture(action,{});
    await go(f,action);
    followed(f,f.sent()[0].options.id,'answered');
    assert.equal(f.asked().length,0);
    assert.deepEqual(f.said(),[]);
  });

  test(action.name+': an answer that never came — the row waits while the admission is open, and only "closed" lets it go',async()=>{
    for(const fail of [lost,badGateway]){
      const open=fixture(action,{send:()=>{throw fail();},standing:says('open')});
      await go(open,action);
      assert.equal(open.sent().length,1);assert.equal(open.asked().length,1);
      assert.deepEqual(open.rows().map(row=>[row.id,row.stage]),[[open.sent()[0].options.id,'unknown']]);
      assert.equal(open.l.unresolved(OWNER).length,1);
      assert.deepEqual(open.said(),[]);
      const closed=fixture(action,{send:()=>{throw fail();},standing:says('closed')});
      await go(closed,action);
      assert.equal(closed.sent().length,1);
      assert.deepEqual(closed.rows(),[]);assert.deepEqual(closed.kept(),[]);
      assert.ok(closed.toasts.every(t=>t.type!=='success'));
    }
  });

  test(action.name+': an answer that is not exactly of this admission proves nothing — the row waits',async()=>{
    const answers={
      'another nonce':says('closed',OTHER_NONCE),
      'no nonce':params=>({request_id:params.request_id,state:'closed'}),
      'another request':()=>({request_id:'someone-else',state:'closed',nonce:NONCE}),
      'more than was asked':params=>({request_id:params.request_id,state:'closed',nonce:NONCE,note:'x'}),
      'an unknown state':says('none'),
      'not an answer':()=>null,
      'no answer':()=>{throw lost();}
    };
    for(const [name,standing] of Object.entries(answers)){
      const f=fixture(action,{send:()=>{throw refusal();},standing});
      const confirmation=await go(f,action);
      assert.equal(f.sent().length,1,name);
      assert.deepEqual(f.rows().map(row=>[row.id,row.stage]),[[f.sent()[0].options.id,'unknown']],name);
      assert.equal(f.kept().length,1,name);
      assert.equal(f.l.unresolved(OWNER).length,1,name);
      // Not known to be refused: not said to be.
      assert.equal(confirmation.refused,undefined,name);
    }
  });

  test(action.name+': the page opened again settles a waiting row by the operator\'s word of it, under a session of its owner',async()=>{
    const {settleActionIntents}=await import('../public/signed-actions.mjs');
    assert.equal(typeof settleActionIntents,'function');
    // A page that sent, heard nothing, and was closed: the row and what was signed are in the storage.
    const waiting=async()=>{
      const before=fixture(action,{send:()=>{throw lost();},standing:says('open')});
      await go(before,action);
      assert.equal(before.kept().length,1);
      assert.equal(before.kept()[0].actionRequest?.authorization?.nonce,NONCE);
      return before;
    };
    const again=(before,standing,chosen,job)=>fixture(action,{store:before.store,standing,chosen,job});
    const settle=(f,session=f.api.chosen)=>settleActionIntents({api:f.api,ledger:f.l,owner:OWNER,session});
    // Another session of the same owner (signed in anew) may ask.
    const anew={owner:OWNER,tag:'cd'.repeat(8)};
    let before=await waiting(),f=again(before,says('closed'),anew);
    const id=before.sent()[0].options.id;
    // Only what "closed" let go is returned, for the page to say so.
    assert.deepEqual((await settle(f)).map(row=>row.id),[id]);
    assert.deepEqual(f.kept(),[]);
    assert.deepEqual(f.asked().map(call=>[call.params,call.options?.session,call.options?.authorization]),
      [[{method:action.method,request_id:id,params:action.params},anew,undefined]]);
    assert.ok(!JSON.stringify(f.asked()).includes('11'.repeat(65)));
    // Open: still waited for, however long. Nothing is sent again.
    before=await waiting();f=again(before,says('open'));
    assert.deepEqual(await settle(f),[]);
    assert.equal(f.l.unresolved(OWNER).length,1);assert.equal(f.sent().length,0);
    // Taken: never among the refused; a job is followed as itself from then on.
    before=await waiting();f=again(before,says('taken'),PAIR,id=>jobAt(id));
    assert.deepEqual(await settle(f),[]);
    assert.equal(f.sent().length,0);
    if(action.jobRead){
      await f.follow();
      followed(f,id,'taken');
      f.job=id=>jobAt(id,true);await f.follow();
      assert.deepEqual(f.rows().map(row=>[row.id,row.status]),[[id,'solid']]);
    }else{
      assert.ok(f.rows().every(row=>row.status!=='rejected'));assert.equal(f.l.unresolved(OWNER).length,0);
    }
    assert.equal(f.sent().length,0);
    // Not exactly of this admission, or no answer: as it was.
    for(const standing of [says('closed',OTHER_NONCE),()=>({request_id:'someone-else',state:'closed',nonce:NONCE}),()=>{throw lost();}]){
      before=await waiting();f=again(before,standing);
      assert.deepEqual(await settle(f),[]);
      assert.equal(f.l.unresolved(OWNER).length,1);
    }
    // Under another owner's session, or none, nothing is asked at all.
    for(const session of [{owner:'41'+'99'.repeat(20),tag:'ab'.repeat(8)},null]){
      before=await waiting();f=again(before,says('closed'),session);
      assert.deepEqual(await settle(f,session),[]);
      assert.equal(f.asked().length,0);assert.equal(f.l.unresolved(OWNER).length,1);
    }
  });
}

// A job the operator took, read while its record cannot be found by the job's reading.
const notFound=id=>job(id,'not_found');
/// A reading that answers only when it is let to.
function held(answer) {
  let open;const wait=new Promise(resolve=>{open=resolve;});
  const call=async(...asked)=>{await wait;return answer(...asked);};
  return {open,job:call,call};
}
const until=async met=>{ while(!met()) await new Promise(resolve=>setImmediate(resolve)); };
const forbidden=()=>new ApiError('Forbidden.',{code:'forbidden',status:403});
/// Without the page's log of a failed reading.
async function quietly(work) {
  const error=console.error;console.error=()=>{};
  try { return await work(); } finally { console.error=error; }
}
const reading=async f=>{ while(!f.jobsRead().length) await new Promise(resolve=>setImmediate(resolve)); };
for(const action of ACTIONS.filter(action=>action.jobRead)){
  test(action.name+': taken while its job is not found yet — the admission and the link stay through not_found, then prepared, then final, with one hand-in and one question',async()=>{
    const {settleActionIntents}=await import('../public/signed-actions.mjs');
    const f=fixture(action,{send:()=>{throw lost();},standing:says('taken'),job:notFound});
    await go(f,action);
    const id=f.sent()[0].options.id;
    // Its job is read at once, by its id, under the pair it was handed in under.
    assert.deepEqual(f.jobsRead().map(call=>[call.params,call.options?.session]),[[{request_id:id},PAIR]]);
    followed(f,id,'not found at once');assert.equal(f.rows()[0].admitted,true);
    assert.deepEqual(f.said(),[]);assert.equal(f.state.confirm,null);
    // Not found again, however often: it does not wait for its admission anew, and
    // nothing asks of the signed action again.
    await f.follow();await f.follow();
    followed(f,id,'not found again');assert.equal(f.rows()[0].admitted,true);
    assert.deepEqual(await settleActionIntents({api:f.api,ledger:f.l,owner:OWNER,session:PAIR}),[]);
    assert.equal(f.asked().length,1);
    f.job=id=>jobAt(id);await f.follow();
    followed(f,id,'prepared');
    f.job=id=>jobAt(id,true);await f.follow();
    assert.deepEqual(f.rows().map(row=>[row.id,row.status,row.stage]),[[id,'solid','observed']]);
    // Final is final: it is read no more, and not found would change nothing.
    const reads=f.jobsRead().length;
    f.job=notFound;await f.follow();
    assert.equal(f.jobsRead().length,reads);assert.equal(f.rows()[0].status,'solid');
    assert.equal(f.sent().length,1);assert.equal(f.asked().length,1);
  });

  test(action.name+': a reading that is no state of this job — another id, another request, nothing, a failure — keeps the row as the operator last told it',async()=>{
    const readings={
      'another job':id=>({...jobAt(id,true),operation_id:'someone-else'}),
      'another request':id=>({...jobAt(id,true),request_id:'someone-else'}),
      'not an answer':()=>null,
      'no answer':()=>{throw lost();},
      'a refusal':()=>{throw refusal();}
    };
    for(const [name,job] of Object.entries(readings)){
      const f=fixture(action,{});
      await go(f,action);
      const id=f.sent()[0].options.id;
      followed(f,id,name);
      f.job=job;
      await quietly(()=>f.follow());
      followed(f,id,name);assert.equal(f.rows()[0].admitted,true,name);
      assert.deepEqual(f.said(),[],name);assert.equal(f.asked().length,0,name);
      // The same reading right after an admission learnt without the operator's answer.
      const late=fixture(action,{send:()=>{throw lost();},standing:says('taken'),job});
      await quietly(()=>go(late,action));
      followed(late,late.sent()[0].options.id,name);assert.equal(late.rows()[0].admitted,true,name);
      assert.deepEqual(late.said(),[],name);
    }
  });

  test(action.name+': readings that cross — an answer long on its way lowers nothing final and makes no row again',async()=>{
    // Two background readings: the first answers last, with the earlier state.
    let f=fixture(action,{});
    await go(f,action);
    let id=f.sent()[0].options.id,slow=held(id=>jobAt(id));
    f.job=slow.job;
    let first=f.follow();
    f.job=id=>jobAt(id,true);await f.follow();
    assert.equal(f.rows()[0].status,'solid');
    slow.open();await first;
    assert.deepEqual(f.rows().map(row=>[row.id,row.status,row.stage,row.txid]),[[id,'solid','observed','ab'.repeat(32)]]);
    // The row is gone before the answer comes: it is not made again.
    f=fixture(action,{});
    await go(f,action);
    id=f.sent()[0].options.id;slow=held(id=>jobAt(id,true));
    f.job=slow.job;first=f.follow();
    // (Taken out of the storage from elsewhere: the page itself forgets no row that was taken.)
    assert.equal(f.l.drop(id),false);
    f.store.set(f.l.key,'[]');slow.open();await first;
    assert.deepEqual(f.rows(),[]);assert.deepEqual(f.kept(),[]);
    // The same for the reading made right after the admission was learnt.
    for(const meanwhile of ['final','gone']){
      slow=held(id=>jobAt(id));
      f=fixture(action,{send:()=>{throw lost();},standing:says('taken'),job:slow.job});
      const going=go(f,action);
      await reading(f);
      id=f.sent()[0].options.id;
      if(meanwhile==='final')f.l.update(id,{stage:'observed',status:'solid',txid:'ab'.repeat(32),admitted:true});
      else f.store.set(f.l.key,'[]');
      slow.open();await going;
      assert.deepEqual(f.rows().map(row=>[row.id,row.status]),meanwhile==='final'?[[id,'solid']]:[],meanwhile);
      assert.equal(f.sent().length,1,meanwhile);assert.equal(f.asked().length,1,meanwhile);
    }
  });
}

for(const action of ACTIONS.filter(action=>action.jobRead)){
  test(action.name+': an answer to the hand-in that is not this job, whole and found, is no admission — the signed action is asked about, and nothing is told as done without its word',async()=>{
    const answers={
      'not found':id=>job(id,'not_found'),
      'a state the operator has not':id=>job(id,'bogus'),
      'final without a transaction':id=>job(id,'solid',{txid:null,indexed:false,solid:false}),
      'another request':id=>job(id,'prepared',{request_id:'someone-else'}),
      'no word of its request':id=>({operation_id:id,status:'prepared',txid:null,indexed:false,solid:false}),
      'nothing':()=>null
    };
    for(const [name,send] of Object.entries(answers)){
      // No clear word of the signed action: the row waits, and no success is told.
      let f=fixture(action,{send,standing:says('open')});
      await go(f,action);
      let id=f.sent()[0].options.id;
      assert.equal(f.sent().length,1,name);assert.equal(f.asked().length,1,name);assert.equal(f.jobsRead().length,0,name);
      assert.deepEqual(f.rows().map(row=>[row.id,row.stage,row.status,row.admitted]),[[id,'unknown','submission_unknown',undefined]],name);
      assert.deepEqual(f.toasts.map(t=>t.type),['warning'],name);
      // Taken, as the operator says of the signed action: followed as its job, read once.
      f=fixture(action,{send,standing:says('taken'),job:id=>jobAt(id)});
      await go(f,action);
      id=f.sent()[0].options.id;
      followed(f,id,name);assert.equal(f.asked().length,1,name);assert.equal(f.jobsRead().length,1,name);
      assert.deepEqual(f.said(),[],name);
      // Never taken and never to be: no row, and no success either.
      f=fixture(action,{send,standing:says('closed')});
      await go(f,action);
      assert.deepEqual(f.rows(),[],name);assert.deepEqual(f.toasts.map(t=>t.type),['warning'],name);
    }
  });

  test(action.name+': a failure in a block not final is followed on — the block taken back, in a block again, final; what is over for good ends it',async()=>{
    const start=async()=>{ const f=fixture(action,{});await go(f,action);return f; };
    const tell=async(f,status,more)=>{ f.job=id=>job(id,status,more);await f.follow();return f.rows()[0]; };
    const fenced=f=>({operator_vote:hasPendingOperatorVote,operator_claim_stake:hasPendingOperatorClaim})[action.kind]?.(f.l,OWNER)??null;
    let f=await start(),reads=0;
    for(const status of ['failed','reorged','included','failed','submitted']){
      const row=await tell(f,status);
      assert.deepEqual([row.status,row.final,row.admitted],[status,false,true],status);
      assert.equal(f.jobsRead().length,++reads,status);
      assert.notEqual(fenced(f),false,status);
    }
    let row=await tell(f,'solid');
    assert.deepEqual([row.status,row.final],['solid',true]);assert.notEqual(fenced(f),true);
    // Final: read no more, whatever would be said.
    reads=f.jobsRead().length;
    row=await tell(f,'failed');
    assert.equal(row.status,'solid');assert.equal(f.jobsRead().length,reads);
    // A failure in a final block, and what never gets into one, end the following too.
    for(const [status,more] of [['failed',{solid:true}],['signer_rejected',{}],['superseded',{}],['expired',{}]]){
      f=await start();
      row=await tell(f,status,more);
      assert.deepEqual([row.status,row.final],[status,true],status);assert.notEqual(fenced(f),true,status);
      reads=f.jobsRead().length;
      row=await tell(f,'solid');
      assert.equal(row.status,status,status);assert.equal(f.jobsRead().length,reads,status);
    }
    assert.equal(f.sent().length,1);assert.equal(f.asked().length,0);
  });

  test(action.name+': answers are taken in the order their readings began — a late "prepared" lowers nothing, a later reading may say the block was taken back',async()=>{
    let f=fixture(action,{});
    await go(f,action);
    let id=f.sent()[0].options.id,slow=held(id=>jobAt(id));
    f.job=slow.job;
    const first=f.follow();
    f.job=id=>job(id,'included');await f.follow();
    assert.equal(f.rows()[0].status,'included');
    slow.open();await first;
    assert.equal(f.rows()[0].status,'included');
    f.job=id=>job(id,'reorged');await f.follow();
    assert.equal(f.rows()[0].status,'reorged');
    // The operator's own answer to the hand-in, come after a later reading was written.
    slow=held(id=>jobAt(id));
    f=fixture(action,{send:id=>slow.call(id),job:id=>job(id,'included')});
    const going=go(f,action);
    await until(()=>f.sent().length);
    id=f.sent()[0].options.id;
    f.l.update(id,{stage:'observed',status:'prepared',admitted:true});
    await f.follow();
    assert.equal(f.rows()[0].status,'included');
    slow.open();await going;
    assert.deepEqual(f.rows().map(row=>[row.id,row.status]),[[id,'included']]);
    assert.deepEqual(f.said(),[]);assert.equal(f.sent().length,1);
  });
}

for(const action of ACTIONS){
  // The row as another reading leaves it once the operator is known to have taken it.
  const settled=action.jobRead?{stage:'observed',status:'solid',final:true,txid:'ab'.repeat(32),admitted:true}:{stage:'observed',status:'solid',admitted:true};
  test(action.name+': the admission is decided only while the row still waits for it — an answer that comes after the outcome is known changes nothing of it and tells nothing else',async()=>{
    const {settleActionIntents}=await import('../public/signed-actions.mjs');
    const waiting=async()=>{ const before=fixture(action,{send:()=>{throw lost();},standing:says('open')});await go(before,action);return before; };
    // The page's reading of a waiting row, answered after the outcome was written.
    for(const state of ['taken','closed','open']){
      const before=await waiting(),id=before.sent()[0].options.id,slow=held(says(state));
      const f=fixture(action,{store:before.store,standing:slow.call});
      const settling=settleActionIntents({api:f.api,ledger:f.l,owner:OWNER,session:PAIR});
      await until(()=>f.asked().length);
      f.l.update(id,settled);
      slow.open();
      assert.deepEqual(await settling,[],state);
      assert.deepEqual(f.rows().map(row=>[row.id,row.stage,row.status,row.admitted]),[[id,'observed','solid',true]],state);
    }
    // The same reading, answered after the row was gone: it is not made again.
    let before=await waiting(),slow=held(says('taken'));
    let f=fixture(action,{store:before.store,standing:slow.call});
    let settling=settleActionIntents({api:f.api,ledger:f.l,owner:OWNER,session:PAIR});
    await until(()=>f.asked().length);
    f.store.set(f.l.key,'[]');slow.open();
    assert.deepEqual(await settling,[]);assert.deepEqual(f.kept(),[]);
    // A row of this id that is another's, or was signed anew, is not this action's.
    for(const change of [row=>({...row,owner:'41'+'99'.repeat(20),actionRequest:undefined}),
      row=>({...row,actionRequest:{...row.actionRequest,authorization:{...row.actionRequest.authorization,nonce:OTHER_NONCE}}})]){
      before=await waiting();slow=held(says('closed'));
      f=fixture(action,{store:before.store,standing:slow.call});
      settling=settleActionIntents({api:f.api,ledger:f.l,owner:OWNER,session:PAIR});
      await until(()=>f.asked().length);
      f.store.set(f.l.key,JSON.stringify(f.kept().map(change)));slow.open();
      assert.deepEqual(await settling,[]);assert.equal(f.kept().length,1);
    }
    // The hand-in itself, its failure and the reading after it come when another reading
    // has already learnt that it was taken: that stands, and nothing else is told.
    for(const state of ['open','closed','taken','no answer']){
      for(const fail of [lost,refusal]){
        const name=state+', '+fail().message,sending=held(()=>{throw fail();});
        f=fixture(action,{send:()=>sending.call(),standing:state==='no answer'?()=>{throw lost();}:says(state),job:id=>jobAt(id,true)});
        const going=go(f,action);
        await until(()=>f.sent().length);
        const id=f.sent()[0].options.id;
        f.l.update(id,settled);
        sending.open();
        const confirmation=await going;
        assert.deepEqual(f.rows().map(row=>[row.id,row.stage,row.status,row.admitted]),[[id,'observed','solid',true]],name);
        assert.equal(confirmation.refused,undefined,name);assert.equal(f.state.confirm,null,name);
        assert.ok(f.toasts.every(t=>t.type==='success'),name);assert.deepEqual(f.said(),[],name);
        assert.equal(f.sent().length,1,name);
      }
    }
  });

  test(action.name+': a row under the same id that is another\'s, or of another signing, is neither written to nor told from',async()=>{
    const next='41'+'99'.repeat(20);
    const swap=(f,change)=>{ f.store.set(f.l.key,JSON.stringify(f.kept().map(change)));return f.kept(); };
    const resigned=row=>({...row,actionRequest:{...row.actionRequest,authorization:{...row.actionRequest.authorization,nonce:OTHER_NONCE}}});
    const done={admitted:true,stage:'observed',status:'solid'};
    const foreign={
      'nothing signed kept':row=>({...row,actionRequest:undefined}),
      'nothing signed kept, taken':row=>({...row,actionRequest:undefined,...done}),
      'another signing':resigned,
      'another owner':row=>({...row,owner:next,actionRequest:undefined}),
      'another signing, taken':row=>({...resigned(row),...done}),
      'another owner, taken':row=>({...row,owner:next,actionRequest:undefined,...done})
    };
    for(const [name,change] of Object.entries(foreign)){
      // The operator's own answer: the hand-in succeeded and is told so; the row is not this action's and stays as it is.
      let put,f=fixture(action,{send:(id,params,f)=>{put=swap(f,change);return action.took(id,params);}});
      await go(f,action);
      assert.deepEqual(f.kept(),put,name);
      assert.deepEqual(f.toasts.map(t=>t.type),['success'],name);assert.equal(f.state.confirm,null,name);
      assert.equal(f.asked().length,0,name);
      // No answer, and the operator says the action was never taken and never will be:
      // not told as done from a row that is not its own.
      f=fixture(action,{send:(_id,_params,f)=>{put=swap(f,change);throw lost();},standing:says('closed')});
      await go(f,action);
      assert.deepEqual(f.kept(),put,name+', closed');
      assert.deepEqual(f.toasts.map(t=>t.type),['warning'],name+', closed');assert.equal(f.state.confirm,null,name);
      // Refused, and not taken: the refusal is told, the row is not touched.
      f=fixture(action,{send:(_id,_params,f)=>{put=swap(f,change);throw refusal();},standing:says('closed')});
      const confirmation=await go(f,action);
      assert.deepEqual(f.kept(),put,name+', refused');
      assert.equal(confirmation.refused,true,name);assert.deepEqual(f.toasts,[],name+', refused');
      // No clear word: nothing is written, nothing told as done.
      f=fixture(action,{send:(_id,_params,f)=>{put=swap(f,change);throw lost();},standing:says('open')});
      await go(f,action);
      assert.deepEqual(f.kept(),put,name+', open');
      assert.deepEqual(f.toasts.map(t=>t.type),['warning'],name+', open');
      if(!action.jobRead)continue;
      // Taken, as the operator says; the row is replaced while its job is read: not written.
      f=fixture(action,{send:()=>{throw lost();},standing:says('taken')});
      f.job=id=>{put=swap(f,change);return jobAt(id,true);};
      await go(f,action);
      assert.deepEqual(f.kept(),put,name+', job read');
      assert.deepEqual(f.said(),[],name+', job read');
    }
  });

  test(action.name+': a refusal of the right that comes back to another administrator, or to the same signed in anew, takes nothing from the page as it is now',async()=>{
    const next='41'+'99'.repeat(20);
    const theirs=()=>({kind:'operator-setting',title:'Another review',details:[]});
    // Another administrator was chosen, and opened a review, while it was on its way.
    let other=theirs();
    let f=fixture(action,{send:(_id,_params,f)=>{f.state.owner=next;f.state.confirm=other;throw forbidden();},standing:says('closed')});
    await go(f,action);
    assert.equal(f.state.isAdmin,true);assert.notEqual(f.state.operator,null);
    assert.equal(f.state.confirm,other);assert.equal(other.error??null,null);assert.deepEqual(f.toasts,[]);
    // What became of the first one's action was asked under the first one's session.
    assert.deepEqual(f.asked().map(call=>call.options?.session),[PAIR]);
    assert.deepEqual(f.l.forOwner(OWNER),[]);assert.deepEqual(f.l.forOwner(next),[]);
    // The same administrator signed in anew.
    other=theirs();
    f=fixture(action,{send:(_id,_params,f)=>{f.epoch=1;f.state.confirm=other;throw forbidden();},standing:says('closed')});
    await go(f,action);
    assert.equal(f.state.isAdmin,true);assert.notEqual(f.state.operator,null);
    assert.equal(f.state.confirm,other);assert.deepEqual(f.toasts,[]);
    // The page still the same: the right is gone, and its window with it.
    f=fixture(action,{send:()=>{throw forbidden();},standing:says('closed')});
    await go(f,action);
    assert.equal(f.state.isAdmin,false);assert.equal(f.state.operator,null);assert.equal(f.state.confirm,null);
    // Refused while preparing or before signing, the account changed meanwhile.
    for(const when of ['prepare','confirm']){
      let armed=when==='prepare';
      other=theirs();
      f=fixture(action,{shown:()=>{ if(!armed)return panel();f.state.owner=next;f.state.confirm=other;throw forbidden(); }});
      await action.prepare(f.actions).catch(()=>{});
      const confirmation=f.state.confirm;
      armed=true;
      if(when==='confirm'&&confirmation!==other)await f.actions.confirm(confirmation).catch(()=>{});
      assert.equal(f.state.isAdmin,true,when);
      if(f.state.owner===next){assert.equal(f.state.confirm,other,when);assert.equal(f.sent().length,0,when);}
    }
  });
}

test('a request for test TRX is not settled here: the faucet\'s own path keeps it',async()=>{
  const {settleActionIntents}=await import('../public/signed-actions.mjs');
  const f=fixture(ACTIONS[2],{standing:says('closed')});
  const authorization={owner:OWNER,origin:'https://site.example',nonce:NONCE,issued_at_ms:1000,expires_at_ms:181000,signature:'0x'+'11'.repeat(65),signature_scheme:'tip191_utf8_v1'};
  f.l.save({id:'trx',owner:OWNER,kind:'test_trx',summary:'Test TRX',stage:'unknown',status:'submission_unknown'});
  f.l.update('trx',{actionRequest:{method:'request_test_trx',id:'trx',params:{amount_sun:'1000000'},authorization}});
  assert.deepEqual(await settleActionIntents({api:f.api,ledger:f.l,owner:OWNER,session:PAIR}),[]);
  assert.equal(f.asked().length,0);
  assert.deepEqual(f.kept().map(row=>[row.id,row.status]),[['trx','submission_unknown']]);
});

test('the page\'s refresh settles what waits by the signed action, follows every job, and keeps what it learnt before it reads the rest',()=>{
  const app=readFileSync(new URL('../public/app.mjs',import.meta.url),'utf8');
  const once=text=>{ const at=app.indexOf(text);assert.ok(at>=0,text);assert.equal(app.indexOf(text,at+1),-1,text);return at; };
  once('notices.add(await settleActionIntents({api,ledger,owner,session}).catch(()=>[]));');
  // And by the timer alone, whether the account is read or not.
  once('settleWalletIntents({api,ledger,owner,session}),settleActionIntents({api,ledger,owner,session}),');
  // The jobs of all three kinds are followed at every turn of the timer, with the panels: one
  // whose admission was learnt just now, by the next.
  const panels=once('async function readJobs() {');
  for (const follow of ['refreshOperatorVotes(deps)','refreshOperatorClaims(deps)','refreshOperatorExclusions(deps)']) assert.ok(panels<once(follow));
  // What the faucet's reading learnt is kept as soon as the answers are in and the page
  // is seen to be the same, before any of them is taken apart.
  const answers=once('if (still()) {\n        // A request for test TRX'),kept=once('notices.add(results[3].value.notTaken);');
  assert.ok(answers<kept&&kept<once('checkPortfolio(results[0].value,owner),named,seq)')&&kept<once('checkTepStatus(results[1].value,owner)'));
});

test('a setting changed again since: what the operator took is taken, whatever value is in force now',async()=>{
  for(const action of ACTIONS.slice(0,2)){
    // The answer is lost; meanwhile another change of the same setting went through.
    let left=false;
    const f=fixture(action,{send:()=>{left=true;throw lost();},standing:says('taken'),
      shown:()=>{const d=panel();if(left){d.limits.rental_terms.min_order_energy='70000';d.limits[PRICE]='80000000';}return d;}});
    await go(f,action);
    assert.equal(f.sent().length,1,action.name);assert.equal(f.asked().length,1,action.name);
    settingTaken(f,action.name);
  }
});

test('a refresh that fails changes nothing of what was taken',async()=>{
  for(const action of ACTIONS){
    // Taken in so many words, and taken as the reading says after a lost answer.
    for(const send of [undefined,()=>{throw lost();}]){
      const name=action.name+(send?' (answer lost)':'');
      const f=fixture(action,{send,standing:send?says('taken'):undefined,job:id=>jobAt(id),refresh:async()=>{throw badGateway();}});
      await go(f,action);
      assert.equal(f.sent().length,1,name);
      assert.deepEqual(f.said(),[],name);
      if(action.jobRead)followed(f,f.sent()[0].options.id,name);
      else{assert.ok(f.rows().every(row=>row.status!=='rejected'),name);assert.equal(f.l.unresolved(OWNER).length,0,name);}
    }
  }
});

test('a row that is over, or names nothing signed, is neither asked about nor removed',async()=>{
  const {settleActionIntents}=await import('../public/signed-actions.mjs');
  assert.equal(typeof settleActionIntents,'function');
  const action=ACTIONS[2],f=fixture(action,{standing:says('closed')});
  f.l.save({id:'old-vote',owner:OWNER,kind:'operator_vote',summary:'Pool vote',stage:'observed',status:'rejected'});
  // One that waits but names nothing signed cannot be asked about: it stays.
  f.l.save({id:'old-waiting',owner:OWNER,kind:'operator_vote',summary:'Pool vote',stage:'unknown',status:'submission_unknown'});
  assert.deepEqual(await settleActionIntents({api:f.api,ledger:f.l,owner:OWNER,session:PAIR}),[]);
  assert.equal(f.asked().length,0);
  assert.deepEqual(f.kept().map(row=>[row.id,row.status]),[['old-vote','rejected'],['old-waiting','submission_unknown']]);
});
